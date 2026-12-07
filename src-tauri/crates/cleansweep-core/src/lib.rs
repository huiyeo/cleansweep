pub mod error;
pub mod models;
pub mod platform;
pub mod safety;
pub mod scanner;
pub mod tracker;

use crate::error::{CleanSweepError, Result};
use crate::models::{
    ActiveTrackingSession, ActiveUninstallSession, AppSource, CleanupFailure, CleanupReport,
    CompletionGateStatus, InstalledApp, LeftoverItem, LeftoverKind, StartupItem, SystemSnapshot,
    SystemSummary, TrackedInstallation, UninstallResult, UninstallSessionPhase,
};
use crate::platform::{create_default_backend, SystemBackend};
use crate::tracker::{compute_snapshot_diff, TrackerStore};
use chrono::Utc;
use std::sync::Mutex;
use uuid::Uuid;

struct PendingSession {
    meta: ActiveTrackingSession,
    baseline: SystemSnapshot,
}

struct UninstallSessionGuard<'a> {
    slot: &'a Mutex<Option<ActiveUninstallSession>>,
    session_id: String,
    disarmed: bool,
}

impl<'a> UninstallSessionGuard<'a> {
    fn new(slot: &'a Mutex<Option<ActiveUninstallSession>>, session_id: String) -> Self {
        Self {
            slot,
            session_id,
            disarmed: false,
        }
    }

    fn disarm(&mut self) {
        self.disarmed = true;
    }
}

impl Drop for UninstallSessionGuard<'_> {
    fn drop(&mut self) {
        if self.disarmed {
            return;
        }
        if let Ok(mut guard) = self.slot.lock() {
            if guard
                .as_ref()
                .is_some_and(|session| session.session_id == self.session_id)
            {
                *guard = None;
            }
        }
    }
}

fn validate_uninstall_command(app: &InstalledApp, quiet: bool) -> Result<()> {
    if app.source == AppSource::WindowsStore {
        return Ok(());
    }

    let command = if quiet {
        app.quiet_uninstall_string
            .as_deref()
            .filter(|s| !s.trim().is_empty())
            .or_else(|| {
                app.uninstall_string
                    .as_deref()
                    .filter(|s| !s.trim().is_empty())
            })
    } else {
        app.uninstall_string
            .as_deref()
            .filter(|s| !s.trim().is_empty())
    };

    if command.is_none() {
        return Err(CleanSweepError::InvalidInput(
            "该应用未提供卸载命令，请尝试使用强制移除".into(),
        ));
    }

    Ok(())
}

pub struct CleanSweepEngine {
    backend: Box<dyn SystemBackend>,
    tracker_store: TrackerStore,
    active_session: Mutex<Option<PendingSession>>,
    active_uninstall_session: Mutex<Option<ActiveUninstallSession>>,
}

impl CleanSweepEngine {
    pub fn new() -> Self {
        Self::with_backend_and_store(
            create_default_backend(),
            TrackerStore::new(TrackerStore::default_path()),
        )
    }

    pub fn with_backend_and_store(
        backend: Box<dyn SystemBackend>,
        tracker_store: TrackerStore,
    ) -> Self {
        Self {
            backend,
            tracker_store,
            active_session: Mutex::new(None),
            active_uninstall_session: Mutex::new(None),
        }
    }

    pub fn get_summary(&self) -> Result<SystemSummary> {
        let apps = self.list_installed_apps()?;
        let startups = self.list_startup_items()?;
        let tracked = self.list_tracked_installs()?;

        Ok(SystemSummary {
            total_apps: apps.len(),
            system_components: apps.iter().filter(|a| a.is_system_component).count(),
            store_apps: apps
                .iter()
                .filter(|a| a.source == AppSource::WindowsStore)
                .count(),
            total_size_kb: apps.iter().map(|a| a.estimated_size_kb).sum(),
            startup_enabled: startups.iter().filter(|s| s.enabled).count(),
            startup_total: startups.len(),
            tracked_installs: tracked.len(),
            platform_mode: self.backend.platform_name().to_string(),
        })
    }

