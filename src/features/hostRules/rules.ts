export type HostRuleAction = "skip" | "block";

export type HostRule = { host: string; action: HostRuleAction; enabled: boolean };

export type HostRuleStatus = HostRule & { hits: number };

export type HostRulesSnapshot = { rules: HostRuleStatus[]; failing: string[]; always: string[] };

export const INVALID_HOST = "Enter a host like api.example.com or *.example.com";
export const DUPLICATE_HOST = "That host already has a rule";

const LABEL = /^[a-z0-9_]([a-z0-9_-]*[a-z0-9_])?$/;

export function validateHost(input: string): { ok: true; host: string } | { ok: false; error: string } {
  const host = input.trim().toLowerCase();
  const body = host.startsWith("*.") ? host.slice(2) : host;
  const valid = body.length > 0 && body.split(".").every((label) => LABEL.test(label));
  return valid ? { ok: true, host } : { ok: false, error: INVALID_HOST };
}

export function addRule(
  rules: HostRule[],
  input: string,
): { ok: true; rules: HostRule[] } | { ok: false; error: string } {
  const checked = validateHost(input);
  if (!checked.ok) return checked;
  if (rules.some((r) => r.host.toLowerCase() === checked.host)) return { ok: false, error: DUPLICATE_HOST };
  return { ok: true, rules: [...rules, { host: checked.host, action: "skip", enabled: true }] };
}

function update(rules: HostRule[], host: string, change: (r: HostRule) => HostRule): HostRule[] {
  return rules.map((r) => (r.host === host ? change(r) : r));
}

export function toggleRule(rules: HostRule[], host: string): HostRule[] {
  return update(rules, host, (r) => ({ ...r, enabled: !r.enabled }));
}

export function switchAction(rules: HostRule[], host: string): HostRule[] {
  return update(rules, host, (r) => ({ ...r, action: r.action === "skip" ? "block" : "skip" }));
}

export function removeRule(rules: HostRule[], host: string): HostRule[] {
  return rules.filter((r) => r.host !== host);
}

export function counterLabel(rule: HostRuleStatus): string {
  if (!rule.enabled) return "Captured";
  if (rule.hits === 0) return "Waiting";
  return `${rule.hits} ${rule.action === "skip" ? "skipped" : "blocked"}`;
}

export function summaryLabel(rules: HostRule[]): string {
  const on = rules.filter((r) => r.enabled).length;
  return `${on} of ${rules.length} on. Everything else is captured`;
}

export function toPayload(rules: HostRule[]): HostRule[] {
  return rules.map(({ host, action, enabled }) => ({ host, action, enabled }));
}

export function optimisticSnapshot(prev: HostRulesSnapshot, rules: HostRule[]): HostRulesSnapshot {
  const hits = new Map(prev.rules.map((r) => [r.host, r.hits]));
  const active = new Set(rules.filter((r) => r.enabled).map((r) => r.host));
  return {
    ...prev,
    rules: rules.map((r) => ({ host: r.host, action: r.action, enabled: r.enabled, hits: hits.get(r.host) ?? 0 })),
    failing: prev.failing.filter((host) => !active.has(host)),
  };
}
