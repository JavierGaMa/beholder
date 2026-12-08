use crate::discovery::{RouteConfigError, RouteFilesUpdate};
use crate::state::AppState;
use tauri::{Emitter, Manager, State};

fn configured_route_files(app: &tauri::AppHandle) -> Result<Vec<String>, String> {
    let dir = app.path().app_local_data_dir().map_err(|e| e.to_string())?;
    crate::config::load(&dir)
        .map(|c| c.routes.files)
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn list_routes(
    state: State<'_, AppState>,
    app: tauri::AppHandle,
) -> Result<Vec<crate::routes::RouteFileStatus>, String> {
    let files = configured_route_files(&app)?;
    Ok(state.refresh_routes(&files, false).await)
}

#[tauri::command]
pub async fn reload_routes(
    state: State<'_, AppState>,
    app: tauri::AppHandle,
) -> Result<Vec<crate::routes::RouteFileStatus>, String> {
    let files = configured_route_files(&app)?;
    Ok(state.refresh_routes(&files, true).await)
}

#[tauri::command]
pub async fn set_route_enabled(
    state: State<'_, AppState>,
    key: String,
    enabled: bool,
) -> Result<(), String> {
    crate::routes::set_enabled(&state.routes, key, enabled);
    Ok(())
}

#[tauri::command]
pub async fn set_all_routes_enabled(
    state: State<'_, AppState>,
    enabled: bool,
) -> Result<(), String> {
    crate::routes::set_all_enabled(&state.routes, enabled);
    Ok(())
}

#[tauri::command]
pub async fn routes_health(
    state: State<'_, AppState>,
) -> Result<std::collections::BTreeMap<String, crate::routes::Health>, String> {
    Ok(crate::routes::health(&state.routes).await)
}

#[tauri::command]
pub async fn discover_routes(
    address: String,
) -> Result<crate::discovery::DiscoveryResult, crate::discovery::DiscoverFailure> {
    crate::discovery::discover(&address).await
}

fn config_dir(app: &tauri::AppHandle) -> Result<std::path::PathBuf, RouteConfigError> {
    app.path()
        .app_local_data_dir()
        .map_err(|e| RouteConfigError::Config {
            message: e.to_string(),
        })
}

#[tauri::command]
pub async fn connect_route_file(
    state: State<'_, AppState>,
    app: tauri::AppHandle,
    path: String,
    replaces: Vec<String>,
) -> Result<RouteFilesUpdate, RouteConfigError> {
    let dir = config_dir(&app)?;
    let (update, config) = state.connect_route_file(&dir, &path, &replaces).await?;
    let _ = app.emit("config-changed", &config);
    Ok(update)
}

#[tauri::command]
pub async fn remove_route_file(
    state: State<'_, AppState>,
    app: tauri::AppHandle,
    path: String,
) -> Result<RouteFilesUpdate, RouteConfigError> {
    let dir = config_dir(&app)?;
    let (update, config) = state.remove_route_file(&dir, &path).await?;
    let _ = app.emit("config-changed", &config);
    Ok(update)
}
