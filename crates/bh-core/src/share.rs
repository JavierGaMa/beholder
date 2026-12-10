use serde::{Deserialize, Serialize};
use std::collections::HashSet;
use std::fmt;
use std::net::Ipv4Addr;
use thiserror::Error;
use time::format_description::well_known::{Rfc2822, Rfc3339};
use time::OffsetDateTime;

pub const SHARE_PROTOCOL: u64 = 1;
pub const MANIFEST_PATH: &str = "/.well-known/beholder-share";
pub const MANIFEST_BODY_CAP: usize = 64 * 1024;
pub const CLIENT_ID_HEADER: &str = "Beholder-Client-Id";
pub const CLIENT_NAME_HEADER: &str = "Beholder-Client";
pub const SHARE_HEADER: &str = "Beholder-Share";

const TOKEN_LEN: usize = 64;
const CLIENT_NAME_MAX: usize = 64;

#[derive(Debug, Error, PartialEq, Eq, Clone)]
pub enum LinkError {
    #[error("This is not a share link from Cockpit")]
    Shape,
    #[error("Share links only work with addresses on your local network")]
    NotPrivate,
}

#[derive(Clone, PartialEq, Eq)]
pub struct ShareEndpoint {
    pub authority: String,
    pub token: String,
}

impl ShareEndpoint {
    pub fn root_url(&self) -> String {
        format!("http://{}/{}", self.authority, self.token)
    }

    pub fn root_path(&self) -> String {
        format!("/{}", self.token)
    }

    pub fn masked(&self) -> String {
        let tail = &self.token[self.token.len().saturating_sub(4)..];
        format!("{} \u{b7} \u{2026}{tail}", self.authority)
    }

    pub fn scrub(&self, text: &str) -> String {
        text.replace(&self.token, "redacted")
    }
}

impl fmt::Debug for ShareEndpoint {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        write!(f, "ShareEndpoint({})", self.masked())
    }
}

#[derive(Clone, PartialEq, Eq)]
pub struct ShareLink {
    pub host: Ipv4Addr,
    pub port: u16,
    pub token: String,
}

impl ShareLink {
    pub fn endpoint(&self) -> ShareEndpoint {
        ShareEndpoint {
            authority: format!("{}:{}", self.host, self.port),
            token: self.token.clone(),
        }
    }
}

impl fmt::Debug for ShareLink {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        write!(f, "ShareLink({})", self.endpoint().masked())
    }
}

pub fn parse_share_link(input: &str) -> Result<ShareLink, LinkError> {
    let text = input.trim();
    let rest = text.strip_prefix("http://").ok_or(LinkError::Shape)?;
    if rest.contains(['?', '#', '@', '\\']) || rest.chars().any(|c| c.is_whitespace() || c.is_control()) {
        return Err(LinkError::Shape);
    }
    let (authority, path) = rest.split_once('/').ok_or(LinkError::Shape)?;
    let (host, port) = authority.rsplit_once(':').ok_or(LinkError::Shape)?;
    if host.is_empty() || port.is_empty() || !port.bytes().all(|b| b.is_ascii_digit()) {
        return Err(LinkError::Shape);
    }
    let port = port
        .parse::<u16>()
        .ok()
        .filter(|port| *port != 0)
        .ok_or(LinkError::Shape)?;
    let token = path.strip_suffix('/').unwrap_or(path);
    if token.len() != TOKEN_LEN || !token.bytes().all(|b| matches!(b, b'0'..=b'9' | b'a'..=b'f')) {
        return Err(LinkError::Shape);
    }
    let host = host
        .parse::<Ipv4Addr>()
        .ok()
        .filter(Ipv4Addr::is_private)
        .ok_or(LinkError::NotPrivate)?;
    Ok(ShareLink {
        host,
        port,
        token: token.to_string(),
    })
}

#[derive(Debug, Error, PartialEq, Eq, Clone)]
pub enum ManifestError {
    #[error("unsupported share protocol {0} (supported: 1)")]
    UnsupportedProtocol(String),
    #[error("invalid share manifest: {0}")]
    Invalid(String),
}

#[derive(Debug, Clone, PartialEq, Eq, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ManifestRoute {
    pub id: String,
    pub path_prefix: String,
    #[serde(default)]
    pub health: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Gateway {
    pub country: String,
    pub base_path: String,
    pub routes: Vec<ManifestRoute>,
}

