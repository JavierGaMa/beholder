use bh_core::types::{HttpExchange, Timing, TrafficEvent};
use bh_console::LogLine;
use serde_json::{json, Value};
use std::collections::{BTreeSet, VecDeque};
use std::sync::Mutex;

pub struct AgentLimits {
    pub ring_requests: usize,
    pub console_lines: usize,
    pub max_body_chars: usize,
}

impl Default for AgentLimits {
    fn default() -> Self {
        AgentLimits { ring_requests: 5000, console_lines: 200, max_body_chars: 2048 }
    }
}

#[derive(Default)]
pub struct Focus {
    pub serial: Option<String>,
    pub avd: Option<String>,
    pub capture_on: bool,
    pub app: Option<String>,
}

#[derive(Clone)]
pub enum StatusFilter {
    Failed,
    All,
}

impl Default for StatusFilter {
    fn default() -> Self {
        StatusFilter::Failed
    }
}

impl StatusFilter {
    pub fn parse(s: Option<&str>) -> Self {
        match s {
            Some("all") => StatusFilter::All,
            _ => StatusFilter::Failed,
        }
    }
}

#[derive(Clone)]
pub struct ReqQuery {
    pub status: StatusFilter,
    pub search: Option<String>,
    pub host: Option<String>,
    pub since_id: u64,
    pub limit: usize,
}

impl Default for ReqQuery {
    fn default() -> Self {
        ReqQuery { status: StatusFilter::Failed, search: None, host: None, since_id: 0, limit: 50 }
    }
}

#[derive(Clone)]
pub struct ConsoleQuery {
    pub min_level: Option<String>,
    pub search: Option<String>,
    pub limit: usize,
}

impl Default for ConsoleQuery {
    fn default() -> Self {
        ConsoleQuery { min_level: None, search: None, limit: 100 }
    }
}

pub fn is_failed(ex: &HttpExchange) -> bool {
    match &ex.response {
        Some(r) => r.status >= 400,
        None => ex.error.is_some(),
    }
}

#[derive(Debug, Default, Clone, PartialEq, serde::Serialize)]
pub struct SessionTotals {
    pub count: u64,
    pub failed: u64,
    pub wire_bytes_in: u64,
    pub bytes_out: u64,
}

#[derive(Debug, PartialEq, serde::Serialize)]
pub struct DomainStat {
    pub host: String,
    pub count: u64,
    pub failed: u64,
    pub wire_bytes_in: u64,
    pub bytes_out: u64,
    pub p95_ms: Option<u64>,
}

fn wire_bytes_in(ex: &HttpExchange) -> u64 {
    ex.response
        .as_ref()
        .and_then(|r| r.body.as_ref())
        .map(|b| b.wire_size.unwrap_or(b.size) as u64)
        .unwrap_or(0)
}

fn percentile(sorted: &[u64], p: u64) -> Option<u64> {
    if sorted.is_empty() {
        return None;
    }
    let rank = ((p as f64 / 100.0) * sorted.len() as f64).ceil() as usize;
    Some(sorted[rank.saturating_sub(1).min(sorted.len() - 1)])
}

pub fn top_domains<'a>(
    exchanges: impl IntoIterator<Item = &'a HttpExchange>,
    limit: usize,
) -> Vec<DomainStat> {
    use std::collections::BTreeMap;
    let mut acc: BTreeMap<String, (u64, u64, u64, u64, Vec<u64>)> = BTreeMap::new();
    for ex in exchanges {
        let entry = acc.entry(ex.request.host.clone()).or_default();
        entry.0 += 1;
        if is_failed(ex) {
            entry.1 += 1;
        }
        entry.2 += wire_bytes_in(ex);
        entry.3 += ex.request.body.as_ref().map(|b| b.size as u64).unwrap_or(0);
        if let Some(t) = ex.timing.total_ms {
            entry.4.push(t);
        }
    }
    let mut rows: Vec<DomainStat> = acc
        .into_iter()
        .map(|(host, mut e)| {
            e.4.sort_unstable();
            DomainStat {
                host,
                count: e.0,
                failed: e.1,
                wire_bytes_in: e.2,
                bytes_out: e.3,
                p95_ms: percentile(&e.4, 95),
            }
        })
        .collect();
    rows.sort_by(|a, b| b.wire_bytes_in.cmp(&a.wire_bytes_in).then(a.host.cmp(&b.host)));
    rows.truncate(limit);
    rows
}