    pub fn list_installed_apps(&self) -> Result<Vec<InstalledApp>> {
        let mut apps = self.backend.list_installed_apps()?;
        let tracked = self.tracker_store.load_all().unwrap_or_default();

        for app in &mut apps {
            let app_lower = app.name.to_lowercase();
            if let Some(hit) = tracked
                .iter()
                .find(|t| app_lower.contains(&t.app_name.to_lowercase()))
            {
                app.tracked_install_id = Some(hit.id.clone());
            }
        }
        Ok(apps)
    }

    /// Runs Standard Uninstall (`quiet = false`) or Silent Uninstall (`quiet = true`)
    /// inside a single-session Uninstall Session followed by the Completion Gate check.
    pub fn uninstall_app(&self, app_id: &str, quiet: bool) -> Result<UninstallResult> {
        {
            let guard = self.active_uninstall_session.lock().unwrap();
            if let Some(existing) = guard.as_ref() {
                return Err(CleanSweepError::SessionConflict(format!(
                    "已有正在进行的卸载会话：{}，请等待完成或取消后再试",
                    existing.app_name
                )));
            }
        }

        let apps = self.backend.list_installed_apps()?;
        let app = apps
            .into_iter()
            .find(|a| a.id == app_id)
            .ok_or_else(|| CleanSweepError::NotFound(app_id.into()))?;

        validate_uninstall_command(&app, quiet)?;

        let session = ActiveUninstallSession {
            session_id: Uuid::new_v4().to_string(),
            app_id: app.id.clone(),
            app_name: app.name.clone(),
            quiet,
            phase: UninstallSessionPhase::RunningUninstaller,
            started_at: Utc::now(),
        };

        {
            let mut guard = self.active_uninstall_session.lock().unwrap();
            if let Some(existing) = guard.as_ref() {
                return Err(CleanSweepError::SessionConflict(format!(
                    "已有正在进行的卸载会话：{}，请等待完成或取消后再试",
                    existing.app_name
                )));
            }
            *guard = Some(session.clone());
        }

        let mut session_guard =
            UninstallSessionGuard::new(&self.active_uninstall_session, session.session_id.clone());

        let mut result = self.backend.run_uninstaller(&app, quiet)?;
        let still_present = self.backend.is_app_installed(&app.id)?;

        if still_present {
            result.completion_gate = CompletionGateStatus::StillRegistered;
            result.message = format!(
                "卸载程序已退出，但 {} 仍在已安装列表中，正在等待卸载完成确认",
                app.name
            );
            let mut guard = self.active_uninstall_session.lock().unwrap();
            if let Some(active) = guard.as_mut() {
                if active.session_id == session.session_id {
                    active.phase = UninstallSessionPhase::AwaitingCompletionGate;
                }
            }
            session_guard.disarm();
        } else {
            result.completion_gate = CompletionGateStatus::ConfirmedRemoved;
        }

        Ok(result)
    }

    /// Checks whether `app_id` is still registered as installed. When an active Uninstall Session
    /// for `app_id` is awaiting the Completion Gate and the application is no longer present,
    /// the session is cleared automatically.
    pub fn is_app_installed(&self, app_id: &str) -> Result<bool> {
        let still_installed = self.backend.is_app_installed(app_id)?;
        if !still_installed {
            let mut guard = self.active_uninstall_session.lock().unwrap();
            if let Some(session) = guard.as_ref() {
                if session.app_id == app_id
                    && session.phase == UninstallSessionPhase::AwaitingCompletionGate
                {
                    *guard = None;
                }
            }
        }
        Ok(still_installed)
    }

    pub fn get_active_uninstall_session(&self) -> Option<ActiveUninstallSession> {
        self.active_uninstall_session.lock().unwrap().clone()
    }

