use bh_device::CommandRunner;
use std::path::{Path, PathBuf};

pub fn screens_dir(app_dir: &Path) -> PathBuf {
    app_dir.join("screenmap").join("screens")
}

pub fn capture(
    runner: &impl CommandRunner,
    serial: &str,
    dir: &Path,
    app: &str,
    name: &str,
) -> Result<PathBuf, String> {
    std::fs::create_dir_all(dir).map_err(|e| e.to_string())?;
    let raw = dir.join(format!("capture.{}.{}.png", std::process::id(), bh_screenmap::screens::key(name)));
    let result = runner
        .run_to_file(&["-s", serial, "exec-out", "screencap -p"], &raw)
        .map_err(|e| e.to_string())
        .and_then(|out| if out.success { Ok(()) } else { Err(out.stderr) })
        .and_then(|()| std::fs::read(&raw).map_err(|e| e.to_string()))
        .and_then(|bytes| bh_screenmap::screens::store(dir, app, name, &bytes));
    let _ = std::fs::remove_file(&raw);
    result
}

pub fn adopt(dir: &Path, app: &str, name: &str) -> bool {
    let from = bh_screenmap::screens::screen_file(dir, "", name);
    let to = bh_screenmap::screens::screen_file(dir, app, name);
    if app.trim().is_empty() || !from.exists() {
        return false;
    }
    to.parent().is_some_and(|parent| std::fs::create_dir_all(parent).is_ok())
        && std::fs::rename(&from, &to).is_ok()
}

#[cfg(test)]
mod tests {
    use super::*;
    use bh_device::FakeRunner;

    #[test]
    fn adopt_moves_an_unnamed_screenshot_to_its_app() {
        let dir = std::env::temp_dir().join(format!("bh-adopt-{}", std::process::id()));
        let unnamed = bh_screenmap::screens::screen_file(&dir, "", "HOME");
        std::fs::create_dir_all(unnamed.parent().unwrap()).unwrap();
        std::fs::write(&unnamed, b"png").unwrap();
        assert!(!adopt(&dir, "", "HOME"));
        assert!(!adopt(&dir, "com.app", "CART"));
        assert!(adopt(&dir, "com.app", "HOME"));
        assert!(!unnamed.exists());
        assert_eq!(std::fs::read(bh_screenmap::screens::screen_file(&dir, "com.app", "HOME")).unwrap(), b"png");
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn capture_asks_adb_for_a_screencap_of_the_device() {
        let dir = std::env::temp_dir().join(format!("bh-capture-{}", std::process::id()));
        let runner = FakeRunner::new();
        runner.enqueue_ok("not a png");
        assert!(capture(&runner, "emulator-5554", &dir, "app", "HOME").is_err());
        assert_eq!(
            runner.calls.lock().unwrap()[0],
            ["-s", "emulator-5554", "exec-out", "screencap -p"]
        );
        assert_eq!(std::fs::read_dir(&dir).unwrap().count(), 0);
        let _ = std::fs::remove_dir_all(&dir);
    }
}
