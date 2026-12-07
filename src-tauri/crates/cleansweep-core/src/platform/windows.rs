#![cfg(windows)]

use crate::error::{CleanSweepError, Result};
use crate::models::{
    AppSource, CompletionGateStatus, InstalledApp, LeftoverItem, LeftoverKind, RiskLevel,
    StartupItem, StartupSource, SystemSnapshot, UninstallResult,
};
use crate::platform::SystemBackend;
use crate::safety::{
    escape_powershell_single_quoted, format_windows_args, format_windows_command_line,
    parse_command_line, validate_safe_fs_delete, validate_safe_registry_delete,
};
use crate::scanner::{build_match_profile, evaluate_candidate};
use chrono::Utc;
use rayon::prelude::*;
use std::collections::{BTreeMap, BTreeSet, HashSet};
use std::env;
use std::fs;
use std::os::windows::process::CommandExt;
use std::path::{Path, PathBuf};
use std::process::Command;
use uuid::Uuid;
use walkdir::WalkDir;
use windows_sys::Win32::Foundation::{
    CloseHandle, GetLastError, ERROR_CANCELLED, ERROR_ELEVATION_REQUIRED, HANDLE,
    INVALID_HANDLE_VALUE,
};
use windows_sys::Win32::System::IO::{
    CreateIoCompletionPort, GetQueuedCompletionStatus, OVERLAPPED,
};
use windows_sys::Win32::System::JobObjects::{
    AssignProcessToJobObject, CreateJobObjectW, JobObjectAssociateCompletionPortInformation,
    SetInformationJobObject, JOBOBJECT_ASSOCIATE_COMPLETION_PORT,
};
use windows_sys::Win32::System::SystemServices::JOB_OBJECT_MSG_ACTIVE_PROCESS_ZERO;
use windows_sys::Win32::System::Threading::{
    CreateProcessW, GetExitCodeProcess, ResumeThread, TerminateProcess, WaitForSingleObject,
    CREATE_NO_WINDOW, CREATE_SUSPENDED, INFINITE, PROCESS_INFORMATION, STARTUPINFOW,
};
use windows_sys::Win32::UI::Shell::{
    ShellExecuteExW, SEE_MASK_NOASYNC, SEE_MASK_NOCLOSEPROCESS, SHELLEXECUTEINFOW,
};
use windows_sys::Win32::UI::WindowsAndMessaging::SW_SHOWNORMAL;
use winreg::enums::*;
use winreg::{RegKey, RegValue};

const UNINSTALL_PATH: &str = r"SOFTWARE\Microsoft\Windows\CurrentVersion\Uninstall";
const UNINSTALL_WOW64_PATH: &str =
    r"SOFTWARE\WOW6432Node\Microsoft\Windows\CurrentVersion\Uninstall";
const RUN_PATH: &str = r"SOFTWARE\Microsoft\Windows\CurrentVersion\Run";
const RUN_ONCE_PATH: &str = r"SOFTWARE\Microsoft\Windows\CurrentVersion\RunOnce";
const RUN_WOW64_PATH: &str = r"SOFTWARE\WOW6432Node\Microsoft\Windows\CurrentVersion\Run";
const STARTUP_APPROVED_RUN: &str =
    r"SOFTWARE\Microsoft\Windows\CurrentVersion\Explorer\StartupApproved\Run";
const STARTUP_APPROVED_RUN32: &str =
    r"SOFTWARE\Microsoft\Windows\CurrentVersion\Explorer\StartupApproved\Run32";

pub struct WindowsBackend;

impl WindowsBackend {
    pub fn new() -> Self {
        Self
    }

    fn read_uninstall_branch(
        &self,
        hive: isize,
        hive_prefix: &str,
        subpath: &str,
        flags: u32,
        source: AppSource,
    ) -> Vec<InstalledApp> {
        let root = RegKey::predef(hive);
        let Ok(uninstall_key) = root.open_subkey_with_flags(subpath, KEY_READ | flags) else {
            return Vec::new();
        };

        let mut apps = Vec::new();
        for subkey_name in uninstall_key.enum_keys().flatten() {
            let Ok(entry) = uninstall_key.open_subkey_with_flags(&subkey_name, KEY_READ | flags)
            else {
                continue;
            };

            let name: String = match entry.get_value::<String, _>("DisplayName") {
                Ok(v) if !v.trim().is_empty() => v,
                _ => continue,
            };

            let version: String = entry.get_value("DisplayVersion").unwrap_or_default();
            let publisher: String = entry
                .get_value("Publisher")
                .unwrap_or_else(|_| "Unknown".into());
            let install_date = entry
                .get_value::<String, _>("InstallDate")
                .ok()
                .map(|d| format_install_date(&d));
            let install_location = entry
                .get_value::<String, _>("InstallLocation")
                .ok()
                .filter(|s| !s.trim().is_empty());
            let uninstall_string = entry
                .get_value::<String, _>("UninstallString")
                .ok()
                .filter(|s| !s.trim().is_empty());
            let quiet_uninstall_string = entry
                .get_value::<String, _>("QuietUninstallString")
                .ok()
                .filter(|s| !s.trim().is_empty());
            let estimated_size_kb = entry.get_value::<u32, _>("EstimatedSize").unwrap_or(0) as u64;
            let system_component = entry.get_value::<u32, _>("SystemComponent").unwrap_or(0) == 1;
            let windows_installer =
                entry.get_value::<u32, _>("WindowsInstaller").unwrap_or(0) == 1;
            let url_info_about = entry
                .get_value::<String, _>("URLInfoAbout")
                .ok()
                .filter(|s| !s.trim().is_empty());

            let full_reg_key = format!(r"{hive_prefix}\{subpath}\{subkey_name}");

            apps.push(InstalledApp {
                id: full_reg_key.clone(),
                name: name.trim().to_string(),
                version: version.trim().to_string(),
                publisher: publisher.trim().to_string(),
                install_date,
                install_location,
                uninstall_string,
                quiet_uninstall_string,
                registry_key: full_reg_key,
                estimated_size_kb,
                source: source.clone(),
                is_system_component: system_component,
                is_windows_installer: windows_installer,
                url_info_about,
                tracked_install_id: None,
            });
        }
        apps
    }