    /// Manually completes an Uninstall Session that is waiting on the Completion Gate.
    pub fn complete_uninstall_session(&self) -> Result<()> {
        let mut guard = self.active_uninstall_session.lock().unwrap();
        match guard.as_ref() {
            Some(session) if session.phase == UninstallSessionPhase::AwaitingCompletionGate => {
                *guard = None;
                Ok(())
            }
            Some(session) => Err(CleanSweepError::SessionConflict(format!(
                "卸载程序仍在运行：{}，无法手动结束会话",
                session.app_name
            ))),
            None => Err(CleanSweepError::NotFound(
                "当前没有正在进行的卸载会话".into(),
            )),
        }
    }

    /// Cancels an Uninstall Session that is waiting on the Completion Gate.
    pub fn cancel_uninstall_session(&self) {
        let mut guard = self.active_uninstall_session.lock().unwrap();
        if let Some(session) = guard.as_ref() {
            if session.phase == UninstallSessionPhase::AwaitingCompletionGate {
                *guard = None;
            }
        }
    }

    /// Force-removes an application's uninstall registry entry and returns all discovered leftovers
    /// for immediate user review & cleanup.
    pub fn force_remove_app(&self, app_id: &str) -> Result<(UninstallResult, Vec<LeftoverItem>)> {
        let apps = self.backend.list_installed_apps()?;
        let app = apps
            .into_iter()
            .find(|a| a.id == app_id)
            .ok_or_else(|| CleanSweepError::NotFound(app_id.into()))?;

        let leftovers = self.backend.scan_leftovers(&app)?;
        if app.source != AppSource::WindowsStore {
            let _ = self.backend.delete_registry_key(&app.registry_key);
        }

        let res = UninstallResult {
            app_id: app.id.clone(),
            app_name: app.name.clone(),
            exit_code: 0,
            success: true,
            forced: true,
            completion_gate: CompletionGateStatus::ConfirmedRemoved,
            message: format!(
                "已强制移除 {} 的卸载条目，共扫描到 {} 项关联残留",
                app.name,
                leftovers.len()
            ),
        };
        Ok((res, leftovers))
    }

    pub fn scan_leftovers(&self, app: &InstalledApp) -> Result<Vec<LeftoverItem>> {
        self.backend.scan_leftovers(app)
    }

    pub fn clean_leftovers(&self, items: &[LeftoverItem]) -> CleanupReport {
        let mut removed_count = 0usize;
        let mut freed_bytes = 0u64;
        let mut failures = Vec::new();

        for item in items {
            let outcome = match item.kind {
                LeftoverKind::RegistryKey => self.backend.delete_registry_key(&item.path).map(|_| 0),
                LeftoverKind::Directory | LeftoverKind::File | LeftoverKind::Shortcut => {
                    self.backend.delete_fs_entry(&item.path)
                }
            };

            match outcome {
                Ok(freed) => {
                    removed_count += 1;
                    freed_bytes = freed_bytes.saturating_add(if freed > 0 { freed } else { item.size_bytes });
                }
                Err(err) => {
                    failures.push(CleanupFailure {
                        path: item.path.clone(),
                        error: err.to_string(),
                    });
                }
            }
        }

        CleanupReport {
            removed_count,
            freed_bytes,
            failures,
        }
    }

    pub fn list_startup_items(&self) -> Result<Vec<StartupItem>> {
        self.backend.list_startup_items()
    }

    pub fn set_startup_enabled(&self, id: &str, enabled: bool) -> Result<StartupItem> {
        self.backend.set_startup_enabled(id, enabled)
    }

    pub fn delete_startup_item(&self, id: &str) -> Result<()> {
        self.backend.delete_startup_item(id)
    }

    pub fn open_path(&self, path: &str) -> Result<()> {
        self.backend.open_path(path)
    }

    pub fn open_registry_key(&self, key_path: &str) -> Result<()> {
        self.backend.open_registry_key(key_path)
    }

