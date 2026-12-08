use bh_device::{CommandRunner, ProxyConfigurator};
use std::path::Path;
use std::sync::Arc;

pub const COMPANION_ATTEMPTS: u32 = 30;
pub const COMPANION_INTERVAL: std::time::Duration = std::time::Duration::from_millis(500);
pub const DEFAULT_BODY_CAP: usize = 256 * 1024;

pub enum DeviceSetup {
    Companion,
    Proxy,
}

pub fn load_ca(dir: &Path) -> Result<(bh_ca::Ca, String), String> {
    let ca = bh_ca::load_or_create(dir).map_err(|e| e.to_string())?;
    let filename = bh_ca::system_cert_filename(&ca.cert_pem).map_err(|e| e.to_string())?;
    Ok((ca, filename))
}

pub async fn install_ca(
    runner: Arc<dyn CommandRunner>,
    serial: &str,
    filename: String,
    cert_pem: String,
) -> Result<(), String> {
    let cert_serial = serial.to_string();
    tokio::task::spawn_blocking(move || -> Result<(), String> {
        bh_device::ensure_system_ca(runner.as_ref(), &cert_serial, &filename, &cert_pem)
            .map(|_| ())
            .map_err(|e| e.to_string())
    })
    .await
    .map_err(|e| e.to_string())??;
    Ok(())
}

pub fn pick_port(port: Option<u16>) -> Result<u16, String> {
    match port {
        Some(p) => Ok(p),
        None => Ok(std::net::TcpListener::bind("127.0.0.1:0")
            .and_then(|l| l.local_addr())
            .map_err(|e| e.to_string())?
            .port()),
    }
}

pub fn body_cap(body_cap: Option<usize>) -> usize {
    body_cap.unwrap_or(DEFAULT_BODY_CAP)
}

pub fn metro_bypass(port: u16, capture_metro: bool) -> bh_proxy::MetroBypass {
    bh_proxy::MetroBypass {
        port,
        enabled: !capture_metro,
    }
}

pub fn set_up_device(
    runner: &dyn CommandRunner,
    dir: &Path,
    serial: &str,
    port: u16,
    metro_port: u16,
    package: Option<String>,
) -> Result<DeviceSetup, String> {
    let device = bh_device::AdbDevice::new(runner, serial);
    let companion_package = match package {
        Some(package) if !bh_device::is_emulator_serial(serial) => {
            let version =
                bh_device::companion::installed_version(runner, serial).map_err(|e| e.to_string())?;
            bh_device::companion::use_companion(serial, version.as_deref(), Some(&package))
                .then_some(package)
        }
        _ => None,
    };
    if crate::companion_session::recorded(dir).contains(serial) {
        let _ = crate::companion_session::stop(runner, Some(dir), serial);
    }
    if !bh_device::is_emulator_serial(serial) {
        device.reverse(port).map_err(|e| e.to_string())?;
        let _ = device.reverse(metro_port);
    }
    if let Some(package) = companion_package {
        crate::proxy_restore::release_device(runner, Some(dir), serial, None);
        crate::companion_session::record(dir, serial)
            .map_err(|e| format!("cannot save the companion session: {e}"))?;
        if let Err(e) = bh_device::companion::start(
            runner,
            serial,
            &package,
            port,
            COMPANION_ATTEMPTS,
            COMPANION_INTERVAL,
        ) {
            let _ = crate::companion_session::stop(runner, Some(dir), serial);
            let _ = device.remove_reverse(port);
            return Err(e.to_string());
        }
        return Ok(DeviceSetup::Companion);
    }
    let current = device.current_proxy().map_err(|e| e.to_string())?;
    let previous = crate::proxy_restore::previous_to_save(
        current.as_deref(),
        crate::proxy_restore::lookup(dir, serial),
    );
    crate::proxy_restore::remember(dir, serial, previous)
        .map_err(|e| format!("cannot save the current device proxy: {e}"))?;
    device
        .set_proxy(crate::hosts::proxy_host(serial), port)
        .map_err(|e| e.to_string())?;
    Ok(DeviceSetup::Proxy)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn an_explicit_port_is_kept() {
        assert_eq!(pick_port(Some(8123)).unwrap(), 8123);
    }

    #[test]
    fn a_missing_port_picks_a_free_one() {
        assert_ne!(pick_port(None).unwrap(), 0);
    }

    #[test]
    fn body_cap_defaults_to_256_kib() {
        assert_eq!(body_cap(None), 256 * 1024);
        assert_eq!(body_cap(Some(10)), 10);
    }

    #[test]
    fn metro_is_bypassed_unless_it_is_captured() {
        assert!(metro_bypass(8081, false).enabled);
        assert!(!metro_bypass(8081, true).enabled);
        assert_eq!(metro_bypass(8081, true).port, 8081);
    }
}