#[derive(Debug, Default, Clone, PartialEq, serde::Serialize)]
pub struct AgentConnections {
    pub active: u64,
    pub last_seen_ms: Option<u64>,
    pub total: u64,
}

fn now_ms() -> u64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .unwrap_or_default()
        .as_millis() as u64
}

type ScreenmapOptions = Box<dyn Fn() -> bh_screenmap::Options + Send + Sync>;
type RequestHook = Box<dyn Fn(&bh_core::types::HttpRequest) + Send + Sync>;

const SOURCE_TTL: std::time::Duration = std::time::Duration::from_secs(10);

struct SourceRead {
    project: String,
    at: std::time::Instant,
    result: Result<bh_screenmap::ScreenMap, String>,
}

#[derive(serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ScreenMapStatus {
    pub map: bh_screenmap::ScreenMap,
    pub project_error: Option<String>,
}

pub struct AgentStore {
    screenmap_options: Mutex<ScreenmapOptions>,
    request_hook: Mutex<Option<RequestHook>>,
    screenmap_source: Mutex<Option<SourceRead>>,
    pub limits: AgentLimits,
    focus: Mutex<Focus>,
    exchanges: Mutex<VecDeque<HttpExchange>>,
    pinned_req: Mutex<BTreeSet<u64>>,
    pinned_logs: Mutex<Vec<LogLine>>,
    console: Mutex<VecDeque<LogLine>>,
    session: Mutex<SessionTotals>,
    snapshots: Mutex<Vec<Value>>,
    databases: Mutex<Vec<Value>>,
    connections: Mutex<AgentConnections>,
}

impl AgentStore {
    pub fn new(limits: AgentLimits) -> Self {
        AgentStore {
            screenmap_options: Mutex::new(Box::new(bh_screenmap::Options::default)),
            request_hook: Mutex::new(None),
            screenmap_source: Mutex::new(None),
            limits,
            focus: Mutex::new(Focus::default()),
            exchanges: Mutex::new(VecDeque::new()),
            pinned_req: Mutex::new(BTreeSet::new()),
            pinned_logs: Mutex::new(Vec::new()),
            console: Mutex::new(VecDeque::new()),
            session: Mutex::new(SessionTotals::default()),
            snapshots: Mutex::new(Vec::new()),
            databases: Mutex::new(Vec::new()),
            connections: Mutex::new(AgentConnections::default()),
        }
    }

    pub fn set_screenmap_options(
        &self,
        options: impl Fn() -> bh_screenmap::Options + Send + Sync + 'static,
    ) {
        *self.screenmap_options.lock().unwrap() = Box::new(options);
    }

    pub fn set_request_hook(&self, hook: impl Fn(&bh_core::types::HttpRequest) + Send + Sync + 'static) {
        *self.request_hook.lock().unwrap() = Some(Box::new(hook));
    }

    pub fn screenmap(&self) -> bh_screenmap::ScreenMap {
        self.screenmap_status().map
    }

    pub fn screenmap_status(&self) -> ScreenMapStatus {
        let mut options = (self.screenmap_options.lock().unwrap())();
        if options.app.is_empty() {
            options.app = self.focus_app().unwrap_or_default();
        }
        let declared = options.project.as_deref().filter(|p| !p.is_empty()).map(|p| self.declared(p));
        let exchanges = self.exchanges.lock().unwrap();
        let events: Vec<bh_screenmap::Event> = exchanges
            .iter()
            .flat_map(|e| bh_screenmap::signals(&e.request, &options.rule))
            .map(|(time, name)| bh_screenmap::Event::Screen { time, name })
            .collect();
        let info = bh_screenmap::SessionInfo { id: 0, ended_at: now_ms(), device: String::new() };
        let observed = bh_screenmap::observe(&events, &options.app, &info);
        match declared {
            Some(Ok(declared)) => ScreenMapStatus {
                map: bh_screenmap::merge(declared, observed),
                project_error: None,
            },
            Some(Err(error)) => ScreenMapStatus { map: observed, project_error: Some(error) },
            None => ScreenMapStatus { map: observed, project_error: None },
        }
    }

