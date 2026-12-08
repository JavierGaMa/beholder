use crate::state::AppState;
use tauri::{Manager, State};

fn snapshot_root(app: &tauri::AppHandle) -> Result<std::path::PathBuf, String> {
    let dir = app.path().app_cache_dir().map_err(|e| e.to_string())?;
    Ok(dir.join("db-snapshots"))
}

fn existing_snapshot_path(
    app: &tauri::AppHandle,
    serial: &str,
    package: &str,
    db_name: &str,
) -> Result<std::path::PathBuf, String> {
    let root = snapshot_root(app)?;
    let dir = bh_db::snapshot_dir(&root, serial, package, db_name).map_err(|e| e.to_string())?;
    let path = dir.join(db_name);
    if !path.is_file() {
        return Err(format!(
            "no local snapshot of {db_name} yet; press Refresh to pull one first"
        ));
    }
    Ok(path)
}

#[tauri::command]
pub async fn list_app_databases(
    state: State<'_, AppState>,
    serial: String,
    package: String,
) -> Result<Vec<bh_db::DbFile>, String> {
    let runner = state.get_runner().await.map_err(|e| e.to_string())?;
    tokio::task::spawn_blocking(move || {
        bh_db::list_databases(runner.as_ref(), &serial, &package).map_err(|e| e.to_string())
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn pull_database_snapshot(
    state: State<'_, AppState>,
    app: tauri::AppHandle,
    serial: String,
    package: String,
    db_name: String,
) -> Result<bh_db::SnapshotInfo, String> {
    let runner = state.get_runner().await.map_err(|e| e.to_string())?;
    let root = snapshot_root(&app)?;
    let pull_serial = serial.clone();
    let pull_package = package.clone();
    let pull_db = db_name.clone();
    let info = tokio::task::spawn_blocking(move || {
        bh_db::pull_snapshot(runner.as_ref(), &pull_serial, &pull_package, &pull_db, &root)
            .map_err(|e| e.to_string())
    })
    .await
    .map_err(|e| e.to_string())??;
    if let Some(agent) = app.try_state::<crate::state::AgentState>() {
        agent
            .store
            .register_database(&serial, &package, &db_name, &info.local_path);
    }
    Ok(info)
}

#[tauri::command]
pub async fn delete_snapshot(
    app: tauri::AppHandle,
    serial: String,
    package: String,
    db_name: String,
) -> Result<bool, String> {
    let root = snapshot_root(&app)?;
    if let Some(agent) = app.try_state::<crate::state::AgentState>() {
        agent.store.unregister_database(&serial, &package, &db_name);
    }
    tokio::task::spawn_blocking(move || {
        bh_db::delete_snapshot(&serial, &package, &db_name, &root)
            .map_err(|e| e.to_string())
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn database_tables(
    app: tauri::AppHandle,
    serial: String,
    package: String,
    db_name: String,
) -> Result<Vec<bh_db::TableSummary>, String> {
    let path = existing_snapshot_path(&app, &serial, &package, &db_name)?;
    tokio::task::spawn_blocking(move || -> Result<Vec<bh_db::TableSummary>, String> {
        let conn = bh_db::open_snapshot(&path).map_err(|e| e.to_string())?;
        bh_db::tables(&conn).map_err(|e| e.to_string())
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn database_schema(
    app: tauri::AppHandle,
    serial: String,
    package: String,
    db_name: String,
) -> Result<Vec<bh_db::TableSchema>, String> {
    let path = existing_snapshot_path(&app, &serial, &package, &db_name)?;
    tokio::task::spawn_blocking(move || -> Result<Vec<bh_db::TableSchema>, String> {
        let conn = bh_db::open_snapshot(&path).map_err(|e| e.to_string())?;
        bh_db::schema(&conn).map_err(|e| e.to_string())
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn database_table_rows(
    app: tauri::AppHandle,
    serial: String,
    package: String,
    db_name: String,
    table: String,
    page: i64,
    page_size: i64,
    search: Option<String>,
    order_by: Option<String>,
    order_dir: Option<String>,
) -> Result<bh_db::TablePage, String> {
    let limit = page_size.clamp(1, 500);
    let offset = page.max(0).saturating_mul(limit);
    let dir = match order_dir.as_deref() {
        None => None,
        Some("asc") => Some(bh_db::OrderDir::Asc),
        Some("desc") => Some(bh_db::OrderDir::Desc),
        Some(other) => {
            return Err(format!("invalid order_dir '{other}': expected 'asc' or 'desc'"))
        }
    };
    let path = existing_snapshot_path(&app, &serial, &package, &db_name)?;
    tokio::task::spawn_blocking(move || -> Result<bh_db::TablePage, String> {
        let conn = bh_db::open_snapshot(&path).map_err(|e| e.to_string())?;
        bh_db::table_rows(
            &conn,
            &table,
            limit,
            offset,
            search.as_deref(),
            order_by.as_deref(),
            dir,
        )
        .map_err(|e| e.to_string())
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn run_db_query(
    app: tauri::AppHandle,
    serial: String,
    package: String,
    db_name: String,
    sql: String,
) -> Result<bh_db::QueryResult, String> {
    let path = existing_snapshot_path(&app, &serial, &package, &db_name)?;
    tokio::task::spawn_blocking(move || -> Result<bh_db::QueryResult, String> {
        let conn = bh_db::open_snapshot(&path).map_err(|e| e.to_string())?;
        bh_db::run_query(&conn, &sql).map_err(|e| e.to_string())
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn run_db_mutation(
    app: tauri::AppHandle,
    serial: String,
    package: String,
    db_name: String,
    sql: String,
) -> Result<bh_db::MutationResult, String> {
    let path = existing_snapshot_path(&app, &serial, &package, &db_name)?;
    tokio::task::spawn_blocking(move || -> Result<bh_db::MutationResult, String> {
        let conn = bh_db::open_snapshot_rw(&path).map_err(|e| e.to_string())?;
        bh_db::run_mutation(&conn, &sql).map_err(|e| e.to_string())
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn apply_db_to_device(
    state: State<'_, AppState>,
    app: tauri::AppHandle,
    serial: String,
    package: String,
    db_name: String,
) -> Result<(), String> {
    let runner = state.get_runner().await.map_err(|e| e.to_string())?;
    let path = existing_snapshot_path(&app, &serial, &package, &db_name)?;
    tokio::task::spawn_blocking(move || {
        bh_db::apply_to_device(runner.as_ref(), &serial, &package, &db_name, &path)
            .map_err(|e| e.to_string())
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn reveal_snapshot(
    app: tauri::AppHandle,
    serial: String,
    package: String,
    db_name: String,
) -> Result<(), String> {
    let path = existing_snapshot_path(&app, &serial, &package, &db_name)?;
    tauri_plugin_opener::reveal_item_in_dir(&path).map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn export_snapshot(
    app: tauri::AppHandle,
    serial: String,
    package: String,
    db_name: String,
    dest_path: String,
) -> Result<(), String> {
    let src = existing_snapshot_path(&app, &serial, &package, &db_name)?;
    tokio::task::spawn_blocking(move || -> Result<(), String> {
        std::fs::copy(&src, &dest_path).map_err(|e| e.to_string())?;
        Ok(())
    })
    .await
    .map_err(|e| e.to_string())?
}

fn write_query_text(dest_path: &str, content: &str) -> Result<(), String> {
    let path = std::path::Path::new(dest_path);
    if let Some(parent) = path.parent() {
        if !parent.as_os_str().is_empty() && !parent.is_dir() {
            return Err(format!(
                "parent directory does not exist: {}",
                parent.display()
            ));
        }
    }
    std::fs::write(path, content).map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn export_query_text(dest_path: String, content: String) -> Result<(), String> {
    tokio::task::spawn_blocking(move || write_query_text(&dest_path, &content))
        .await
        .map_err(|e| e.to_string())?
}

#[cfg(test)]
mod tests {
    use super::write_query_text;

    fn query_text_temp_dir(tag: &str) -> std::path::PathBuf {
        let dir = std::env::temp_dir().join(format!("beholder-query-text-{}-{}", std::process::id(), tag));
        std::fs::create_dir_all(&dir).unwrap();
        dir
    }

    #[test]
    fn write_query_text_writes_content_verbatim() {
        let dir = query_text_temp_dir("verbatim");
        let dest = dir.join("out.md");
        write_query_text(
            &dest.display().to_string(),
            "| id | name |\n| --- | --- |\n| 1 | ada |\n",
        )
        .unwrap();
        let written = std::fs::read_to_string(&dest).unwrap();
        assert_eq!(written, "| id | name |\n| --- | --- |\n| 1 | ada |\n");
        let _ = std::fs::remove_file(&dest);
    }

    #[test]
    fn write_query_text_overwrites_an_existing_file() {
        let dir = query_text_temp_dir("overwrite");
        let dest = dir.join("out.md");
        std::fs::write(&dest, "old content").unwrap();
        write_query_text(&dest.display().to_string(), "new content").unwrap();
        let written = std::fs::read_to_string(&dest).unwrap();
        assert_eq!(written, "new content");
        let _ = std::fs::remove_file(&dest);
    }

    #[test]
    fn write_query_text_rejects_missing_parent_dir() {
        let dir = query_text_temp_dir("missing");
        let dest = dir.join("nope").join("out.md");
        let err = write_query_text(&dest.display().to_string(), "x").unwrap_err();
        assert!(err.contains("parent directory does not exist"), "got: {err}");
    }
}