#[derive(Debug, Clone, PartialEq, Eq, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Manifest {
    pub share_id: String,
    pub name: String,
    #[serde(default)]
    pub description: String,
    #[serde(default)]
    pub host: String,
    pub revision: u64,
    pub expires_at: String,
    pub gateways: Vec<Gateway>,
    #[serde(skip)]
    pub expires_at_ms: i64,
}

pub fn manifest_to_bytes(manifest: &Manifest) -> Vec<u8> {
    let mut value = serde_json::to_value(manifest).unwrap_or_default();
    if let Some(object) = value.as_object_mut() {
        object.insert("protocol".into(), SHARE_PROTOCOL.into());
        object.insert("kind".into(), "beholder-share".into());
    }
    serde_json::to_vec(&value).unwrap_or_default()
}

impl Manifest {
    pub fn gateway(&self, country: Option<&str>) -> Option<&Gateway> {
        country
            .and_then(|wanted| {
                self.gateways
                    .iter()
                    .find(|g| g.country.eq_ignore_ascii_case(wanted))
            })
            .or_else(|| self.gateways.first())
    }
}

fn invalid(message: impl Into<String>) -> ManifestError {
    ManifestError::Invalid(message.into())
}

fn clean_path(path: &str, what: &str) -> Result<(), ManifestError> {
    if !path.starts_with('/')
        || path.contains(['?', '#', '\\'])
        || path.chars().any(|c| c.is_whitespace() || c.is_control())
        || path.split('/').any(|segment| segment == "..")
    {
        return Err(invalid(format!("{what} `{path}` is not a valid path")));
    }
    Ok(())
}

pub fn parse_manifest(body: &[u8]) -> Result<Manifest, ManifestError> {
    let value: serde_json::Value =
        serde_json::from_slice(body).map_err(|_| invalid("not a JSON document"))?;
    if !value.is_object() {
        return Err(invalid("expected a JSON object"));
    }
    match value.get("protocol") {
        Some(serde_json::Value::Number(n)) if n.as_u64() == Some(SHARE_PROTOCOL) => {}
        Some(serde_json::Value::Number(n)) => {
            return Err(ManifestError::UnsupportedProtocol(n.to_string()))
        }
        _ => return Err(invalid("missing protocol")),
    }
    if value.get("kind").and_then(|k| k.as_str()) != Some("beholder-share") {
        return Err(invalid("kind must be beholder-share"));
    }
    let mut manifest: Manifest = serde_json::from_value(value)
        .map_err(|e| invalid(e.to_string().chars().take(120).collect::<String>()))?;
    if manifest.share_id.len() != 16 || !manifest.share_id.bytes().all(|b| b.is_ascii_hexdigit()) {
        return Err(invalid("shareId must be 16 hex characters"));
    }
    if manifest.gateways.is_empty() {
        return Err(invalid("no gateways"));
    }
    let mut countries = HashSet::new();
    for gateway in &mut manifest.gateways {
        if gateway.country.is_empty()
            || gateway.country.len() > 8
            || !gateway.country.bytes().all(|b| b.is_ascii_alphanumeric())
        {
            return Err(invalid("country is not valid"));
        }
        gateway.country.make_ascii_lowercase();
        if !countries.insert(gateway.country.clone()) {
            return Err(invalid("duplicate country"));
        }
        clean_path(&gateway.base_path, "basePath")?;
        gateway.base_path = gateway.base_path.trim_end_matches('/').to_string();
        let mut ids = HashSet::new();
        for route in &gateway.routes {
            if !ids.insert(route.id.as_str()) {
                return Err(invalid(format!("duplicate route id `{}`", route.id)));
            }
            clean_path(&route.path_prefix, "pathPrefix")?;
            if route.path_prefix == "/" {
                return Err(invalid("pathPrefix `/` would match every request"));
            }
            if let Some(health) = &route.health {
                if !health.is_empty() {
                    clean_path(health, "health")?;
                }
            }
        }
    }
    manifest.expires_at_ms = OffsetDateTime::parse(&manifest.expires_at, &Rfc3339)
        .map(|at| (at.unix_timestamp_nanos() / 1_000_000) as i64)
        .map_err(|_| invalid("expiresAt is not a timestamp"))?;
    Ok(manifest)
}

pub fn parse_http_date(value: &str) -> Option<i64> {
    OffsetDateTime::parse(value.trim(), &Rfc2822)
        .ok()
        .map(|at| (at.unix_timestamp_nanos() / 1_000_000) as i64)
}

