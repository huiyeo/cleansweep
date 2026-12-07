use cleansweep_core::models::{
    ActiveTrackingSession, ActiveUninstallSession, CleanupReport, InstalledApp, LeftoverItem,
    StartupItem, SystemSummary, TrackedInstallation, UninstallResult,
};
use cleansweep_core::CleanSweepEngine;
use std::sync::Arc;
use tauri::State;

pub struct AppState {
    pub engine: Arc<CleanSweepEngine>,
}

fn map_err(err: cleansweep_core::error::CleanSweepError) -> String {
    err.to_string()
}

#[tauri::command]
fn get_summary(state: State<'_, AppState>) -> Result<SystemSummary, String> {
    state.engine.get_summary().map_err(map_err)
}

#[tauri::command]
fn list_installed_apps(state: State<'_, AppState>) -> Result<Vec<InstalledApp>, String> {
    state.engine.list_installed_apps().map_err(map_err)
}

#[tauri::command]
async fn uninstall_app(
    state: State<'_, AppState>,
    app_id: String,
    quiet: bool,
) -> Result<UninstallResult, String> {
    let engine = state.engine.clone();
    tokio::task::spawn_blocking(move || engine.uninstall_app(&app_id, quiet))
        .await
        .map_err(|e| e.to_string())?
        .map_err(map_err)
}

#[tauri::command]
async fn check_app_installed(
    state: State<'_, AppState>,
    app_id: String,
) -> Result<bool, String> {
    let engine = state.engine.clone();
    tokio::task::spawn_blocking(move || engine.is_app_installed(&app_id))
        .await
        .map_err(|e| e.to_string())?
        .map_err(map_err)
}

#[tauri::command]
fn get_active_uninstall_session(state: State<'_, AppState>) -> Option<ActiveUninstallSession> {
    state.engine.get_active_uninstall_session()
}

#[tauri::command]
fn complete_uninstall_session(state: State<'_, AppState>) -> Result<(), String> {
    state.engine.complete_uninstall_session().map_err(map_err)
}

#[tauri::command]
fn cancel_uninstall_session(state: State<'_, AppState>) {
    state.engine.cancel_uninstall_session()
}

#[tauri::command]
async fn force_remove_app(
    state: State<'_, AppState>,
    app_id: String,
) -> Result<(UninstallResult, Vec<LeftoverItem>), String> {
    let engine = state.engine.clone();
    tokio::task::spawn_blocking(move || engine.force_remove_app(&app_id))
        .await
        .map_err(|e| e.to_string())?
        .map_err(map_err)
}

#[tauri::command]
async fn scan_leftovers(
    state: State<'_, AppState>,
    app: InstalledApp,
) -> Result<Vec<LeftoverItem>, String> {
    let engine = state.engine.clone();
    tokio::task::spawn_blocking(move || engine.scan_leftovers(&app))
        .await
        .map_err(|e| e.to_string())?
        .map_err(map_err)
}

#[tauri::command]
async fn clean_leftovers(
    state: State<'_, AppState>,
    items: Vec<LeftoverItem>,
) -> Result<CleanupReport, String> {
    let engine = state.engine.clone();
    tokio::task::spawn_blocking(move || engine.clean_leftovers(&items))
        .await
        .map_err(|e| e.to_string())
}

#[tauri::command]
fn list_startup_items(state: State<'_, AppState>) -> Result<Vec<StartupItem>, String> {
    state.engine.list_startup_items().map_err(map_err)
}

#[tauri::command]
fn set_startup_enabled(
    state: State<'_, AppState>,
    id: String,
    enabled: bool,
) -> Result<StartupItem, String> {
    state.engine.set_startup_enabled(&id, enabled).map_err(map_err)
}

#[tauri::command]
fn delete_startup_item(state: State<'_, AppState>, id: String) -> Result<(), String> {
    state.engine.delete_startup_item(&id).map_err(map_err)
}

#[tauri::command]
fn open_path(state: State<'_, AppState>, path: String) -> Result<(), String> {
    state.engine.open_path(&path).map_err(map_err)
}

#[tauri::command]
fn open_registry_key(state: State<'_, AppState>, key_path: String) -> Result<(), String> {
    state.engine.open_registry_key(&key_path).map_err(map_err)
}

#[tauri::command]
async fn start_tracking_session(
    state: State<'_, AppState>,
    app_name: String,
    installer_path: String,
    launch: bool,
) -> Result<ActiveTrackingSession, String> {
    let engine = state.engine.clone();
    tokio::task::spawn_blocking(move || {
        engine.start_tracking_session(app_name, installer_path, launch)
    })
    .await
    .map_err(|e| e.to_string())?
    .map_err(map_err)
}

#[tauri::command]
fn get_active_tracking_session(state: State<'_, AppState>) -> Option<ActiveTrackingSession> {
    state.engine.get_active_tracking_session()
}

#[tauri::command]
fn cancel_tracking_session(state: State<'_, AppState>) {
    state.engine.cancel_tracking_session()
}

#[tauri::command]
async fn finish_tracking_session(
    state: State<'_, AppState>,
) -> Result<TrackedInstallation, String> {
    let engine = state.engine.clone();
    tokio::task::spawn_blocking(move || engine.finish_tracking_session())
        .await
        .map_err(|e| e.to_string())?
        .map_err(map_err)
}

#[tauri::command]
fn list_tracked_installs(state: State<'_, AppState>) -> Result<Vec<TrackedInstallation>, String> {
    state.engine.list_tracked_installs().map_err(map_err)
}

#[tauri::command]
fn delete_tracked_record(state: State<'_, AppState>, id: String) -> Result<(), String> {
    state.engine.delete_tracked_record(&id).map_err(map_err)
}

#[tauri::command]
async fn rollback_tracked_install(
    state: State<'_, AppState>,
    id: String,
) -> Result<CleanupReport, String> {
    let engine = state.engine.clone();
    tokio::task::spawn_blocking(move || engine.rollback_tracked_install(&id))
        .await
        .map_err(|e| e.to_string())?
        .map_err(map_err)
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let engine = Arc::new(CleanSweepEngine::new());

    tauri::Builder::default()
        .manage(AppState { engine })
        .invoke_handler(tauri::generate_handler![
            get_summary,
            list_installed_apps,
            uninstall_app,
            check_app_installed,
            get_active_uninstall_session,
            complete_uninstall_session,
            cancel_uninstall_session,
            force_remove_app,
            scan_leftovers,
            clean_leftovers,
            list_startup_items,
            set_startup_enabled,
            delete_startup_item,
            open_path,
            open_registry_key,
            start_tracking_session,
            get_active_tracking_session,
            cancel_tracking_session,
            finish_tracking_session,
            list_tracked_installs,
            delete_tracked_record,
            rollback_tracked_install,
        ])
        .run(tauri::generate_context!())
        .expect("error while running CleanSweep Tauri application");
}
