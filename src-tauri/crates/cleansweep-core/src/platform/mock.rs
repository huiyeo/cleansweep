use crate::error::{CleanSweepError, Result};
use crate::models::{
    AppSource, CompletionGateStatus, InstalledApp, LeftoverItem, LeftoverKind, RiskLevel,
    StartupItem, StartupSource, SystemSnapshot, UninstallResult,
};
use crate::platform::SystemBackend;
use crate::safety::{validate_safe_fs_delete, validate_safe_registry_delete};
use chrono::Utc;
use std::collections::{BTreeMap, BTreeSet};
use std::sync::Mutex;
use uuid::Uuid;

/// Realistic Windows environment simulator for development and deterministic automated tests.
pub struct MockBackend {
    apps: Mutex<Vec<InstalledApp>>,
    startup: Mutex<Vec<StartupItem>>,
    snapshot_counter: Mutex<u32>,
}

impl MockBackend {
    pub fn new() -> Self {
        Self {
            apps: Mutex::new(seed_apps()),
            startup: Mutex::new(seed_startup_items()),
            snapshot_counter: Mutex::new(0),
        }
    }
}

impl Default for MockBackend {
    fn default() -> Self {
        Self::new()
    }
}

impl SystemBackend for MockBackend {
    fn platform_name(&self) -> &'static str {
        "simulation-mode"
    }

    fn list_installed_apps(&self) -> Result<Vec<InstalledApp>> {
        let guard = self.apps.lock().unwrap();
        Ok(guard.clone())
    }

    fn is_app_installed(&self, app_id: &str) -> Result<bool> {
        let guard = self.apps.lock().unwrap();
        Ok(guard.iter().any(|a| a.id == app_id))
    }

    fn run_uninstaller(&self, app: &InstalledApp, quiet: bool) -> Result<UninstallResult> {
        let mut guard = self.apps.lock().unwrap();
        guard.retain(|a| a.id != app.id);
        Ok(UninstallResult {
            app_id: app.id.clone(),
            app_name: app.name.clone(),
            exit_code: 0,
            success: true,
            forced: false,
            completion_gate: CompletionGateStatus::ConfirmedRemoved,
            message: if quiet {
                format!("已静默卸载 {}（仿真模式），可继续清理残留项", app.name)
            } else {
                format!("已完成 {} 卸载向导（仿真模式），可继续清理残留项", app.name)
            },
        })
    }

    fn scan_leftovers(&self, app: &InstalledApp) -> Result<Vec<LeftoverItem>> {
        let clean_name = app
            .name
            .split_whitespace()
            .take(2)
            .collect::<Vec<_>>()
            .join(" ");
        let folder = clean_name.replace(' ', "");

        let mut items = vec![
            LeftoverItem {
                id: Uuid::new_v4().to_string(),
                path: app
                    .install_location
                    .clone()
                    .unwrap_or_else(|| format!(r"C:\Program Files\{clean_name}")),
                kind: LeftoverKind::Directory,
                size_bytes: 18_432_000,
                risk: RiskLevel::Safe,
                reason: "原软件安装目录仍残留未删除的缓存与插件文件".into(),
                selected_by_default: true,
            },
            LeftoverItem {
                id: Uuid::new_v4().to_string(),
                path: format!(r"C:\Users\Administrator\AppData\Roaming\{folder}"),
                kind: LeftoverKind::Directory,
                size_bytes: 6_291_456,
                risk: RiskLevel::Safe,
                reason: "与应用名称完全匹配的用户配置残留目录".into(),
                selected_by_default: true,
            },
            LeftoverItem {
                id: Uuid::new_v4().to_string(),
                path: format!(r"C:\Users\Administrator\AppData\Local\{folder}\Cache"),
                kind: LeftoverKind::Directory,
                size_bytes: 42_991_616,
                risk: RiskLevel::Moderate,
                reason: "本地缓存与日志文件目录".into(),
                selected_by_default: true,
            },
            LeftoverItem {
                id: Uuid::new_v4().to_string(),
                path: format!(r"HKCU\SOFTWARE\{folder}"),
                kind: LeftoverKind::RegistryKey,
                size_bytes: 0,
                risk: RiskLevel::Safe,
                reason: "当前用户注册表配置残留项".into(),
                selected_by_default: true,
            },
            LeftoverItem {
                id: Uuid::new_v4().to_string(),
                path: format!(
                    r"C:\Users\Administrator\AppData\Roaming\Microsoft\Windows\Start Menu\Programs\{clean_name}.lnk"
                ),
                kind: LeftoverKind::Shortcut,
                size_bytes: 2_048,
                risk: RiskLevel::Safe,
                reason: "失效的开始菜单快捷方式".into(),
                selected_by_default: true,
            },
        ];

        if !app.publisher.is_empty() && !app.publisher.to_lowercase().contains("microsoft") {
            items.push(LeftoverItem {
                id: Uuid::new_v4().to_string(),
                path: format!(r"HKLM\SOFTWARE\{}", app.publisher),
                kind: LeftoverKind::RegistryKey,
                size_bytes: 0,
                risk: RiskLevel::Review,
                reason: format!("发行商 \"{}\" 共享注册表项，请确认无其他同厂商软件", app.publisher),
                selected_by_default: false,
            });
        }

        Ok(items)
    }

    fn delete_fs_entry(&self, path: &str) -> Result<u64> {
        validate_safe_fs_delete(path)?;
        Ok(12_582_912)
    }

    fn delete_registry_key(&self, key_path: &str) -> Result<()> {
        validate_safe_registry_delete(key_path)?;
        Ok(())
    }

    fn list_startup_items(&self) -> Result<Vec<StartupItem>> {
        Ok(self.startup.lock().unwrap().clone())
    }

    fn set_startup_enabled(&self, id: &str, enabled: bool) -> Result<StartupItem> {
        let mut guard = self.startup.lock().unwrap();
        let item = guard
            .iter_mut()
            .find(|s| s.id == id)
            .ok_or_else(|| CleanSweepError::NotFound(id.into()))?;
        item.enabled = enabled;
        Ok(item.clone())
    }

    fn delete_startup_item(&self, id: &str) -> Result<()> {
        let mut guard = self.startup.lock().unwrap();
        let before = guard.len();
        guard.retain(|s| s.id != id);
        if guard.len() == before {
            return Err(CleanSweepError::NotFound(id.into()));
        }
        Ok(())
    }

    fn open_path(&self, _path: &str) -> Result<()> {
        Ok(())
    }

    fn open_registry_key(&self, _key_path: &str) -> Result<()> {
        Ok(())
    }

    fn default_watch_paths(&self) -> Vec<String> {
        vec![
            r"C:\Program Files".into(),
            r"C:\Program Files (x86)".into(),
            r"C:\Users\Administrator\AppData\Local".into(),
            r"C:\Users\Administrator\AppData\Roaming".into(),
            r"C:\ProgramData".into(),
        ]
    }

    fn take_system_snapshot(&self, watch_paths: &[String]) -> Result<SystemSnapshot> {
        let mut counter = self.snapshot_counter.lock().unwrap();
        *counter += 1;

        let mut fs_entries = BTreeMap::new();
        fs_entries.insert(r"C:\Program Files\7-Zip".into(), 0);
        fs_entries.insert(r"C:\Program Files\7-Zip\7zFM.exe".into(), 1_420_000);

        let mut registry_keys = BTreeSet::new();
        registry_keys.insert(r"HKLM\SOFTWARE\7-Zip".into());

        // On even snapshots (post-install), inject simulated newly installed files & registry keys
        if (*counter).is_multiple_of(2) {
            fs_entries.insert(r"C:\Program Files\TrackedDemoApp".into(), 0);
            fs_entries.insert(r"C:\Program Files\TrackedDemoApp\demo.exe".into(), 24_576_000);
            fs_entries.insert(r"C:\Program Files\TrackedDemoApp\core.dll".into(), 8_192_000);
            fs_entries.insert(
                r"C:\Users\Administrator\AppData\Roaming\TrackedDemoApp\settings.json".into(),
                4_096,
            );
            registry_keys.insert(r"HKCU\SOFTWARE\TrackedDemoApp".into());
            registry_keys.insert(
                r"HKLM\SOFTWARE\Microsoft\Windows\CurrentVersion\Uninstall\TrackedDemoApp".into(),
            );
        }

        Ok(SystemSnapshot {
            taken_at: Utc::now(),
            watch_paths: watch_paths.to_vec(),
            fs_entries,
            registry_keys,
        })
    }

    fn launch_installer(&self, _installer_path: &str) -> Result<()> {
        Ok(())
    }
}

