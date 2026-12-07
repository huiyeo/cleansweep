use chrono::{DateTime, Utc};
use serde::{Deserialize, Serialize};
use std::collections::{BTreeMap, BTreeSet};

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum AppSource {
    Registry64,
    Registry32,
    RegistryCurrentUser,
    WindowsStore,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct InstalledApp {
    pub id: String,
    pub name: String,
    pub version: String,
    pub publisher: String,
    pub install_date: Option<String>,
    pub install_location: Option<String>,
    pub uninstall_string: Option<String>,
    pub quiet_uninstall_string: Option<String>,
    pub registry_key: String,
    pub estimated_size_kb: u64,
    pub source: AppSource,
    pub is_system_component: bool,
    pub is_windows_installer: bool,
    pub url_info_about: Option<String>,
    pub tracked_install_id: Option<String>,
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum CompletionGateStatus {
    ConfirmedRemoved,
    StillRegistered,
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum UninstallSessionPhase {
    RunningUninstaller,
    AwaitingCompletionGate,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct ActiveUninstallSession {
    pub session_id: String,
    pub app_id: String,
    pub app_name: String,
    pub quiet: bool,
    pub phase: UninstallSessionPhase,
    pub started_at: DateTime<Utc>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct UninstallResult {
    pub app_id: String,
    pub app_name: String,
    pub exit_code: i32,
    pub success: bool,
    pub forced: bool,
    pub completion_gate: CompletionGateStatus,
    pub message: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum LeftoverKind {
    Directory,
    File,
    RegistryKey,
    Shortcut,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum RiskLevel {
    Safe,
    Moderate,
    Review,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LeftoverItem {
    pub id: String,
    pub path: String,
    pub kind: LeftoverKind,
    pub size_bytes: u64,
    pub risk: RiskLevel,
    pub reason: String,
    pub selected_by_default: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CleanupFailure {
    pub path: String,
    pub error: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CleanupReport {
    pub removed_count: usize,
    pub freed_bytes: u64,
    pub failures: Vec<CleanupFailure>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum StartupSource {
    RegistryCurrentUserRun,
    RegistryLocalMachineRun,
    RegistryLocalMachineWow64Run,
    RegistryCurrentUserRunOnce,
    RegistryLocalMachineRunOnce,
    UserStartupFolder,
    CommonStartupFolder,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct StartupItem {
    pub id: String,
    pub name: String,
    pub command: String,
    pub publisher: String,
    pub source: StartupSource,
    pub location: String,
    pub enabled: bool,
    pub impact: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct SystemSnapshot {
    pub taken_at: DateTime<Utc>,
    pub watch_paths: Vec<String>,
    /// File/dir path -> size in bytes (0 for directories)
    pub fs_entries: BTreeMap<String, u64>,
    /// Registry subkey paths under HKCU/HKLM Software & Uninstall
    pub registry_keys: BTreeSet<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ActiveTrackingSession {
    pub session_id: String,
    pub app_name: String,
    pub installer_path: String,
    pub started_at: DateTime<Utc>,
    pub watch_paths: Vec<String>,
    pub baseline_fs_count: usize,
    pub baseline_reg_count: usize,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TrackedInstallation {
    pub id: String,
    pub app_name: String,
    pub installer_path: String,
    pub tracked_at: DateTime<Utc>,
    pub created_directories: Vec<String>,
    pub created_files: Vec<String>,
    pub created_registry_keys: Vec<String>,
    pub total_size_bytes: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SystemSummary {
    pub total_apps: usize,
    pub system_components: usize,
    pub store_apps: usize,
    pub total_size_kb: u64,
    pub startup_enabled: usize,
    pub startup_total: usize,
    pub tracked_installs: usize,
    pub platform_mode: String,
}
