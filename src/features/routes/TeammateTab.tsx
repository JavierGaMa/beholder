import { useId, type FormEvent } from "react";
import clsx from "clsx";
import { Info, Loader2, Users } from "lucide-react";
import { Button } from "../../components/ui/Button";
import { Input } from "../../components/ui/Input";
import { SegmentedControl } from "../../components/ui/SegmentedControl";
import { useShareStatus } from "../../queries/share";
import type { SharePreview, ShareRouteStatus } from "../../store/types";
import { useConnect } from "./connectStore";
import { formatUntil, peerName } from "./share";
import { leaveShare, useShare, type JoinPhase } from "./shareStore";

export function shareNotice(host: string): string {
  return `Your app's calls to these services go to ${host !== "" ? host : "your teammate's machine"}.`;
}

export function ServiceChips({ routes }: { routes: ShareRouteStatus[] }) {
  if (routes.length === 0) return <p className="text-[11px] text-muted">No services listed</p>;
  return (
    <ul aria-label="Services" className="flex flex-wrap gap-1.5">
      {routes.map((route) => {
        const up = route.health === "up";
        return (
          <li
            key={route.id}
            title={route.pathPrefix}
            className={clsx(
              "inline-flex items-center gap-1.5 rounded-full px-2 py-0.5 text-[11px] font-medium",
              up ? "bg-ok/14 text-ok" : "bg-muted/14 text-muted",
            )}
          >
            <span aria-hidden="true" className={clsx("h-1.5 w-1.5 rounded-full", up ? "bg-ok" : "bg-muted/60")} />
            {route.id}
            <span className="sr-only">{up ? "running" : "not running"}</span>
          </li>
        );
      })}
    </ul>
  );
}

function Spinner({ size }: { size?: number }) {
  return <Loader2 size={size} aria-hidden="true" className="animate-spin" />;
}

function PreviewCard({
  preview,
  country,
  joining,
}: {
  preview: SharePreview;
  country: string | null;
  joining: boolean;
}) {
  const setCountry = useShare((s) => s.setCountry);
  const reset = useShare((s) => s.setText);
  const gateway = preview.gateways.find((g) => g.country === country) ?? preview.gateways[0];
  return (
    <div className="flex flex-col gap-3 rounded-[10px] bg-surface-2/60 px-3 py-3">
      <div className="flex min-w-0 items-center gap-3">
        <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-accent/14 text-accent">
          <Users size={16} aria-hidden="true" />
        </span>
        <div className="min-w-0 flex-1">
          <h3 className="truncate text-[13px] font-semibold text-txt">{preview.name}</h3>
          <p className="truncate text-[12px] text-muted">
            {`${peerName(preview)} · ${formatUntil(preview.expiresAtMs).toLowerCase()}`}
          </p>
        </div>
        <Button size="sm" variant="subtle" disabled={joining} onClick={() => reset("")}>
          Change
        </Button>
      </div>
      {preview.description !== "" && <p className="truncate text-[12px] text-muted">{preview.description}</p>}
      {preview.gateways.length > 1 && (
        <SegmentedControl
          ariaLabel="Country"
          value={gateway?.country ?? ""}
          onChange={(value) => !joining && setCountry(value)}
          options={preview.gateways.map((g) => ({ value: g.country, label: g.country.toUpperCase() }))}
        />
      )}
      <ServiceChips routes={gateway?.routes ?? []} />
    </div>
  );
}

function Notice({ host }: { host: string }) {
  return (
    <p className="flex items-start gap-2 text-[12px] text-muted">
      <Info size={13} aria-hidden="true" className="mt-0.5 shrink-0" />
      {shareNotice(host)}
    </p>
  );
}

function problemOf(phase: JoinPhase): string | null {
  if (phase.kind === "invalid") return phase.message;
  if (phase.kind === "failed") return phase.failure.message;
  return null;
}

function LinkField({ text, phase, errorId }: { text: string; phase: JoinPhase; errorId: string }) {
  const setText = useShare((s) => s.setText);
  const retry = useShare((s) => s.retry);
  const problem = problemOf(phase);
  const retryable =
    phase.kind === "failed" && (phase.failure.kind === "notReachable" || phase.failure.kind === "config");
  return (
    <div className="flex flex-col gap-1.5">
      <Input
        aria-label="Link from Cockpit"
        data-autofocus
        mono
        value={text}
        spellCheck={false}
        autoComplete="off"
        placeholder="Paste the link from Cockpit"
        trailingIcon={phase.kind === "checking" ? Spinner : undefined}
        aria-invalid={problem !== null}
        aria-describedby={problem !== null ? errorId : undefined}
        onChange={(e) => setText(e.target.value)}
      />
      {phase.kind === "checking" && (
        <span role="status" className="sr-only">
          Checking the link
        </span>
      )}
      {problem !== null && (
        <p id={errorId} role="alert" className="flex items-center gap-2 text-[11px] text-danger">
          <span className="min-w-0 truncate">{problem}</span>
          {retryable && (
            <button type="button" onClick={retry} className="focus-ring shrink-0 rounded text-accent hover:underline">
              Try again
            </button>
          )}
        </p>
      )}
    </div>
  );
}

export function TeammateTab() {
  const step = useShare((s) => s.step);
  const join = useShare((s) => s.join);
  const close = useConnect((s) => s.close);
  const { data } = useShareStatus(false);
  const errorId = useId();
  const connected = !!data && data.joined && data.state !== "ended";

  if (connected) {
    return (
      <>
        <div className="flex items-center gap-3 px-4 py-4">
          <p className="min-w-0 flex-1 text-[12px] text-txt">
            {`You're connected to ${data.name || peerName(data)}. Leave it first to join another.`}
          </p>
          <Button size="sm" data-autofocus onClick={leaveShare}>
            Leave
          </Button>
        </div>
        <div className="flex items-center justify-end gap-2 border-t border-line px-4 py-3">
          <Button onClick={close}>Cancel</Button>
        </div>
      </>
    );
  }

  if (step.kind === "closed") return null;
  const { text, phase } = step;
  const ready = phase.kind === "ready";
  const joining = ready && phase.joining;

  function submit(e: FormEvent) {
    e.preventDefault();
    join();
  }

  return (
    <form onSubmit={submit} className="flex flex-col">
      <div className="flex flex-col gap-3 px-4 py-4">
        {ready ? (
          <>
            <PreviewCard preview={phase.preview} country={phase.country} joining={joining} />
            <Notice host={phase.preview.host} />
          </>
        ) : (
          <LinkField text={text} phase={phase} errorId={errorId} />
        )}
      </div>
      <div className="flex items-center justify-end gap-2 border-t border-line px-4 py-3">
        <Button onClick={close}>Cancel</Button>
        <Button
          type="submit"
          variant="primary"
          data-autofocus={ready ? true : undefined}
          disabled={!ready || joining}
          icon={joining ? Spinner : undefined}
          aria-busy={joining}
        >
          Join
        </Button>
      </div>
    </form>
  );
}