    fn read_uwp_apps(&self) -> Vec<InstalledApp> {
        let output = Command::new("powershell")
            .creation_flags(CREATE_NO_WINDOW)
            .args([
                "-NoProfile",
                "-Command",
                "Get-AppxPackage | Where-Object {$_.IsFramework -eq $false -and $_.NonRemovable -eq $false} | Select-Object Name, PackageFullName, Publisher, Version, InstallLocation | ConvertTo-Json -Compress",
            ])
            .output();

        let Ok(out) = output else {
            return Vec::new();
        };
        if !out.status.success() {
            return Vec::new();
        }

        let stdout = String::from_utf8_lossy(&out.stdout);
        if stdout.trim().is_empty() {
            return Vec::new();
        }

        let parsed: serde_json::Value = match serde_json::from_str(&stdout) {
            Ok(v) => v,
            Err(_) => return Vec::new(),
        };

        let items = match parsed {
            serde_json::Value::Array(arr) => arr,
            obj @ serde_json::Value::Object(_) => vec![obj],
            _ => return Vec::new(),
        };

        items
            .into_iter()
            .filter_map(|item| {
                let name = item.get("Name")?.as_str()?.to_string();
                let full_name = item.get("PackageFullName")?.as_str()?.to_string();
                let version = item
                    .get("Version")
                    .and_then(|v| v.as_str())
                    .unwrap_or("")
                    .to_string();
                let publisher = item
                    .get("Publisher")
                    .and_then(|v| v.as_str())
                    .unwrap_or("Microsoft Store")
                    .to_string();
                let install_location = item
                    .get("InstallLocation")
                    .and_then(|v| v.as_str())
                    .map(String::from);

                Some(InstalledApp {
                    id: format!("uwp::{full_name}"),
                    name,
                    version,
                    publisher,
                    install_date: None,
                    install_location,
                    uninstall_string: Some(format!("Remove-AppxPackage -Package \"{full_name}\"")),
                    quiet_uninstall_string: Some(format!(
                        "Remove-AppxPackage -Package \"{full_name}\""
                    )),
                    registry_key: format!("AppxPackage\\{full_name}"),
                    estimated_size_kb: 0,
                    source: AppSource::WindowsStore,
                    is_system_component: false,
                    is_windows_installer: false,
                    url_info_about: None,
                    tracked_install_id: None,
                })
            })
            .collect()
    }

    fn is_startup_approved(&self, hive: isize, approved_path: &str, name: &str) -> bool {
        let root = RegKey::predef(hive);
        let Ok(key) = root.open_subkey_with_flags(approved_path, KEY_READ) else {
            return true;
        };
        let Ok(val) = key.get_raw_value(name) else {
            return true;
        };
        // Byte 0: 0x02 or 0x06 means enabled; 0x03 or 0x07 means disabled
        val.bytes.first().map(|b| b % 2 == 0).unwrap_or(true)
    }

    fn set_startup_approved(
        &self,
        hive: isize,
        approved_path: &str,
        name: &str,
        enabled: bool,
    ) -> Result<()> {
        let root = RegKey::predef(hive);
        let (key, _) = root
            .create_subkey(approved_path)
            .map_err(|e| CleanSweepError::PlatformError(e.to_string()))?;
        let mut data = [0u8; 12];
        data[0] = if enabled { 0x02 } else { 0x03 };
        let val = RegValue {
            bytes: data.to_vec(),
            vtype: REG_BINARY,
        };
        key.set_raw_value(name, &val)
            .map_err(|e| CleanSweepError::PlatformError(e.to_string()))?;
        Ok(())
    }