pub fn client_name(raw: &str) -> String {
    let printable: String = raw
        .chars()
        .map(|c| if (' '..='~').contains(&c) { c } else { '?' })
        .collect();
    let trimmed = printable.trim();
    let name: String = trimmed.chars().take(CLIENT_NAME_MAX).collect();
    if name.is_empty() {
        "Beholder".to_string()
    } else {
        name
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum EndReason {
    Expired,
    Stopped,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Held {
    pub manifest: Manifest,
    pub offset_ms: i64,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum ShareState {
    Joined(Held),
    NotReachable { held: Option<Held>, reason: String },
    Ended(EndReason),
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Observation {
    Manifest { manifest: Manifest, offset_ms: i64 },
    Gone(EndReason),
    Failure { reason: String, unsupported: bool },
}

pub fn classify_response(
    status: u16,
    share_header: Option<&str>,
    body: &[u8],
    date: Option<&str>,
    local_now_ms: i64,
) -> Observation {
    let failure = |reason: String| Observation::Failure {
        reason,
        unsupported: false,
    };
    match status {
        200 => match parse_manifest(body) {
            Ok(manifest) => {
                if share_header.map(str::to_ascii_lowercase)
                    != Some(manifest.share_id.to_ascii_lowercase())
                {
                    return failure("the address did not answer as a share gateway".into());
                }
                let offset_ms = date
                    .and_then(parse_http_date)
                    .map_or(0, |server| server - local_now_ms);
                Observation::Manifest { manifest, offset_ms }
            }
            Err(error @ ManifestError::UnsupportedProtocol(_)) => Observation::Failure {
                reason: error.to_string(),
                unsupported: true,
            },
            Err(error) => failure(error.to_string()),
        },
        410 if share_header.is_some() => Observation::Gone(EndReason::Expired),
        404 if share_header.is_none() => Observation::Gone(EndReason::Stopped),
        other => failure(format!("unexpected status {other}")),
    }
}

impl Held {
    pub fn expired_at(&self, local_now_ms: i64) -> bool {
        local_now_ms + self.offset_ms >= self.manifest.expires_at_ms
    }

    pub fn remaining_ms(&self, local_now_ms: i64) -> i64 {
        (self.manifest.expires_at_ms - (local_now_ms + self.offset_ms)).max(0)
    }
}

impl ShareState {
    pub fn held(&self) -> Option<&Held> {
        match self {
            ShareState::Joined(held) => Some(held),
            ShareState::NotReachable { held, .. } => held.as_ref(),
            ShareState::Ended(_) => None,
        }
    }

    pub fn forwards(&self) -> bool {
        !matches!(self, ShareState::Ended(_))
    }
}

pub fn transition(previous: &ShareState, observation: Observation, local_now_ms: i64) -> ShareState {
    if let ShareState::Ended(_) = previous {
        return previous.clone();
    }
    match observation {
        Observation::Gone(reason) => ShareState::Ended(reason),
        Observation::Manifest { manifest, offset_ms } => {
            let kept = previous
                .held()
                .filter(|held| held.manifest.revision > manifest.revision);
            ShareState::Joined(match kept {
                Some(held) => Held {
                    manifest: held.manifest.clone(),
                    offset_ms,
                },
                None => Held { manifest, offset_ms },
            })
        }
        Observation::Failure { reason, .. } => {
            let held = previous.held().cloned();
            if held.as_ref().is_some_and(|h| h.expired_at(local_now_ms)) {
                return ShareState::Ended(EndReason::Expired);
            }
            ShareState::NotReachable { held, reason }
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct SharePrefix {
    pub id: String,
    pub prefix: String,
}

#[derive(Clone, PartialEq, Eq)]
pub struct ShareRouting {
    pub authority: String,
    pub root: String,
    pub base_path: String,
    pub prefixes: Vec<SharePrefix>,
    pub unreachable: bool,
    pub client_id: String,
    pub client_name: String,
}

impl fmt::Debug for ShareRouting {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.debug_struct("ShareRouting")
            .field("authority", &self.authority)
            .field("base_path", &self.base_path)
            .field("prefixes", &self.prefixes.len())
            .field("unreachable", &self.unreachable)
            .finish()
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ShareResolved {
    pub route_id: String,
    pub target: String,
    pub authority: String,
    pub path_and_query: String,
    pub unreachable: bool,
}

impl ShareRouting {
    pub fn build(
        endpoint: &ShareEndpoint,
        state: &ShareState,
        country: Option<&str>,
        client_id: &str,
        client_name: &str,
    ) -> Option<ShareRouting> {
        if !state.forwards() {
            return None;
        }
        let gateway = state.held().and_then(|h| h.manifest.gateway(country));
        Some(ShareRouting {
            authority: endpoint.authority.clone(),
            root: endpoint.root_path(),
            base_path: gateway.map(|g| g.base_path.clone()).unwrap_or_default(),
            prefixes: gateway
                .map(|g| {
                    g.routes
                        .iter()
                        .map(|r| SharePrefix {
                            id: r.id.clone(),
                            prefix: r.path_prefix.clone(),
                        })
                        .collect()
                })
                .unwrap_or_default(),
            unreachable: matches!(state, ShareState::NotReachable { .. }),
            client_id: client_id.to_string(),
            client_name: client_name.to_string(),
        })
    }

    pub fn matched(&self, path_and_query: &str) -> Option<&SharePrefix> {
        self.prefixes
            .iter()
            .filter(|p| crate::routes::prefix_matches(&p.prefix, path_and_query))
            .reduce(|best, p| if p.prefix.len() > best.prefix.len() { p } else { best })
    }

    pub fn resolve(&self, path_and_query: &str) -> Option<ShareResolved> {
        let prefix = self.matched(path_and_query)?;
        Some(ShareResolved {
            route_id: prefix.id.clone(),
            target: format!("{} (shared)", self.authority),
            authority: self.authority.clone(),
            path_and_query: format!("{}{}{}", self.root, self.base_path, path_and_query),
            unreachable: self.unreachable,
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    const TOKEN: &str = "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";

    fn link(host: &str) -> String {
        format!("http://{host}/{TOKEN}")
    }

    #[test]
    fn accepts_private_ipv4_links() {
        for host in ["10.0.0.5:11900", "172.16.3.4:11900", "172.31.255.255:80", "192.168.0.217:11900"] {
            let parsed = parse_share_link(&link(host)).unwrap_or_else(|e| panic!("{host}: {e}"));
            assert_eq!(parsed.endpoint().authority, host);
            assert_eq!(parsed.token, TOKEN);
        }
        assert!(parse_share_link(&format!("{}/", link("192.168.0.217:11900"))).is_ok());
        assert!(parse_share_link(&format!("  {}\n", link("192.168.0.217:11900"))).is_ok());
    }

    #[test]
    fn rejects_public_loopback_and_non_ipv4_hosts_as_not_private() {
        for host in [
            "8.8.8.8:80",
            "127.0.0.1:80",
            "169.254.1.1:80",
            "172.32.0.1:80",
            "172.15.0.1:80",
            "100.64.0.1:80",
            "192.169.0.1:80",
            "localhost:80",
            "example.com:80",
            "[::1]:80",
            "[fd00::1]:80",
            "0.0.0.0:80",
            "010.0.0.1:80",
            "10.0.0.256:80",
            "10.0.0:80",
        ] {
            assert_eq!(parse_share_link(&link(host)), Err(LinkError::NotPrivate), "{host}");
        }
    }

    #[test]
    fn rejects_every_other_shape() {
        let good = "192.168.0.217:11900";
        let cases = [
            String::new(),
            "hello".into(),
            format!("https://{good}/{TOKEN}"),
            format!("HTTP://{good}/{TOKEN}"),
            format!("//{good}/{TOKEN}"),
            format!("http://192.168.0.217/{TOKEN}"),
            format!("http://192.168.0.217:/{TOKEN}"),
            format!("http://192.168.0.217:0/{TOKEN}"),
            format!("http://192.168.0.217:70000/{TOKEN}"),
            format!("http://192.168.0.217:+80/{TOKEN}"),
            format!("http://user@{good}/{TOKEN}"),
            format!("http://{good}"),
            format!("http://{good}/"),
            format!("http://{good}/{}", &TOKEN[..63]),
            format!("http://{good}/{TOKEN}0"),
            format!("http://{good}/{}", TOKEN.to_uppercase()),
            format!("http://{good}/{}", TOKEN.replace('0', "g")),
            format!("http://{good}/{TOKEN}//"),
            format!("http://{good}/{TOKEN}/extra"),
            format!("http://{good}/extra/{TOKEN}"),
            format!("http://{good}/{TOKEN}?x=1"),
            format!("http://{good}/{TOKEN}#frag"),
            format!("http://{good}/{TOKEN} tail"),
            format!("http://{good}//{TOKEN}"),
        ];
        for case in cases {
            assert_eq!(parse_share_link(&case), Err(LinkError::Shape), "{case:?}");
        }
    }

    #[test]
    fn shape_wins_over_privacy_and_messages_match_the_spec() {
        assert_eq!(
            parse_share_link(&format!("http://8.8.8.8:80/{}", &TOKEN[..10])),
            Err(LinkError::Shape)
        );
        assert_eq!(LinkError::Shape.to_string(), "This is not a share link from Cockpit");
        assert_eq!(
            LinkError::NotPrivate.to_string(),
            "Share links only work with addresses on your local network"
        );
    }

    #[test]
    fn masks_the_token_everywhere_it_can_be_printed() {
        let parsed = parse_share_link(&link("192.168.0.217:11900")).unwrap();
        assert_eq!(parsed.endpoint().masked(), "192.168.0.217:11900 \u{b7} \u{2026}cdef");
        assert!(!format!("{parsed:?}").contains(TOKEN));
        assert!(!format!("{:?}", parsed.endpoint()).contains(TOKEN));
        let endpoint = parsed.endpoint();
        assert_eq!(endpoint.scrub(&format!("failed {TOKEN} x")), "failed redacted x");
    }

    fn manifest_json() -> serde_json::Value {
        json!({
            "protocol": 1,
            "kind": "beholder-share",
            "shareId": "b3f1c2d4e5f60718",
            "name": "qa-bug-4412",
            "description": "Cart total wrong",
            "slot": 1,
            "host": "Javiers-MacBook",
            "revision": 3,
            "createdAt": "2026-12-09T10:30:00.000Z",
            "expiresAt": "2026-12-09T18:30:00.000Z",
            "extra": { "ignored": true },
            "gateways": [{
                "country": "mx",
                "basePath": "/mx",
                "routes": [
                    { "id": "carrito", "pathPrefix": "/v1/micro-carrito", "health": "/health" },
                    { "id": "storage", "pathPrefix": "/v1/storage" }
                ]
            }]
        })
    }

    fn parse(value: &serde_json::Value) -> Result<Manifest, ManifestError> {
        parse_manifest(value.to_string().as_bytes())
    }

    fn with(edit: impl FnOnce(&mut serde_json::Value)) -> Result<Manifest, ManifestError> {
        let mut value = manifest_json();
        edit(&mut value);
        parse(&value)
    }

    #[test]
    fn parses_a_valid_manifest_and_ignores_unknown_fields() {
        let manifest = parse(&manifest_json()).unwrap();
        assert_eq!(manifest.name, "qa-bug-4412");
        assert_eq!(manifest.revision, 3);
        assert_eq!(manifest.expires_at_ms, 1_796_841_000_000);
        assert_eq!(manifest.gateways[0].routes.len(), 2);
        assert_eq!(manifest.gateways[0].routes[1].health, None);
        assert_eq!(manifest.gateway(Some("MX")).unwrap().country, "mx");
        assert_eq!(manifest.gateway(Some("br")).unwrap().country, "mx");
        assert_eq!(manifest.gateway(None).unwrap().country, "mx");
    }

    #[test]
    fn rejects_other_protocols_with_the_contract_message() {
        for version in [2, 0, 7] {
            let error = with(|v| v["protocol"] = json!(version)).unwrap_err();
            assert_eq!(
                error.to_string(),
                format!("unsupported share protocol {version} (supported: 1)")
            );
        }
        assert!(matches!(
            with(|v| v["protocol"] = json!("1")),
            Err(ManifestError::Invalid(_))
        ));
        assert!(matches!(
            with(|v| {
                v.as_object_mut().unwrap().remove("protocol");
            }),
            Err(ManifestError::Invalid(_))
        ));
    }

    #[test]
    fn rejects_invalid_manifests() {
        let cases: Vec<(&str, Box<dyn Fn(&mut serde_json::Value)>)> = vec![
            ("kind", Box::new(|v| v["kind"] = json!("other"))),
            ("share id short", Box::new(|v| v["shareId"] = json!("abc"))),
            ("share id not hex", Box::new(|v| v["shareId"] = json!("zzzzzzzzzzzzzzzz"))),
            ("no gateways", Box::new(|v| v["gateways"] = json!([]))),
            ("prefix without slash", Box::new(|v| v["gateways"][0]["routes"][0]["pathPrefix"] = json!("v1/x"))),
            ("prefix root", Box::new(|v| v["gateways"][0]["routes"][0]["pathPrefix"] = json!("/"))),
            ("prefix query", Box::new(|v| v["gateways"][0]["routes"][0]["pathPrefix"] = json!("/v1?x"))),
            ("prefix dotdot", Box::new(|v| v["gateways"][0]["routes"][0]["pathPrefix"] = json!("/v1/../x"))),
            ("base without slash", Box::new(|v| v["gateways"][0]["basePath"] = json!("mx"))),
            ("duplicate route", Box::new(|v| v["gateways"][0]["routes"][1]["id"] = json!("carrito"))),
            ("duplicate country", Box::new(|v| {
                let gateway = v["gateways"][0].clone();
                v["gateways"].as_array_mut().unwrap().push(gateway);
            })),
            ("bad expiry", Box::new(|v| v["expiresAt"] = json!("tomorrow"))),
            ("bad health", Box::new(|v| v["gateways"][0]["routes"][0]["health"] = json!("h?x"))),
            ("missing name", Box::new(|v| {
                v.as_object_mut().unwrap().remove("name");
            })),
            ("missing revision", Box::new(|v| {
                v.as_object_mut().unwrap().remove("revision");
            })),
        ];
        for (name, edit) in cases {
            assert!(matches!(with(edit), Err(ManifestError::Invalid(_))), "{name}");
        }
        assert!(matches!(parse_manifest(b"nope"), Err(ManifestError::Invalid(_))));
        assert!(matches!(parse_manifest(b"[]"), Err(ManifestError::Invalid(_))));
    }

    #[test]
    fn allows_empty_description_host_and_routes() {
        let manifest = with(|v| {
            v.as_object_mut().unwrap().remove("description");
            v.as_object_mut().unwrap().remove("host");
            v["gateways"][0]["routes"] = json!([]);
            v["gateways"][0]["basePath"] = json!("/mx/");
        })
        .unwrap();
        assert_eq!(manifest.description, "");
        assert_eq!(manifest.host, "");
        assert_eq!(manifest.gateways[0].base_path, "/mx");
    }

    #[test]
    fn parses_http_dates() {
        assert_eq!(parse_http_date("Wed, 09 Dec 2026 10:30:00 GMT"), Some(1_796_812_200_000));
        assert_eq!(parse_http_date("garbage"), None);
    }

    #[test]
    fn client_names_are_printable_ascii_and_capped() {
        assert_eq!(client_name("Javiers-MacBook.local"), "Javiers-MacBook.local");
        assert_eq!(client_name("Caf\u{e9}\n"), "Caf??");
        assert_eq!(client_name(&"a".repeat(100)).len(), 64);
        assert_eq!(client_name("  "), "Beholder");
        assert_eq!(client_name(""), "Beholder");
    }

    fn held(revision: u64, expires_at_ms: i64, offset_ms: i64) -> Held {
        let mut manifest = parse(&manifest_json()).unwrap();
        manifest.revision = revision;
        manifest.expires_at_ms = expires_at_ms;
        Held { manifest, offset_ms }
    }

    fn fresh(revision: u64, expires_at_ms: i64, offset_ms: i64) -> Observation {
        let Held { manifest, offset_ms } = held(revision, expires_at_ms, offset_ms);
        Observation::Manifest { manifest, offset_ms }
    }

    fn failure(reason: &str) -> Observation {
        Observation::Failure {
            reason: reason.into(),
            unsupported: false,
        }
    }

    const NOW: i64 = 1_000_000;
    const LATER: i64 = 2_000_000;

    #[test]
    fn row_200_valid_manifest_is_joined_from_any_live_state() {
        let joined = ShareState::Joined(held(1, LATER, 0));
        let lost = ShareState::NotReachable {
            held: Some(held(1, LATER, 0)),
            reason: "x".into(),
        };
        let blind = ShareState::NotReachable {
            held: None,
            reason: "x".into(),
        };
        for previous in [joined, lost, blind] {
            assert_eq!(
                transition(&previous, fresh(2, LATER, 5), NOW),
                ShareState::Joined(held(2, LATER, 5))
            );
        }
    }

    #[test]
    fn a_higher_revision_replaces_and_a_lower_one_does_not() {
        let previous = ShareState::Joined(held(5, LATER, 0));
        let same = transition(&previous, fresh(5, LATER + 1, 3), NOW);
        assert_eq!(same, ShareState::Joined(held(5, LATER + 1, 3)));
        let lower = transition(&previous, fresh(4, LATER + 9, 3), NOW);
        assert_eq!(lower, ShareState::Joined(held(5, LATER, 3)));
    }

    #[test]
    fn row_410_ends_as_expired() {
        let previous = ShareState::Joined(held(1, LATER, 0));
        assert_eq!(
            transition(&previous, Observation::Gone(EndReason::Expired), NOW),
            ShareState::Ended(EndReason::Expired)
        );
    }

    #[test]
    fn row_404_without_share_header_ends_as_stopped() {
        let previous = ShareState::NotReachable {
            held: None,
            reason: "x".into(),
        };
        assert_eq!(
            transition(&previous, Observation::Gone(EndReason::Stopped), NOW),
            ShareState::Ended(EndReason::Stopped)
        );
    }

    #[test]
    fn row_failures_keep_the_share_as_not_reachable() {
        let previous = ShareState::Joined(held(1, LATER, 0));
        for reason in ["no connection", "timed out", "unexpected status 500", "invalid share manifest: x"] {
            assert_eq!(
                transition(&previous, failure(reason), NOW),
                ShareState::NotReachable {
                    held: Some(held(1, LATER, 0)),
                    reason: reason.into()
                }
            );
        }
        let again = transition(&previous, failure("a"), NOW);
        assert_eq!(
            transition(&again, failure("b"), NOW),
            ShareState::NotReachable {
                held: Some(held(1, LATER, 0)),
                reason: "b".into()
            }
        );
    }

    #[test]
    fn not_reachable_becomes_ended_once_the_last_known_expiry_passed() {
        let previous = ShareState::NotReachable {
            held: Some(held(1, NOW + 10, 0)),
            reason: "x".into(),
        };
        assert!(matches!(
            transition(&previous, failure("y"), NOW + 9),
            ShareState::NotReachable { .. }
        ));
        for at in [NOW + 10, NOW + 11] {
            assert_eq!(
                transition(&previous, failure("y"), at),
                ShareState::Ended(EndReason::Expired)
            );
        }
        let joined = ShareState::Joined(held(1, NOW + 10, 0));
        assert_eq!(
            transition(&joined, failure("y"), NOW + 10),
            ShareState::Ended(EndReason::Expired)
        );
    }

    #[test]
    fn expiry_uses_the_server_clock_offset() {
        let ahead = ShareState::Joined(held(1, NOW + 100, 60));
        assert!(matches!(
            transition(&ahead, failure("y"), NOW + 39),
            ShareState::NotReachable { .. }
        ));
        assert_eq!(
            transition(&ahead, failure("y"), NOW + 40),
            ShareState::Ended(EndReason::Expired)
        );
        assert_eq!(held(1, NOW + 100, 60).remaining_ms(NOW), 40);
        assert_eq!(held(1, NOW + 100, 60).remaining_ms(NOW + 500), 0);
    }

    #[test]
    fn without_a_known_expiry_not_reachable_never_ends_by_time() {
        let blind = ShareState::NotReachable {
            held: None,
            reason: "x".into(),
        };
        assert!(matches!(
            transition(&blind, failure("y"), i64::MAX / 2),
            ShareState::NotReachable { held: None, .. }
        ));
    }

    #[test]
    fn ended_is_terminal() {
        for ended in [EndReason::Expired, EndReason::Stopped] {
            let previous = ShareState::Ended(ended);
            for observation in [
                fresh(9, LATER, 0),
                failure("x"),
                Observation::Gone(EndReason::Expired),
                Observation::Gone(EndReason::Stopped),
            ] {
                assert_eq!(transition(&previous, observation, NOW), previous);
            }
        }
    }

    fn body() -> Vec<u8> {
        manifest_json().to_string().into_bytes()
    }

    const DATE: &str = "Wed, 09 Dec 2026 10:30:00 GMT";

    #[test]
    fn classifies_responses_per_the_lifecycle_table() {
        let local = 1_796_812_200_000 - 5_000;
        match classify_response(200, Some("b3f1c2d4e5f60718"), &body(), Some(DATE), local) {
            Observation::Manifest { manifest, offset_ms } => {
                assert_eq!(manifest.share_id, "b3f1c2d4e5f60718");
                assert_eq!(offset_ms, 5_000);
            }
            other => panic!("{other:?}"),
        }
        assert_eq!(
            classify_response(410, Some("b3f1c2d4e5f60718"), b"{\"error\":\"expired\"}", None, 0),
            Observation::Gone(EndReason::Expired)
        );
        assert_eq!(
            classify_response(404, None, b"", None, 0),
            Observation::Gone(EndReason::Stopped)
        );
        for (status, header) in [
            (404, Some("b3f1c2d4e5f60718")),
            (410, None),
            (500, None),
            (502, Some("b3f1c2d4e5f60718")),
            (301, None),
            (204, None),
        ] {
            assert!(
                matches!(classify_response(status, header, b"", None, 0), Observation::Failure { .. }),
                "{status} {header:?}"
            );
        }
    }

    #[test]
    fn a_manifest_without_the_share_header_or_with_another_id_is_a_failure() {
        for header in [None, Some("0000000000000000")] {
            assert!(matches!(
                classify_response(200, header, &body(), Some(DATE), 0),
                Observation::Failure { unsupported: false, .. }
            ));
        }
        assert!(matches!(
            classify_response(200, Some("b3f1c2d4e5f60718"), b"{}", None, 0),
            Observation::Failure { .. }
        ));
    }

    #[test]
    fn an_unsupported_protocol_is_a_flagged_failure() {
        let mut value = manifest_json();
        value["protocol"] = json!(2);
        assert_eq!(
            classify_response(200, Some("b3f1c2d4e5f60718"), value.to_string().as_bytes(), None, 0),
            Observation::Failure {
                reason: "unsupported share protocol 2 (supported: 1)".into(),
                unsupported: true
            }
        );
    }

    #[test]
    fn a_missing_date_header_falls_back_to_the_local_clock() {
        match classify_response(200, Some("b3f1c2d4e5f60718"), &body(), None, 42) {
            Observation::Manifest { offset_ms, .. } => assert_eq!(offset_ms, 0),
            other => panic!("{other:?}"),
        }
    }

    fn routing(unreachable: bool) -> ShareRouting {
        let endpoint = ShareEndpoint {
            authority: "192.168.0.217:11900".into(),
            token: TOKEN.into(),
        };
        let state = if unreachable {
            ShareState::NotReachable {
                held: Some(held(1, LATER, 0)),
                reason: "x".into(),
            }
        } else {
            ShareState::Joined(held(1, LATER, 0))
        };
        ShareRouting::build(&endpoint, &state, Some("mx"), "id", "name").unwrap()
    }

    #[test]
    fn routing_appends_the_whole_path_after_the_base_path() {
        let resolved = routing(false)
            .resolve("/v1/micro-carrito/api/cart?x=1")
            .unwrap();
        assert_eq!(resolved.route_id, "carrito");
        assert_eq!(resolved.authority, "192.168.0.217:11900");
        assert_eq!(
            resolved.path_and_query,
            format!("/{TOKEN}/mx/v1/micro-carrito/api/cart?x=1")
        );
        assert!(!resolved.unreachable);
        assert!(!resolved.target.contains(TOKEN));
    }

    #[test]
    fn routing_matches_case_insensitively_on_segment_boundaries() {
        let routing = routing(false);
        assert!(routing.resolve("/V1/Micro-Carrito").is_some());
        assert!(routing.resolve("/v1/micro-carrito?x=1").is_some());
        assert!(routing.resolve("/v1/micro-carritoX").is_none());
        assert!(routing.resolve("/v1/micro").is_none());
        assert!(routing.resolve("/other").is_none());
    }

    #[test]
    fn routing_prefers_the_longest_prefix() {
        let mut routing = routing(false);
        routing.prefixes.push(SharePrefix {
            id: "deep".into(),
            prefix: "/v1/micro-carrito/deep".into(),
        });
        assert_eq!(routing.resolve("/v1/micro-carrito/deep/x").unwrap().route_id, "deep");
        assert_eq!(routing.resolve("/v1/micro-carrito/other").unwrap().route_id, "carrito");
    }

    #[test]
    fn routing_exists_for_joined_and_not_reachable_but_not_for_ended() {
        let endpoint = ShareEndpoint {
            authority: "10.0.0.1:11900".into(),
            token: TOKEN.into(),
        };
        let build = |state: &ShareState| ShareRouting::build(&endpoint, state, None, "i", "n");
        assert!(!build(&ShareState::Joined(held(1, LATER, 0))).unwrap().unreachable);
        assert!(routing(true).unreachable);
        assert!(build(&ShareState::Ended(EndReason::Expired)).is_none());
        assert!(build(&ShareState::Ended(EndReason::Stopped)).is_none());
    }

    #[test]
    fn routing_debug_never_prints_the_token() {
        assert!(!format!("{:?}", routing(false)).contains(TOKEN));
    }
}
