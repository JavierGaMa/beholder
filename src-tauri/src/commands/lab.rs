use crate::state::{AgentState, AppState};
use bh_agent::AgentStore;
use bh_device::{CommandRunner, DeviceScanner, DeviceState, RealRunner, RealSdkRunner};
use serde::Deserialize;
use serde_json::{Value, json};
use std::path::{Path, PathBuf};
use std::sync::Arc;
use tauri::{Emitter, Manager, State};

fn argent_program() -> Vec<String> {
    let shell = std::env::var("SHELL").unwrap_or_else(|_| "/bin/zsh".into());
    vec![shell, "-lic".into(), "exec argent \"$@\"".into(), "argent".into()]
}

#[derive(Debug, Default, Deserialize)]
pub struct RunOptions {
    avd: Option<String>,
    apk: Option<String>,
    app: Option<String>,
    #[serde(default)]
    clear_data: bool,
    setup: Option<String>,
}

struct Job {
    row: String,
    test: String,
    vars: Value,
    out: PathBuf,
}

fn lab_dir(store: &AgentStore) -> Result<PathBuf, String> {
    store.lab_path().ok_or_else(|| "no lab folder: choose one in the Lab view".into())
}

fn some(value: &Option<String>) -> Option<&str> {
    value.as_deref().filter(|v| !v.is_empty())
}

#[tauri::command]
pub fn lab_read(agent: State<'_, AgentState>) -> Value {
    agent.store.lab().unwrap_or(Value::Null)
}

#[tauri::command]
pub async fn lab_set_dir(app: tauri::AppHandle, dir: String) -> Result<(), String> {
    if !Path::new(&dir).is_dir() {
        return Err(format!("{dir} is not a folder"));
    }
    let config_dir = app.path().app_local_data_dir().map_err(|e| e.to_string())?;
    let (next, changed) = bh_config::update(&config_dir, |c| c.lab.dir = Some(dir)).map_err(|e| e.to_string())?;
    if changed {
        let _ = app.emit("config-changed", &next);
    }
    Ok(())
}

#[tauri::command]
pub fn lab_create_matrix(agent: State<'_, AgentState>, name: String, test: String) -> Result<String, String> {
    bh_agent::lab::create_matrix(&lab_dir(&agent.store)?, &name, &test)
}

#[tauri::command]
pub fn lab_delete_matrix(agent: State<'_, AgentState>, file: String) -> Result<(), String> {
    bh_agent::lab::delete_matrix(&lab_dir(&agent.store)?, &file)
}

#[tauri::command]
pub fn lab_set_rows(agent: State<'_, AgentState>, file: String, rows: Vec<Value>) -> Result<(), String> {
    bh_agent::lab::set_rows(&lab_dir(&agent.store)?, &file, &rows)
}

#[tauri::command]
pub fn lab_set_run_options(agent: State<'_, AgentState>, file: String, options: Value) -> Result<(), String> {
    bh_agent::lab::set_run_options(&lab_dir(&agent.store)?, &file, &options)
}

#[tauri::command]
pub fn lab_create_test(agent: State<'_, AgentState>, name: String, app: Option<String>) -> Result<String, String> {
    bh_agent::lab::create_test(&lab_dir(&agent.store)?, &name, app.as_deref())
}

#[tauri::command]
pub fn lab_delete_test(agent: State<'_, AgentState>, test: String) -> Result<(), String> {
    bh_agent::lab::delete_test(&lab_dir(&agent.store)?, &test)
}

#[tauri::command]
pub fn lab_open(agent: State<'_, AgentState>, path: String) -> Result<(), String> {
    let dir = lab_dir(&agent.store)?;
    let target = if path.is_empty() {
        dir
    } else {
        if path.split('/').any(|part| part.is_empty() || part == "..") {
            return Err(format!("invalid path: {path}"));
        }
        dir.join(path)
    };
    tauri_plugin_opener::open_path(&target, None::<&str>).map_err(|e| e.to_string())
}