    fn read_startup_reg(
        &self,
        hive: isize,
        hive_name: &str,
        subpath: &str,
        approved_path: &str,
        source: StartupSource,
    ) -> Vec<StartupItem> {
        let root = RegKey::predef(hive);
        let Ok(key) = root.open_subkey_with_flags(subpath, KEY_READ) else {
            return Vec::new();
        };

        let mut items = Vec::new();
        for (name, value) in key.enum_values().flatten() {
            let cmd = value.to_string();
            let enabled = self.is_startup_approved(hive, approved_path, &name);
            let location = format!(r"{hive_name}\{subpath}");
            items.push(StartupItem {
                id: format!("reg::{hive_name}::{subpath}::{name}"),
                name,
                command: cmd,
                publisher: String::new(),
                source: source.clone(),
                location,
                enabled,
                impact: "中".into(),
            });
        }
        items
    }

    fn read_startup_folder(&self, dir: PathBuf, source: StartupSource) -> Vec<StartupItem> {
        let Ok(entries) = fs::read_dir(&dir) else {
            return Vec::new();
        };
        let mut items = Vec::new();
        for entry in entries.flatten() {
            let path = entry.path();
            if !path.is_file() {
                continue;
            }
            let file_name = entry.file_name().to_string_lossy().to_string();
            if file_name.eq_ignore_ascii_case("desktop.ini") {
                continue;
            }
            let disabled = file_name.ends_with(".disabled");
            let display_name = file_name.trim_end_matches(".disabled").to_string();
            let full_path = path.to_string_lossy().to_string();
            items.push(StartupItem {
                id: format!("fs::{full_path}"),
                name: display_name,
                command: full_path.clone(),
                publisher: String::new(),
                source: source.clone(),
                location: dir.to_string_lossy().to_string(),
                enabled: !disabled,
                impact: "低".into(),
            });
        }
        items
    }
}

