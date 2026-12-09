use bh_agent::AgentStore;
use bh_device::{CommandRunner, RealRunner};
use bh_screenmap::touch::{self, Touches};
use bh_screenmap::ui::{self, Dump};
use bh_screenmap::Event;
use std::collections::VecDeque;
use std::io::{BufRead, BufReader};
use std::process::{Child, Command, Stdio};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::mpsc::{Receiver, RecvTimeoutError, Sender};
use std::sync::{Arc, Mutex};
use std::time::Duration;

const SETTLE_MS: f64 = 700.0;
const FLUSH_MS: f64 = 5000.0;
const HISTORY: usize = 8;
const RAW_LIMIT: usize = 500;
const POLL: Duration = Duration::from_millis(100);

fn host_now_ms() -> f64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .unwrap_or_default()
        .as_secs_f64()
        * 1000.0
}

fn raw_text(stdout: &str, stderr: &str) -> String {
    let text = if stderr.trim().is_empty() {
        stdout
    } else {
        stderr
    };
    text.trim().chars().take(RAW_LIMIT).collect()
}

struct Shot {
    finished_at: f64,
    dump: Dump,
}

pub struct Recorder<'a> {
    runner: &'a dyn CommandRunner,
    store: Arc<AgentStore>,
    serial: String,
    clock: Box<dyn Fn() -> f64 + 'a>,
    touches: Option<Touches>,
    offset: f64,
    history: VecDeque<Shot>,
    due: Option<f64>,
    last_flush: f64,
    idle: bool,
    setup_error: Option<String>,
    dump_error: Option<String>,
}

impl<'a> Recorder<'a> {
    pub fn new(
        runner: &'a dyn CommandRunner,
        store: Arc<AgentStore>,
        serial: &str,
        clock: impl Fn() -> f64 + 'a,
    ) -> Self {
        let last_flush = clock();
        Recorder {
            runner,
            store,
            serial: serial.to_string(),
            clock: Box::new(clock),
            touches: None,
            offset: 0.0,
            history: VecDeque::new(),
            due: None,
            last_flush,
            idle: false,
            setup_error: None,
            dump_error: None,
        }
    }

    pub fn idle(&self) -> bool {
        self.idle
    }

    pub fn start(&mut self) {
        let probe = self.adb(&["shell", "getevent", "-p"]);
        let ranges = match probe {
            Ok(out) => touch::parse_all_ranges(&out),
            Err(e) => return self.give_up(format!("cannot read touch devices: {e}")),
        };
        if ranges.is_empty() {
            return self.give_up("no touch input device found on the device".into());
        }
        self.touches = Some(Touches::new(&ranges));
        let date = self.adb(&["shell", "date", "+%s%3N"]);
        let device_ms = match date.as_ref().map(|out| out.trim().parse::<i64>()) {
            Ok(Ok(ms)) => ms as f64,
            Ok(Err(_)) => {
                let raw = date.unwrap_or_default();
                return self.give_up(format!("cannot read the device clock: {}", raw.trim()));
            }
            Err(e) => return self.give_up(format!("cannot read the device clock: {e}")),
        };
        self.offset = device_ms - (self.clock)();
        self.store.screenmap_set_clock(self.offset);
        self.snapshot();
    }

    fn give_up(&mut self, error: String) {
        self.idle = true;
        self.setup_error = Some(error);
        self.publish_error();
    }

    fn adb(&self, args: &[&str]) -> Result<String, String> {
        let mut full = vec!["-s", self.serial.as_str()];
        full.extend_from_slice(args);
        match self.runner.run(&full) {
            Ok(out) if out.success => Ok(out.stdout),
            Ok(out) => Err(raw_text(&out.stdout, &out.stderr)),
            Err(e) => Err(e.to_string()),
        }
    }

    fn publish_error(&self) {
        let error = self.setup_error.clone().or_else(|| self.dump_error.clone());
        self.store.screenmap_set_tap_error(error);
    }

    fn accepts(&self, package: &str) -> bool {
        let app = self.store.screenmap_app();
        app.is_empty() || app == package
    }

