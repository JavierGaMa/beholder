pub mod screens;
pub mod source;

use bh_core::types::{HttpExchange, HttpRequest};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::collections::{BTreeMap, BTreeSet};
use std::path::{Path, PathBuf};
use thiserror::Error;

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct SignalRule {
    pub signal_host: String,
    pub signal_path: String,
    pub events: String,
    pub type_field: String,
    pub type_value: String,
    pub name_field: String,
    pub time_field: String,
}

impl Default for SignalRule {
    fn default() -> Self {
        SignalRule {
            signal_host: "api2.amplitude.com".into(),
            signal_path: "/2/httpapi".into(),
            events: "events".into(),
            type_field: "event_type".into(),
            type_value: "screen_viewed".into(),
            name_field: "event_properties.title".into(),
            time_field: "time".into(),
        }
    }
}

#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct Options {
    pub app: String,
    pub project: Option<String>,
    pub hosts: Vec<String>,
    #[serde(flatten)]
    pub rule: SignalRule,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct ScreenMap {
    pub version: u32,
    pub app: String,
    #[serde(rename = "generatedAt")]
    pub generated_at: u64,
    pub screens: Vec<Screen>,
    pub transitions: Vec<Transition>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Screen {
    pub name: String,
    pub navigator: Option<String>,
    pub visits: u64,
    pub calls: Vec<Call>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Call {
    pub method: String,
    pub path: String,
    pub statuses: Vec<u16>,
    pub count: u64,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Transition {
    pub from: String,
    pub to: String,
    pub count: u64,
    pub declared: bool,
}

#[derive(Debug)]
pub struct Saved {
    pub path: PathBuf,
    pub map: ScreenMap,
}

const VERSION: u32 = 1;
const SUFFIX: &str = ".screenmap.json";

#[derive(Debug, Error)]
pub enum SaveError {
    #[error("cannot access {0}: {1}")]
    Io(PathBuf, std::io::Error),
    #[error("{0} is not a version 1 screen map, choose another file: {1}")]
    Foreign(PathBuf, String),
}

pub fn normalize_path(path: &str) -> String {
    let path = path.split(['?', '#']).next().unwrap_or("");
    let segments: Vec<String> = path
        .trim_start_matches('/')
        .split('/')
        .map(normalize_segment)
        .collect();
    format!("/{}", segments.join("/"))
}

fn normalize_segment(segment: &str) -> String {
    if is_id(segment) {
        return "{id}".into();
    }
    segment
        .chars()
        .map(|c| {
            if c.is_whitespace() || c.is_control() {
                let mut buffer = [0u8; 4];
                c.encode_utf8(&mut buffer).bytes().map(|b| format!("%{b:02X}")).collect()
            } else {
                c.to_string()
            }
        })
        .collect()
}

fn is_id(segment: &str) -> bool {
    let length = segment.chars().count();
    let digits = segment.chars().filter(char::is_ascii_digit).count();
    (length > 0 && digits == length) || (digits >= 3 && digits * 2 >= length) || is_uuid(segment)
}

fn is_uuid(segment: &str) -> bool {
    segment.len() == 36
        && segment.bytes().enumerate().all(|(i, b)| match i {
            8 | 13 | 18 | 23 => b == b'-',
            _ => b.is_ascii_hexdigit(),
        })
}

#[derive(Default)]
struct Accumulator {
    screens: BTreeMap<String, ScreenEntry>,
    transitions: BTreeMap<(String, String), (u64, bool)>,
}

#[derive(Default)]
struct ScreenEntry {
    navigator: Option<String>,
    visits: u64,
    calls: BTreeMap<(String, String), (BTreeSet<u16>, u64)>,
}

impl Accumulator {
    fn absorb(&mut self, map: ScreenMap) {
        for screen in map.screens {
            let entry = self.screens.entry(screen.name).or_default();
            entry.navigator = screen.navigator.or(entry.navigator.take());
            entry.visits = entry.visits.max(screen.visits);
            for call in screen.calls {
                let (statuses, count) = entry.calls.entry((call.path, call.method)).or_default();
                statuses.extend(call.statuses);
                *count = (*count).max(call.count);
            }
        }
        for transition in map.transitions {
            let (count, declared) = self.transitions.entry((transition.from, transition.to)).or_default();
            *count = (*count).max(transition.count);
            *declared |= transition.declared;
        }
    }

    fn finish(self, app: String, generated_at: u64) -> ScreenMap {
        let screens = self
            .screens
            .into_iter()
            .map(|(name, entry)| Screen {
                name,
                navigator: entry.navigator,
                visits: entry.visits,
                calls: entry
                    .calls
                    .into_iter()
                    .map(|((path, method), (statuses, count))| Call {
                        method,
                        path,
                        statuses: statuses.into_iter().collect(),
                        count,
                    })
                    .collect(),
            })
            .collect();
        let transitions = self
            .transitions
            .into_iter()
            .map(|((from, to), (count, declared))| Transition { from, to, count, declared })
            .collect();
        ScreenMap { version: VERSION, app, generated_at, screens, transitions }
    }
}

fn is_signal(request: &HttpRequest, rule: &SignalRule) -> bool {
    request.host.eq_ignore_ascii_case(&rule.signal_host) && request.path == rule.signal_path
}

fn lookup<'a>(value: &'a Value, dotted: &str) -> Option<&'a Value> {
    dotted.split('.').try_fold(value, |value, key| value.get(key))
}

fn read_signals(request: &HttpRequest, rule: &SignalRule, signals: &mut Vec<(f64, String)>) {
    let Some(body) = request.body.as_ref() else { return };
    let Ok(body) = serde_json::from_str::<Value>(&body.text) else { return };
    let Some(items) = lookup(&body, &rule.events).and_then(Value::as_array) else { return };
    for item in items {
        if lookup(item, &rule.type_field).and_then(Value::as_str) != Some(rule.type_value.as_str()) {
            continue;
        }
        let name = lookup(item, &rule.name_field).and_then(Value::as_str).map(str::trim);
        let time = lookup(item, &rule.time_field).and_then(Value::as_f64);
        if let (Some(name), Some(time)) = (name, time) {
            if !name.is_empty() {
                signals.push((time, name.to_string()));
            }
        }
    }
}

fn wanted(exchange: &HttpExchange, options: &Options) -> bool {
    let host = &exchange.request.host;
    if options.hosts.is_empty() {
        !host.eq_ignore_ascii_case(&options.rule.signal_host)
    } else {
        options.hosts.iter().any(|allowed| allowed.eq_ignore_ascii_case(host))
    }
}

pub fn build<'a>(
    exchanges: impl IntoIterator<Item = &'a HttpExchange>,
    options: &Options,
    generated_at: u64,
) -> ScreenMap {
    let mut signals = Vec::new();
    let mut requests = Vec::new();
    for exchange in exchanges {
        if is_signal(&exchange.request, &options.rule) {
            read_signals(&exchange.request, &options.rule, &mut signals);
        } else if wanted(exchange, options) {
            requests.push(exchange);
        }
    }
    signals.sort_by(|a, b| a.0.total_cmp(&b.0));

    let mut map = Accumulator::default();
    let mut previous: Option<&str> = None;
    for (_, name) in &signals {
        if previous == Some(name.as_str()) {
            continue;
        }
        map.screens.entry(name.clone()).or_default().visits += 1;
        if let Some(from) = previous {
            map.transitions.entry((from.to_string(), name.clone())).or_default().0 += 1;
        }
        previous = Some(name);
    }

    for exchange in requests {
        let seen = signals.partition_point(|(time, _)| *time <= exchange.request.started_at);
        let Some((_, name)) = seen.checked_sub(1).map(|i| &signals[i]) else { continue };
        let method = exchange.request.method.to_ascii_uppercase();
        if method.is_empty() || method.len() > 16 || !method.bytes().all(|b| b.is_ascii_uppercase()) {
            continue;
        }
        let screen = map.screens.entry(name.clone()).or_default();
        let (statuses, count) = screen.calls.entry((normalize_path(&exchange.request.path), method)).or_default();
        *count += 1;
        statuses.extend(exchange.response.as_ref().map(|r| r.status).filter(|s| (100..=999).contains(s)));
    }
    map.finish(options.app.clone(), generated_at)
}