impl SystemBackend for WindowsBackend {
    fn platform_name(&self) -> &'static str {
        "windows-native"
    }

    fn list_installed_apps(&self) -> Result<Vec<InstalledApp>> {
        let mut apps = Vec::new();
        apps.extend(self.read_uninstall_branch(
            HKEY_LOCAL_MACHINE,
            "HKLM",
            UNINSTALL_PATH,
            KEY_WOW64_64KEY,
            AppSource::Registry64,
        ));
        apps.extend(self.read_uninstall_branch(
            HKEY_LOCAL_MACHINE,
            "HKLM",
            UNINSTALL_WOW64_PATH,
            KEY_WOW64_32KEY,
            AppSource::Registry32,
        ));
        apps.extend(self.read_uninstall_branch(
            HKEY_CURRENT_USER,
            "HKCU",
            UNINSTALL_PATH,
            0,
            AppSource::RegistryCurrentUser,
        ));
        apps.extend(self.read_uwp_apps());

        // Deduplicate by registry key
        let mut seen = HashSet::new();
        apps.retain(|a| seen.insert(a.id.clone()));
        apps.sort_by(|a, b| a.name.to_lowercase().cmp(&b.name.to_lowercase()));
        Ok(apps)
    }

    fn is_app_installed(&self, app_id: &str) -> Result<bool> {
        if let Some(pkg_name) = app_id.strip_prefix("uwp::") {
            let escaped = escape_powershell_single_quoted(pkg_name);
            let output = Command::new("powershell")
                .creation_flags(CREATE_NO_WINDOW)
                .args([
                    "-NoProfile",
                    "-Command",
                    &format!(
                        "if (Get-AppxPackage | Where-Object {{ $_.PackageFullName -eq '{escaped}' }}) {{ '1' }} else {{ '0' }}"
                    ),
                ])
                .output()
                .map_err(|e| CleanSweepError::PlatformError(e.to_string()))?;
            if !output.status.success() {
                return Err(CleanSweepError::PlatformError(
                    "查询 Microsoft Store 应用状态失败".into(),
                ));
            }
            return Ok(String::from_utf8_lossy(&output.stdout).trim() == "1");
        }

        Ok(is_uninstall_entry_registered(app_id))
    }

    fn run_uninstaller(&self, app: &InstalledApp, quiet: bool) -> Result<UninstallResult> {
        if app.source == AppSource::WindowsStore {
            let pkg_name = app.id.strip_prefix("uwp::").unwrap_or(&app.name);
            let escaped = escape_powershell_single_quoted(pkg_name);
            let status = Command::new("powershell")
                .creation_flags(CREATE_NO_WINDOW)
                .args([
                    "-NoProfile",
                    "-Command",
                    &format!("Remove-AppxPackage -Package '{escaped}'"),
                ])
                .status()
                .map_err(|e| CleanSweepError::CommandFailed(e.to_string()))?;

            let code = status.code().unwrap_or(-1);
            return Ok(UninstallResult {
                app_id: app.id.clone(),
                app_name: app.name.clone(),
                exit_code: code,
                success: status.success(),
                forced: false,
                completion_gate: CompletionGateStatus::StillRegistered,
                message: if status.success() {
                    "Microsoft Store 应用已卸载".into()
                } else {
                    format!("卸载返回错误码 {code}")
                },
            });
        }

        let cmd_str = if quiet {
            app.quiet_uninstall_string
                .as_deref()
                .or(app.uninstall_string.as_deref())
        } else {
            app.uninstall_string.as_deref()
        }
        .ok_or_else(|| {
            CleanSweepError::InvalidInput("该应用未提供 UninstallString，请尝试强制移除".into())
        })?;

        let (exe, mut args) = parse_command_line(cmd_str)?;

        if quiet
            && exe.to_lowercase().contains("msiexec")
            && !args.iter().any(|a| a.eq_ignore_ascii_case("/qn"))
        {
            args.push("/qn".into());
            args.push("/norestart".into());
        }

        let code = match run_in_job_object(&exe, &args)? {
            DirectLaunchOutcome::Exited(code) => code,
            DirectLaunchOutcome::ElevationRequired => run_elevated_uninstaller(&exe, &args)?,
        };

        Ok(UninstallResult {
            app_id: app.id.clone(),
            app_name: app.name.clone(),
            exit_code: code,
            success: code == 0 || code == 3010,
            forced: false,
            completion_gate: CompletionGateStatus::StillRegistered,
            message: if code == 0 {
                "卸载程序已执行完成，建议继续扫描残留".into()
            } else if code == 3010 {
                "卸载完成（需要重启系统生效）".into()
            } else {
                format!("卸载程序退出码: {code}")
            },
        })
    }

    fn scan_leftovers(&self, app: &InstalledApp) -> Result<Vec<LeftoverItem>> {
        let profile = build_match_profile(app);
        let mut results = Vec::new();
        let mut seen_paths = HashSet::new();

        // 1. Check original install_location directly if it still exists
        if let Some(loc) = &app.install_location {
            let p = Path::new(loc);
            if p.exists() && validate_safe_fs_delete(loc).is_ok() {
                let size = compute_dir_size(p);
                seen_paths.insert(loc.to_lowercase());
                results.push(LeftoverItem {
                    id: Uuid::new_v4().to_string(),
                    path: loc.clone(),
                    kind: LeftoverKind::Directory,
                    size_bytes: size,
                    risk: RiskLevel::Safe,
                    reason: "原软件安装目录仍残留于磁盘".into(),
                    selected_by_default: true,
                });
            }
        }

        // 2. Scan standard Windows application locations
        let scan_roots: Vec<PathBuf> = [
            env::var("ProgramFiles").ok(),
            env::var("ProgramFiles(x86)").ok(),
            env::var("LOCALAPPDATA").ok(),
            env::var("APPDATA").ok(),
            env::var("ProgramData").ok(),
            env::var("APPDATA")
                .ok()
                .map(|a| format!(r"{a}\Microsoft\Windows\Start Menu\Programs")),
        ]
        .into_iter()
        .flatten()
        .map(PathBuf::from)
        .filter(|p| p.exists())
        .collect();

        let fs_hits: Vec<LeftoverItem> = scan_roots
            .par_iter()
            .flat_map(|root| {
                let mut local_hits = Vec::new();
                if let Ok(entries) = fs::read_dir(root) {
                    for entry in entries.flatten() {
                        let name = entry.file_name().to_string_lossy().to_string();
                        if let Some(decision) = evaluate_candidate(&name, &profile) {
                            let full = entry.path().to_string_lossy().to_string();
                            if validate_safe_fs_delete(&full).is_err() {
                                continue;
                            }
                            let is_dir = entry.path().is_dir();
                            let kind = if is_dir {
                                LeftoverKind::Directory
                            } else if full.to_lowercase().ends_with(".lnk") {
                                LeftoverKind::Shortcut
                            } else {
                                LeftoverKind::File
                            };
                            let size_bytes = if is_dir {
                                compute_dir_size(&entry.path())
                            } else {
                                entry.metadata().map(|m| m.len()).unwrap_or(0)
                            };
                            local_hits.push(LeftoverItem {
                                id: Uuid::new_v4().to_string(),
                                path: full,
                                kind,
                                size_bytes,
                                risk: decision.risk,
                                reason: decision.reason,
                                selected_by_default: decision.selected_by_default,
                            });
                        }
                    }
                }
                local_hits
            })
            .collect();

        for hit in fs_hits {
            if seen_paths.insert(hit.path.to_lowercase()) {
                results.push(hit);
            }
        }

        // 3. Scan HKCU\Software & HKLM\Software for matching registry keys
        for (hive, prefix) in [(HKEY_CURRENT_USER, "HKCU"), (HKEY_LOCAL_MACHINE, "HKLM")] {
            let root = RegKey::predef(hive);
            if let Ok(sw) = root.open_subkey_with_flags("SOFTWARE", KEY_READ) {
                for subkey_name in sw.enum_keys().flatten() {
                    if let Some(decision) = evaluate_candidate(&subkey_name, &profile) {
                        let full_key = format!(r"{prefix}\SOFTWARE\{subkey_name}");
                        if validate_safe_registry_delete(&full_key).is_ok()
                            && seen_paths.insert(full_key.to_lowercase())
                        {
                            results.push(LeftoverItem {
                                id: Uuid::new_v4().to_string(),
                                path: full_key,
                                kind: LeftoverKind::RegistryKey,
                                size_bytes: 0,
                                risk: decision.risk,
                                reason: decision.reason,
                                selected_by_default: decision.selected_by_default,
                            });
                        }
                    }
                }
            }
        }

        // 4. Include app's own Uninstall registry entry if still present
        if app.source != AppSource::WindowsStore
            && validate_safe_registry_delete(&app.registry_key).is_ok()
            && reg_key_exists(&app.registry_key)
            && seen_paths.insert(app.registry_key.to_lowercase())
        {
            results.push(LeftoverItem {
                id: Uuid::new_v4().to_string(),
                path: app.registry_key.clone(),
                kind: LeftoverKind::RegistryKey,
                size_bytes: 0,
                risk: RiskLevel::Safe,
                reason: "卸载程序残留的注册表卸载条目".into(),
                selected_by_default: true,
            });
        }

        Ok(results)
    }

    fn delete_fs_entry(&self, path: &str) -> Result<u64> {
        validate_safe_fs_delete(path)?;
        let p = Path::new(path);
        if !p.exists() {
            return Ok(0);
        }
        let freed = if p.is_dir() {
            let size = compute_dir_size(p);
            fs::remove_dir_all(p)?;
            size
        } else {
            let size = p.metadata().map(|m| m.len()).unwrap_or(0);
            fs::remove_file(p)?;
            size
        };
        Ok(freed)
    }

    fn delete_registry_key(&self, key_path: &str) -> Result<()> {
        validate_safe_registry_delete(key_path)?;
        let (hive, subpath) = split_reg_hive(key_path)?;
        let root = RegKey::predef(hive);
        root.delete_subkey_all(subpath)
            .map_err(|e| CleanSweepError::PlatformError(format!("删除注册表键失败: {e}")))?;
        Ok(())
    }

    fn list_startup_items(&self) -> Result<Vec<StartupItem>> {
        let mut items = Vec::new();
        items.extend(self.read_startup_reg(
            HKEY_CURRENT_USER,
            "HKCU",
            RUN_PATH,
            STARTUP_APPROVED_RUN,
            StartupSource::RegistryCurrentUserRun,
        ));
        items.extend(self.read_startup_reg(
            HKEY_LOCAL_MACHINE,
            "HKLM",
            RUN_PATH,
            STARTUP_APPROVED_RUN,
            StartupSource::RegistryLocalMachineRun,
        ));
        items.extend(self.read_startup_reg(
            HKEY_LOCAL_MACHINE,
            "HKLM",
            RUN_WOW64_PATH,
            STARTUP_APPROVED_RUN32,
            StartupSource::RegistryLocalMachineWow64Run,
        ));
        items.extend(self.read_startup_reg(
            HKEY_CURRENT_USER,
            "HKCU",
            RUN_ONCE_PATH,
            STARTUP_APPROVED_RUN,
            StartupSource::RegistryCurrentUserRunOnce,
        ));
        items.extend(self.read_startup_reg(
            HKEY_LOCAL_MACHINE,
            "HKLM",
            RUN_ONCE_PATH,
            STARTUP_APPROVED_RUN,
            StartupSource::RegistryLocalMachineRunOnce,
        ));

        if let Ok(appdata) = env::var("APPDATA") {
            items.extend(self.read_startup_folder(
                PathBuf::from(format!(
                    r"{appdata}\Microsoft\Windows\Start Menu\Programs\Startup"
                )),
                StartupSource::UserStartupFolder,
            ));
        }
        if let Ok(programdata) = env::var("ProgramData") {
            items.extend(self.read_startup_folder(
                PathBuf::from(format!(
                    r"{programdata}\Microsoft\Windows\Start Menu\Programs\StartUp"
                )),
                StartupSource::CommonStartupFolder,
            ));
        }

        items.sort_by(|a, b| a.name.to_lowercase().cmp(&b.name.to_lowercase()));
        Ok(items)
    }

    fn set_startup_enabled(&self, id: &str, enabled: bool) -> Result<StartupItem> {
        if let Some(rest) = id.strip_prefix("reg::") {
            let parts: Vec<&str> = rest.splitn(3, "::").collect();
            if parts.len() != 3 {
                return Err(CleanSweepError::InvalidInput("无效的启动项 ID".into()));
            }
            let hive = match parts[0] {
                "HKCU" => HKEY_CURRENT_USER,
                "HKLM" => HKEY_LOCAL_MACHINE,
                _ => return Err(CleanSweepError::InvalidInput("不支持的注册表根键".into())),
            };
            let approved = if parts[1].contains("WOW6432Node") {
                STARTUP_APPROVED_RUN32
            } else {
                STARTUP_APPROVED_RUN
            };
            self.set_startup_approved(hive, approved, parts[2], enabled)?;
        } else if let Some(path_str) = id.strip_prefix("fs::") {
            let p = Path::new(path_str);
            let target = if enabled {
                PathBuf::from(path_str.trim_end_matches(".disabled"))
            } else if path_str.ends_with(".disabled") {
                p.to_path_buf()
            } else {
                PathBuf::from(format!("{path_str}.disabled"))
            };
            if p != target {
                fs::rename(p, &target)?;
            }
        } else {
            return Err(CleanSweepError::NotFound(id.into()));
        }

        self.list_startup_items()?
            .into_iter()
            .find(|item| {
                item.id == id
                    || item.id.trim_end_matches(".disabled") == id.trim_end_matches(".disabled")
            })
            .ok_or_else(|| CleanSweepError::NotFound(id.into()))
    }

    fn delete_startup_item(&self, id: &str) -> Result<()> {
        if let Some(rest) = id.strip_prefix("reg::") {
            let parts: Vec<&str> = rest.splitn(3, "::").collect();
            if parts.len() != 3 {
                return Err(CleanSweepError::InvalidInput("无效的启动项 ID".into()));
            }
            let hive = match parts[0] {
                "HKCU" => HKEY_CURRENT_USER,
                "HKLM" => HKEY_LOCAL_MACHINE,
                _ => return Err(CleanSweepError::InvalidInput("不支持的注册表根键".into())),
            };
            let root = RegKey::predef(hive);
            let key = root
                .open_subkey_with_flags(parts[1], KEY_SET_VALUE)
                .map_err(|e| CleanSweepError::PlatformError(e.to_string()))?;
            key.delete_value(parts[2])
                .map_err(|e| CleanSweepError::PlatformError(e.to_string()))?;
            Ok(())
        } else if let Some(path_str) = id.strip_prefix("fs::") {
            validate_safe_fs_delete(path_str)?;
            fs::remove_file(path_str)?;
            Ok(())
        } else {
            Err(CleanSweepError::NotFound(id.into()))
        }
    }

    fn open_path(&self, path: &str) -> Result<()> {
        Command::new("explorer")
            .arg(path)
            .spawn()
            .map_err(|e| CleanSweepError::CommandFailed(e.to_string()))?;
        Ok(())
    }

    fn open_registry_key(&self, key_path: &str) -> Result<()> {
        let full = key_path
            .replace("HKLM\\", "HKEY_LOCAL_MACHINE\\")
            .replace("HKCU\\", "HKEY_CURRENT_USER\\");
        let hkcu = RegKey::predef(HKEY_CURRENT_USER);
        if let Ok((key, _)) = hkcu.create_subkey(r"Software\Microsoft\Windows\CurrentVersion\Applets\Regedit") {
            let _ = key.set_value("LastKey", &format!(r"Computer\{full}"));
        }
        Command::new("regedit")
            .spawn()
            .map_err(|e| CleanSweepError::CommandFailed(e.to_string()))?;
        Ok(())
    }

    fn default_watch_paths(&self) -> Vec<String> {
        [
            env::var("ProgramFiles").ok(),
            env::var("ProgramFiles(x86)").ok(),
            env::var("LOCALAPPDATA").ok(),
            env::var("APPDATA").ok(),
            env::var("ProgramData").ok(),
        ]
        .into_iter()
        .flatten()
        .collect()
    }

    fn take_system_snapshot(&self, watch_paths: &[String]) -> Result<SystemSnapshot> {
        let mut fs_entries = BTreeMap::new();
        for root in watch_paths {
            let p = Path::new(root);
            if !p.exists() {
                continue;
            }
            for entry in WalkDir::new(p).max_depth(3).into_iter().flatten() {
                let path_str = entry.path().to_string_lossy().to_string();
                let size = if entry.file_type().is_file() {
                    entry.metadata().map(|m| m.len()).unwrap_or(0)
                } else {
                    0
                };
                fs_entries.insert(path_str, size);
            }
        }

        let mut registry_keys = BTreeSet::new();
        for (hive, prefix) in [(HKEY_CURRENT_USER, "HKCU"), (HKEY_LOCAL_MACHINE, "HKLM")] {
            let root = RegKey::predef(hive);
            if let Ok(sw) = root.open_subkey_with_flags("SOFTWARE", KEY_READ) {
                for name in sw.enum_keys().flatten() {
                    registry_keys.insert(format!(r"{prefix}\SOFTWARE\{name}"));
                }
            }
            if let Ok(un) = root.open_subkey_with_flags(UNINSTALL_PATH, KEY_READ) {
                for name in un.enum_keys().flatten() {
                    registry_keys.insert(format!(r"{prefix}\{UNINSTALL_PATH}\{name}"));
                }
            }
        }

        Ok(SystemSnapshot {
            taken_at: Utc::now(),
            watch_paths: watch_paths.to_vec(),
            fs_entries,
            registry_keys,
        })
    }

    fn launch_installer(&self, installer_path: &str) -> Result<()> {
        let p = Path::new(installer_path);
        if !p.exists() {
            return Err(CleanSweepError::NotFound(format!(
                "找不到安装包: {installer_path}"
            )));
        }
        if installer_path.to_lowercase().ends_with(".msi") {
            Command::new("msiexec")
                .args(["/i", installer_path])
                .spawn()
                .map_err(|e| CleanSweepError::CommandFailed(e.to_string()))?;
        } else {
            Command::new(installer_path)
                .spawn()
                .map_err(|e| CleanSweepError::CommandFailed(e.to_string()))?;
        }
        Ok(())
    }
}