    pub fn snapshot(&mut self) {
        let result = match self.runner.run(&[
            "-s",
            &self.serial,
            "exec-out",
            "uiautomator",
            "dump",
            "/dev/tty",
        ]) {
            Ok(out) if out.success => ui::parse_dump(&out.stdout).ok_or_else(|| {
                let raw = raw_text(&out.stdout, &out.stderr);
                if raw.trim() == "Killed" {
                    format!("uiautomator dump was killed, another UI automation tool on the device (for example Argent) is holding the UI automation service: {raw}")
                } else {
                    format!("unreadable UI dump: {raw}")
                }
            }),
            Ok(out) => Err(raw_text(&out.stdout, &out.stderr)),
            Err(e) => Err(e.to_string()),
        };
        let finished_at = (self.clock)();
        match result {
            Ok(dump) => {
                self.dump_error = None;
                self.store.screenmap_note_package(&dump.package);
                if self.accepts(&dump.package) {
                    self.store.screenmap_push(Event::Snapshot {
                        time: finished_at + self.offset,
                        elements: ui::seen(&dump),
                    });
                }
                self.history.push_back(Shot { finished_at, dump });
                while self.history.len() > HISTORY {
                    self.history.pop_front();
                }
            }
            Err(error) => self.dump_error = Some(error),
        }
        self.publish_error();
    }

    pub fn feed_line(&mut self, arrival: f64, line: &str) {
        let Some(touch) = self.touches.as_mut().and_then(|touches| touches.feed(line)) else {
            return;
        };
        self.due = Some(arrival + SETTLE_MS);
        if !touch::is_tap(&touch) {
            return;
        }
        let resolved = self
            .history
            .iter()
            .rev()
            .find(|shot| shot.finished_at <= arrival && self.accepts(&shot.dump.package))
            .and_then(|shot| ui::resolve(&shot.dump, touch.x, touch.y));
        if let Some(element) = resolved {
            self.store.screenmap_push(Event::Tap {
                time: arrival + self.offset,
                element,
            });
        }
    }

    pub fn poke(&mut self, now: f64) {
        if !self.idle {
            self.due = Some(self.due.map_or(now, |due| due.min(now)));
        }
    }

    pub fn stream_ended(&mut self, detail: &str) {
        let detail = detail.trim();
        let error = if detail.is_empty() {
            "getevent stopped".to_string()
        } else {
            format!("getevent stopped: {detail}")
        };
        self.give_up(error);
    }

    pub fn tick(&mut self, now: f64) {
        if self.idle {
            return;
        }
        if self.due.is_some_and(|due| due <= now) {
            self.due = None;
            self.snapshot();
        }
        if now - self.last_flush >= FLUSH_MS {
            self.last_flush = now;
            self.store.screenmap_flush();
        }
    }

    pub fn finish(&mut self) {
        self.store.screenmap_flush();
    }
}

enum Message {
    Line(f64, String),
    Ended(String),
    Poke,
}

pub struct TapTask {
    stop: Arc<AtomicBool>,
    tx: Sender<Message>,
    child: Arc<Mutex<Option<Child>>>,
    worker: Option<std::thread::JoinHandle<()>>,
}

impl TapTask {
    pub fn spawn(store: Arc<AgentStore>, serial: String) -> Option<TapTask> {
        let runner = Arc::new(RealRunner::discover().ok()?);
        let stop = Arc::new(AtomicBool::new(false));
        let child = Arc::new(Mutex::new(None));
        let (tx, rx) = std::sync::mpsc::channel();
        let worker = {
            let (stop, child, tx) = (stop.clone(), child.clone(), tx.clone());
            std::thread::spawn(move || work(runner, store, serial, stop, child, tx, rx))
        };
        Some(TapTask {
            stop,
            tx,
            child,
            worker: Some(worker),
        })
    }

    pub fn poke(&self) {
        let _ = self.tx.send(Message::Poke);
    }

    pub fn stop(mut self) {
        self.shutdown();
    }

    fn shutdown(&mut self) {
        self.stop.store(true, Ordering::SeqCst);
        if let Some(mut child) = self.child.lock().unwrap().take() {
            let _ = child.kill();
            let _ = child.wait();
        }
        if let Some(worker) = self.worker.take() {
            let _ = worker.join();
        }
    }
}