    fn declared(&self, project: &str) -> Result<bh_screenmap::ScreenMap, String> {
        let mut cache = self.screenmap_source.lock().unwrap();
        if let Some(read) = cache.as_ref().filter(|r| r.project == project && r.at.elapsed() < SOURCE_TTL) {
            return read.result.clone();
        }
        let result = bh_screenmap::source::read_project(std::path::Path::new(project));
        *cache = Some(SourceRead {
            project: project.to_string(),
            at: std::time::Instant::now(),
            result: result.clone(),
        });
        result
    }

    pub fn agent_conn_open(&self) {
        let mut c = self.connections.lock().unwrap();
        c.active += 1;
        c.total += 1;
        c.last_seen_ms = Some(now_ms());
    }

    pub fn agent_conn_close(&self) {
        let mut c = self.connections.lock().unwrap();
        c.active = c.active.saturating_sub(1);
    }

    pub fn connections(&self) -> AgentConnections {
        self.connections.lock().unwrap().clone()
    }

    pub fn register_database(&self, serial: &str, pkg: &str, db: &str, path: &str) {
        let mut list = self.databases.lock().unwrap();
        list.retain(|v| {
            !(v.get("serial").and_then(Value::as_str) == Some(serial)
                && v.get("pkg").and_then(Value::as_str) == Some(pkg)
                && v.get("db").and_then(Value::as_str) == Some(db))
        });
        list.push(serde_json::json!({
            "serial": serial,
            "pkg": pkg,
            "db": db,
            "path": path,
        }));
    }

    pub fn unregister_database(&self, serial: &str, pkg: &str, db: &str) {
        self.databases.lock().unwrap().retain(|v| {
            !(v.get("serial").and_then(Value::as_str) == Some(serial)
                && v.get("pkg").and_then(Value::as_str) == Some(pkg)
                && v.get("db").and_then(Value::as_str) == Some(db))
        });
    }

    pub fn database_path(&self, serial: &str, pkg: &str, db: &str) -> Option<String> {
        self.databases
            .lock()
            .unwrap()
            .iter()
            .find(|v| {
                v.get("serial").and_then(Value::as_str) == Some(serial)
                    && v.get("pkg").and_then(Value::as_str) == Some(pkg)
                    && v.get("db").and_then(Value::as_str) == Some(db)
            })
            .and_then(|v| v.get("path").and_then(Value::as_str))
            .map(|p| p.to_string())
    }

    pub fn databases_json(&self) -> Value {
        let list = self.databases.lock().unwrap();
        let rows: Vec<Value> = list
            .iter()
            .map(|v| {
                serde_json::json!({
                    "serial": v.get("serial").cloned().unwrap_or(Value::Null),
                    "pkg": v.get("pkg").cloned().unwrap_or(Value::Null),
                    "db": v.get("db").cloned().unwrap_or(Value::Null),
                })
            })
            .collect();
        serde_json::json!({ "databases": rows })
    }

    pub fn set_snapshots(&self, list: Value) {
        let list = match list {
            Value::Array(items) => items,
            _ => Vec::new(),
        };
        *self.snapshots.lock().unwrap() = list;
    }

    pub fn snapshots_json(&self) -> Value {
        let list = self.snapshots.lock().unwrap();
        let rows: Vec<Value> = list
            .iter()
            .map(|s| {
                serde_json::json!({
                    "id": s.get("id").cloned().unwrap_or(Value::Null),
                    "label": s.get("label").cloned().unwrap_or(Value::Null),
                    "created_at": s.get("createdAt").cloned().unwrap_or(Value::Null),
                    "count": s.get("totals").and_then(|t| t.get("count")).cloned().unwrap_or(Value::Null),
                    "wire_bytes_in": s.get("totals").and_then(|t| t.get("wireBytesIn")).cloned().unwrap_or(Value::Null),
                    "coverage": s.get("coverage").cloned().unwrap_or(Value::Null),
                })
            })
            .collect();
        serde_json::json!({ "snapshots": rows })
    }

    pub fn snapshot_detail(&self, id: &str) -> Option<Value> {
        self.snapshots
            .lock()
            .unwrap()
            .iter()
            .find(|s| s.get("id").and_then(Value::as_str) == Some(id))
            .cloned()
    }

    pub fn set_target(&self, serial: Option<String>, avd: Option<String>) {
        let mut f = self.focus.lock().unwrap();
        f.serial = serial;
        f.avd = avd;
    }

    pub fn set_capture(&self, on: bool) {
        self.focus.lock().unwrap().capture_on = on;
    }

    pub fn set_focus_app(&self, package: Option<String>) {
        self.focus.lock().unwrap().app = package;
    }

