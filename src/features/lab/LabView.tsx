import { useState } from "react";
import clsx from "clsx";
import { FlaskConical, Play, RotateCcw } from "lucide-react";
import { Button } from "../../components/ui/Button";
import { ErrorBox } from "../../components/ui/ErrorBox";
import { EmptyState } from "../../components/ui/primitives";
import { toast } from "../../components/ui/toast";
import { qError } from "../../lib/query";
import { useLab, useRunLab } from "../../queries/lab";
import { useTraffic } from "../../store/traffic";
import { matrixName, matrixStats, seconds, type RowState } from "./summary";
import type { LabMatrix, LabRow, LabRunning, LabStep } from "./types";

const STATE_DOT: Record<RowState, string> = {
  pass: "bg-ok",
  fail: "bg-danger",
  running: "bg-accent live-pulse",
  queued: "bg-muted",
  never: "bg-line",
};

function SectionTitle({ children }: { children: string }) {
  return <h3 className="mb-2 mt-5 px-1.5 text-[11px] font-medium uppercase tracking-[0.08em] text-muted first:mt-0">{children}</h3>;
}

function Card({ title, hint, children }: { title: string; hint?: string; children: React.ReactNode }) {
  return (
    <section className="mb-3.5 rounded-[10px] bg-surface ring-1 ring-line">
      <header className="flex items-center gap-2 border-b border-line px-3.5 py-2.5 text-[13px] font-semibold">
        {title}
        {hint && <span className="font-normal text-muted">· {hint}</span>}
      </header>
      {children}
    </section>
  );
}

function Stat({ label, value, tone }: { label: string; value: string | number; tone?: string }) {
  return (
    <div className="rounded-[10px] bg-surface px-3.5 py-3 ring-1 ring-line">
      <span className="text-[12px] text-muted">{label}</span>
      <b className={clsx("mt-1 block font-mono text-[20px] font-semibold", tone)}>{value}</b>
    </div>
  );
}

function VarChips({ vars }: { vars?: Record<string, string> }) {
  return (
    <span className="flex flex-wrap gap-1">
      {Object.entries(vars ?? {}).map(([name, value]) => (
        <span key={name} className="rounded-[5px] bg-surface-2 px-1.5 py-0.5 font-mono text-[11px] text-accent ring-1 ring-line">
          <span className="text-muted">{name}</span> {value}
        </span>
      ))}
    </span>
  );
}

function ResultCell({ row, state, running }: { row: LabRow; state: RowState; running: LabRunning | null }) {
  const label =
    state === "running"
      ? `Running · step ${running?.step ?? 0}`
      : state === "queued"
        ? "Queued"
        : state === "never"
          ? "Not run yet"
          : `${state === "pass" ? "Pass" : "Fail"} ${row.last?.passed ?? 0}/${(row.last?.passed ?? 0) + (row.last?.failed ?? 0) + (row.last?.errored ?? 0)}`;
  const tone = { pass: "text-ok", fail: "text-danger", running: "text-accent", queued: "text-muted", never: "text-muted" }[state];
  return (
    <span className={clsx("inline-flex items-center gap-1.5 text-[12px] font-semibold", tone)}>
      <span className={clsx("h-[7px] w-[7px] rounded-full", STATE_DOT[state])} aria-hidden="true" />
      {label}
    </span>
  );
}

function StepList({ steps }: { steps: LabStep[] }) {
  const shown = steps.filter((s) => s.kind !== "idle");
  return (
    <ol className="max-h-[340px] overflow-auto py-1.5">
      {shown.map((step) => (
        <li key={step.index} className="flex items-center gap-2.5 px-3.5 py-1.5 text-[12px]">
          <span className="w-6 text-right font-mono text-[11px] text-muted">{step.index + 1}</span>
          <span
            className={clsx(
              "w-3 font-bold",
              step.status !== "pass" ? "text-danger" : step.shutdown ? "text-accent" : "text-ok",
            )}
          >
            {step.status !== "pass" ? "✕" : step.shutdown ? "↺" : "✓"}
          </span>
          {step.kind === "echo" ? (
            <span className="min-w-0 flex-1 truncate italic text-muted">{step.message}</span>
          ) : (
            <span className="min-w-0 flex-1 truncate">
              <span className="text-muted">{step.kind}</span> <span className="font-mono">{step.target}</span>
            </span>
          )}
          {step.durationMs != null && step.kind !== "echo" && (
            <span className="font-mono text-[11px] text-muted">{seconds(step.durationMs)}</span>
          )}
        </li>
      ))}
    </ol>
  );
}