pub fn latest_screen(request: &HttpRequest, rule: &SignalRule) -> Option<String> {
    if !is_signal(request, rule) {
        return None;
    }
    let mut signals = Vec::new();
    read_signals(request, rule, &mut signals);
    signals.into_iter().max_by(|a, b| a.0.total_cmp(&b.0)).map(|(_, name)| name)
}

pub fn merge(previous: ScreenMap, next: ScreenMap) -> ScreenMap {
    let app = if next.app.is_empty() { previous.app.clone() } else { next.app.clone() };
    let generated_at = next.generated_at;
    let mut map = Accumulator::default();
    map.absorb(previous);
    map.absorb(next);
    map.finish(app, generated_at)
}

fn screenmap_path(path: &Path) -> PathBuf {
    let name = path.file_name().and_then(|n| n.to_str()).unwrap_or("app");
    let stem = name.strip_suffix(".json").unwrap_or(name);
    let stem = stem.strip_suffix(".screenmap").unwrap_or(stem);
    path.with_file_name(format!("{stem}{SUFFIX}"))
}

fn read_existing(path: &Path) -> Result<Option<ScreenMap>, SaveError> {
    let raw = match std::fs::read(path) {
        Ok(raw) => raw,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(None),
        Err(e) => return Err(SaveError::Io(path.into(), e)),
    };
    let foreign = |reason: String| SaveError::Foreign(path.into(), reason);
    let map: ScreenMap = serde_json::from_slice(&raw).map_err(|e| foreign(e.to_string()))?;
    if map.version != VERSION {
        return Err(foreign(format!("version {}", map.version)));
    }
    Ok(Some(map))
}

pub fn save(path: &Path, map: ScreenMap) -> Result<Saved, SaveError> {
    let path = screenmap_path(path);
    let map = match read_existing(&path)? {
        Some(previous) => {
            let mut merged = merge(previous.clone(), map);
            let generated_at = std::mem::replace(&mut merged.generated_at, previous.generated_at);
            if merged == previous {
                return Ok(Saved { path, map: previous });
            }
            merged.generated_at = generated_at;
            merged
        }
        None => map,
    };
    let io = |e| SaveError::Io(path.clone(), e);
    let mut body = serde_json::to_string_pretty(&map).map_err(|e| io(e.into()))?;
    body.push('\n');
    let temporary = path.with_extension(format!("json.{}.tmp", std::process::id()));
    std::fs::write(&temporary, body)
        .and_then(|()| std::fs::rename(&temporary, &path))
        .map_err(|e| {
            let _ = std::fs::remove_file(&temporary);
            io(e)
        })?;
    Ok(Saved { path, map })
}

#[cfg(test)]
mod tests;