fn format_install_date(raw: &str) -> String {
    let trimmed = raw.trim();
    if trimmed.len() == 8 && trimmed.chars().all(|c| c.is_ascii_digit()) {
        format!("{}-{}-{}", &trimmed[0..4], &trimmed[4..6], &trimmed[6..8])
    } else {
        trimmed.to_string()
    }
}

fn compute_dir_size(path: &Path) -> u64 {
    WalkDir::new(path)
        .into_iter()
        .flatten()
        .filter(|e| e.file_type().is_file())
        .filter_map(|e| e.metadata().ok())
        .map(|m| m.len())
        .sum()
}

fn split_reg_hive(key_path: &str) -> Result<(isize, &str)> {
    if let Some(rest) = key_path
        .strip_prefix("HKLM\\")
        .or_else(|| key_path.strip_prefix("HKEY_LOCAL_MACHINE\\"))
    {
        Ok((HKEY_LOCAL_MACHINE, rest))
    } else if let Some(rest) = key_path
        .strip_prefix("HKCU\\")
        .or_else(|| key_path.strip_prefix("HKEY_CURRENT_USER\\"))
    {
        Ok((HKEY_CURRENT_USER, rest))
    } else {
        Err(CleanSweepError::InvalidInput(format!(
            "不支持的注册表根路径: {key_path}"
        )))
    }
}