function MatrixPanel({ matrix, running, serial }: { matrix: LabMatrix; running: LabRunning | null; serial: string | null }) {
  const run = useRunLab();
  const rows = matrix.rows ?? [];
  const [selected, setSelected] = useState<string | null>(null);
  const stats = matrixStats(matrix, running);
  const busy = Boolean(running && !running.done);
  const current = rows.find((r) => r.name === selected) ?? rows.find((r) => r.last) ?? rows[0];

  function start(names: string[]) {
    run.mutate(
      { matrix: matrix.file, rows: names, serial },
      { onError: (e) => toast(qError(e) ?? "Could not start the run", "danger") },
    );
  }

  return (
    <div className="min-w-0 flex-1 overflow-auto px-6 py-5">
      <div className="flex items-start gap-4">
        <div className="min-w-0">
          <h1 className="text-[20px] font-semibold tracking-tight">{matrixName(matrix.file)}</h1>
          <p className="mt-1 truncate font-mono text-[12px] text-muted">
            {matrix.file} · runs {matrix.test}
          </p>
        </div>
        <div className="ml-auto flex shrink-0 items-center gap-2">
          {!serial && <span className="text-[12px] text-warn">No device selected</span>}
          <Button variant="primary" icon={Play} disabled={busy || rows.length === 0} onClick={() => start(rows.map((r) => r.name))}>
            Run matrix
          </Button>
        </div>
      </div>

      <div className="my-5 grid grid-cols-4 gap-2.5">
        <Stat label="Rows" value={stats.rows} />
        <Stat label="Passing" value={stats.passing} tone="text-ok" />
        <Stat label={stats.failing ? "Failing" : "Not run yet"} value={stats.failing || stats.never} tone={stats.failing ? "text-danger" : "text-warn"} />
        <Stat label="Median duration" value={stats.medianMs == null ? "–" : seconds(stats.medianMs)} />
      </div>

      {running?.error && running.matrix === matrix.file && <ErrorBox className="mb-3.5" message={running.error} />}

      {matrix.prerequisite && (
        <Card title="Before running" hint="the run starts from this state">
          <p className="px-3.5 py-3 text-[12px] text-txt/90">{matrix.prerequisite}</p>
        </Card>
      )}

      <Card title="Rows" hint="each row runs the test with its vars">
        <table className="w-full border-collapse text-[13px]">
          <thead>
            <tr className="text-left text-[11px] uppercase tracking-[0.06em] text-muted">
              <th className="px-3.5 py-2 font-medium">Row</th>
              <th className="px-3.5 py-2 font-medium">Vars</th>
              <th className="px-3.5 py-2 font-medium">Last result</th>
              <th className="px-3.5 py-2 font-medium">Duration</th>
              <th className="w-12" />
            </tr>
          </thead>
          <tbody>
            {rows.map((row, i) => {
              const state = stats.states[i];
              const active = current?.name === row.name;
              return (
                <tr
                  key={row.name}
                  onClick={() => setSelected(row.name)}
                  className={clsx(
                    "cursor-pointer border-t border-line hover:bg-surface-2",
                    active && "bg-accent/[0.07] shadow-[inset_2px_0_0_var(--accent)]",
                  )}
                >
                  <td className="px-3.5 py-2.5 font-semibold">{row.name}</td>
                  <td className="px-3.5 py-2.5">
                    <VarChips vars={row.vars} />
                  </td>
                  <td className="px-3.5 py-2.5">
                    <ResultCell row={row} state={state} running={running} />
                  </td>
                  <td className="px-3.5 py-2.5 font-mono text-[12px]">
                    {state === "running" && running ? seconds(Date.now() - running.startedAt) : row.last ? seconds(row.last.durationMs) : "–"}
                  </td>
                  <td className="px-2 py-2.5">
                    <Button
                      size="icon"
                      icon={row.last ? RotateCcw : Play}
                      aria-label={`Run ${row.name}`}
                      disabled={busy}
                      onClick={(e) => {
                        e.stopPropagation();
                        start([row.name]);
                      }}
                    />
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </Card>

      {current && (
        <Card
          title={current.name}
          hint={
            current.last
              ? `last run ${new Date(current.last.startedAt).toLocaleString()} on ${current.last.device ?? "device"}`
              : "not run yet"
          }
        >
          {current.last?.steps?.length ? (
            <StepList steps={current.last.steps} />
          ) : (
            <p className="px-3.5 py-3 text-[12px] text-muted">Run this row to see its steps.</p>
          )}
        </Card>
      )}
    </div>
  );
}

export function LabView() {
  const lab = useLab();
  const serial = useTraffic((s) => s.targetSerial);
  const [selected, setSelected] = useState<string | null>(null);
  const data = lab.data;

  if (lab.error) return <ErrorBox className="m-6" message={qError(lab.error) ?? "Could not read the lab"} />;
  if (!data) {
    return (
      <EmptyState
        icon={<FlaskConical size={18} />}
        title="No test lab yet"
        hint='Set dir under [lab] in config.toml to a folder with .argent/e2e tests and matrices/*.toml.'
      />
    );
  }

  const running = data.running;
  const matrix = data.matrices.find((m) => m.file === selected) ?? data.matrices[0];

  return (
    <div className="flex h-full min-h-0">
      <aside className="w-[270px] shrink-0 overflow-auto border-r border-line px-3 py-4">
        <SectionTitle>Lab folder</SectionTitle>
        <div className="truncate rounded-[8px] px-2.5 py-2 font-mono text-[12px] text-txt ring-1 ring-dashed ring-line" title={data.dir}>
          {data.dir}
        </div>

        <SectionTitle>Matrices</SectionTitle>
        {data.matrices.map((m) => {
          const stats = matrixStats(m, running);
          return (
            <button
              key={m.file}
              type="button"
              onClick={() => setSelected(m.file)}
              className={clsx(
                "focus-ring flex w-full items-center gap-2 rounded-[8px] px-2.5 py-2 text-left text-[13px] hover:bg-surface-2",
                m.file === matrix?.file && "bg-surface-2 shadow-[inset_2px_0_0_var(--accent)]",
              )}
            >
              <span className="min-w-0 flex-1 truncate">{matrixName(m.file)}</span>
              <span className="flex gap-0.5" aria-hidden="true">
                {stats.states.map((state, i) => (
                  <i key={i} className={clsx("block h-3.5 w-1.5 rounded-[2px]", STATE_DOT[state])} />
                ))}
              </span>
            </button>
          );
        })}
        {data.problems.map((p) => (
          <p key={p.file} className="px-2.5 py-1 text-[11px] text-danger" title={p.error}>
            {p.file} does not parse
          </p>
        ))}

        <SectionTitle>Tests</SectionTitle>
        {data.tests.map((test) => (
          <p key={test} className="truncate px-2.5 py-1.5 font-mono text-[12px] text-txt/85" title={test}>
            {test.replace(/^\.argent\/e2e\//, "").replace(/\.yaml$/, "")}
          </p>
        ))}
      </aside>

      {matrix ? (
        <MatrixPanel key={matrix.file} matrix={matrix} running={running} serial={serial} />
      ) : (
        <EmptyState icon={<FlaskConical size={18} />} title="No matrices in this lab" hint="Add a matrices/*.toml file." />
      )}
    </div>
  );
}
