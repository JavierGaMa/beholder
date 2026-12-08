use crate::state::AppState;
use bh_device::ProxyConfigurator;
use serde::Serialize;
use tauri::{Manager, State};
use super::emu_avd_name;

#[tauri::command]
pub async fn capture_start(
    state: State<'_, AppState>,
    app: tauri::AppHandle,
    serial: String,
    port: Option<u16>,
    body_cap: Option<usize>,
    package: Option<String>,
) -> Result<u16, String> {
    let _capturing = state.capture_lock.lock().await;
    start_capture(&state, &app, &serial, port, body_cap, package).await
}

pub(crate) async fn retry_companion_stops(app: tauri::AppHandle) {
    let mut tick = tokio::time::interval(COMPANION_RETRY);
    tick.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Delay);
    loop {
        tick.tick().await;
        let Some(state) = app.try_state::<AppState>() else {
            continue;
        };
        let Ok(_capturing) = state.capture_lock.try_lock() else {
            continue;
        };
        let (Ok(dir), Ok(runner)) = (app.path().app_local_data_dir(), state.get_runner().await)
        else {
            continue;
        };
        let active = if *state.companion.lock().await {
            state.active_serial.lock().await.clone()
        } else {
            None
        };
        let _ = tauri::async_runtime::spawn_blocking(move || {
            crate::companion_session::retry_pending(runner.as_ref(), &dir, active.as_deref())
        })
        .await;
    }
}

const COMPANION_RETRY: std::time::Duration = std::time::Duration::from_secs(3);
const COMPANION_ATTEMPTS: u32 = 30;
const COMPANION_INTERVAL: std::time::Duration = std::time::Duration::from_millis(500);