    pub fn focus_app(&self) -> Option<String> {
        self.focus.lock().unwrap().app.clone()
    }

    pub fn pins_count(&self) -> usize {
        let requests = self.pinned_req.lock().unwrap().len();
        let logs = self.pinned_logs.lock().unwrap().len();
        requests + logs
    }

    pub fn pin_request(&self, id: u64) {
        self.pinned_req.lock().unwrap().insert(id);
    }

    pub fn unpin_request(&self, id: u64) {
        self.pinned_req.lock().unwrap().remove(&id);
    }

    pub fn pin_log(&self, line: LogLine) {
        let mut p = self.pinned_logs.lock().unwrap();
        if !p.iter().any(|l| l.ts_ms == line.ts_ms && l.message == line.message) {
            p.push(line);
        }
    }

    pub fn clear_pins(&self) {
        self.pinned_req.lock().unwrap().clear();
        self.pinned_logs.lock().unwrap().clear();
    }

    pub fn ingest_traffic(&self, ev: &TrafficEvent) {
        match ev {
            TrafficEvent::ExchangeStarted { id, request } => {
                let mut q = self.exchanges.lock().unwrap();
                q.push_back(HttpExchange {
                    id: *id,
                    request: request.clone(),
                    response: None,
                    error: None,
                    timing: Timing::default(),
                    protocol: String::new(),
                });
                while q.len() > self.limits.ring_requests {
                    q.pop_front();
                }
                drop(q);
                {
                    let mut st = self.session.lock().unwrap();
                    st.count += 1;
                    st.bytes_out += request.body.as_ref().map(|b| b.size as u64).unwrap_or(0);
                }
                if let Some(hook) = self.request_hook.lock().unwrap().as_ref() {
                    hook(request);
                }
            }
            TrafficEvent::ExchangeCompleted { id, response, timing, protocol } => {
                let mut q = self.exchanges.lock().unwrap();
                if let Some(ex) = q.iter_mut().rev().find(|e| e.id == *id) {
                    if ex.response.is_none() {
                        let mut st = self.session.lock().unwrap();
                        st.wire_bytes_in +=
                            response.body.as_ref().map(|b| b.wire_size.unwrap_or(b.size) as u64).unwrap_or(0);
                        if response.status >= 400 {
                            st.failed += 1;
                        }
                    }
                    ex.response = Some(response.clone());
                    ex.timing = timing.clone();
                    ex.protocol = protocol.clone();
                }
            }
            TrafficEvent::ExchangeFailed { id, error } => {
                let mut q = self.exchanges.lock().unwrap();
                if let Some(ex) = q.iter_mut().rev().find(|e| e.id == *id) {
                    if ex.response.is_none() && ex.error.is_none() {
                        self.session.lock().unwrap().failed += 1;
                    }
                    ex.error = Some(error.clone());
                }
            }
            TrafficEvent::Ws(_) => {}
        }
    }

    pub fn session_totals(&self) -> SessionTotals {
        self.session.lock().unwrap().clone()
    }

    pub fn metrics_json(&self) -> Value {
        let q = self.exchanges.lock().unwrap();
        let st = self.session.lock().unwrap();
        serde_json::json!({
            "session": {
                "count": st.count,
                "failed": st.failed,
                "wire_bytes_in": st.wire_bytes_in,
                "bytes_out": st.bytes_out,
            },
            "window": {
                "count": q.len(),
                "domains": top_domains(q.iter(), 10),
            }
        })
    }

    pub fn ingest_console(&self, line: &LogLine) {
        let mut q = self.console.lock().unwrap();
        q.push_back(line.clone());
        while q.len() > self.limits.console_lines {
            q.pop_front();
        }
    }

    pub fn query_requests(&self, q: &ReqQuery) -> Vec<HttpExchange> {
        let queue = self.exchanges.lock().unwrap();
        let pinned = self.pinned_req.lock().unwrap();
        let search = q.search.as_deref().map(|s| s.to_lowercase());
        let mut out: Vec<&HttpExchange> = Vec::new();
        for e in queue.iter().rev() {
            if out.len() >= q.limit {
                break;
            }
            if let Some(s) = &search {
                if !e.request.url.to_lowercase().contains(s.as_str()) {
                    continue;
                }
            }
            if let Some(h) = &q.host {
                if &e.request.host != h {
                    continue;
                }
            }
            let pinned_hit = pinned.contains(&e.id);
            let include = match q.status {
                StatusFilter::All => e.id > q.since_id,
                StatusFilter::Failed => (is_failed(e) && e.id > q.since_id) || pinned_hit,
            };
            if include {
                out.push(e);
            }
        }
        out.reverse();
        out.into_iter().cloned().collect()
    }

