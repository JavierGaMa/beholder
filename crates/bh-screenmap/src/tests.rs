use super::*;
use bh_core::types::{BodyCapture, HttpExchange, HttpRequest, HttpResponse, Timing};
use serde_json::json;

fn exchange(method: &str, host: &str, path: &str, at: f64, body: Option<&str>, status: Option<u16>) -> HttpExchange {
    HttpExchange {
        id: at as u64,
        request: HttpRequest {
            method: method.into(),
            url: format!("https://{host}{path}"),
            host: host.into(),
            path: path.into(),
            headers: vec![],
            body: body.map(|b| BodyCapture::from_bytes(b.as_bytes(), None, 1 << 20)),
            started_at: at,
            routed: None,
        },
        response: status.map(|status| HttpResponse { status, headers: vec![], body: None, ended_at: at + 1.0 }),
        error: None,
        timing: Timing::default(),
        protocol: String::new(),
    }
}

fn get(path: &str, at: f64) -> HttpExchange {
    exchange("GET", "api.test", path, at, None, Some(200))
}

fn signal(at: f64, events: &[(&str, f64)]) -> HttpExchange {
    let events: Vec<_> = events
        .iter()
        .map(|(title, time)| json!({"event_type": "screen_viewed", "event_properties": {"title": title}, "time": *time as u64}))
        .collect();
    let body = json!({ "api_key": "secret-key", "events": events }).to_string();
    exchange("POST", "api2.amplitude.com", "/2/httpapi", at, Some(&body), Some(200))
}

fn map(exchanges: &[HttpExchange]) -> ScreenMap {
    build(exchanges, &Options { app: "com.test.app".into(), ..Options::default() }, 1000)
}

fn screen<'a>(map: &'a ScreenMap, name: &str) -> &'a Screen {
    map.screens.iter().find(|s| s.name == name).unwrap_or_else(|| panic!("no screen {name}"))
}

fn paths(screen: &Screen) -> Vec<&str> {
    screen.calls.iter().map(|c| c.path.as_str()).collect()
}

fn names(map: &ScreenMap) -> Vec<&str> {
    map.screens.iter().map(|s| s.name.as_str()).collect()
}

#[test]
fn default_signal_rule_targets_amplitude_screen_views() {
    let rule = SignalRule::default();
    assert_eq!(rule.signal_host, "api2.amplitude.com");
    assert_eq!(rule.signal_path, "/2/httpapi");
    assert_eq!(rule.events, "events");
    assert_eq!(rule.type_field, "event_type");
    assert_eq!(rule.type_value, "screen_viewed");
    assert_eq!(rule.name_field, "event_properties.title");
    assert_eq!(rule.time_field, "time");
}

#[test]
fn custom_rule_reads_dotted_fields_and_trims_names() {
    let rule = SignalRule {
        signal_host: "track.test".into(),
        signal_path: "/v1/track".into(),
        events: "payload.batch".into(),
        type_field: "meta.kind".into(),
        type_value: "view".into(),
        name_field: "screen".into(),
        time_field: "meta.at".into(),
    };
    let body = json!({"payload": {"batch": [
        {"meta": {"kind": "click", "at": 10}, "screen": "IGNORED"},
        {"meta": {"kind": "view", "at": 10}, "screen": "  HOME  "},
        {"meta": {"kind": "view", "at": 11}, "screen": "   "}
    ]}})
    .to_string();
    let exchanges = [
        exchange("POST", "track.test", "/v1/track", 500.0, Some(&body), Some(200)),
        get("/a", 20.0),
    ];
    let built = build(&exchanges, &Options { rule, ..Options::default() }, 1);
    assert_eq!(names(&built), ["HOME"]);
    assert_eq!(paths(screen(&built, "HOME")), ["/a"]);
}

