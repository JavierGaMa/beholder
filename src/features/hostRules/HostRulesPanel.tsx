import { useRef, useState } from "react";
import type { KeyboardEvent } from "react";
import clsx from "clsx";
import { Trash2 } from "lucide-react";
import { qError } from "../../lib/query";
import { useHostRules, useSetHostRules } from "../../queries/hostRules";
import { Input } from "../../components/ui/Input";
import { Toggle } from "../../components/ui/Toggle";
import { ErrorBox } from "../../components/ui/ErrorBox";
import {
  addRule,
  counterLabel,
  removeRule,
  summaryLabel,
  switchAction,
  toggleRule,
  type HostRule,
  type HostRuleStatus,
} from "./rules";

function RouteGlyph({ action, enabled }: { action: HostRule["action"]; enabled: boolean }) {
  const tone = !enabled ? "text-accent" : action === "skip" ? "text-ok" : "text-danger";
  const block = enabled && action === "block";
  return (
    <svg width="52" height="26" viewBox="0 0 52 26" fill="none" aria-hidden="true" className="shrink-0">
      <circle cx="5" cy="13" r="3" fill="currentColor" className="text-muted" />
      <circle
        cx="47"
        cy="13"
        r="3"
        fill={block ? "none" : "currentColor"}
        stroke="currentColor"
        strokeWidth="1.5"
        className="text-muted"
      />
      <ellipse cx="26" cy="13" rx="7" ry="4" stroke="currentColor" strokeWidth="1.5" className="text-muted" />
      <g stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" className={tone}>
        {!enabled && <path d="M8 13 Q26 5 44 13" />}
        {enabled && !block && <path d="M8 13 L14 21 L38 21 L44 13" />}
        {block && (
          <>
            <path d="M8 13 H18" />
            <path d="M20 7 V19" />
          </>
        )}
      </g>
    </svg>
  );
}

function RuleRow({
  rule,
  onToggle,
  onSwitch,
  onRemove,
}: {
  rule: HostRuleStatus;
  onToggle: () => void;
  onSwitch: () => void;
  onRemove: () => void;
}) {
  return (
    <li
      className={clsx(
        "grid grid-cols-[32px_52px_minmax(0,1fr)_96px_52px_28px] items-center gap-3 px-3 py-2 text-[12px]",
        !rule.enabled && "opacity-50",
      )}
    >
      <Toggle
        checked={rule.enabled}
        onChange={onToggle}
        label={`${rule.enabled ? "Turn off" : "Turn on"} ${rule.host}`}
        className={!rule.enabled ? "opacity-100" : undefined}
      />
      <RouteGlyph action={rule.action} enabled={rule.enabled} />
      <span className="min-w-0 truncate font-mono text-txt" title={rule.host}>
        {rule.host}
      </span>
      <span className="truncate text-right font-mono tabular-nums text-muted">{counterLabel(rule)}</span>
      <button
        type="button"
        onClick={onSwitch}
        aria-label={`Switch ${rule.host} to ${rule.action === "skip" ? "block" : "skip"}`}
        className="focus-ring rounded-[6px] px-1.5 py-1 text-right text-[12px] font-medium text-muted transition-colors hover:text-txt motion-reduce:transition-none"
      >
        {rule.action === "skip" ? "Skip" : "Block"}
      </button>
      <button
        type="button"
        onClick={onRemove}
        aria-label={`Remove ${rule.host}`}
        className="focus-ring flex h-7 w-7 items-center justify-center rounded-[6px] text-muted transition-colors hover:bg-danger/10 hover:text-danger motion-reduce:transition-none"
      >
        <Trash2 size={14} aria-hidden="true" />
      </button>
    </li>
  );
}

function appendRule(current: HostRule[], input: string): HostRule[] {
  const next = addRule(current, input);
  return next.ok ? next.rules : current;
}