    pub fn request_detail(&self, id: u64) -> Option<HttpExchange> {
        self.exchanges.lock().unwrap().iter().rev().find(|e| e.id == id).cloned()
    }

    pub fn console_lines(&self, q: &ConsoleQuery) -> Vec<String> {
        let queue = self.console.lock().unwrap();
        let min_rank = q.min_level.as_deref().and_then(level_rank);
        let search = q.search.as_deref().map(|s| s.to_lowercase());
        let mut out: Vec<String> = Vec::new();
        for l in queue.iter().rev() {
            if out.len() >= q.limit {
                break;
            }
            let matches_level = l.is_crash
                || min_rank.map_or(true, |min| {
                    level_rank(&format!("{:?}", l.level)).map_or(true, |r| r >= min)
                });
            if !matches_level {
                continue;
            }
            if let Some(s) = &search {
                if !l.message.to_lowercase().contains(s.as_str()) {
                    continue;
                }
            }
            out.push(crate::format::log_line(l));
        }
        out.reverse();
        out
    }

    pub fn focus(&self) -> Value {
        let f = self.focus.lock().unwrap();
        if f.serial.is_none() {
            return json!({
                "no_target": true,
                "hint": "Select a target emulator in Beholder and start capture."
            });
        }
        let q = self.exchanges.lock().unwrap();
        let pinned = self.pinned_req.lock().unwrap();
        let logs = self.pinned_logs.lock().unwrap();
        let target = match (&f.serial, &f.avd) {
            (Some(s), Some(a)) => format!("{s} ({a})"),
            (Some(s), None) => s.clone(),
            _ => String::new(),
        };
        json!({
            "target": target,
            "capture": f.capture_on,
            "app": f.app,
            "requests": q.len(),
            "failures": q.iter().filter(|e| is_failed(e)).count(),
            "pinned_requests": q.iter().filter(|e| pinned.contains(&e.id))
                .map(crate::format::compact_line).collect::<Vec<_>>(),
            "pinned_logs": logs.iter().map(crate::format::log_line).collect::<Vec<_>>(),
        })
    }
}

fn level_rank(name: &str) -> Option<u8> {
    match name.to_lowercase().as_str() {
        "verbose" | "v" => Some(0),
        "debug" | "d" => Some(1),
        "info" | "i" => Some(2),
        "warn" | "w" => Some(3),
        "error" | "e" => Some(4),
        "fatal" | "f" => Some(5),
        _ => None,
    }
}