    pub fn start_tracking_session(
        &self,
        app_name: String,
        installer_path: String,
        launch: bool,
    ) -> Result<ActiveTrackingSession> {
        if app_name.trim().is_empty() {
            return Err(CleanSweepError::InvalidInput("请输入要追踪的应用名称".into()));
        }

        let watch_paths = self.backend.default_watch_paths();
        let baseline = self.backend.take_system_snapshot(&watch_paths)?;

        if launch && !installer_path.trim().is_empty() {
            self.backend.launch_installer(&installer_path)?;
        }

        let meta = ActiveTrackingSession {
            session_id: Uuid::new_v4().to_string(),
            app_name: app_name.trim().to_string(),
            installer_path: installer_path.trim().to_string(),
            started_at: Utc::now(),
            watch_paths,
            baseline_fs_count: baseline.fs_entries.len(),
            baseline_reg_count: baseline.registry_keys.len(),
        };

        let mut guard = self.active_session.lock().unwrap();
        *guard = Some(PendingSession {
            meta: meta.clone(),
            baseline,
        });

        Ok(meta)
    }

    pub fn get_active_tracking_session(&self) -> Option<ActiveTrackingSession> {
        self.active_session
            .lock()
            .unwrap()
            .as_ref()
            .map(|s| s.meta.clone())
    }

    pub fn cancel_tracking_session(&self) {
        *self.active_session.lock().unwrap() = None;
    }

    pub fn finish_tracking_session(&self) -> Result<TrackedInstallation> {
        let pending = self
            .active_session
            .lock()
            .unwrap()
            .take()
            .ok_or_else(|| CleanSweepError::NotFound("当前没有正在进行的安装追踪会话".into()))?;

        let after = self.backend.take_system_snapshot(&pending.meta.watch_paths)?;
        let diff = compute_snapshot_diff(
            pending.meta.app_name,
            pending.meta.installer_path,
            &pending.baseline,
            &after,
        );
        self.tracker_store.add(diff)
    }

    pub fn list_tracked_installs(&self) -> Result<Vec<TrackedInstallation>> {
        self.tracker_store.load_all()
    }

    pub fn delete_tracked_record(&self, id: &str) -> Result<()> {
        self.tracker_store.remove(id)?;
        Ok(())
    }

    /// Completely rolls back a tracked installation by deleting its recorded files,
    /// directories, and registry keys (with safety checks enforced).
    pub fn rollback_tracked_install(&self, id: &str) -> Result<CleanupReport> {
        let records = self.tracker_store.load_all()?;
        let record = records
            .into_iter()
            .find(|r| r.id == id)
            .ok_or_else(|| CleanSweepError::NotFound(id.into()))?;

        let mut items = Vec::new();
        for f in &record.created_files {
            items.push(LeftoverItem {
                id: Uuid::new_v4().to_string(),
                path: f.clone(),
                kind: LeftoverKind::File,
                size_bytes: 0,
                risk: crate::models::RiskLevel::Safe,
                reason: "安装跟踪记录新增的文件".into(),
                selected_by_default: true,
            });
        }
        // Delete deeper directories first
        let mut dirs = record.created_directories.clone();
        dirs.sort_by_key(|d| std::cmp::Reverse(d.len()));
        for d in dirs {
            items.push(LeftoverItem {
                id: Uuid::new_v4().to_string(),
                path: d,
                kind: LeftoverKind::Directory,
                size_bytes: 0,
                risk: crate::models::RiskLevel::Safe,
                reason: "安装跟踪记录新增的目录".into(),
                selected_by_default: true,
            });
        }
        for k in &record.created_registry_keys {
            items.push(LeftoverItem {
                id: Uuid::new_v4().to_string(),
                path: k.clone(),
                kind: LeftoverKind::RegistryKey,
                size_bytes: 0,
                risk: crate::models::RiskLevel::Safe,
                reason: "安装跟踪记录新增的注册表键".into(),
                selected_by_default: true,
            });
        }

        let report = self.clean_leftovers(&items);
        if report.failures.is_empty() {
            let _ = self.tracker_store.remove(id);
        }
        Ok(report)
    }
}

