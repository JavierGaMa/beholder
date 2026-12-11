use serde_json::{Value, json};
use tauri::State;

fn argent_program() -> Vec<String> {
    let shell = std::env::var("SHELL").unwrap_or_else(|_| "/bin/zsh".into());
    vec![shell, "-lic".into(), "exec argent \"$@\"".into(), "argent".into()]
}

#[tauri::command]
pub fn lab_read(agent: State<'_, crate::state::AgentState>) -> Value {
    agent.store.lab().unwrap_or(Value::Null)
}

#[tauri::command]
pub fn lab_run(
    agent: State<'_, crate::state::AgentState>,
    matrix: String,
    rows: Vec<String>,
    serial: Option<String>,
) -> Result<(), String> {
    let store = agent.store.clone();
    let dir = store.lab_path().ok_or("no lab: set dir under [lab] in config.toml")?;
    let first = rows.first().ok_or("no rows to run")?.clone();
    if !store.try_start_lab_run(json!({ "matrix": matrix, "row": first, "queue": rows, "step": 0, "startedAt": now_ms() })) {
        return Err("a lab run is already in progress".into());
    }
    std::thread::spawn(move || {
        let program = argent_program();
        for row in &rows {
            store.update_lab_run(|r| {
                r["row"] = json!(row);
                r["step"] = json!(0);
                r["startedAt"] = json!(now_ms());
            });
            let outcome = bh_agent::lab::run_row(&dir, &program, &matrix, row, serial.as_deref(), |p| {
                let step = p["index"].as_u64().map(|i| i + 1).unwrap_or(0);
                store.update_lab_run(|r| {
                    r["step"] = json!(step);
                    r["target"] = p["target"].clone();
                });
            });
            if let Err(error) = outcome {
                store.update_lab_run(|r| r["error"] = json!(error));
                break;
            }
        }
        store.finish_lab_run();
    });
    Ok(())
}

fn now_ms() -> u64 {
    std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_millis() as u64).unwrap_or(0)
}
