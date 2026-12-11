use crate::state::AppState;
use bh_screenmap::tree::{parse_tree, UiNode};
use tauri::State;

#[tauri::command]
pub async fn ui_tree(state: State<'_, AppState>, serial: String) -> Result<Vec<UiNode>, String> {
    let runner = state.get_runner().await.map_err(|e| e.to_string())?;
    tokio::task::spawn_blocking(move || {
        let xml = crate::taps::hierarchy_xml(&runner, &serial)?;
        let roots = parse_tree(&xml);
        if roots.is_empty() {
            let raw: String = xml.trim().chars().take(500).collect();
            return Err(format!("unreadable UI dump: {raw}"));
        }
        Ok(roots)
    })
    .await
    .map_err(|e| e.to_string())?
}