impl Default for CleanSweepEngine {
    fn default() -> Self {
        Self::new()
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::platform::mock::MockBackend;

    /// Engine backed by the deterministic simulation backend: unit tests must not
    /// depend on (or mutate) whatever happens to be installed on the host machine.
    fn test_engine() -> (CleanSweepEngine, tempfile::TempDir) {
        let dir = tempfile::tempdir().unwrap();
        let store = TrackerStore::new(dir.path().join("tracked.json"));
        let engine =
            CleanSweepEngine::with_backend_and_store(Box::new(MockBackend::new()), store);
        (engine, dir)
    }

    #[test]
    fn end_to_end_uninstall_and_leftover_cleanup() {
        let (engine, _dir) = test_engine();
        let apps = engine.list_installed_apps().unwrap();
        assert!(!apps.is_empty());

        let target = apps[0].clone();
        let res = engine.uninstall_app(&target.id, true).unwrap();
        assert!(res.success);
        assert!(engine.list_installed_apps().unwrap().len() < apps.len());

        let leftovers = engine.scan_leftovers(&target).unwrap();
        assert!(!leftovers.is_empty());

        let report = engine.clean_leftovers(&leftovers);
        assert_eq!(report.removed_count, leftovers.len());
        assert!(report.failures.is_empty());
        assert!(report.freed_bytes > 0);
    }

    #[test]
    fn end_to_end_startup_toggle_and_delete() {
        let (engine, _dir) = test_engine();
        let items = engine.list_startup_items().unwrap();
        assert!(!items.is_empty());

        let first = &items[0];
        let toggled = engine
            .set_startup_enabled(&first.id, !first.enabled)
            .unwrap();
        assert_eq!(toggled.enabled, !first.enabled);

        engine.delete_startup_item(&first.id).unwrap();
        let after = engine.list_startup_items().unwrap();
        assert_eq!(after.len(), items.len() - 1);
    }

    #[test]
    fn end_to_end_snapshot_install_tracker_and_rollback() {
        let (engine, _dir) = test_engine();
        let session = engine
            .start_tracking_session(
                "TrackedDemoApp".into(),
                r"C:\Downloads\DemoSetup.exe".into(),
                false,
            )
            .unwrap();
        assert_eq!(session.app_name, "TrackedDemoApp");
        assert!(engine.get_active_tracking_session().is_some());

        let record = engine.finish_tracking_session().unwrap();
        assert!(!record.created_files.is_empty());
        assert!(!record.created_directories.is_empty());
        assert!(!record.created_registry_keys.is_empty());
        assert!(record.total_size_bytes > 0);
        assert!(engine.get_active_tracking_session().is_none());

        let expected = record.created_files.len()
            + record.created_directories.len()
            + record.created_registry_keys.len();
        let report = engine.rollback_tracked_install(&record.id).unwrap();
        assert_eq!(report.removed_count, expected);
        assert!(report.failures.is_empty());
        assert!(engine.list_tracked_installs().unwrap().is_empty());
    }

    struct StubBackendState {
        apps: Mutex<Vec<InstalledApp>>,
        remove_on_uninstall: Mutex<bool>,
        entered_uninstall: Option<std::sync::Arc<std::sync::Barrier>>,
        release_uninstall: Option<std::sync::Arc<std::sync::Barrier>>,
    }

    struct StubBackend {
        state: std::sync::Arc<StubBackendState>,
        fallback: MockBackend,
    }

    impl StubBackend {
        fn new(apps: Vec<InstalledApp>, remove_on_uninstall: bool) -> (Self, std::sync::Arc<StubBackendState>) {
            let state = std::sync::Arc::new(StubBackendState {
                apps: Mutex::new(apps),
                remove_on_uninstall: Mutex::new(remove_on_uninstall),
                entered_uninstall: None,
                release_uninstall: None,
            });
            (
                Self {
                    state: state.clone(),
                    fallback: MockBackend::new(),
                },
                state,
            )
        }

        fn with_barriers(
            apps: Vec<InstalledApp>,
            entered: std::sync::Arc<std::sync::Barrier>,
            release: std::sync::Arc<std::sync::Barrier>,
        ) -> Self {
            Self {
                state: std::sync::Arc::new(StubBackendState {
                    apps: Mutex::new(apps),
                    remove_on_uninstall: Mutex::new(true),
                    entered_uninstall: Some(entered),
                    release_uninstall: Some(release),
                }),
                fallback: MockBackend::new(),
            }
        }
    }

    impl SystemBackend for StubBackend {
        fn platform_name(&self) -> &'static str {
            "stub-test"
        }

        fn list_installed_apps(&self) -> Result<Vec<InstalledApp>> {
            Ok(self.state.apps.lock().unwrap().clone())
        }

        fn is_app_installed(&self, app_id: &str) -> Result<bool> {
            Ok(self.state.apps.lock().unwrap().iter().any(|a| a.id == app_id))
        }

        fn run_uninstaller(&self, app: &InstalledApp, quiet: bool) -> Result<UninstallResult> {
            if let Some(entered) = &self.state.entered_uninstall {
                entered.wait();
            }
            if let Some(release) = &self.state.release_uninstall {
                release.wait();
            }
            if *self.state.remove_on_uninstall.lock().unwrap() {
                self.state.apps.lock().unwrap().retain(|a| a.id != app.id);
            }
            Ok(UninstallResult {
                app_id: app.id.clone(),
                app_name: app.name.clone(),
                exit_code: 0,
                success: true,
                forced: false,
                completion_gate: CompletionGateStatus::StillRegistered,
                message: if quiet {
                    "silent done".into()
                } else {
                    "standard done".into()
                },
            })
        }

        fn scan_leftovers(&self, app: &InstalledApp) -> Result<Vec<LeftoverItem>> {
            self.fallback.scan_leftovers(app)
        }

        fn delete_fs_entry(&self, path: &str) -> Result<u64> {
            self.fallback.delete_fs_entry(path)
        }

        fn delete_registry_key(&self, key_path: &str) -> Result<()> {
            self.fallback.delete_registry_key(key_path)
        }

        fn list_startup_items(&self) -> Result<Vec<StartupItem>> {
            self.fallback.list_startup_items()
        }

        fn set_startup_enabled(&self, id: &str, enabled: bool) -> Result<StartupItem> {
            self.fallback.set_startup_enabled(id, enabled)
        }

        fn delete_startup_item(&self, id: &str) -> Result<()> {
            self.fallback.delete_startup_item(id)
        }

        fn open_path(&self, path: &str) -> Result<()> {
            self.fallback.open_path(path)
        }

        fn open_registry_key(&self, key_path: &str) -> Result<()> {
            self.fallback.open_registry_key(key_path)
        }

        fn default_watch_paths(&self) -> Vec<String> {
            self.fallback.default_watch_paths()
        }

        fn take_system_snapshot(&self, watch_paths: &[String]) -> Result<SystemSnapshot> {
            self.fallback.take_system_snapshot(watch_paths)
        }

        fn launch_installer(&self, installer_path: &str) -> Result<()> {
            self.fallback.launch_installer(installer_path)
        }
    }