async fn start_capture(
    state: &AppState,
    app: &tauri::AppHandle,
    serial: &str,
    port: Option<u16>,
    body_cap: Option<usize>,
    package: Option<String>,
) -> Result<u16, String> {
    let runner = state.get_runner().await.map_err(|e| e.to_string())?;
    let dir = app.path().app_local_data_dir().map_err(|e| e.to_string())?;
    let ca = bh_ca::load_or_create(&dir).map_err(|e| e.to_string())?;
    let filename = bh_ca::system_cert_filename(&ca.cert_pem).map_err(|e| e.to_string())?;

    let cert_runner = runner.clone();
    let cert_serial = serial.to_string();
    let cert_pem = ca.cert_pem.clone();
    tokio::task::spawn_blocking(move || -> Result<(), String> {
        bh_device::ensure_system_ca(cert_runner.as_ref(), &cert_serial, &filename, &cert_pem)
            .map(|_| ())
            .map_err(|e| e.to_string())
    })
    .await
    .map_err(|e| e.to_string())??;

    let port = match port {
        Some(p) => p,
        None => std::net::TcpListener::bind("127.0.0.1:0")
            .and_then(|l| l.local_addr())
            .map_err(|e| e.to_string())?
            .port(),
    };
    let cap = body_cap.unwrap_or(256 * 1024);
    let cfg = crate::config::load(&dir).ok();
    let metro_cfg = cfg.as_ref().map(|c| c.metro.clone()).unwrap_or_default();
    let route_files = cfg
        .as_ref()
        .map(|c| c.routes.files.clone())
        .unwrap_or_default();
    state.refresh_routes(&route_files, true).await;
    let tls_bypass_hosts = cfg
        .map(|c| c.proxy.tls_bypass_hosts)
        .unwrap_or_else(|| crate::config::ProxyConfig::default().tls_bypass_hosts);
    let metro = bh_proxy::MetroBypass {
        port: metro_cfg.port,
        enabled: !metro_cfg.capture,
    };
    let handle = bh_proxy::start_mitm(
        port,
        &ca,
        cap,
        state.current_sink(),
        metro,
        tls_bypass_hosts,
        state.routes.clone(),
    )
    .await
    .map_err(|e| e.to_string())?;

    let mut previous_port = None;
    if let Some(existing) = state.proxy.lock().await.take() {
        previous_port = Some(existing.port);
        existing.stop().await;
    }
    if let Some(prev) = state.tunnel_task.lock().await.take() {
        prev.stop().await;
    }
    if std::mem::take(&mut *state.companion.lock().await) {
        if let Some(previous) = state.active_serial.lock().await.clone() {
            if let Err(e) = crate::companion_session::stop(runner.as_ref(), Some(&dir), &previous)
            {
                eprintln!("{e}");
            }
        }
    }
    let previous_serial = {
        let mut active = state.active_serial.lock().await;
        if active.as_deref() == Some(serial) {
            None
        } else {
            active.take()
        }
    };
    if let Some(previous) = previous_serial {
        crate::proxy_restore::release_device(runner.as_ref(), Some(&dir), &previous, previous_port);
    }
    if let Some(prev) = state.metro_task.lock().await.take() {
        prev.stop().await;
    }

    let proxy_runner = runner.clone();
    let proxy_serial = serial.to_string();
    let metro_port = metro.port;
    let proxy_dir = dir.clone();
    let (avd, through_companion) = tokio::task::spawn_blocking(
        move || -> Result<(Option<String>, bool), String> {
            let device = bh_device::AdbDevice::new(proxy_runner.as_ref(), &proxy_serial);
            let companion_package = match package {
                Some(package) if !bh_device::is_emulator_serial(&proxy_serial) => {
                    let version = bh_device::companion::installed_version(
                        proxy_runner.as_ref(),
                        &proxy_serial,
                    )
                    .map_err(|e| e.to_string())?;
                    bh_device::companion::use_companion(
                        &proxy_serial,
                        version.as_deref(),
                        Some(&package),
                    )
                    .then_some(package)
                }
                _ => None,
            };
            if crate::companion_session::recorded(&proxy_dir).contains(&proxy_serial) {
                let _ = crate::companion_session::stop(
                    proxy_runner.as_ref(),
                    Some(&proxy_dir),
                    &proxy_serial,
                );
            }
            if !bh_device::is_emulator_serial(&proxy_serial) {
                device.reverse(port).map_err(|e| e.to_string())?;
                let _ = device.reverse(metro_port);
            }
            if let Some(package) = companion_package {
                crate::proxy_restore::release_device(
                    proxy_runner.as_ref(),
                    Some(&proxy_dir),
                    &proxy_serial,
                    None,
                );
                crate::companion_session::record(&proxy_dir, &proxy_serial)
                    .map_err(|e| format!("cannot save the companion session: {e}"))?;
                if let Err(e) = bh_device::companion::start(
                    proxy_runner.as_ref(),
                    &proxy_serial,
                    &package,
                    port,
                    COMPANION_ATTEMPTS,
                    COMPANION_INTERVAL,
                ) {
                    let _ = crate::companion_session::stop(
                        proxy_runner.as_ref(),
                        Some(&proxy_dir),
                        &proxy_serial,
                    );
                    let _ = device.remove_reverse(port);
                    return Err(e.to_string());
                }
                return Ok((None, true));
            }
            let current = device.current_proxy().map_err(|e| e.to_string())?;
            let previous = crate::proxy_restore::previous_to_save(
                current.as_deref(),
                crate::proxy_restore::lookup(&proxy_dir, &proxy_serial),
            );
            crate::proxy_restore::remember(&proxy_dir, &proxy_serial, previous)
                .map_err(|e| format!("cannot save the current device proxy: {e}"))?;
            device
                .set_proxy(crate::metro::proxy_host(&proxy_serial), port)
                .map_err(|e| e.to_string())?;
            Ok((emu_avd_name(&proxy_runner, &proxy_serial), false))
        },
    )
    .await
    .map_err(|e| e.to_string())??;
    *state.companion.lock().await = through_companion;

    let metro_task = crate::metro::spawn_metro_task(app.clone());
    if !bh_device::is_emulator_serial(serial) {
        let task = crate::metro::spawn_tunnel_task(runner.clone(), serial.to_string(), port);
        state.tunnel_task.lock().await.replace(task);
    }

    *state.active_serial.lock().await = Some(serial.to_string());
    if let Some(agent) = app.try_state::<crate::state::AgentState>() {
        agent.store.set_target(Some(serial.to_string()), avd);
        agent.store.set_capture(true);
    }
    state.proxy.lock().await.replace(handle);
    *state.metro_task.lock().await = Some(metro_task);
    Ok(port)
}