#[tauri::command]
pub fn lab_artifact(agent: State<'_, AgentState>, path: String) -> Result<String, String> {
    use base64::Engine;
    let dir = lab_dir(&agent.store)?.canonicalize().map_err(|e| e.to_string())?;
    let file = Path::new(&path).canonicalize().map_err(|e| format!("{path}: {e}"))?;
    if !file.starts_with(&dir) || file.extension().is_none_or(|ext| ext != "png") {
        return Err(format!("{path} is not an image inside the lab folder"));
    }
    let bytes = std::fs::read(&file).map_err(|e| format!("{path}: {e}"))?;
    Ok(format!("data:image/png;base64,{}", base64::engine::general_purpose::STANDARD.encode(bytes)))
}

#[tauri::command]
pub fn lab_stop(agent: State<'_, AgentState>) -> Result<(), String> {
    let mut pid = None;
    agent.store.update_lab_run(|r| {
        if r["done"] != true {
            r["stopped"] = json!(true);
            r["phase"] = json!("Stopping");
            pid = r["pid"].as_u64();
        }
    });
    if let Some(pid) = pid {
        bh_agent::lab::stop(pid as u32);
    }
    Ok(())
}

#[tauri::command]
#[allow(clippy::too_many_arguments)]
pub async fn lab_run(
    state: State<'_, AppState>,
    agent: State<'_, AgentState>,
    matrix: Option<String>,
    test: Option<String>,
    rows: Vec<String>,
    serial: Option<String>,
    options: Option<RunOptions>,
) -> Result<(), String> {
    let store = agent.store.clone();
    let dir = lab_dir(&store)?;
    let options = options.unwrap_or_default();
    if let Some(setup) = some(&options.setup) {
        bh_agent::lab::valid_test(&dir, setup)?;
    }
    if let Some(app) = some(&options.app) {
        bh_agent::lab::valid_app(app)?;
    }
    if options.clear_data && some(&options.app).is_none() {
        return Err("set the app package to clear its data before each run".into());
    }
    let jobs: Vec<Job> = match (&matrix, &test) {
        (Some(matrix), _) => rows
            .iter()
            .map(|row| {
                bh_agent::lab::matrix_row(&dir, matrix, row).map(|(test, vars, out)| Job { row: row.clone(), test, vars, out })
            })
            .collect::<Result<_, _>>()?,
        (None, Some(test)) => {
            bh_agent::lab::valid_test(&dir, test)?;
            vec![Job { row: test.clone(), test: test.clone(), vars: Value::Null, out: bh_agent::lab::test_run_dir(&dir, test) }]
        }
        (None, None) => return Err("nothing to run".into()),
    };
    let first = jobs.first().ok_or("no rows to run")?.row.clone();
    let queue: Vec<&str> = jobs.iter().map(|j| j.row.as_str()).collect();
    let running = json!({
        "matrix": matrix,
        "test": test,
        "row": first,
        "queue": queue,
        "step": 0,
        "phase": "Preparing",
        "startedAt": now_ms(),
    });
    if !store.try_start_lab_run(running) {
        return Err("a lab run is already in progress".into());
    }
    let runner = state.get_runner().await.ok();
    std::thread::spawn(move || {
        let outcome = execute(&store, &dir, runner, &jobs, serial, &options);
        if let Err(error) = outcome {
            store.update_lab_run(|r| {
                if r["stopped"] != true {
                    r["error"] = json!(error);
                }
            });
        }
        store.finish_lab_run();
    });
    Ok(())
}

fn stopped(store: &AgentStore) -> bool {
    let mut stopped = false;
    store.update_lab_run(|r| stopped = r["stopped"] == true);
    stopped
}

fn phase(store: &AgentStore, text: String) {
    store.update_lab_run(|r| r["phase"] = json!(text));
}