    fn sample_desktop_app(
        id: &str,
        name: &str,
        uninstall_string: Option<&str>,
        quiet_uninstall_string: Option<&str>,
    ) -> InstalledApp {
        InstalledApp {
            id: id.into(),
            name: name.into(),
            version: "1.0.0".into(),
            publisher: "Acme".into(),
            install_date: None,
            install_location: Some(format!(r"C:\Program Files\{name}")),
            uninstall_string: uninstall_string.map(String::from),
            quiet_uninstall_string: quiet_uninstall_string.map(String::from),
            registry_key: id.into(),
            estimated_size_kb: 1024,
            source: AppSource::Registry64,
            is_system_component: false,
            is_windows_installer: false,
            url_info_about: None,
            tracked_install_id: None,
        }
    }

    fn engine_with_backend(backend: Box<dyn SystemBackend>) -> (CleanSweepEngine, tempfile::TempDir) {
        let dir = tempfile::tempdir().unwrap();
        let store = TrackerStore::new(dir.path().join("tracked.json"));
        (CleanSweepEngine::with_backend_and_store(backend, store), dir)
    }

    #[test]
    fn standard_and_silent_uninstall_confirm_removal_through_completion_gate() {
        let app_std = sample_desktop_app(
            r"HKLM\SOFTWARE\Microsoft\Windows\CurrentVersion\Uninstall\AppStd",
            "AppStd",
            Some(r#""C:\Program Files\AppStd\unins000.exe""#),
            None,
        );
        let app_silent = sample_desktop_app(
            r"HKLM\SOFTWARE\Microsoft\Windows\CurrentVersion\Uninstall\AppSilent",
            "AppSilent",
            Some(r#""C:\Program Files\AppSilent\unins000.exe""#),
            Some(r#""C:\Program Files\AppSilent\unins000.exe" /S"#),
        );
        let (backend, _state) = StubBackend::new(vec![app_std.clone(), app_silent.clone()], true);
        let (engine, _dir) = engine_with_backend(Box::new(backend));

        let std_res = engine.uninstall_app(&app_std.id, false).unwrap();
        assert!(std_res.success);
        assert_eq!(std_res.completion_gate, CompletionGateStatus::ConfirmedRemoved);
        assert!(engine.get_active_uninstall_session().is_none());

        let silent_res = engine.uninstall_app(&app_silent.id, true).unwrap();
        assert!(silent_res.success);
        assert_eq!(
            silent_res.completion_gate,
            CompletionGateStatus::ConfirmedRemoved
        );
        assert!(engine.get_active_uninstall_session().is_none());
    }

    #[test]
    fn completion_gate_holds_when_still_registered_and_clears_on_presence_recheck() {
        // Guards ADR-0001: when a native uninstaller exits while the app is still registered
        // (cancelled wizard or UAC-detached child), Completion Gate must hold the session
        // instead of confirming removal, and release automatically once presence polling
        // observes the app has disappeared.
        let app = sample_desktop_app(
            r"HKLM\SOFTWARE\Microsoft\Windows\CurrentVersion\Uninstall\StubbornApp",
            "StubbornApp",
            Some(r#""C:\Program Files\StubbornApp\unins000.exe""#),
            Some(r#""C:\Program Files\StubbornApp\unins000.exe" /S"#),
        );
        let (backend, state) = StubBackend::new(vec![app.clone()], false);
        let (engine, _dir) = engine_with_backend(Box::new(backend));

        let res = engine.uninstall_app(&app.id, true).unwrap();
        assert_eq!(res.completion_gate, CompletionGateStatus::StillRegistered);

        let active = engine
            .get_active_uninstall_session()
            .expect("session should stay active while awaiting completion gate");
        assert_eq!(active.app_id, app.id);
        assert!(active.quiet);
        assert_eq!(active.phase, UninstallSessionPhase::AwaitingCompletionGate);

        assert!(engine.is_app_installed(&app.id).unwrap());
        assert!(engine.get_active_uninstall_session().is_some());

        // Simulate the detached uninstaller finishing and removing the registry entry.
        state.apps.lock().unwrap().retain(|a| a.id != app.id);

        assert!(!engine.is_app_installed(&app.id).unwrap());
        assert!(engine.get_active_uninstall_session().is_none());
    }

    #[test]
    fn rejects_concurrent_uninstall_during_running_and_awaiting_gate_phases() {
        // Guards single-session concurrency invariant (prevents MSI Error 1618 and overlapping
        // uninstall workflows) across both RunningUninstaller and AwaitingCompletionGate phases.
        let app_a = sample_desktop_app(
            r"HKLM\SOFTWARE\Microsoft\Windows\CurrentVersion\Uninstall\AppA",
            "AppA",
            Some(r#""C:\Program Files\AppA\unins000.exe""#),
            None,
        );
        let app_b = sample_desktop_app(
            r"HKLM\SOFTWARE\Microsoft\Windows\CurrentVersion\Uninstall\AppB",
            "AppB",
            Some(r#""C:\Program Files\AppB\unins000.exe""#),
            None,
        );

        let entered = std::sync::Arc::new(std::sync::Barrier::new(2));
        let release = std::sync::Arc::new(std::sync::Barrier::new(2));
        let backend = StubBackend::with_barriers(
            vec![app_a.clone(), app_b.clone()],
            entered.clone(),
            release.clone(),
        );
        let (engine, _dir) = engine_with_backend(Box::new(backend));
        let engine = std::sync::Arc::new(engine);

        let engine_bg = engine.clone();
        let app_a_id = app_a.id.clone();
        let handle = std::thread::spawn(move || engine_bg.uninstall_app(&app_a_id, false));

        entered.wait();
        let active = engine
            .get_active_uninstall_session()
            .expect("running session must be visible");
        assert_eq!(active.phase, UninstallSessionPhase::RunningUninstaller);

        let err = engine.uninstall_app(&app_b.id, false).unwrap_err();
        assert!(matches!(err, CleanSweepError::SessionConflict(_)));
        assert!(matches!(
            engine.complete_uninstall_session(),
            Err(CleanSweepError::SessionConflict(_))
        ));

        release.wait();
        let res_a = handle.join().unwrap().unwrap();
        assert_eq!(res_a.completion_gate, CompletionGateStatus::ConfirmedRemoved);
        assert!(engine.get_active_uninstall_session().is_none());

        // Now verify conflict while in AwaitingCompletionGate and recovery via manual cancel/complete.
        let (backend2, _state2) = StubBackend::new(vec![app_a.clone(), app_b.clone()], false);
        let (engine2, _dir2) = engine_with_backend(Box::new(backend2));
        let held = engine2.uninstall_app(&app_a.id, false).unwrap();
        assert_eq!(held.completion_gate, CompletionGateStatus::StillRegistered);

        let err2 = engine2.uninstall_app(&app_b.id, false).unwrap_err();
        assert!(matches!(err2, CleanSweepError::SessionConflict(_)));

        engine2.cancel_uninstall_session();
        assert!(engine2.get_active_uninstall_session().is_none());

        let held_b = engine2.uninstall_app(&app_b.id, false).unwrap();
        assert_eq!(held_b.completion_gate, CompletionGateStatus::StillRegistered);
        engine2.complete_uninstall_session().unwrap();
        assert!(engine2.get_active_uninstall_session().is_none());
    }

    #[test]
    fn rejects_missing_uninstall_command_without_locking_session() {
        let broken_app = sample_desktop_app(
            r"HKLM\SOFTWARE\Microsoft\Windows\CurrentVersion\Uninstall\NoCmd",
            "NoCmd",
            None,
            None,
        );
        let (backend, _state) = StubBackend::new(vec![broken_app.clone()], true);
        let (engine, _dir) = engine_with_backend(Box::new(backend));

        let std_err = engine.uninstall_app(&broken_app.id, false).unwrap_err();
        assert!(matches!(std_err, CleanSweepError::InvalidInput(_)));
        assert!(engine.get_active_uninstall_session().is_none());

        let silent_err = engine.uninstall_app(&broken_app.id, true).unwrap_err();
        assert!(matches!(silent_err, CleanSweepError::InvalidInput(_)));
        assert!(engine.get_active_uninstall_session().is_none());
    }
}