#[tauri::command]
pub async fn capture_stop(
    state: State<'_, AppState>,
    app: tauri::AppHandle,
) -> Result<(), String> {
    let _capturing = state.capture_lock.lock().await;
    stop_capture(&state, &app).await
}

async fn stop_capture(state: &AppState, app: &tauri::AppHandle) -> Result<(), String> {
    if let Some(metro_task) = state.metro_task.lock().await.take() {
        metro_task.stop().await;
    }
    if let Some(tunnel_task) = state.tunnel_task.lock().await.take() {
        tunnel_task.stop().await;
    }
    let mut port = None;
    if let Some(handle) = state.proxy.lock().await.take() {
        port = Some(handle.port);
        handle.stop().await;
    }
    let through_companion = std::mem::take(&mut *state.companion.lock().await);
    let mut leftover = None;
    let serial = state.active_serial.lock().await.take();
    if let Some(serial) = serial {
        if let Ok(runner) = state.get_runner().await {
            let dir = app.path().app_local_data_dir().ok();
            if through_companion {
                leftover =
                    crate::companion_session::stop(runner.as_ref(), dir.as_deref(), &serial).err();
            }
            crate::proxy_restore::release_device(runner.as_ref(), dir.as_deref(), &serial, port);
        }
    }
    if let Some(agent) = app.try_state::<crate::state::AgentState>() {
        agent.store.set_capture(false);
    }
    match leftover {
        Some(e) => Err(e),
        None => Ok(()),
    }
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum CheckStatus {
    Ok,
    Warn,
    Fail,
}

#[derive(Debug, Clone, Serialize)]
pub struct CaptureCheck {
    pub id: String,
    pub title: String,
    pub status: CheckStatus,
    pub detail: String,
    pub fix: Option<String>,
}

fn check(id: &str, title: &str, status: CheckStatus, detail: String, fix: Option<String>) -> CaptureCheck {
    CaptureCheck {
        id: id.to_string(),
        title: title.to_string(),
        status,
        detail,
        fix,
    }
}

#[tauri::command]
pub async fn capture_health(state: State<'_, AppState>) -> Result<Vec<CaptureCheck>, String> {
    let port = state.proxy.lock().await.as_ref().map(|h| h.port);
    let Some(port) = port else {
        return Ok(vec![check(
            "capture",
            "Capture",
            CheckStatus::Ok,
            "capture stopped".into(),
            None,
        )]);
    };

    let sink = state.current_sink();
    let sink_status = if sink.alive() {
        check("sink", "Traffic sink", CheckStatus::Ok, "traffic sink is running".into(), None)
    } else {
        check(
            "sink",
            "Traffic sink",
            CheckStatus::Fail,
            "traffic sink is not running".into(),
            Some("Restart capture".into()),
        )
    };

    let connect = tokio::net::TcpStream::connect(("127.0.0.1", port));
    let proxy_status = match tokio::time::timeout(std::time::Duration::from_millis(500), connect).await
    {
        Ok(Ok(_)) => check(
            "proxy",
            "Proxy listener",
            CheckStatus::Ok,
            format!("listening on 127.0.0.1:{port}"),
            None,
        ),
        _ => check(
            "proxy",
            "Proxy listener",
            CheckStatus::Fail,
            format!("nothing is listening on 127.0.0.1:{port}"),
            Some("Restart capture".into()),
        ),
    };

    let serial = state.active_serial.lock().await.clone();
    let through_companion = *state.companion.lock().await;
    let device_status = match serial.clone().filter(|_| through_companion) {
        Some(serial) => companion_check(&state, serial, port).await,
        None => device_proxy_check(&state, serial.as_deref(), port).await,
    };
    let mut checks = vec![sink_status, proxy_status, device_status];
    if let Some(serial) = serial.filter(|s| !bh_device::is_emulator_serial(s)) {
        checks.push(device_tunnel_check(&state, serial, port).await);
    }

    Ok(checks)
}

async fn companion_check(state: &AppState, serial: String, port: u16) -> CaptureCheck {
    let runner = match state.get_runner().await {
        Ok(r) => r,
        Err(e) => {
            return check("companion", "Companion app", CheckStatus::Fail, e.to_string(), None)
        }
    };
    let read = tokio::task::spawn_blocking(move || {
        bh_device::companion::status(runner.as_ref(), &serial)
    })
    .await;
    let (status, detail) = match read {
        Ok(Ok(s)) if s.capture == "desktop" && s.port == port => {
            (CheckStatus::Ok, format!("capturing {}", s.package))
        }
        Ok(Ok(s)) => (
            CheckStatus::Fail,
            format!("companion is not capturing for this session ({}) {}", s.capture, s.error),
        ),
        Ok(Err(e)) => (CheckStatus::Fail, e.to_string()),
        Err(e) => (CheckStatus::Fail, e.to_string()),
    };
    let fix = (!matches!(status, CheckStatus::Ok)).then(|| "Restart capture".to_string());
    check("companion", "Companion app", status, detail, fix)
}

async fn device_tunnel_check(state: &AppState, serial: String, port: u16) -> CaptureCheck {
    let runner = match state.get_runner().await {
        Ok(r) => r,
        Err(e) => {
            return check("device-tunnel", "Device tunnel", CheckStatus::Fail, e.to_string(), None)
        }
    };
    let read = tokio::task::spawn_blocking(move || {
        bh_device::AdbDevice::new(runner.as_ref(), &serial).has_reverse(port)
    })
    .await;
    let (status, detail) = match read {
        Ok(Ok(true)) => (CheckStatus::Ok, format!("adb reverse tcp:{port} is active")),
        Ok(Ok(false)) => (CheckStatus::Fail, format!("adb reverse tcp:{port} is missing")),
        Ok(Err(e)) => (CheckStatus::Fail, e.to_string()),
        Err(e) => (CheckStatus::Fail, e.to_string()),
    };
    let fix = (!matches!(status, CheckStatus::Ok)).then(|| "Restart capture".to_string());
    check("device-tunnel", "Device tunnel", status, detail, fix)
}

async fn device_proxy_check(
    state: &AppState,
    serial: Option<&str>,
    port: u16,
) -> CaptureCheck {
    let Some(serial) = serial else {
        return check(
            "device-proxy",
            "Device proxy",
            CheckStatus::Warn,
            "active target is unknown".into(),
            Some("Restart capture".into()),
        );
    };
    let runner = match state.get_runner().await {
        Ok(r) => r,
        Err(e) => {
            return check(
                "device-proxy",
                "Device proxy",
                CheckStatus::Fail,
                e.to_string(),
                None,
            )
        }
    };
    let serial = serial.to_string();
    let expected = format!("{}:{}", crate::metro::proxy_host(&serial), port);
    let read = tokio::task::spawn_blocking(move || {
        let device = bh_device::AdbDevice::new(runner.as_ref(), &serial);
        ProxyConfigurator::current_proxy(&device)
    })
    .await;
    match read {
        Ok(Ok(Some(actual))) if actual == expected => check(
            "device-proxy",
            "Device proxy",
            CheckStatus::Ok,
            format!("device routes through {actual}"),
            None,
        ),
        Ok(Ok(Some(actual))) => check(
            "device-proxy",
            "Device proxy",
            CheckStatus::Fail,
            format!("device proxy points to {actual}, expected {expected}"),
            Some("Restart capture".into()),
        ),
        Ok(Ok(None)) => check(
            "device-proxy",
            "Device proxy",
            CheckStatus::Fail,
            "device has no http_proxy set".into(),
            Some("Restart capture".into()),
        ),
        Ok(Err(e)) => check(
            "device-proxy",
            "Device proxy",
            CheckStatus::Fail,
            e.to_string(),
            Some("Restart capture".into()),
        ),
        Err(e) => check(
            "device-proxy",
            "Device proxy",
            CheckStatus::Fail,
            e.to_string(),
            None,
        ),
    }
}

#[tauri::command]
pub async fn capture_restart(
    state: State<'_, AppState>,
    app: tauri::AppHandle,
    serial: String,
    body_cap: Option<usize>,
    package: Option<String>,
) -> Result<u16, String> {
    let _capturing = state.capture_lock.lock().await;
    stop_capture(&state, &app).await?;
    state.restart_sink(&app);
    start_capture(&state, &app, &serial, None, body_cap, package).await
}