fn execute(
    store: &AgentStore,
    dir: &Path,
    runner: Option<Arc<RealRunner>>,
    jobs: &[Job],
    serial: Option<String>,
    options: &RunOptions,
) -> Result<(), String> {
    let needs_adb = some(&options.avd).is_some() || some(&options.apk).is_some() || options.clear_data;
    let runner = match (runner, needs_adb) {
        (Some(runner), _) => Some(runner),
        (None, true) => return Err("adb was not found; install the Android SDK platform tools".into()),
        (None, false) => None,
    };
    let mut serial = serial;
    if let (Some(avd), Some(runner)) = (some(&options.avd), &runner) {
        phase(store, format!("Booting {avd}"));
        serial = Some(boot_avd(store, runner, avd)?);
        store.update_lab_run(|r| r["device"] = json!(serial));
    }
    if stopped(store) {
        return Ok(());
    }
    if let (Some(apk), Some(runner)) = (some(&options.apk), &runner) {
        let target = serial.as_deref().ok_or("choose a device or an emulator to install the app on")?;
        let name = Path::new(apk).file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_default();
        phase(store, format!("Installing {name}"));
        crate::commands::apks::install_blocking(runner, target, apk)?;
    }
    let program = argent_program();
    for job in jobs {
        if stopped(store) {
            return Ok(());
        }
        store.update_lab_run(|r| {
            r["row"] = json!(job.row);
            r["step"] = json!(0);
            r["startedAt"] = json!(now_ms());
        });
        if options.clear_data {
            if let (Some(app), Some(runner), Some(target)) = (some(&options.app), &runner, serial.as_deref()) {
                phase(store, format!("Clearing {app}"));
                let out = runner.run(&["-s", target, "shell", "pm", "clear", app]).map_err(|e| e.to_string())?;
                if !out.stdout.contains("Success") {
                    return Err(format!("adb -s {target} shell pm clear {app}: {}", out.stdout.trim()));
                }
            }
        }
        if let Some(setup) = some(&options.setup) {
            phase(store, "Signing in".into());
            let out = bh_agent::lab::test_run_dir(dir, setup);
            let result = argent(store, dir, &program, setup, &job.vars, &out, serial.as_deref())?;
            if stopped(store) {
                return Ok(());
            }
            if result["ok"] != true {
                return Err(format!("setup test {setup} failed; its report is in {}", out.display()));
            }
        }
        phase(store, "Running".into());
        argent(store, dir, &program, &job.test, &job.vars, &job.out, serial.as_deref())?;
    }
    Ok(())
}

fn argent(
    store: &AgentStore,
    dir: &Path,
    program: &[String],
    test: &str,
    vars: &Value,
    out: &Path,
    serial: Option<&str>,
) -> Result<Value, String> {
    let result = bh_agent::lab::run_test(
        dir,
        program,
        test,
        vars,
        out,
        serial,
        &mut |p| {
            let step = p["index"].as_u64().map(|i| i + 1).unwrap_or(0);
            store.update_lab_run(|r| {
                r["step"] = json!(step);
                r["target"] = p["target"].clone();
            });
        },
        &mut |pid| store.update_lab_run(|r| r["pid"] = json!(pid)),
    );
    store.update_lab_run(|r| r["pid"] = Value::Null);
    if stopped(store) {
        return Ok(Value::Null);
    }
    result
}

fn emulator_serial(runner: &Arc<RealRunner>, avd: &str) -> Option<String> {
    let devices = bh_device::AdbScanner::new(runner.as_ref()).list().ok()?;
    devices
        .into_iter()
        .filter(|d| d.is_emulator && d.state == DeviceState::Online)
        .find(|d| super::emu_avd_name(runner, &d.serial).is_some_and(|name| name.eq_ignore_ascii_case(avd)))
        .map(|d| d.serial)
}

fn boot_avd(store: &AgentStore, runner: &Arc<RealRunner>, avd: &str) -> Result<String, String> {
    if emulator_serial(runner, avd).is_none() {
        let sdk = RealSdkRunner::discover().map_err(|e| e.to_string())?;
        bh_device::launch_emulator_detached(&sdk, avd).map_err(|e| e.to_string())?;
    }
    let start = std::time::Instant::now();
    loop {
        if stopped(store) {
            return Err("stopped".into());
        }
        if let Some(serial) = emulator_serial(runner, avd) {
            if bh_device::AdbDevice::new(runner.as_ref(), &serial).boot_completed().unwrap_or(false) {
                return Ok(serial);
            }
        }
        if start.elapsed() >= std::time::Duration::from_secs(240) {
            return Err(format!("{avd} did not finish booting within 4 minutes"));
        }
        std::thread::sleep(std::time::Duration::from_secs(2));
    }
}

fn now_ms() -> u64 {
    std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_millis() as u64).unwrap_or(0)
}