fn reg_view_flag(hive: isize, sub: &str) -> u32 {
    if hive != HKEY_LOCAL_MACHINE {
        return 0;
    }
    if sub.to_ascii_lowercase().starts_with("software\\wow6432node\\") {
        KEY_WOW64_32KEY
    } else {
        KEY_WOW64_64KEY
    }
}

fn reg_key_exists(key_path: &str) -> bool {
    let Ok((hive, sub)) = split_reg_hive(key_path) else {
        return false;
    };
    RegKey::predef(hive)
        .open_subkey_with_flags(sub, KEY_READ | reg_view_flag(hive, sub))
        .is_ok()
}

fn is_uninstall_entry_registered(key_path: &str) -> bool {
    let Ok((hive, sub)) = split_reg_hive(key_path) else {
        return false;
    };
    let Ok(entry) = RegKey::predef(hive)
        .open_subkey_with_flags(sub, KEY_READ | reg_view_flag(hive, sub))
    else {
        return false;
    };
    entry
        .get_value::<String, _>("DisplayName")
        .is_ok_and(|name| !name.trim().is_empty())
}

struct OwnedHandle(HANDLE);

impl OwnedHandle {
    fn new(handle: HANDLE) -> Option<Self> {
        if handle.is_null() || handle == INVALID_HANDLE_VALUE {
            None
        } else {
            Some(Self(handle))
        }
    }

