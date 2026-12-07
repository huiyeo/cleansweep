use crate::error::Result;
use crate::models::{
    InstalledApp, LeftoverItem, StartupItem, SystemSnapshot, UninstallResult,
};

#[cfg(windows)]
pub mod windows;

// Simulation backend is available on every platform so automated tests exercise
// engine logic deterministically instead of mutating the host machine.
pub mod mock;

/// Platform abstraction for Windows native operations and cross-platform mock testing.
pub trait SystemBackend: Send + Sync {
    fn platform_name(&self) -> &'static str;

    fn list_installed_apps(&self) -> Result<Vec<InstalledApp>>;

    /// Checks whether the application identified by `app_id` is still registered as installed.
    fn is_app_installed(&self, app_id: &str) -> Result<bool>;

    fn run_uninstaller(&self, app: &InstalledApp, quiet: bool) -> Result<UninstallResult>;

    fn scan_leftovers(&self, app: &InstalledApp) -> Result<Vec<LeftoverItem>>;

    fn delete_fs_entry(&self, path: &str) -> Result<u64>;

    fn delete_registry_key(&self, key_path: &str) -> Result<()>;

    fn list_startup_items(&self) -> Result<Vec<StartupItem>>;

    fn set_startup_enabled(&self, id: &str, enabled: bool) -> Result<StartupItem>;

    fn delete_startup_item(&self, id: &str) -> Result<()>;

    fn open_path(&self, path: &str) -> Result<()>;

    fn open_registry_key(&self, key_path: &str) -> Result<()>;

    fn default_watch_paths(&self) -> Vec<String>;

    fn take_system_snapshot(&self, watch_paths: &[String]) -> Result<SystemSnapshot>;

    fn launch_installer(&self, installer_path: &str) -> Result<()>;
}

pub fn create_default_backend() -> Box<dyn SystemBackend> {
    #[cfg(windows)]
    {
        Box::new(windows::WindowsBackend::new())
    }
    #[cfg(not(windows))]
    {
        Box::new(mock::MockBackend::new())
    }
}