#[cfg(test)]
fn log_line(msg: &str) -> bh_console::LogLine {
    bh_console::LogLine {
        ts_ms: 1,
        level: bh_console::LogLevel::Warn,
        pid: 1,
        tid: 1,
        tag: "Test".into(),
        buffer: bh_console::LogBuffer::Main,
        message: msg.into(),
        is_crash: false,
        repeat_count: 1,
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use bh_core::types::{BodyCapture, HttpRequest};

    fn req(_id: u64, path: &str) -> HttpRequest {
        HttpRequest {
            method: "POST".into(),
            url: format!("https://a.dev{path}"),
            host: "a.dev".into(),
            path: path.into(),
            headers: vec![],
            body: None,
            started_at: 1_700_000_000_000.0,
            routed: None,
        }
    }

    fn started(id: u64, path: &str) -> TrafficEvent {
        TrafficEvent::ExchangeStarted { id, request: req(id, path) }
    }

    fn completed(id: u64, status: u16) -> TrafficEvent {
        TrafficEvent::ExchangeCompleted {
            id,
            response: bh_core::types::HttpResponse {
                status,
                headers: vec![],
                body: Some(BodyCapture::from_bytes(b"{}", Some("application/json".into()), 1024)),
                ended_at: 1_700_000_000_100.0,
            },
            timing: bh_core::types::Timing { ttfb_ms: Some(10), download_ms: Some(5), total_ms: Some(50) },
            protocol: "http/1.1".into(),
        }
    }

    #[test]
    fn ingest_and_metrics_do_not_deadlock() {
        let s = std::sync::Arc::new(AgentStore::new(AgentLimits::default()));
        let n = 20_000u64;
        for id in 0..n {
            s.ingest_traffic(&started(id, "/x"));
        }
        let (tx, rx) = std::sync::mpsc::channel();
        let a = s.clone();
        let tx_a = tx.clone();
        std::thread::spawn(move || {
            for id in 0..n {
                a.ingest_traffic(&completed(id, 500));
            }
            tx_a.send(()).ok();
        });
        let b = s.clone();
        std::thread::spawn(move || {
            for _ in 0..n {
                b.metrics_json();
            }
            tx.send(()).ok();
        });
        for _ in 0..2 {
            rx.recv_timeout(std::time::Duration::from_secs(20)).expect("deadlock");
        }
    }

    #[test]
    fn request_hook_sees_each_started_request() {
        let s = AgentStore::new(AgentLimits::default());
        let seen = std::sync::Arc::new(Mutex::new(Vec::new()));
        let sink = seen.clone();
        s.set_request_hook(move |request| sink.lock().unwrap().push(request.path.clone()));
        s.ingest_traffic(&started(1, "/login"));
        s.ingest_traffic(&completed(1, 200));
        s.ingest_traffic(&started(2, "/ok"));
        assert_eq!(*seen.lock().unwrap(), vec!["/login".to_string(), "/ok".to_string()]);
    }

    #[test]
    fn screenmap_adds_the_screens_declared_in_the_project() {
        let root = std::env::temp_dir().join(format!("bh-agent-project-{}", std::process::id()));
        std::fs::create_dir_all(&root).unwrap();
        std::fs::write(root.join("Nav.tsx"), "export const N = () => <S.Screen name=\"Declared\" />;").unwrap();
        let s = AgentStore::new(AgentLimits::default());
        let project = root.display().to_string();
        s.set_screenmap_options(move || bh_screenmap::Options {
            project: Some(project.clone()),
            ..Default::default()
        });
        let status = s.screenmap_status();
        assert_eq!(status.project_error, None);
        assert_eq!(status.map.screens[0].name, "Declared");
        assert_eq!(status.map.screens[0].navigator.as_deref(), Some("Nav"));
        assert!(status.map.generated_at > 0);
        assert_eq!(s.screenmap().screens.len(), 1);
        std::fs::remove_dir_all(&root).ok();
    }

    #[test]
    fn screenmap_reports_an_unreadable_project_and_keeps_the_traffic_map() {
        let s = AgentStore::new(AgentLimits::default());
        s.set_screenmap_options(|| bh_screenmap::Options {
            project: Some("/definitely/not/here".into()),
            ..Default::default()
        });
        let status = s.screenmap_status();
        assert!(status.project_error.unwrap().contains("/definitely/not/here"));
        assert!(status.map.screens.is_empty());
        let json = serde_json::to_value(s.screenmap_status()).unwrap();
        assert!(json["projectError"].is_string());
    }

    #[test]
    fn ingest_assembles_exchange() {
        let s = AgentStore::new(AgentLimits::default());
        s.ingest_traffic(&started(1, "/login"));
        s.ingest_traffic(&completed(1, 200));
        let q = ReqQuery { status: StatusFilter::All, ..ReqQuery::default() };
        let all = s.query_requests(&q);
        assert_eq!(all.len(), 1);
        assert_eq!(all[0].response.as_ref().unwrap().status, 200);
    }

    fn started_with_body(id: u64, size: usize) -> TrafficEvent {
        TrafficEvent::ExchangeStarted {
            id,
            request: HttpRequest {
                body: Some(BodyCapture::from_bytes(&vec![b'a'; size], None, 4096)),
                ..req(id, "/upload")
            },
        }
    }

    #[test]
    fn session_totals_accumulate_with_idempotence() {
        let s = AgentStore::new(AgentLimits::default());
        s.ingest_traffic(&started_with_body(1, 25));
        s.ingest_traffic(&started(2, "/ok"));
        s.ingest_traffic(&completed(1, 200));
        s.ingest_traffic(&completed(1, 200));
        s.ingest_traffic(&completed(2, 500));
        s.ingest_traffic(&TrafficEvent::ExchangeFailed { id: 2, error: "late".into() });
        let st = s.session_totals();
        assert_eq!(st.count, 2);
        assert_eq!(st.failed, 1);
        assert_eq!(st.wire_bytes_in, 4);
        assert_eq!(st.bytes_out, 25);
    }

    #[test]
    fn failed_event_counts_once_without_response() {
        let s = AgentStore::new(AgentLimits::default());
        s.ingest_traffic(&started(3, "/crash"));
        s.ingest_traffic(&TrafficEvent::ExchangeFailed { id: 3, error: "reset".into() });
        s.ingest_traffic(&TrafficEvent::ExchangeFailed { id: 3, error: "dup".into() });
        assert_eq!(s.session_totals().failed, 1);
    }

    #[test]
    fn snapshots_roundtrip_and_compact() {
        let s = AgentStore::new(AgentLimits::default());
        assert_eq!(s.snapshots_json()["snapshots"].as_array().unwrap().len(), 0);
        s.set_snapshots(serde_json::json!([
            {"id":"s1","label":"L","createdAt":5,"totals":{"wireBytesIn":10,"count":2},"domains":[],"coverage":{"captured":2,"total":2}},
            {"id":"s2","label":"M","createdAt":6,"totals":{"wireBytesIn":20,"count":3},"domains":[],"coverage":{"captured":3,"total":3}}
        ]));
        let arr = s.snapshots_json()["snapshots"].as_array().unwrap().clone();
        assert_eq!(arr.len(), 2);
        assert_eq!(arr[0]["id"], "s1");
        assert_eq!(arr[0]["wire_bytes_in"], 10);
        assert_eq!(arr[0]["count"], 2);
        let detail = s.snapshot_detail("s2").unwrap();
        assert_eq!(detail["label"], "M");
        assert!(s.snapshot_detail("nope").is_none());
    }

    #[test]
    fn database_registry_roundtrip() {
        let s = AgentStore::new(AgentLimits::default());
        assert_eq!(s.databases_json()["databases"].as_array().unwrap().len(), 0);
        s.register_database("emu-1", "com.app", "cache.db", "/tmp/one.db");
        s.register_database("emu-1", "com.app", "users.db", "/tmp/two.db");
        s.register_database("emu-1", "com.app", "cache.db", "/tmp/new.db");
        let rows = s.databases_json()["databases"].as_array().unwrap().clone();
        assert_eq!(rows.len(), 2);
        assert!(rows.iter().all(|r| r.get("path").is_none()));
        assert_eq!(
            s.database_path("emu-1", "com.app", "cache.db").as_deref(),
            Some("/tmp/new.db")
        );
        s.unregister_database("emu-1", "com.app", "cache.db");
        assert!(s.database_path("emu-1", "com.app", "cache.db").is_none());
        assert_eq!(
            s.database_path("emu-1", "com.app", "users.db").as_deref(),
            Some("/tmp/two.db")
        );
    }

    #[test]
    fn top_domains_orders_by_wire_bytes_then_host() {
        let mk = |host: &str, wire: u64, status: u16, total: u64| HttpExchange {
            id: 0,
            request: HttpRequest {
                method: "GET".into(),
                url: format!("https://{host}/p"),
                host: host.into(),
                path: "/p".into(),
                headers: vec![],
                body: None,
                started_at: 0.0,
                routed: None,
            },
            response: Some(bh_core::types::HttpResponse {
                status,
                headers: vec![],
                body: Some(BodyCapture::from_bytes(&vec![b'x'; wire as usize], None, 4096)),
                ended_at: 1.0,
            }),
            error: None,
            timing: bh_core::types::Timing { ttfb_ms: None, download_ms: None, total_ms: Some(total) },
            protocol: String::new(),
        };
        let rows = vec![
            mk("big.com", 500, 200, 10),
            mk("big.com", 100, 500, 300),
            mk("small.com", 50, 200, 20),
            mk("small.com", 50, 200, 40),
        ];
        let top = top_domains(rows.iter(), 10);
        assert_eq!(top.len(), 2);
        assert_eq!(top[0].host, "big.com");
        assert_eq!(top[0].wire_bytes_in, 600);
        assert_eq!(top[0].failed, 1);
        assert_eq!(top[0].p95_ms, Some(300));
        assert_eq!(top[1].host, "small.com");
        assert_eq!(top[1].p95_ms, Some(40));
        assert!(top_domains(rows.iter(), 1).len() == 1);
    }

    #[test]
    fn failed_filter_returns_failures_and_pins() {
        let s = AgentStore::new(AgentLimits::default());
        s.ingest_traffic(&started(1, "/ok"));
        s.ingest_traffic(&completed(1, 200));
        s.ingest_traffic(&started(2, "/bad"));
        s.ingest_traffic(&completed(2, 500));
        s.ingest_traffic(&started(3, "/crash"));
        s.ingest_traffic(&TrafficEvent::ExchangeFailed { id: 3, error: "reset".into() });
        s.ingest_traffic(&started(4, "/pinned-ok"));
        s.ingest_traffic(&completed(4, 200));
        s.pin_request(4);
        let q = ReqQuery { status: StatusFilter::Failed, ..ReqQuery::default() };
        let got: Vec<u64> = s.query_requests(&q).iter().map(|e| e.id).collect();
        assert_eq!(got, vec![2, 3, 4]);
    }

    #[test]
    fn ring_evicts_oldest() {
        let s = AgentStore::new(AgentLimits { ring_requests: 3, ..Default::default() });
        for id in 1..=5 {
            s.ingest_traffic(&started(id, "/x"));
        }
        let q = ReqQuery { status: StatusFilter::All, ..ReqQuery::default() };
        let got: Vec<u64> = s.query_requests(&q).iter().map(|e| e.id).collect();
        assert_eq!(got, vec![3, 4, 5]);
    }

    #[test]
    fn search_filters_by_url_case_insensitive() {
        let s = AgentStore::new(AgentLimits::default());
        s.ingest_traffic(&started(1, "/Login/Do"));
        let q = ReqQuery { status: StatusFilter::All, search: Some("login".into()), ..ReqQuery::default() };
        assert_eq!(s.query_requests(&q).len(), 1);
    }

    #[test]
    fn focus_reports_counts_and_pins() {
        let s = AgentStore::new(AgentLimits::default());
        s.set_target(Some("emulator-5554".into()), Some("Pixel_7".into()));
        s.set_capture(true);
        s.ingest_traffic(&started(1, "/bad"));
        s.ingest_traffic(&completed(1, 401));
        s.pin_request(1);
        let f = s.focus();
        assert_eq!(f["target"], "emulator-5554 (Pixel_7)");
        assert_eq!(f["capture"], true);
        assert_eq!(f["requests"], 1);
        assert_eq!(f["failures"], 1);
        assert_eq!(f["pinned_requests"][0].as_str().unwrap(), "#1 POST /bad 401 50ms");
    }

    #[test]
    fn focus_without_target_sets_flag() {
        let s = AgentStore::new(AgentLimits::default());
        let f = s.focus();
        assert_eq!(f["no_target"], true);
    }

    #[test]
    fn console_tail_keeps_last_lines() {
        let s = AgentStore::new(AgentLimits { console_lines: 2, ..Default::default() });
        for i in 0..3 {
            s.ingest_console(&log_line(&format!("m{i}")));
        }
        let lines = s.console_lines(&ConsoleQuery::default());
        assert_eq!(lines.len(), 2);
        assert!(lines[1].contains("m2"));
    }

    #[test]
    fn clear_pins_empties() {
        let s = AgentStore::new(AgentLimits::default());
        s.set_target(Some("emu".into()), None);
        s.ingest_traffic(&started(1, "/x"));
        s.pin_request(1);
        s.clear_pins();
        let f = s.focus();
        assert_eq!(f["pinned_requests"].as_array().unwrap().len(), 0);
    }

    #[test]
    fn connection_tracker_counts_active_and_total() {
        let s = AgentStore::new(AgentLimits::default());
        assert_eq!(s.connections(), AgentConnections::default());
        let before = now_ms();
        s.agent_conn_open();
        s.agent_conn_open();
        let c = s.connections();
        assert_eq!(c.active, 2);
        assert_eq!(c.total, 2);
        assert!(c.last_seen_ms.unwrap() >= before);
        s.agent_conn_close();
        assert_eq!(s.connections().active, 1);
        assert_eq!(s.connections().total, 2);
    }

    #[test]
    fn connection_close_never_underflows() {
        let s = AgentStore::new(AgentLimits::default());
        s.agent_conn_close();
        s.agent_conn_close();
        assert_eq!(s.connections().active, 0);
    }

    #[test]
    fn last_seen_updates_on_each_connection() {
        let s = AgentStore::new(AgentLimits::default());
        let first = s.connections().last_seen_ms;
        s.agent_conn_open();
        let second = s.connections().last_seen_ms;
        assert!(second >= first);
    }
}