impl Drop for TapTask {
    fn drop(&mut self) {
        self.shutdown();
    }
}

fn work(
    runner: Arc<RealRunner>,
    store: Arc<AgentStore>,
    serial: String,
    stop: Arc<AtomicBool>,
    child_slot: Arc<Mutex<Option<Child>>>,
    tx: Sender<Message>,
    rx: Receiver<Message>,
) {
    let mut recorder = Recorder::new(runner.as_ref(), store, &serial, host_now_ms);
    recorder.start();
    if !recorder.idle() && !stop.load(Ordering::SeqCst) {
        match spawn_getevent(&runner, &serial) {
            Ok(mut child) => {
                let stdout = child.stdout.take();
                let stderr = child.stderr.take();
                let mut slot = child_slot.lock().unwrap();
                if stop.load(Ordering::SeqCst) {
                    let _ = child.kill();
                    let _ = child.wait();
                } else {
                    *slot = Some(child);
                    drop(slot);
                    if let Some(stdout) = stdout {
                        let tx = tx.clone();
                        std::thread::spawn(move || read_stream(stdout, stderr, tx));
                    }
                }
            }
            Err(e) => recorder.stream_ended(&e),
        }
    }
    while !stop.load(Ordering::SeqCst) {
        match rx.recv_timeout(POLL) {
            Ok(Message::Line(at, line)) => recorder.feed_line(at, &line),
            Ok(Message::Poke) => recorder.poke(host_now_ms()),
            Ok(Message::Ended(detail)) => {
                if !stop.load(Ordering::SeqCst) {
                    recorder.stream_ended(&detail);
                }
            }
            Err(RecvTimeoutError::Timeout) => {}
            Err(RecvTimeoutError::Disconnected) => break,
        }
        if !stop.load(Ordering::SeqCst) {
            recorder.tick(host_now_ms());
        }
    }
    recorder.finish();
}

fn spawn_getevent(runner: &RealRunner, serial: &str) -> Result<Child, String> {
    Command::new(runner.adb_path())
        .args(["-s", serial, "shell", "getevent", "-lt"])
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .map_err(|e| format!("cannot start adb getevent: {e}"))
}

fn read_stream(
    stdout: std::process::ChildStdout,
    stderr: Option<std::process::ChildStderr>,
    tx: Sender<Message>,
) {
    let mut reader = BufReader::new(stdout);
    let mut buf = Vec::new();
    loop {
        buf.clear();
        match reader.read_until(b'\n', &mut buf) {
            Ok(0) | Err(_) => break,
            Ok(_) => {
                let arrival = host_now_ms();
                let line = String::from_utf8_lossy(&buf).trim_end().to_string();
                if tx.send(Message::Line(arrival, line)).is_err() {
                    return;
                }
            }
        }
    }
    let mut detail = String::new();
    if let Some(mut stderr) = stderr {
        let _ = std::io::Read::read_to_string(&mut stderr, &mut detail);
    }
    let _ = tx.send(Message::Ended(detail));
}

#[cfg(test)]
mod tests {
    use super::*;
    use bh_agent::AgentLimits;
    use bh_device::FakeRunner;
    use std::cell::Cell;
    use std::rc::Rc;

    const PROBE: &str = "add device 2: /dev/input/event1\n  name:     \"virtio_input_multi_touch_1\"\n  events:\n    ABS (0003): 0035  : value 0, min 0, max 32767, fuzz 0, flat 0, resolution 0\n                0036  : value 0, min 0, max 32767, fuzz 0, flat 0, resolution 0\n";

    fn dump(package: &str) -> String {
        format!(
            r#"<?xml version='1.0' encoding='UTF-8' standalone='yes' ?><hierarchy rotation="0"><node index="0" text="" resource-id="" class="android.widget.FrameLayout" package="{package}" content-desc="" clickable="false" bounds="[0,0][1280,2856]"><node index="0" text="Pick" resource-id="txt_select_title" class="android.widget.TextView" package="{package}" content-desc="" clickable="false" bounds="[316,1121][963,1227]" /><node index="2" text="" resource-id="btn_select_next" class="android.view.ViewGroup" package="{package}" content-desc="" clickable="true" bounds="[502,1879][779,2023]" /></node></hierarchy>UI hierchary dumped to: /dev/tty"#
        )
    }