export function HostRulesPanelView({
  rules,
  failing,
  always,
  error,
  onCommit,
}: {
  rules: HostRuleStatus[];
  failing: string[];
  always: string[];
  error: string | null;
  onCommit: (change: (current: HostRule[]) => HostRule[]) => void;
}) {
  const [draft, setDraft] = useState("");
  const [inputError, setInputError] = useState<string | null>(null);
  const [chipError, setChipError] = useState<string | null>(null);

  function submit(event: KeyboardEvent<HTMLInputElement>) {
    if (event.key !== "Enter") return;
    event.preventDefault();
    const next = addRule(rules, draft);
    if (!next.ok) {
      setInputError(next.error);
      return;
    }
    setInputError(null);
    setDraft("");
    onCommit((current) => appendRule(current, draft));
  }

  function skipFailing(host: string) {
    const next = addRule(rules, host);
    if (!next.ok) {
      setChipError(next.error);
      return;
    }
    setChipError(null);
    onCommit((current) => appendRule(current, host));
  }

  const shownError = inputError ?? chipError;

  return (
    <section aria-label="Host rules" className="flex flex-col gap-2 rounded-[10px] bg-surface-2/60 pb-1">
      <header className="flex min-w-0 flex-wrap items-baseline gap-x-3 px-3 pt-2">
        <h3 className="text-[12px] font-semibold text-txt">Host rules</h3>
        <p className="min-w-0 truncate text-[11px] text-muted">{summaryLabel(rules)}</p>
      </header>
      <div className="px-3">
        <Input
          mono
          aria-label="Add a host rule"
          aria-invalid={shownError !== null}
          placeholder="Add a host, like *.b2clogin.com, and press Enter"
          value={draft}
          onChange={(e) => {
            setDraft(e.target.value);
            setInputError(null);
          }}
          onKeyDown={submit}
          autoComplete="off"
          spellCheck={false}
        />
        {shownError && (
          <p role="alert" className="mt-1 text-[11px] text-danger">
            {shownError}
          </p>
        )}
      </div>
      {error && (
        <div className="px-3">
          <ErrorBox message={error} compact />
        </div>
      )}
      {failing.length > 0 && (
        <div className="flex flex-wrap items-center gap-2 px-3">
          <span className="text-[11px] text-muted">Failing in this capture</span>
          {failing.map((host) => (
            <button
              key={host}
              type="button"
              aria-label={`Skip ${host}`}
              title="Add as a skip rule"
              onClick={() => skipFailing(host)}
              className="focus-ring max-w-full truncate rounded-full bg-danger/14 px-2.5 py-1 font-mono text-[11px] text-danger transition-colors hover:bg-danger/20 motion-reduce:transition-none"
            >
              {host}
            </button>
          ))}
        </div>
      )}
      {rules.length === 0 ? (
        <p className="px-3 pb-2 text-[12px] text-muted">
          {always.length === 0 ? "No rules yet. Everything is being captured." : "No rules yet."}
        </p>
      ) : (
        <ul className="divide-y divide-line border-t border-line">
          {rules.map((rule) => (
            <RuleRow
              key={rule.host}
              rule={rule}
              onToggle={() => onCommit((current) => toggleRule(current, rule.host))}
              onSwitch={() => onCommit((current) => switchAction(current, rule.host))}
              onRemove={() => onCommit((current) => removeRule(current, rule.host))}
            />
          ))}
        </ul>
      )}
      {always.length > 0 && (
        <div className="flex flex-col gap-1.5 border-t border-line px-3 pb-2 pt-2">
          <div className="flex flex-wrap items-baseline gap-x-3">
            <h4 className="text-[12px] font-semibold text-txt">Always skipped</h4>
            <p className="text-[11px] text-muted">From tls_bypass_hosts in config.toml</p>
          </div>
          <ul className="flex flex-col gap-1">
            {always.map((host) => (
              <li key={host} className="truncate font-mono text-[12px] text-muted" title={host}>
                {host}
              </li>
            ))}
          </ul>
        </div>
      )}
    </section>
  );
}

export function HostRulesPanel() {
  const query = useHostRules();
  const save = useSetHostRules();
  const pending = useRef<HostRule[] | null>(null);
  if (query.isPending) return null;
  if (!query.data) return <ErrorBox message={qError(query.error) ?? "Could not load host rules"} />;
  return (
    <HostRulesPanelView
      rules={query.data.rules}
      failing={query.data.failing}
      always={query.data.always}
      error={qError(save.error)}
      onCommit={(change) => {
        const next = change(pending.current ?? query.data.rules);
        pending.current = next;
        save.mutate(next, {
          onSettled: () => {
            if (pending.current === next) pending.current = null;
          },
        });
      }}
    />
  );
}