    fn as_raw(&self) -> HANDLE {
        self.0
    }
}

impl Drop for OwnedHandle {
    fn drop(&mut self) {
        unsafe {
            CloseHandle(self.0);
        }
    }
}

enum DirectLaunchOutcome {
    Exited(i32),
    ElevationRequired,
}

fn to_wide_null(s: &str) -> Vec<u16> {
    s.encode_utf16().chain(std::iter::once(0)).collect()
}

fn last_os_error() -> std::io::Error {
    let code = unsafe { GetLastError() };
    std::io::Error::from_raw_os_error(code as i32)
}

fn run_in_job_object(exe: &str, args: &[String]) -> Result<DirectLaunchOutcome> {
    let job = OwnedHandle::new(unsafe { CreateJobObjectW(std::ptr::null(), std::ptr::null()) })
        .ok_or_else(|| {
            CleanSweepError::PlatformError(format!(
                "创建 Windows Job Object 失败: {}",
                last_os_error()
            ))
        })?;

    // Win32 Job Objects do not become signaled on process exit; associating an IOCP is required
    // to receive JOB_OBJECT_MSG_ACTIVE_PROCESS_ZERO when the entire process tree terminates.
    let iocp = OwnedHandle::new(unsafe {
        CreateIoCompletionPort(INVALID_HANDLE_VALUE, std::ptr::null_mut(), 0, 1)
    })
    .ok_or_else(|| {
        CleanSweepError::PlatformError(format!(
            "创建 I/O Completion Port 失败: {}",
            last_os_error()
        ))
    })?;

    let assoc = JOBOBJECT_ASSOCIATE_COMPLETION_PORT {
        CompletionKey: job.as_raw(),
        CompletionPort: iocp.as_raw(),
    };
    let associated = unsafe {
        SetInformationJobObject(
            job.as_raw(),
            JobObjectAssociateCompletionPortInformation,
            (&assoc as *const JOBOBJECT_ASSOCIATE_COMPLETION_PORT).cast(),
            std::mem::size_of::<JOBOBJECT_ASSOCIATE_COMPLETION_PORT>() as u32,
        ) != 0
    };

    let mut cmd_line = to_wide_null(&format_windows_command_line(exe, args));
    let mut si: STARTUPINFOW = unsafe { std::mem::zeroed() };
    si.cb = std::mem::size_of::<STARTUPINFOW>() as u32;
    let mut pi: PROCESS_INFORMATION = unsafe { std::mem::zeroed() };

    let created = unsafe {
        CreateProcessW(
            std::ptr::null(),
            cmd_line.as_mut_ptr(),
            std::ptr::null(),
            std::ptr::null(),
            0,
            CREATE_SUSPENDED,
            std::ptr::null(),
            std::ptr::null(),
            &si,
            &mut pi,
        )
    };
    if created == 0 {
        let err = unsafe { GetLastError() };
        if err == ERROR_ELEVATION_REQUIRED {
            return Ok(DirectLaunchOutcome::ElevationRequired);
        }
        return Err(CleanSweepError::CommandFailed(format!(
            "启动卸载程序失败 ({exe}): {}",
            std::io::Error::from_raw_os_error(err as i32)
        )));
    }

    let process_handle = OwnedHandle::new(pi.hProcess).ok_or_else(|| {
        CleanSweepError::PlatformError("CreateProcessW 未返回有效的进程句柄".into())
    })?;
    let thread_handle = OwnedHandle::new(pi.hThread).ok_or_else(|| {
        CleanSweepError::PlatformError("CreateProcessW 未返回有效的线程句柄".into())
    })?;

    let assigned_to_job = associated
        && unsafe { AssignProcessToJobObject(job.as_raw(), process_handle.as_raw()) != 0 };

    if unsafe { ResumeThread(thread_handle.as_raw()) } == u32::MAX {
        let err = last_os_error();
        unsafe {
            TerminateProcess(process_handle.as_raw(), 1);
        }
        return Err(CleanSweepError::CommandFailed(format!(
            "恢复卸载程序主线程失败 ({exe}): {err}"
        )));
    }
    drop(thread_handle);

    if assigned_to_job {
        let mut msg_id: u32 = 0;
        let mut completion_key: usize = 0;
        let mut overlapped: *mut OVERLAPPED = std::ptr::null_mut();
        while unsafe {
            GetQueuedCompletionStatus(
                iocp.as_raw(),
                &mut msg_id,
                &mut completion_key,
                &mut overlapped,
                INFINITE,
            ) != 0
        } {
            if completion_key == job.as_raw() as usize
                && msg_id == JOB_OBJECT_MSG_ACTIVE_PROCESS_ZERO
            {
                break;
            }
        }
    }

    let code = wait_for_process_exit_code(&process_handle, -1);
    Ok(DirectLaunchOutcome::Exited(code))
}