    fn event(time: &str, code: &str, value: &str) -> String {
        format!("[{time:>17}] /dev/input/event1: EV_ABS       {code:<20} {value}")
    }

    fn touch(down: &str, x: &str, y: &str, up: &str) -> Vec<String> {
        vec![
            event(down, "ABS_MT_TRACKING_ID", "00000000"),
            event(down, "ABS_MT_POSITION_X", x),
            event(down, "ABS_MT_POSITION_Y", y),
            event(up, "ABS_MT_TRACKING_ID", "ffffffff"),
        ]
    }

    fn swipe() -> Vec<String> {
        vec![
            event("2.000000", "ABS_MT_TRACKING_ID", "00000000"),
            event("2.000000", "ABS_MT_POSITION_X", "00004000"),
            event("2.000000", "ABS_MT_POSITION_Y", "00002000"),
            event("2.100000", "ABS_MT_POSITION_X", "00004000"),
            event("2.100000", "ABS_MT_POSITION_Y", "00006000"),
            event("2.200000", "ABS_MT_TRACKING_ID", "ffffffff"),
        ]
    }

    fn store(app: &str) -> Arc<AgentStore> {
        let store = Arc::new(AgentStore::new(AgentLimits::default()));
        let app = app.to_string();
        store.set_screenmap_options(move || bh_screenmap::Options {
            app: app.clone(),
            ..Default::default()
        });
        store.screenmap_begin("emulator-5554", None);
        store
    }