fn seed_apps() -> Vec<InstalledApp> {
    vec![
        InstalledApp {
            id: r"HKLM\SOFTWARE\Microsoft\Windows\CurrentVersion\Uninstall\7-Zip".into(),
            name: "7-Zip 24.09 (x64)".into(),
            version: "24.09".into(),
            publisher: "Igor Pavlov".into(),
            install_date: Some("2026-09-12".into()),
            install_location: Some(r"C:\Program Files\7-Zip".into()),
            uninstall_string: Some(r#""C:\Program Files\7-Zip\Uninstall.exe""#.into()),
            quiet_uninstall_string: Some(r#""C:\Program Files\7-Zip\Uninstall.exe" /S"#.into()),
            registry_key: r"HKLM\SOFTWARE\Microsoft\Windows\CurrentVersion\Uninstall\7-Zip".into(),
            estimated_size_kb: 5_840,
            source: AppSource::Registry64,
            is_system_component: false,
            is_windows_installer: false,
            url_info_about: Some("https://www.7-zip.org/".into()),
            tracked_install_id: None,
        },
        InstalledApp {
            id: r"HKCU\SOFTWARE\Microsoft\Windows\CurrentVersion\Uninstall\VSCode".into(),
            name: "Microsoft Visual Studio Code (User)".into(),
            version: "1.96.2".into(),
            publisher: "Microsoft Corporation".into(),
            install_date: Some("2026-10-21".into()),
            install_location: Some(r"C:\Users\Administrator\AppData\Local\Programs\Microsoft VS Code".into()),
            uninstall_string: Some(r#""C:\Users\Administrator\AppData\Local\Programs\Microsoft VS Code\unins000.exe""#.into()),
            quiet_uninstall_string: Some(r#""C:\Users\Administrator\AppData\Local\Programs\Microsoft VS Code\unins000.exe" /VERYSILENT"#.into()),
            registry_key: r"HKCU\SOFTWARE\Microsoft\Windows\CurrentVersion\Uninstall\VSCode".into(),
            estimated_size_kb: 412_600,
            source: AppSource::RegistryCurrentUser,
            is_system_component: false,
            is_windows_installer: false,
            url_info_about: Some("https://code.visualstudio.com/".into()),
            tracked_install_id: None,
        },
        InstalledApp {
            id: r"HKLM\SOFTWARE\Microsoft\Windows\CurrentVersion\Uninstall\Google Chrome".into(),
            name: "Google Chrome".into(),
            version: "131.0.6778.86".into(),
            publisher: "Google LLC".into(),
            install_date: Some("2026-11-04".into()),
            install_location: Some(r"C:\Program Files\Google\Chrome\Application".into()),
            uninstall_string: Some(r#""C:\Program Files\Google\Chrome\Application\131.0.6778.86\Installer\setup.exe" --uninstall --system-level"#.into()),
            quiet_uninstall_string: Some(r#""C:\Program Files\Google\Chrome\Application\131.0.6778.86\Installer\setup.exe" --uninstall --system-level --force-uninstall"#.into()),
            registry_key: r"HKLM\SOFTWARE\Microsoft\Windows\CurrentVersion\Uninstall\Google Chrome".into(),
            estimated_size_kb: 685_200,
            source: AppSource::Registry64,
            is_system_component: false,
            is_windows_installer: false,
            url_info_about: Some("https://www.google.com/chrome/".into()),
            tracked_install_id: None,
        },
        InstalledApp {
            id: r"HKLM\SOFTWARE\WOW6432Node\Microsoft\Windows\CurrentVersion\Uninstall\Steam".into(),
            name: "Steam".into(),
            version: "2.10.91.91".into(),
            publisher: "Valve Corporation".into(),
            install_date: Some("2026-08-19".into()),
            install_location: Some(r"C:\Program Files (x86)\Steam".into()),
            uninstall_string: Some(r#""C:\Program Files (x86)\Steam\uninstall.exe""#.into()),
            quiet_uninstall_string: None,
            registry_key: r"HKLM\SOFTWARE\WOW6432Node\Microsoft\Windows\CurrentVersion\Uninstall\Steam".into(),
            estimated_size_kb: 1_240_000,
            source: AppSource::Registry32,
            is_system_component: false,
            is_windows_installer: false,
            url_info_about: Some("https://store.steampowered.com/".into()),
            tracked_install_id: None,
        },
        InstalledApp {
            id: r"HKLM\SOFTWARE\Microsoft\Windows\CurrentVersion\Uninstall\{8F2C4E10-7A3B-4B9E-9A1F-4B1C2D3E4F5A}".into(),
            name: "Node.js".into(),
            version: "22.11.0".into(),
            publisher: "Node.js Foundation".into(),
            install_date: Some("2026-10-05".into()),
            install_location: Some(r"C:\Program Files\nodejs".into()),
            uninstall_string: Some("MsiExec.exe /X{8F2C4E10-7A3B-4B9E-9A1F-4B1C2D3E4F5A}".into()),
            quiet_uninstall_string: Some("MsiExec.exe /X{8F2C4E10-7A3B-4B9E-9A1F-4B1C2D3E4F5A} /qn".into()),
            registry_key: r"HKLM\SOFTWARE\Microsoft\Windows\CurrentVersion\Uninstall\{8F2C4E10-7A3B-4B9E-9A1F-4B1C2D3E4F5A}".into(),
            estimated_size_kb: 94_500,
            source: AppSource::Registry64,
            is_system_component: false,
            is_windows_installer: true,
            url_info_about: Some("https://nodejs.org/".into()),
            tracked_install_id: None,
        },
        InstalledApp {
            id: r"HKLM\SOFTWARE\Microsoft\Windows\CurrentVersion\Uninstall\VCRedist2022".into(),
            name: "Microsoft Visual C++ 2015-2022 Redistributable (x64)".into(),
            version: "14.40.33810".into(),
            publisher: "Microsoft Corporation".into(),
            install_date: Some("2026-07-01".into()),
            install_location: None,
            uninstall_string: Some(r#""C:\ProgramData\Package Cache\vc_redist.x64.exe" /uninstall"#.into()),
            quiet_uninstall_string: Some(r#""C:\ProgramData\Package Cache\vc_redist.x64.exe" /uninstall /quiet"#.into()),
            registry_key: r"HKLM\SOFTWARE\Microsoft\Windows\CurrentVersion\Uninstall\VCRedist2022".into(),
            estimated_size_kb: 24_800,
            source: AppSource::Registry64,
            is_system_component: true,
            is_windows_installer: false,
            url_info_about: None,
            tracked_install_id: None,
        },
        InstalledApp {
            id: "uwp::Microsoft.WindowsTerminal_1.21.2911.0_x64__8wekyb3d8bbwe".into(),
            name: "Windows Terminal".into(),
            version: "1.21.2911.0".into(),
            publisher: "Microsoft Corporation".into(),
            install_date: Some("2026-11-18".into()),
            install_location: Some(r"C:\Program Files\WindowsApps\Microsoft.WindowsTerminal".into()),
            uninstall_string: Some("Remove-AppxPackage -Package Microsoft.WindowsTerminal".into()),
            quiet_uninstall_string: Some("Remove-AppxPackage -Package Microsoft.WindowsTerminal".into()),
            registry_key: "AppxPackage\\Microsoft.WindowsTerminal".into(),
            estimated_size_kb: 48_200,
            source: AppSource::WindowsStore,
            is_system_component: false,
            is_windows_installer: false,
            url_info_about: None,
            tracked_install_id: None,
        },
    ]
}

fn seed_startup_items() -> Vec<StartupItem> {
    vec![
        StartupItem {
            id: "reg::HKCU::Run::Discord".into(),
            name: "Discord".into(),
            command: r#""C:\Users\Administrator\AppData\Local\Discord\Update.exe" --processStart Discord.exe"#.into(),
            publisher: "Discord Inc.".into(),
            source: StartupSource::RegistryCurrentUserRun,
            location: r"HKCU\SOFTWARE\Microsoft\Windows\CurrentVersion\Run".into(),
            enabled: true,
            impact: "高".into(),
        },
        StartupItem {
            id: "reg::HKCU::Run::Steam".into(),
            name: "Steam Client Bootstrapper".into(),
            command: r#""C:\Program Files (x86)\Steam\steam.exe" -silent"#.into(),
            publisher: "Valve Corporation".into(),
            source: StartupSource::RegistryCurrentUserRun,
            location: r"HKCU\SOFTWARE\Microsoft\Windows\CurrentVersion\Run".into(),
            enabled: false,
            impact: "高".into(),
        },
        StartupItem {
            id: "reg::HKLM::Run::SecurityHealth".into(),
            name: "Windows Security Notification".into(),
            command: r"%windir%\system32\SecurityHealthSystray.exe".into(),
            publisher: "Microsoft Corporation".into(),
            source: StartupSource::RegistryLocalMachineRun,
            location: r"HKLM\SOFTWARE\Microsoft\Windows\CurrentVersion\Run".into(),
            enabled: true,
            impact: "低".into(),
        },
        StartupItem {
            id: "fs::C:\\Users\\Administrator\\AppData\\Roaming\\Microsoft\\Windows\\Start Menu\\Programs\\Startup\\Everything.lnk".into(),
            name: "Everything Search".into(),
            command: r"C:\Program Files\Everything\Everything.exe -startup".into(),
            publisher: "voidtools".into(),
            source: StartupSource::UserStartupFolder,
            location: r"C:\Users\Administrator\AppData\Roaming\Microsoft\Windows\Start Menu\Programs\Startup".into(),
            enabled: true,
            impact: "低".into(),
        },
    ]
}