fn wait_for_process_exit_code(process_handle: &OwnedHandle, fallback_code: i32) -> i32 {
    unsafe {
        WaitForSingleObject(process_handle.as_raw(), INFINITE);
    }
    let mut exit_code: u32 = 0;
    if unsafe { GetExitCodeProcess(process_handle.as_raw(), &mut exit_code) != 0 } {
        exit_code as i32
    } else {
        fallback_code
    }
}

fn run_elevated_uninstaller(exe: &str, args: &[String]) -> Result<i32> {
    let verb = to_wide_null("runas");
    let file = to_wide_null(exe);
    let formatted_args = format_windows_args(args);
    let params = (!formatted_args.is_empty()).then(|| to_wide_null(&formatted_args));

    let mut sei: SHELLEXECUTEINFOW = unsafe { std::mem::zeroed() };
    sei.cbSize = std::mem::size_of::<SHELLEXECUTEINFOW>() as u32;
    sei.fMask = SEE_MASK_NOCLOSEPROCESS | SEE_MASK_NOASYNC;
    sei.lpVerb = verb.as_ptr();
    sei.lpFile = file.as_ptr();
    sei.lpParameters = params.as_ref().map_or(std::ptr::null(), |p| p.as_ptr());
    sei.nShow = SW_SHOWNORMAL;

    if unsafe { ShellExecuteExW(&mut sei) } == 0 {
        let err = unsafe { GetLastError() };
        if err == ERROR_CANCELLED {
            return Err(CleanSweepError::CommandFailed(
                "用户取消了管理员权限提权请求 (UAC)".into(),
            ));
        }
        return Err(CleanSweepError::CommandFailed(format!(
            "提权启动卸载程序失败 ({exe}): {}",
            std::io::Error::from_raw_os_error(err as i32)
        )));
    }

    let Some(process_handle) = OwnedHandle::new(sei.hProcess) else {
        return Ok(0);
    };

    Ok(wait_for_process_exit_code(&process_handle, 0))
}
