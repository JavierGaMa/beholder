import { useEffect, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import clsx from "clsx";
import { Copy, ExternalLink, FileText, FlaskConical, FolderOpen, Layers, Play, Plus, ShieldX, Square, Trash2, Wand2 } from "lucide-react";
import { Button } from "../../components/ui/Button";
import { ErrorBox } from "../../components/ui/ErrorBox";
import { EmptyState } from "../../components/ui/primitives";
import { toast } from "../../components/ui/toast";
import { invoke, pickFolder } from "../../lib/tauri";
import { qError } from "../../lib/query";
import { useLab, useLabCommand, useRunLab, useStopLab } from "../../queries/lab";
import { useTraffic } from "../../store/traffic";
import { ConfirmDialog, NewEnvironmentDialog, NewMatrixDialog, NewSuiteDialog, NewTestDialog } from "./LabDialogs";
import { SuitePanel, suiteName, suiteSummary } from "./SuitePanel";
import { RunInCard } from "./RunInCard";
import { EnvironmentPanel } from "./EnvironmentPanel";
import { LabSetup } from "./LabSetup";
import { useLabSession, useLabSetup, useRunEnvironment } from "./setupStore";
import { environmentTitle, fromRecipe, missingSecrets, overrides, recordPrompt, stored, toRecipe } from "./environment";
import { RowsTable } from "./RowsTable";
import { resolveApk, RunRecipe, useRemoteBuilds } from "./RunSettings";
import {
  failedStep,
  groupTests,
  testLabel,
  isRunActive,
  lastRunOf,
  matrixName,
  matrixStats,
  seconds,
  testName,
  testState,
  type RowState,
} from "./summary";
import type { Lab, LabEnvironment, LabMatrix, LabRow, LabRun, LabRunOptions, LabRunning, LabStep, LabTest } from "./types";

const STATE_DOT: Record<RowState, string> = {
  pass: "bg-ok",
  fail: "bg-danger",
  running: "bg-accent live-pulse",
  queued: "bg-muted",
  never: "bg-line",
};

type Selection = { kind: "matrix" | "test" | "environment" | "suite"; id: string } | null;

type Dialog =
  | { kind: "newMatrix"; test?: string }
  | { kind: "newEnvironment" }
  | { kind: "newTest"; folder: string }
  | { kind: "newSuite" }
  | { kind: "confirm"; title: string; message: string; label: string; action: () => void }
  | null;

const fail = (fallback: string) => (e: unknown) => toast(qError(e) ?? fallback, "danger");

function when(ms: number): string {
  const date = new Date(ms);
  const today = new Date().toDateString() === date.toDateString();
  return today ? `today at ${date.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}` : date.toLocaleString();
}

function stepText(step: LabStep): string {
  return step.kind === "echo" ? (step.message ?? "") : `${step.kind} ${step.target ?? ""}`.trim();
}

function SectionTitle({ children, onAdd, addLabel }: { children: string; onAdd?: () => void; addLabel?: string }) {
  return (
    <div className="mb-1 mt-5 flex items-center px-1.5 first:mt-0">
      <h3 className="flex-1 text-[12px] font-semibold text-muted">{children}</h3>
      {onAdd && <Button size="icon" icon={Plus} aria-label={addLabel} title={addLabel} onClick={onAdd} />}
    </div>
  );
}

function Card({ title, hint, actions, children }: { title: string; hint?: string; actions?: React.ReactNode; children: React.ReactNode }) {
  return (
    <section className="mb-4 rounded-[10px] bg-surface ring-1 ring-line">
      <header className="flex items-baseline gap-2 border-b border-line px-3.5 py-2.5">
        <h2 className="text-[13px] font-semibold">{title}</h2>
        {hint && <span className="min-w-0 flex-1 truncate text-[12px] text-muted">{hint}</span>}
        {actions && <span className="ml-auto flex shrink-0 gap-1">{actions}</span>}
      </header>
      {children}
    </section>
  );
}

function StepMark({ step }: { step: LabStep }) {
  if (step.status === "skip") return <span className="w-3 text-muted">–</span>;
  if (step.status !== "pass") return <span className="w-3 font-bold text-danger">✕</span>;
  return <span className={clsx("w-3 font-bold", step.shutdown ? "text-accent" : "text-ok")}>{step.shutdown ? "↺" : "✓"}</span>;
}

function StepList({ steps, failedIndex }: { steps: LabStep[]; failedIndex?: number }) {
  const shown = steps.filter((s) => s.kind !== "idle");
  return (
    <ol className="max-h-[360px] overflow-auto py-1.5">
      {shown.map((step) => (
        <li
          key={step.index}
          className={clsx(
            "flex flex-col px-3.5 py-1.5 text-[12px]",
            step.index === failedIndex && "bg-danger/[0.08]",
            step.status === "skip" && "opacity-55",
          )}
        >
          <span className="flex items-center gap-2.5">
            <span className="w-6 text-right font-mono text-[11px] text-muted">{step.index + 1}</span>
            <StepMark step={step} />
            {step.kind === "echo" ? (
              <span className="min-w-0 flex-1 truncate italic text-muted">{step.message}</span>
            ) : (
              <span className="min-w-0 flex-1 truncate">
                <span className="text-muted">{step.kind}</span> <span className="font-mono">{step.target}</span>
              </span>
            )}
            {step.durationMs != null && step.kind !== "echo" && <span className="font-mono text-[11px] text-muted">{seconds(step.durationMs)}</span>}
          </span>
          {step.status === "fail" && step.reason && <span className="ml-[54px] mt-0.5 text-[11px] text-danger">{step.reason}</span>}
        </li>
      ))}
    </ol>
  );
}

function FailureShot({ step }: { step: LabStep | null }) {
  const path = step?.artifacts?.screen;
  const shot = useQuery({
    queryKey: ["lab-artifact", path],
    queryFn: () => invoke<string>("lab_artifact", { path }),
    enabled: Boolean(path),
    staleTime: Infinity,
    retry: 0,
  });
  if (!path || !shot.data) return null;
  return (
    <figure className="w-[150px] shrink-0">
      <img src={shot.data} alt={`The screen when step ${(step?.index ?? 0) + 1} failed`} className="w-full rounded-[8px] ring-1 ring-line" />
      <figcaption className="mt-1 text-center text-[11px] text-muted">Screen at the failure</figcaption>
    </figure>
  );
}

function StepsCard({ title, last, empty }: { title: string; last: LabRun | null; empty: string }) {
  const broken = failedStep(last);
  return (
    <Card title={title} hint={last ? `last run ${when(last.startedAt)}` : "not run yet"}>
      {last?.guard?.length ? (
        <div className="mx-3.5 mt-3 rounded-[8px] bg-warn/10 px-3 py-2 text-[12px] text-warn ring-1 ring-warn/30" role="alert">
          {last.guard.map((line) => (
            <div key={line} className="flex items-center gap-1.5 font-semibold">
              <ShieldX size={13} /> Blocked by guard: <span className="font-mono">{line}</span>
            </div>
          ))}
          <div className="mt-0.5">These requests never left this Mac. Use a route for them, or let blocked requests through in the environment.</div>
        </div>
      ) : null}
      {last?.steps?.length ? (
        <div className="flex gap-4 pr-3.5">
          <div className="min-w-0 flex-1">
            <StepList steps={last.steps} failedIndex={broken?.index} />
          </div>
          {broken && (
            <div className="py-3">
              <FailureShot step={broken} />
            </div>
          )}
        </div>
      ) : (
        <p className="px-3.5 py-3 text-[12px] text-muted">{empty}</p>
      )}
    </Card>
  );
}

function ResultsBar({ states, names, onPick }: { states: RowState[]; names: string[]; onPick: (name: string) => void }) {
  return (
    <div className="flex h-2.5 gap-[3px]" role="list" aria-label="Result of each row">
      {states.map((state, i) => (
        <button
          key={names[i]}
          type="button"
          role="listitem"
          title={`${names[i]}: ${state === "never" ? "not run" : state}`}
          onClick={() => onPick(names[i])}
          className={clsx("focus-ring flex-1 rounded-[3px] first:rounded-l-full last:rounded-r-full hover:brightness-125", STATE_DOT[state])}
        />
      ))}
    </div>
  );
}

function Verdict({ stats, last }: { stats: ReturnType<typeof matrixStats>; last: LabRun | null }) {
  const running = stats.states.filter((s) => s === "running" || s === "queued").length;
  const headline = running
    ? `Running, ${running} of ${stats.rows} rows left`
    : stats.never === stats.rows
      ? "Not run yet"
      : stats.failing
        ? `${stats.failing} of ${stats.rows} rows failing`
        : stats.never
          ? `${stats.passing} passing, ${stats.never} not run yet`
          : `All ${stats.rows} rows passing`;
  const tone = running ? "text-accent" : stats.failing ? "text-danger" : stats.never === stats.rows ? "text-muted" : stats.never ? "text-warn" : "text-ok";
  return (
    <div className="flex items-baseline gap-3">
      <span className={clsx("text-[15px] font-semibold", tone)}>{headline}</span>
      <span className="text-[12px] text-muted">
        {last ? `Last run ${when(last.startedAt)}${last.device ? ` on ${last.device}` : ""}` : ""}
        {stats.medianMs != null ? `, rows take about ${seconds(stats.medianMs)}` : ""}
      </span>
    </div>
  );
}

function RunBar({ running }: { running: LabRunning | null }) {
  const stop = useStopLab();
  if (!running) return null;
  const what = running.matrix ? `${matrixName(running.matrix)}, row ${running.row}` : testName(running.test ?? running.row);
  if (running.done) {
    if (!running.stopped && !running.error) return null;
    return (
      <div className="mb-4 flex items-center gap-2 rounded-[10px] bg-surface px-3.5 py-2.5 text-[12px] ring-1 ring-line">
        <Square size={12} className={running.error ? "text-danger" : "text-muted"} />
        <span className="font-semibold">{running.stopped ? "Run stopped" : "Run failed"}</span>
        <span className="truncate text-muted">{what}</span>
      </div>
    );
  }
  const total = running.total ?? running.queue.length + 1;
  const position = (running.index ?? 0) + 1;
  return (
    <div className="mb-4 flex items-center gap-3 rounded-[10px] bg-accent/[0.08] px-3.5 py-2.5 text-[12px] ring-1 ring-accent/40" role="status">
      <span className="h-2 w-2 rounded-full bg-accent live-pulse" aria-hidden="true" />
      <span className="font-semibold">{running.phase ?? "Running"}</span>
      <span className="min-w-0 flex-1 truncate text-muted">
        {what}
        {total > 1 && ` (${position} of ${total})`}
        {running.step > 0 && `, step ${running.step}`}
        {running.target ? `: ${running.target}` : ""}
        {running.device ? `, on ${running.device}` : ""}
      </span>
      <span className="font-mono text-muted">{seconds(Date.now() - running.startedAt)}</span>
      <Button variant="danger" icon={Square} disabled={running.stopped || stop.isPending} onClick={() => stop.mutate({}, { onError: fail("Could not stop the run") })}>
        {running.stopped ? "Stopping" : "Stop"}
      </Button>
    </div>
  );
}

function remoteApk(options: LabRunOptions): LabRunOptions {
  return options.apk && /^https?:\/\//.test(options.apk) ? { apk: options.apk } : {};
}

function useStartRun(serial: string | null) {
  const run = useRunLab();
  const builds = useRemoteBuilds();
  const [downloading, setDownloading] = useState(false);
  const allowWrites = useLabSession((s) => s.allowWrites);
  const env = useRunEnvironment(useLab().data?.environments ?? []);
  async function start(target: { matrix?: string; matrices?: string[]; suite?: string; test?: string; rows: string[] }, options: LabRunOptions) {
    try {
      setDownloading(Boolean(options.apk && /^https?:\/\//.test(options.apk)));
      const apk = await resolveApk(options.apk, builds);
      setDownloading(false);
      await run.mutateAsync({ ...target, environment: env?.file ?? "", serial, options: { ...options, apk }, allowWrites: allowWrites || undefined });
    } catch (e) {
      setDownloading(false);
      fail("Could not start the run")(e);
    }
  }
  return { start, pending: run.isPending || downloading, downloading };
}

function Header({
  title,
  subtitle,
  children,
}: {
  title: string;
  subtitle: React.ReactNode;
  children: React.ReactNode;
}) {
  return (
    <div className="mb-4 flex items-start gap-4">
      <div className="min-w-0">
        <h1 className="text-[22px] font-semibold tracking-tight">{title}</h1>
        <p className="mt-1 truncate text-[12px] text-muted">{subtitle}</p>
      </div>
      <div className="ml-auto flex shrink-0 items-center gap-1.5">{children}</div>
    </div>
  );
}

function MatrixPanel({
  matrix,
  lab,
  serial,
  openDialog,
  onDeleted,
}: {
  matrix: LabMatrix;
  lab: Lab;
  serial: string | null;
  openDialog: (d: Dialog) => void;
  onDeleted: () => void;
}) {
  const running = lab.running;
  const { start, pending, downloading } = useStartRun(serial);
  const setRows = useLabCommand<{ file: string; rows: LabRow[] }>("lab_set_rows");
  const saveOptions = useLabCommand<{ file: string; options: LabRunOptions }>("lab_set_run_options");
  const remove = useLabCommand<{ file: string }>("lab_delete_matrix");
  const open = useLabCommand<{ path: string }>("lab_open");
  const linked = useRunEnvironment(lab.environments ?? []);
  const rows = matrix.rows ?? [];
  const test = lab.tests.find((t) => t.path === matrix.test);
  const [selected, setSelected] = useState<string | null>(null);
  const stats = matrixStats(matrix, running);
  const busy = isRunActive(running);
  const failing = rows.find((_, i) => stats.states[i] === "fail");
  const current = rows.find((r) => r.name === selected) ?? failing ?? rows.find((r) => r.last) ?? rows[0];
  const inherited: LabRunOptions = linked ? toRecipe(linked) : { app: matrix.app ?? test?.app ?? undefined };
  const options: LabRunOptions = { ...inherited, ...matrix.run };
  const last = lastRunOf(rows);
  const broken = failing ? failedStep(failing.last) : null;

  const saveRows = (next: LabRow[]) =>
    setRows.mutate({ file: matrix.file, rows: next.map(({ name, vars }) => ({ name, vars, last: null })) }, { onError: fail("Could not save the rows") });

  return (
    <div className="min-w-0 flex-1 overflow-auto px-6 py-5">
      <RunBar running={running} />
      <Header title={matrixName(matrix.file)} subtitle={<>Runs {testName(matrix.test)}{options.app ? ` on ${options.app}` : ""}</>}>
        <Button icon={FileText} onClick={() => open.mutate({ path: matrix.file }, { onError: fail("Could not open the file") })}>
          Open file
        </Button>
        <Button
          variant="danger"
          icon={Trash2}
          disabled={busy}
          onClick={() =>
            openDialog({
              kind: "confirm",
              title: "Delete matrix",
              label: "Delete",
              message: `Delete ${matrix.file}? Its past results under runs/ stay on disk.`,
              action: () => remove.mutate({ file: matrix.file }, { onSuccess: onDeleted, onError: fail("Could not delete the matrix") }),
            })
          }
        >
          Delete
        </Button>
        <Button variant="primary" icon={Play} disabled={busy || pending || rows.length === 0} onClick={() => start({ matrix: matrix.file, rows: rows.map((r) => r.name) }, remoteApk(options))}>
          {downloading ? "Downloading app" : `Run ${rows.length} ${rows.length === 1 ? "variant" : "variants"}`}
        </Button>
      </Header>

      <div className="mb-4 flex flex-col gap-2.5 rounded-[10px] bg-surface px-4 py-3.5 ring-1 ring-line">
        <Verdict stats={stats} last={last} />
        <ResultsBar states={stats.states} names={rows.map((r) => r.name)} onPick={setSelected} />
        {failing && broken && !busy && (
          <div className="mt-1 flex items-center gap-3 rounded-[8px] bg-danger/[0.08] px-3 py-2 text-[12px]">
            <span className="min-w-0 flex-1 truncate">
              <b className="font-semibold text-danger">{failing.name}</b>
              <span className="text-muted"> stopped at step {broken.index + 1}: </span>
              <span className="font-mono">{stepText(broken)}</span>
              {broken.reason && <span className="block truncate text-[11px] text-muted">{broken.reason}</span>}
            </span>
            <Button size="sm" onClick={() => setSelected(failing.name)}>
              See steps
            </Button>
            <Button size="sm" icon={Play} disabled={pending} onClick={() => start({ matrix: matrix.file, rows: [failing.name] }, remoteApk(options))}>
              Run again
            </Button>
          </div>
        )}
      </div>

      {running?.error && running.matrix === matrix.file && <ErrorBox className="mb-4" message={running.error} />}

      {matrix.prerequisite && (
        <p className="mb-4 rounded-[8px] bg-surface-2 px-3.5 py-2.5 text-[12px] text-txt/90">
          <span className="font-semibold">Starts from: </span>
          {matrix.prerequisite}
        </p>
      )}

      <Card title="Each run" hint={linked ? `on top of ${environmentTitle(linked.file)}; changes are saved in the variants file` : "click a step to change it; saved in the variants file"}>
        <RunRecipe
          value={options}
          tests={lab.tests.filter((t) => t.path !== matrix.test)}
          serial={serial}
          appHint={test?.app}
          rowsLabel={`${rows.length} ${rows.length === 1 ? "variant" : "variants"}`}
          onChange={(next) => saveOptions.mutate({ file: matrix.file, options: overrides(next, inherited) }, { onError: fail("Could not save the run settings") })}
        />
      </Card>

      <Card title="Variants" hint="each variant runs the scenario with its own values; click a value to edit it">
        <RowsTable
          rows={rows}
          test={test}
          states={stats.states}
          running={running}
          selected={current?.name}
          busy={busy || pending}
          onSelect={setSelected}
          onRun={(name) => start({ matrix: matrix.file, rows: [name] }, remoteApk(options))}
          onSave={saveRows}
        />
      </Card>

      {current && <StepsCard title={`Steps of ${current.name}`} last={current.last} empty="Run this row to see its steps." />}
    </div>
  );
}

function RecordCard({ dir, test, env }: { dir: string; test: string; env?: LabEnvironment }) {
  const prompt = recordPrompt(dir, test, env);
  return (
    <Card title="No steps yet" hint="record them once, then run them as often as you like">
      <div className="flex flex-col gap-2 px-3.5 py-3 text-[12px]">
        <p className="text-muted">
          Beholder runs scenarios but does not record them. Start the emulator, then ask your AI agent with Argent to record it:
        </p>
        <pre className="whitespace-pre-wrap rounded-[8px] bg-surface-2 px-3 py-2 font-mono text-[12px] text-txt ring-1 ring-line">{prompt}</pre>
        <div>
          <Button size="sm" icon={Copy} onClick={() => navigator.clipboard.writeText(prompt).then(() => toast("Prompt copied"))}>
            Copy prompt
          </Button>
        </div>
      </div>
    </Card>
  );
}

function TestPanel({
  test,
  lab,
  serial,
  openDialog,
  onDeleted,
}: {
  test: LabTest;
  lab: Lab;
  serial: string | null;
  openDialog: (d: Dialog) => void;
  onDeleted: () => void;
}) {
  const running = lab.running;
  const { start, pending, downloading } = useStartRun(serial);
  const remove = useLabCommand<{ test: string }>("lab_delete_test");
  const open = useLabCommand<{ path: string }>("lab_open");
  const users = lab.matrices.filter((m) => m.test === test.path);
  const [options, setOptions] = useState<LabRunOptions>(() => ({ ...users[0]?.run, app: users[0]?.app ?? test.app ?? undefined }));
  const env = useRunEnvironment(lab.environments ?? []);
  const saveEnv = useLabCommand<{ file: string; environment: unknown }, string>("lab_save_environment");
  const empty = test.steps === 0;
  const busy = isRunActive(running);
  const state = testState(test, running);
  const broken = failedStep(test.last);
  const vars = test.vars ?? [];

  return (
    <div className="min-w-0 flex-1 overflow-auto px-6 py-5">
      <RunBar running={running} />
      <Header title={testName(test.path).split("/").pop() ?? test.path} subtitle={test.path}>
        <Button icon={FileText} onClick={() => open.mutate({ path: test.path }, { onError: fail("Could not open the file") })}>
          Open file
        </Button>
        <Button
          variant="danger"
          icon={Trash2}
          disabled={busy || users.length > 0}
          title={users.length ? `Used by ${users.map((m) => matrixName(m.file)).join(", ")}` : undefined}
          onClick={() =>
            openDialog({
              kind: "confirm",
              title: "Delete test",
              label: "Delete",
              message: `Delete ${test.path}? The file is removed from disk.`,
              action: () => remove.mutate({ test: test.path }, { onSuccess: onDeleted, onError: fail("Could not delete the test") }),
            })
          }
        >
          Delete
        </Button>
        <Button icon={Plus} onClick={() => openDialog({ kind: "newMatrix", test: test.path })}>
          New variants
        </Button>
        <Button
          variant="primary"
          icon={Play}
          disabled={busy || pending || empty}
          title={empty ? "Record its steps first" : undefined}
          onClick={() => start({ test: test.path, rows: [test.path] }, env ? {} : options)}
        >
          {downloading ? "Downloading app" : "Run test"}
        </Button>
      </Header>

      <div className="mb-4 flex flex-col gap-1.5 rounded-[10px] bg-surface px-4 py-3.5 ring-1 ring-line">
        <span
          className={clsx(
            "text-[15px] font-semibold",
            { pass: "text-ok", fail: "text-danger", running: "text-accent", queued: "text-muted", never: "text-muted" }[state],
          )}
        >
          {{ pass: "Passed", fail: "Failed", running: running?.phase ?? "Running", queued: "Queued", never: "Not run yet" }[state]}
        </span>
        <span className="text-[12px] text-muted">
          {test.last ? `Last run ${when(test.last.startedAt)} in ${seconds(test.last.durationMs)}` : "Runs on its own, with the values the test declares."}
          {broken && <> Stopped at step {broken.index + 1}: <span className="font-mono text-txt">{stepText(broken)}</span></>}
        </span>
      </div>

      {running?.error && running.test === test.path && <ErrorBox className="mb-4" message={running.error} />}

      {empty && <RecordCard dir={lab.dir} test={test.path} env={env} />}

      {env ? (
        <Card title="Each run" hint={`from ${environmentTitle(env.file)}; changes apply to every scenario in it`}>
          <RunRecipe
            value={toRecipe(env)}
            onChange={(next) => saveEnv.mutate({ file: env.file, environment: stored(fromRecipe(env, next)) }, { onError: fail("Could not save the environment") })}
            tests={lab.tests.filter((t) => t.path !== test.path)}
            serial={serial}
            appHint={env.app}
            rowsLabel="This test"
          />
        </Card>
      ) : (
        <Card title="Each run" hint="for this test only">
          <RunRecipe value={options} onChange={setOptions} tests={lab.tests.filter((t) => t.path !== test.path)} serial={serial} appHint={test.app} rowsLabel="This test" />
        </Card>
      )}

      {vars.length > 0 && (
        <Card title="Values it uses" hint="set them per row in a matrix">
          <div className="flex flex-wrap gap-1.5 px-3.5 py-3">
            {vars.map((v) => (
              <span key={v.name} className="rounded-[6px] bg-surface-2 px-2 py-1 font-mono text-[12px] ring-1 ring-line">
                {v.name}
                <span className="text-muted">{v.secret ? " secret" : v.default ? ` = ${v.default}` : ""}</span>
              </span>
            ))}
          </div>
        </Card>
      )}

      {users.length > 0 && (
        <Card title="Used by">
          <p className="px-3.5 py-3 text-[12px]">{users.map((m) => matrixName(m.file)).join(", ")}</p>
        </Card>
      )}

      <StepsCard title="Steps" last={test.last} empty="Run this test to see its steps." />
    </div>
  );
}

function FolderCard({ dir }: { dir?: string }) {
  const setDir = useLabCommand<{ dir: string }>("lab_set_dir");
  const open = useLabCommand<{ path: string }>("lab_open");
  async function choose() {
    const picked = await pickFolder();
    if (picked) setDir.mutate({ dir: picked }, { onError: fail("Could not use that folder") });
  }
  return (
    <div className="flex items-center gap-1">
      <button
        type="button"
        onClick={choose}
        title={dir ? `${dir}\nClick to choose another folder` : "Choose the lab folder"}
        className="focus-ring flex min-w-0 flex-1 items-center gap-2 rounded-[8px] px-2.5 py-2 text-left text-[12px] text-txt ring-1 ring-dashed ring-line hover:bg-surface-2"
      >
        <FolderOpen size={14} className="shrink-0 text-muted" />
        <span className="truncate">{dir ? dir.split("/").pop() : "Choose a folder"}</span>
      </button>
      {dir && <Button size="icon" icon={ExternalLink} aria-label="Show the lab folder in Finder" title="Show in Finder" onClick={() => open.mutate({ path: "" }, { onError: fail("Could not open the folder") })} />}
    </div>
  );
}

export function LabView() {
  const lab = useLab();
  const serial = useTraffic((s) => s.targetSerial);
  const [selection, setSelection] = useState<Selection>(null);
  const [dialog, setDialog] = useState<Dialog>(null);
  const [collapsed, setCollapsed] = useState<Record<string, boolean>>({});
  const createMatrix = useLabCommand<{ name: string; test: string }, string>("lab_create_matrix");
  const createTest = useLabCommand<{ name: string; app: string | null }, string>("lab_create_test");
  const createEnv = useLabCommand<{ name: string; app: string }, string>("lab_create_environment");
  const createSuite = useLabCommand<{ name: string }, string>("lab_create_suite");
  const removeSuite = useLabCommand<{ file: string }>("lab_delete_suite");
  const runEnvFile = useLabSession((s) => s.environment);
  const setRunEnvFile = useLabSession((s) => s.setEnvironment);
  const removeEnv = useLabCommand<{ file: string }>("lab_delete_environment");
  const showSetup = useLabSetup((s) => s.show);
  const { start, pending } = useStartRun(serial);
  const data = lab.data;
  const noLab = lab.isSuccess && !lab.data;
  useEffect(() => {
    if (noLab) showSetup();
  }, [noLab, showSetup]);

  if (lab.error) return <ErrorBox className="m-6" message={qError(lab.error) ?? "Could not read the lab"} />;
  if (!data) {
    return (
      <div className="flex h-full flex-col items-center justify-center gap-3">
        <EmptyState
          icon={<FlaskConical size={18} />}
          title="Set up your test lab"
          hint="A short guide checks your device and Argent, creates the lab folder, and runs your first scenario."
        />
        <Button variant="primary" icon={Wand2} onClick={showSetup}>
          Set up Lab
        </Button>
        <div className="w-[320px]">
          <FolderCard />
        </div>
        <LabSetup />
      </div>
    );
  }

  const running = data.running;
  const environments = data.environments ?? [];
  const suites = data.suites ?? [];
  const suite =
    selection?.kind === "suite" ? suites.find((x) => x.file === selection.id) : selection == null ? suites[0] : undefined;
  const environment =
    selection?.kind === "environment"
      ? environments.find((e) => e.file === selection.id)
      : selection == null && !suite
        ? environments[0]
        : undefined;
  const matrix =
    selection?.kind === "matrix"
      ? data.matrices.find((m) => m.file === selection.id)
      : selection == null && !environment && !suite
        ? data.matrices[0]
        : undefined;
  const test = selection?.kind === "test" ? data.tests.find((t) => t.path === selection.id) : undefined;
  const clear = () => setSelection(null);
  const runEnv = environments.find((e) => e.file === runEnvFile) ?? (runEnvFile === "" ? undefined : environments[0]);
  const openScenario = (scenario: string) =>
    setSelection(scenario.startsWith("matrices/") ? { kind: "matrix", id: scenario } : { kind: "test", id: scenario });

  return (
    <div className="flex h-full min-h-0">
      <aside className="w-[260px] shrink-0 overflow-auto border-r border-line px-3 py-4">
        <SectionTitle>Lab folder</SectionTitle>
        <FolderCard dir={data.dir} />
        <button type="button" onClick={showSetup} className="focus-ring mt-1 flex w-full items-center gap-2 rounded-[8px] px-2.5 py-1.5 text-left text-[12px] text-muted hover:bg-surface-2">
          <Wand2 size={13} /> Set up Lab
        </button>

        <RunInCard
          environments={environments}
          value={runEnv}
          onChange={setRunEnvFile}
          onEdit={() => runEnv && setSelection({ kind: "environment", id: runEnv.file })}
          onNew={() => setDialog({ kind: "newEnvironment" })}
          missing={runEnv ? missingSecrets(runEnv, data.secretsSet).length > 0 : false}
        />

        <SectionTitle onAdd={() => setDialog({ kind: "newTest", folder: "" })} addLabel="New test">
          Tests
        </SectionTitle>
        {data.tests.length === 0 && <p className="px-2.5 py-1 text-[12px] text-muted">Record a test with Argent; it appears here.</p>}
        {groupTests(data.tests).map((group) => (
          <div key={group.folder || "."}>
            {group.folder && (
              <button
                type="button"
                aria-expanded={!collapsed[group.folder]}
                onClick={() => setCollapsed((c) => ({ ...c, [group.folder]: !c[group.folder] }))}
                className="focus-ring flex w-full min-w-0 items-center gap-1.5 rounded-[8px] px-2.5 py-1.5 text-left text-[12px] text-muted hover:bg-surface-2"
              >
                <FolderOpen size={13} className="shrink-0" />
                <span className="truncate">{group.folder}</span>
              </button>
            )}
            {!collapsed[group.folder] &&
              group.tests.map((t) => {
                const label = testLabel(t, running, runEnv?.sign_in);
                return (
                  <div key={t.path}>
                    <button
                      type="button"
                      title={t.path}
                      onClick={() => setSelection({ kind: "test", id: t.path })}
                      className={clsx(
                        "focus-ring flex w-full items-center gap-2 rounded-[8px] py-1.5 pr-2.5 text-left text-[13px] hover:bg-surface-2",
                        group.folder ? "pl-7" : "pl-2.5",
                        t.path === test?.path && "bg-surface-2 shadow-[inset_2px_0_0_var(--accent)]",
                      )}
                    >
                      <span className={clsx("h-[7px] w-[7px] shrink-0 rounded-full", t.steps === 0 ? "ring-1 ring-muted" : STATE_DOT[testState(t, running)])} aria-hidden="true" />
                      <span className="min-w-0 flex-1 truncate">{testName(t.path).split("/").pop()}</span>
                      <span className={clsx("text-[11px]", label.tone)}>{label.text}</span>
                    </button>
                    {data.matrices
                      .filter((m) => m.test === t.path)
                      .map((m) => {
                        const stats = matrixStats(m, running);
                        return (
                          <button
                            key={m.file}
                            type="button"
                            onClick={() => setSelection({ kind: "matrix", id: m.file })}
                            className={clsx(
                              "focus-ring flex w-full items-center gap-2 rounded-[8px] py-1 pr-2.5 text-left text-[12px] text-muted hover:bg-surface-2",
                              group.folder ? "pl-11" : "pl-7",
                              m.file === matrix?.file && "bg-surface-2 text-txt shadow-[inset_2px_0_0_var(--accent)]",
                            )}
                          >
                            <Layers size={12} className="shrink-0" />
                            <span className="min-w-0 flex-1 truncate">{matrixName(m.file)}</span>
                            <span className={clsx("text-[11px]", stats.failing ? "text-danger" : "text-muted")}>
                              {stats.passing}/{stats.rows}
                            </span>
                          </button>
                        );
                      })}
                  </div>
                );
              })}
          </div>
        ))}
        <button
          type="button"
          onClick={() => setDialog({ kind: "newMatrix" })}
          className="focus-ring mt-1 flex w-full items-center gap-2 rounded-[8px] px-2.5 py-1.5 text-left text-[12px] text-muted hover:bg-surface-2"
        >
          <Layers size={12} /> New variants of a test
        </button>

        <SectionTitle onAdd={() => setDialog({ kind: "newSuite" })} addLabel="New suite">
          Suites
        </SectionTitle>
        {suites.length === 0 && <p className="px-2.5 py-1 text-[12px] text-muted">A suite runs several tests and variants in order.</p>}
        {suites.map((x) => {
          const sum = suiteSummary(data, x);
          return (
            <button
              key={x.file}
              type="button"
              onClick={() => setSelection({ kind: "suite", id: x.file })}
              className={clsx(
                "focus-ring flex w-full items-center gap-2 rounded-[8px] px-2.5 py-2 text-left text-[13px] hover:bg-surface-2",
                x.file === suite?.file && "bg-surface-2 shadow-[inset_2px_0_0_var(--accent)]",
              )}
            >
              <Layers size={13} className="shrink-0 text-muted" />
              <span className="min-w-0 flex-1 truncate">{suiteName(x.file)}</span>
              <span className={clsx("text-[11px]", sum.failing ? "text-danger" : "text-muted")}>{sum.text}</span>
            </button>
          );
        })}
        {data.problems.map((p) => (
          <p key={p.file} className="px-2.5 py-1 text-[11px] text-danger" title={p.error}>
            {p.file} has a syntax error
          </p>
        ))}
      </aside>

      {suite ? (
        <SuitePanel
          key={suite.file}
          suite={suite}
          lab={data}
          env={runEnv}
          runBar={<RunBar running={running} />}
          busy={isRunActive(running) || pending}
          onRun={(scenarios) => start({ matrices: scenarios, suite: suite.file, rows: [] }, {})}
          onOpen={openScenario}
          onEditEnvironment={() => runEnv && setSelection({ kind: "environment", id: runEnv.file })}
          onDelete={() =>
            setDialog({
              kind: "confirm",
              title: "Delete suite",
              label: "Delete",
              message: `Delete ${suite.file}? Its scenarios and variants stay.`,
              action: () => removeSuite.mutate({ file: suite.file }, { onSuccess: clear, onError: fail("Could not delete the suite") }),
            })
          }
        />
      ) : environment ? (
        <EnvironmentPanel
          key={environment.file}
          env={environment}
          lab={data}
          serial={serial}
          runBar={<RunBar running={running} />}
          busy={isRunActive(running) || pending}
          onDelete={() =>
            setDialog({
              kind: "confirm",
              title: "Delete environment",
              label: "Delete",
              message: `Delete ${environment.file}? Scenarios that use it keep their variants. Secrets stay in .argent/secrets.env.`,
              action: () => removeEnv.mutate({ file: environment.file }, { onSuccess: clear, onError: fail("Could not delete the environment") }),
            })
          }
        />
      ) : test ? (
        <TestPanel key={test.path} test={test} lab={data} serial={serial} openDialog={setDialog} onDeleted={clear} />
      ) : matrix ? (
        <MatrixPanel key={matrix.file} matrix={matrix} lab={data} serial={serial} openDialog={setDialog} onDeleted={clear} />
      ) : (
        <div className="min-w-0 flex-1 px-6 py-5">
          <RunBar running={running} />
          <EmptyState icon={<FlaskConical size={18} />} title="Pick a suite, variants or a scenario" hint="Or create one with the + buttons on the left." />
        </div>
      )}

      {dialog?.kind === "newMatrix" && (
        <NewMatrixDialog
          tests={data.tests}
          initialTest={dialog.test}
          onClose={() => setDialog(null)}
          onCreate={(name, testPath) =>
            createMatrix.mutate(
              { name, test: testPath },
              {
                onSuccess: (file) => {
                  setDialog(null);
                  setSelection({ kind: "matrix", id: file });
                },
                onError: fail("Could not create the matrix"),
              },
            )
          }
        />
      )}
      {dialog?.kind === "newSuite" && (
        <NewSuiteDialog
          onClose={() => setDialog(null)}
          onCreate={(name) =>
            createSuite.mutate(
              { name },
              {
                onSuccess: (file) => {
                  setDialog(null);
                  setSelection({ kind: "suite", id: file });
                },
                onError: fail("Could not create the suite"),
              },
            )
          }
        />
      )}
      {dialog?.kind === "newEnvironment" && (
        <NewEnvironmentDialog
          appHint={data.tests.find((t) => t.app)?.app ?? ""}
          onClose={() => setDialog(null)}
          onCreate={(name, app) =>
            createEnv.mutate(
              { name, app },
              {
                onSuccess: (file) => {
                  setDialog(null);
                  setSelection({ kind: "environment", id: file });
                },
                onError: fail("Could not create the environment"),
              },
            )
          }
        />
      )}
      {dialog?.kind === "newTest" && (
        <NewTestDialog
          folder={dialog.folder}
          onClose={() => setDialog(null)}
          onCreate={(name, app) =>
            createTest.mutate(
              { name, app: app || null },
              {
                onSuccess: (path) => {
                  setDialog(null);
                  setSelection({ kind: "test", id: path });
                },
                onError: fail("Could not create the test"),
              },
            )
          }
        />
      )}
      {dialog?.kind === "confirm" && (
        <ConfirmDialog
          title={dialog.title}
          message={dialog.message}
          confirmLabel={dialog.label}
          onClose={() => setDialog(null)}
          onConfirm={() => {
            dialog.action();
            setDialog(null);
          }}
        />
      )}
      <LabSetup />
    </div>
  );
}