    fn ready<'a>(
        runner: &'a FakeRunner,
        store: &Arc<AgentStore>,
        clock: &Rc<Cell<f64>>,
    ) -> Recorder<'a> {
        runner.enqueue_ok(PROBE);
        runner.enqueue_ok("1700000000500\n");
        runner.enqueue_ok(&dump("com.app"));
        let mut recorder = Recorder::new(runner, store.clone(), "emulator-5554", {
            let clock = clock.clone();
            move || clock.get()
        });
        recorder.start();
        recorder
    }

    fn start_clock() -> Rc<Cell<f64>> {
        Rc::new(Cell::new(1_700_000_000_000.0))
    }

    fn feed(recorder: &mut Recorder, arrival: f64, lines: &[String]) {
        for line in lines {
            recorder.feed_line(arrival, line);
        }
    }

    fn element_taps(store: &Arc<AgentStore>, screen: &str, id: &str) -> u64 {
        store
            .screenmap_status(None)
            .map
            .screens
            .iter()
            .find(|s| s.name == screen)
            .and_then(|s| s.elements.iter().find(|e| e.id == id))
            .map(|e| e.taps)
            .unwrap_or(0)
    }

    fn element_known(store: &Arc<AgentStore>, screen: &str, id: &str) -> bool {
        store
            .screenmap_status(None)
            .map
            .screens
            .iter()
            .find(|s| s.name == screen)
            .is_some_and(|s| s.elements.iter().any(|e| e.id == id))
    }

    fn open_screen(store: &Arc<AgentStore>, at: f64) {
        store.screenmap_push(Event::Screen {
            time: at,
            name: "HOME".into(),
        });
    }

    #[test]
    fn start_reads_the_touch_devices_the_device_clock_and_one_snapshot() {
        let runner = FakeRunner::new();
        let store = store("com.app");
        let recorder = ready(&runner, &store, &start_clock());
        assert!(!recorder.idle());
        let calls = runner.calls.lock().unwrap().clone();
        assert_eq!(
            calls,
            vec![
                vec!["-s", "emulator-5554", "shell", "getevent", "-p"],
                vec!["-s", "emulator-5554", "shell", "date", "+%s%3N"],
                vec![
                    "-s",
                    "emulator-5554",
                    "exec-out",
                    "uiautomator",
                    "dump",
                    "/dev/tty"
                ],
            ]
        );
        assert_eq!(store.screenmap_clock(), 500.0);
        assert_eq!(store.screenmap_status(None).tap_error, None);
    }

    #[test]
    fn no_touch_device_sets_the_error_and_idles() {
        let runner = FakeRunner::new();
        runner.enqueue_ok("add device 1: /dev/input/event0\n  events:\n    KEY (0001): 0074\n");
        let store = store("com.app");
        let mut recorder = Recorder::new(&runner, store.clone(), "emulator-5554", || 0.0);
        recorder.start();
        assert!(recorder.idle());
        assert_eq!(runner.calls.lock().unwrap().len(), 1);
        let error = store.screenmap_status(None).tap_error.unwrap();
        assert!(error.contains("no touch input device"), "{error}");
        recorder.poke(10.0);
        recorder.tick(10_000.0);
        assert_eq!(runner.calls.lock().unwrap().len(), 1);
    }

    #[test]
    fn a_tap_resolves_against_the_snapshot_taken_before_it() {
        let runner = FakeRunner::new();
        let store = store("com.app");
        let mut recorder = ready(&runner, &store, &start_clock());
        open_screen(&store, 1_700_000_000_500.0);
        feed(
            &mut recorder,
            1_700_000_001_000.0,
            &touch("5.000000", "00003fe5", "0000349d", "5.050000"),
        );
        assert_eq!(element_taps(&store, "HOME", "txt_select_title"), 1);
        assert!(element_known(&store, "HOME", "btn_select_next"));
    }

    #[test]
    fn a_tap_before_any_snapshot_is_dropped() {
        let runner = FakeRunner::new();
        runner.enqueue_ok(PROBE);
        runner.enqueue_ok("1700000000500\n");
        runner.enqueue_fail("error: device offline");
        let store = store("com.app");
        let mut recorder = Recorder::new(&runner, store.clone(), "emulator-5554", || {
            1_700_000_000_000.0
        });
        recorder.start();
        open_screen(&store, 1_700_000_000_500.0);
        feed(
            &mut recorder,
            1_700_000_001_000.0,
            &touch("5.000000", "00003fe5", "0000349d", "5.050000"),
        );
        assert_eq!(element_taps(&store, "HOME", "txt_select_title"), 0);
    }

    #[test]
    fn a_snapshot_finished_after_the_touch_does_not_resolve_it() {
        let runner = FakeRunner::new();
        let store = store("com.app");
        let clock = Rc::new(Cell::new(1_700_000_005_000.0));
        let mut recorder = ready(&runner, &store, &clock);
        open_screen(&store, 1_700_000_000_500.0);
        feed(
            &mut recorder,
            1_700_000_001_000.0,
            &touch("5.000000", "00003fe5", "0000349d", "5.050000"),
        );
        assert_eq!(element_taps(&store, "HOME", "txt_select_title"), 0);
    }

    #[test]
    fn a_failed_dump_keeps_the_previous_snapshot_and_reports_the_raw_text() {
        let runner = FakeRunner::new();
        let store = store("com.app");
        let clock = start_clock();
        let mut recorder = ready(&runner, &store, &clock);
        runner.enqueue_fail("adb: device 'emulator-5554' not found");
        clock.set(1_700_000_002_000.0);
        recorder.snapshot();
        let error = store.screenmap_status(None).tap_error.unwrap();
        assert!(
            error.contains("device 'emulator-5554' not found"),
            "{error}"
        );
        open_screen(&store, 1_700_000_002_500.0);
        feed(
            &mut recorder,
            1_700_000_003_000.0,
            &touch("9.000000", "00003fe5", "0000349d", "9.050000"),
        );
        assert_eq!(element_taps(&store, "HOME", "txt_select_title"), 1);
        runner.enqueue_ok(&dump("com.app"));
        recorder.snapshot();
        assert_eq!(store.screenmap_status(None).tap_error, None);
    }

    #[test]
    fn an_unparsable_dump_reports_its_text() {
        let runner = FakeRunner::new();
        runner.enqueue_ok("ERROR: null root node returned by UiTestAutomationBridge.");
        let store = store("com.app");
        let mut recorder = Recorder::new(&runner, store.clone(), "emulator-5554", || 0.0);
        recorder.snapshot();
        let error = store.screenmap_status(None).tap_error.unwrap();
        assert!(error.contains("null root node"), "{error}");
    }

    #[test]
    fn a_snapshot_of_another_package_is_ignored_when_the_app_is_known() {
        let runner = FakeRunner::new();
        let store = store("com.app");
        runner.enqueue_ok(&dump("com.other"));
        let mut recorder = Recorder::new(&runner, store.clone(), "emulator-5554", || {
            1_700_000_000_000.0
        });
        open_screen(&store, 1.0);
        recorder.snapshot();
        assert!(!element_known(&store, "HOME", "btn_select_next"));
        runner.enqueue_ok(&dump("com.app"));
        recorder.snapshot();
        assert!(element_known(&store, "HOME", "btn_select_next"));
    }

    #[test]
    fn a_snapshot_names_the_app_only_after_a_screen_was_seen() {
        let runner = FakeRunner::new();
        let store = store("");
        runner.enqueue_ok(&dump("com.launcher"));
        runner.enqueue_ok(&dump("com.found"));
        let mut recorder = Recorder::new(&runner, store.clone(), "emulator-5554", || 1.0);
        recorder.snapshot();
        assert_eq!(store.screenmap_app(), "");
        store.screenmap_push(Event::Screen { time: 1.0, name: "HOME".into() });
        recorder.snapshot();
        assert_eq!(store.screenmap_app(), "com.found");
    }

    #[test]
    fn a_swipe_produces_no_tap_but_schedules_a_snapshot() {
        let runner = FakeRunner::new();
        let store = store("com.app");
        let mut recorder = ready(&runner, &store, &start_clock());
        let before = runner.calls.lock().unwrap().len();
        open_screen(&store, 1_700_000_000_500.0);
        feed(&mut recorder, 1_700_000_001_000.0, &swipe());
        assert_eq!(element_taps(&store, "HOME", "txt_select_title"), 0);
        recorder.tick(1_700_000_001_300.0);
        assert_eq!(runner.calls.lock().unwrap().len(), before);
        runner.enqueue_ok(&dump("com.app"));
        recorder.tick(1_700_000_001_700.0);
        let calls = runner.calls.lock().unwrap().clone();
        assert_eq!(calls.len(), before + 1);
        assert_eq!(
            calls.last().unwrap()[2..],
            ["exec-out", "uiautomator", "dump", "/dev/tty"]
        );
    }

    #[test]
    fn a_new_touch_restarts_the_wait_and_a_poke_snapshots_at_once() {
        let runner = FakeRunner::new();
        let store = store("com.app");
        let mut recorder = ready(&runner, &store, &start_clock());
        let before = runner.calls.lock().unwrap().len();
        feed(&mut recorder, 1_700_000_001_000.0, &swipe());
        feed(&mut recorder, 1_700_000_001_500.0, &swipe());
        recorder.tick(1_700_000_002_100.0);
        assert_eq!(runner.calls.lock().unwrap().len(), before);
        runner.enqueue_ok(&dump("com.app"));
        recorder.tick(1_700_000_002_300.0);
        assert_eq!(runner.calls.lock().unwrap().len(), before + 1);
        runner.enqueue_ok(&dump("com.app"));
        recorder.poke(1_700_000_003_000.0);
        recorder.tick(1_700_000_003_000.0);
        assert_eq!(runner.calls.lock().unwrap().len(), before + 2);
    }

    #[test]
    fn killed_dump_names_the_competing_automation_tool() {
        let store = Arc::new(AgentStore::new(AgentLimits::default()));
        store.screenmap_begin("emulator-5554", None);
        let runner = FakeRunner::new();
        runner.enqueue_ok("Killed \n");
        let mut recorder = Recorder::new(&runner, store.clone(), "emulator-5554", || 0.0);
        recorder.snapshot();
        let error = store.screenmap_status(None).tap_error.unwrap();
        assert!(error.contains("Argent"));
        assert!(error.ends_with("Killed"));
    }
}