#[test]
fn unreadable_signal_bodies_are_skipped() {
    let truncated = exchange("POST", "api2.amplitude.com", "/2/httpapi", 1.0, Some(r#"{"events":[{"event_type":"screen_v"#), Some(200));
    let text = exchange("POST", "api2.amplitude.com", "/2/httpapi", 2.0, Some("not json"), Some(200));
    let empty = exchange("POST", "api2.amplitude.com", "/2/httpapi", 3.0, None, Some(200));
    let built = map(&[truncated, text, empty, get("/a", 10.0)]);
    assert!(built.screens.is_empty());
    assert!(built.transitions.is_empty());
}

#[test]
fn requests_belong_to_the_last_signal_at_or_before_their_start() {
    let built = map(&[
        get("/early", 50.0),
        get("/on-time", 100.0),
        get("/later", 199.0),
        get("/second", 250.0),
        signal(900.0, &[("SECOND", 200.0), ("FIRST", 100.0)]),
    ]);
    assert_eq!(paths(screen(&built, "FIRST")), ["/later", "/on-time"]);
    assert_eq!(paths(screen(&built, "SECOND")), ["/second"]);
}

#[test]
fn empty_host_list_takes_every_host_but_the_signal_host() {
    let built = map(&[
        signal(1.0, &[("HOME", 1.0)]),
        exchange("GET", "a.test", "/a", 2.0, None, Some(200)),
        exchange("GET", "b.test", "/b", 3.0, None, Some(200)),
        exchange("GET", "api2.amplitude.com", "/other", 4.0, None, Some(200)),
    ]);
    assert_eq!(paths(screen(&built, "HOME")), ["/a", "/b"]);
}

#[test]
fn host_list_restricts_the_calls() {
    let exchanges = [
        signal(1.0, &[("HOME", 1.0)]),
        exchange("GET", "a.test", "/a", 2.0, None, Some(200)),
        exchange("GET", "b.test", "/b", 3.0, None, Some(200)),
    ];
    let built = build(&exchanges, &Options { hosts: vec!["B.test".into()], ..Options::default() }, 1);
    assert_eq!(paths(screen(&built, "HOME")), ["/b"]);
}

#[test]
fn visits_count_name_changes_and_transitions_link_consecutive_screens() {
    let built = map(&[
        signal(1.0, &[("HOME", 1.0), ("HOME", 2.0), ("ROUTE", 3.0)]),
        signal(2.0, &[("HOME", 4.0), ("ROUTE", 5.0)]),
        signal(3.0, &[("ROUTE", 5.0)]),
    ]);
    assert_eq!(screen(&built, "HOME").visits, 2);
    assert_eq!(screen(&built, "ROUTE").visits, 2);
    assert_eq!(
        built.transitions,
        vec![
            Transition { from: "HOME".into(), to: "ROUTE".into(), count: 2, declared: false },
            Transition { from: "ROUTE".into(), to: "HOME".into(), count: 1, declared: false },
        ]
    );
}

#[test]
fn paths_normalize_id_segments() {
    for (input, expected) in [
        ("/v1/micro-visit-plan/route/12345", "/v1/micro-visit-plan/route/{id}"),
        ("/v1/a/7", "/v1/a/{id}"),
        ("/u/550e8400-e29b-41d4-a716-446655440000/x", "/u/{id}/x"),
        ("/u/ABCDEFAB-ABCD-ABCD-ABCD-ABCDEFABCDEF", "/u/{id}"),
        ("/clients/QR0001", "/clients/{id}"),
        ("/v1/v2/edb-02/abc123", "/v1/v2/edb-02/{id}"),
        ("/v1/abcd123", "/v1/abcd123"),
        ("/a/12ab", "/a/12ab"),
        ("/search?token=abc#frag", "/search"),
        ("//double//slash/", "/double//slash/"),
        ("/with space", "/with%20space"),
        ("", "/"),
    ] {
        assert_eq!(normalize_path(input), expected, "{input}");
    }
}

#[test]
fn calls_group_by_method_and_normalized_path() {
    let built = map(&[
        signal(1.0, &[("HOME", 1.0)]),
        exchange("get", "api.test", "/r/111", 2.0, None, Some(500)),
        exchange("GET", "api.test", "/r/222", 3.0, None, Some(200)),
        exchange("GET", "api.test", "/r/333", 4.0, None, Some(200)),
        exchange("GET", "api.test", "/r/444", 5.0, None, None),
        exchange("POST", "api.test", "/r/444", 6.0, None, Some(201)),
    ]);
    assert_eq!(
        screen(&built, "HOME").calls,
        vec![
            Call { method: "GET".into(), path: "/r/{id}".into(), statuses: vec![200, 500], count: 4 },
            Call { method: "POST".into(), path: "/r/{id}".into(), statuses: vec![201], count: 1 },
        ]
    );
}

#[test]
fn file_format_matches_the_contract_exactly() {
    let built = map(&[signal(1.0, &[("HOME", 1.0), ("MY_ROUTE ", 3.0)]), get("/v1/route/987", 4.0)]);
    assert_eq!(
        serde_json::to_value(&built).unwrap(),
        json!({
            "version": 1,
            "app": "com.test.app",
            "generatedAt": 1000,
            "screens": [
                {"name": "HOME", "navigator": null, "visits": 1, "calls": []},
                {"name": "MY_ROUTE", "navigator": null, "visits": 1, "calls": [
                    {"method": "GET", "path": "/v1/route/{id}", "statuses": [200], "count": 1}
                ]}
            ],
            "transitions": [{"from": "HOME", "to": "MY_ROUTE", "count": 1, "declared": false}]
        })
    );
}

#[test]
fn file_never_holds_hosts_queries_bodies_headers_or_tokens() {
    let mut call = exchange("POST", "private-host.test", "/login?token=tok-123&lat=19.4", 2.0, Some(r#"{"user_id":"u-999"}"#), Some(200));
    call.request.headers = vec![bh_core::types::Header { name: "Authorization".into(), value: "Bearer abc".into() }];
    let text = serde_json::to_string(&map(&[signal(1.0, &[("HOME", 1.0)]), call])).unwrap();
    for leak in ["private-host", "tok-123", "19.4", "u-999", "Bearer", "secret-key", "amplitude", "?"] {
        assert!(!text.contains(leak), "{leak} leaked: {text}");
    }
}

fn sample(count: u64, statuses: &[u16], declared: bool, navigator: Option<&str>) -> ScreenMap {
    ScreenMap {
        version: 1,
        app: "com.test.app".into(),
        generated_at: 10,
        screens: vec![Screen {
            name: "HOME".into(),
            navigator: navigator.map(Into::into),
            visits: count,
            calls: vec![Call { method: "GET".into(), path: "/a".into(), statuses: statuses.to_vec(), count }],
        }],
        transitions: vec![Transition { from: "HOME".into(), to: "ROUTE".into(), count, declared }],
    }
}

#[test]
fn merge_unions_entries_and_keeps_the_highest_counts() {
    let mut next = sample(2, &[404], false, None);
    next.generated_at = 99;
    next.screens.push(Screen { name: "ALPHA".into(), navigator: None, visits: 1, calls: vec![] });
    next.screens[0].calls.push(Call { method: "GET".into(), path: "/0".into(), statuses: vec![200], count: 1 });
    next.transitions.push(Transition { from: "ALPHA".into(), to: "HOME".into(), count: 1, declared: false });
    let merged = merge(sample(5, &[200], true, Some("AppNavigator")), next);
    assert_eq!(merged.generated_at, 99);
    assert_eq!(names(&merged), ["ALPHA", "HOME"]);
    let home = screen(&merged, "HOME");
    assert_eq!(home.visits, 5);
    assert_eq!(home.navigator.as_deref(), Some("AppNavigator"));
    assert_eq!(paths(home), ["/0", "/a"]);
    assert_eq!(home.calls[1].statuses, [200, 404]);
    assert_eq!(home.calls[1].count, 5);
    assert_eq!(merged.transitions.len(), 2);
    assert_eq!(merged.transitions[0].from, "ALPHA");
    assert_eq!(merged.transitions[1], Transition { from: "HOME".into(), to: "ROUTE".into(), count: 5, declared: true });
}

fn scratch(name: &str) -> std::path::PathBuf {
    let dir = std::env::temp_dir().join(format!("bh-screenmap-{}-{name}", std::process::id()));
    let _ = std::fs::remove_dir_all(&dir);
    std::fs::create_dir_all(&dir).unwrap();
    dir
}

#[test]
fn saving_the_same_session_twice_changes_nothing() {
    let dir = scratch("twice");
    let path = dir.join("app.screenmap.json");
    let first = sample(2, &[200], false, None);
    save(&path, first.clone()).unwrap();
    let before = std::fs::read(&path).unwrap();
    let mut again = first;
    again.generated_at = 12345;
    let saved = save(&path, again).unwrap();
    assert_eq!(saved.path, path);
    assert_eq!(std::fs::read(&path).unwrap(), before);
    assert_eq!(std::fs::read_dir(&dir).unwrap().count(), 1);
    std::fs::remove_dir_all(&dir).ok();
}

#[test]
fn saving_over_a_map_merges_it() {
    let dir = scratch("merge");
    let path = dir.join("app.screenmap.json");
    save(&path, sample(5, &[200], true, None)).unwrap();
    let saved = save(&path, sample(1, &[500], false, None)).unwrap();
    assert_eq!(saved.map.screens[0].calls[0].statuses, [200, 500]);
    assert_eq!(saved.map.screens[0].visits, 5);
    let written: ScreenMap = serde_json::from_slice(&std::fs::read(&path).unwrap()).unwrap();
    assert_eq!(written, saved.map);
    std::fs::remove_dir_all(&dir).ok();
}

#[test]
fn saving_refuses_to_replace_a_file_that_is_not_a_screen_map() {
    let dir = scratch("foreign");
    let path = dir.join("app.screenmap.json");
    for content in [
        r#"{"something":"else"}"#,
        r#"{"version":2,"app":"","generatedAt":1,"screens":[],"transitions":[]}"#,
        r#"{"version":1,"app":"","generatedAt":1,"screens":[],"transitions":[],"extra":1}"#,
    ] {
        std::fs::write(&path, content).unwrap();
        assert!(save(&path, sample(1, &[200], false, None)).is_err(), "{content}");
        assert_eq!(std::fs::read_to_string(&path).unwrap(), content);
    }
    std::fs::remove_dir_all(&dir).ok();
}

#[test]
fn saved_files_always_use_the_screenmap_extension() {
    let dir = scratch("extension");
    for (chosen, expected) in [
        ("a.screenmap.json", "a.screenmap.json"),
        ("b.json", "b.screenmap.json"),
        ("c", "c.screenmap.json"),
        ("d.screenmap", "d.screenmap.json"),
    ] {
        let saved = save(&dir.join(chosen), sample(1, &[200], false, None)).unwrap();
        assert_eq!(saved.path, dir.join(expected), "{chosen}");
        assert!(saved.path.exists());
    }
    std::fs::remove_dir_all(&dir).ok();
}

#[test]
fn latest_screen_reads_the_newest_screen_view_of_a_signal() {
    let rule = SignalRule::default();
    let batch = signal(10.0, &[("HOME", 5.0), ("CART ", 9.0), ("PAY", 7.0)]);
    assert_eq!(latest_screen(&batch.request, &rule).as_deref(), Some("CART"));
    assert_eq!(latest_screen(&get("/v1/orders", 3.0).request, &rule), None);
}
