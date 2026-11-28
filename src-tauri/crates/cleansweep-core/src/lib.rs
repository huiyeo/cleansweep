pub mod error;
pub mod models;
pub mod platform;
pub mod safety;
pub mod scanner;
pub mod tracker;

use crate::error::{CleanSweepError, Result};
use crate::models::{
    ActiveTrackingSession, AppSource, CleanupFailure, CleanupReport, InstalledApp, LeftoverItem,
    LeftoverKind, StartupItem, SystemSnapshot, SystemSummary, TrackedInstallation, UninstallResult,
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

pub struct CleanSweepEngine {
    backend: Box<dyn SystemBackend>,
    tracker_store: TrackerStore,
    active_session: Mutex<Option<PendingSession>>,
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

    pub fn uninstall_app(&self, app_id: &str, quiet: bool) -> Result<UninstallResult> {
        let apps = self.backend.list_installed_apps()?;
        let app = apps
            .into_iter()
            .find(|a| a.id == app_id)
            .ok_or_else(|| CleanSweepError::NotFound(app_id.into()))?;
        self.backend.run_uninstaller(&app, quiet)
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
}
