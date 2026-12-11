import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import clsx from "clsx";
import { ExternalLink, FileText, FlaskConical, FolderOpen, Play, Plus, Square, Trash2 } from "lucide-react";
import { Button } from "../../components/ui/Button";
import { ErrorBox } from "../../components/ui/ErrorBox";
import { EmptyState } from "../../components/ui/primitives";
import { toast } from "../../components/ui/toast";
import { invoke, pickFolder } from "../../lib/tauri";
import { qError } from "../../lib/query";
import { useLab, useLabCommand, useRunLab, useStopLab } from "../../queries/lab";
import { useTraffic } from "../../store/traffic";
import { ConfirmDialog, NewMatrixDialog, NewTestDialog } from "./LabDialogs";
import { RowsTable } from "./RowsTable";
import { resolveApk, RunRecipe, useRemoteBuilds } from "./RunSettings";
import {
  failedStep,
  groupTests,
  isRunActive,
  lastRunOf,
  matrixName,
  matrixStats,
  seconds,
  testName,
  testState,
  type RowState,
} from "./summary";
import type { Lab, LabMatrix, LabRow, LabRun, LabRunOptions, LabRunning, LabStep, LabTest } from "./types";

const STATE_DOT: Record<RowState, string> = {
  pass: "bg-ok",
  fail: "bg-danger",
  running: "bg-accent live-pulse",
  queued: "bg-muted",
  never: "bg-line",
};

type Selection = { kind: "matrix" | "test"; id: string } | null;

type Dialog =
  | { kind: "newMatrix"; test?: string }
  | { kind: "newTest"; folder: string }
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
  const position = running.queue.indexOf(running.row) + 1;
  return (
    <div className="mb-4 flex items-center gap-3 rounded-[10px] bg-accent/[0.08] px-3.5 py-2.5 text-[12px] ring-1 ring-accent/40" role="status">
      <span className="h-2 w-2 rounded-full bg-accent live-pulse" aria-hidden="true" />
      <span className="font-semibold">{running.phase ?? "Running"}</span>
      <span className="min-w-0 flex-1 truncate text-muted">
        {what}
        {running.queue.length > 1 && ` (${position} of ${running.queue.length})`}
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

function useStartRun(serial: string | null) {
  const run = useRunLab();
  const builds = useRemoteBuilds();
  const [downloading, setDownloading] = useState(false);
  async function start(target: { matrix?: string; test?: string; rows: string[] }, options: LabRunOptions) {
    try {
      setDownloading(Boolean(options.apk && /^https?:\/\//.test(options.apk)));
      const apk = await resolveApk(options.apk, builds);
      setDownloading(false);
      await run.mutateAsync({ ...target, serial, options: { ...options, apk } });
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
  const rows = matrix.rows ?? [];
  const test = lab.tests.find((t) => t.path === matrix.test);
  const [selected, setSelected] = useState<string | null>(null);
  const stats = matrixStats(matrix, running);
  const busy = isRunActive(running);
  const failing = rows.find((_, i) => stats.states[i] === "fail");
  const current = rows.find((r) => r.name === selected) ?? failing ?? rows.find((r) => r.last) ?? rows[0];
  const options: LabRunOptions = { app: matrix.app ?? test?.app ?? undefined, ...matrix.run };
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
        <Button variant="primary" icon={Play} disabled={busy || pending || rows.length === 0} onClick={() => start({ matrix: matrix.file, rows: rows.map((r) => r.name) }, options)}>
          {downloading ? "Downloading app" : `Run ${rows.length} ${rows.length === 1 ? "row" : "rows"}`}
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
            <Button size="sm" icon={Play} disabled={pending} onClick={() => start({ matrix: matrix.file, rows: [failing.name] }, options)}>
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

      <Card title="Each run" hint="click a step to change it; saved in the matrix file">
        <RunRecipe
          value={options}
          tests={lab.tests.filter((t) => t.path !== matrix.test)}
          serial={serial}
          appHint={test?.app}
          rowsLabel={`${rows.length} ${rows.length === 1 ? "row" : "rows"}`}
          onChange={(next) => saveOptions.mutate({ file: matrix.file, options: next }, { onError: fail("Could not save the run settings") })}
        />
      </Card>

      <Card title="Rows" hint="each row runs the test with its own values; click a value to edit it">
        <RowsTable
          rows={rows}
          test={test}
          states={stats.states}
          running={running}
          selected={current?.name}
          busy={busy || pending}
          onSelect={setSelected}
          onRun={(name) => start({ matrix: matrix.file, rows: [name] }, options)}
          onSave={saveRows}
        />
      </Card>

      {current && <StepsCard title={`Steps of ${current.name}`} last={current.last} empty="Run this row to see its steps." />}
    </div>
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
          New matrix
        </Button>
        <Button variant="primary" icon={Play} disabled={busy || pending} onClick={() => start({ test: test.path, rows: [test.path] }, options)}>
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

      <Card title="Each run" hint="for this test only; matrices keep their own">
        <RunRecipe value={options} onChange={setOptions} tests={lab.tests.filter((t) => t.path !== test.path)} serial={serial} appHint={test.app} rowsLabel="This test" />
      </Card>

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
  const data = lab.data;

  if (lab.error) return <ErrorBox className="m-6" message={qError(lab.error) ?? "Could not read the lab"} />;
  if (!data) {
    return (
      <div className="flex h-full flex-col items-center justify-center gap-3">
        <EmptyState icon={<FlaskConical size={18} />} title="Pick a test lab folder" hint="Use a folder with Argent tests under .argent/e2e, or an empty one to start from scratch." />
        <div className="w-[320px]">
          <FolderCard />
        </div>
      </div>
    );
  }

  const running = data.running;
  const matrix =
    selection?.kind === "matrix" ? data.matrices.find((m) => m.file === selection.id) : selection == null ? data.matrices[0] : undefined;
  const test = selection?.kind === "test" ? data.tests.find((t) => t.path === selection.id) : undefined;
  const clear = () => setSelection(null);

  return (
    <div className="flex h-full min-h-0">
      <aside className="w-[260px] shrink-0 overflow-auto border-r border-line px-3 py-4">
        <SectionTitle>Lab folder</SectionTitle>
        <FolderCard dir={data.dir} />

        <SectionTitle onAdd={() => setDialog({ kind: "newMatrix" })} addLabel="New matrix">
          Matrices
        </SectionTitle>
        {data.matrices.length === 0 && <p className="px-2.5 py-1 text-[12px] text-muted">A matrix runs one test with several sets of values.</p>}
        {data.matrices.map((m) => {
          const stats = matrixStats(m, running);
          return (
            <button
              key={m.file}
              type="button"
              onClick={() => setSelection({ kind: "matrix", id: m.file })}
              className={clsx(
                "focus-ring flex w-full flex-col gap-1.5 rounded-[8px] px-2.5 py-2 text-left hover:bg-surface-2",
                m.file === matrix?.file && "bg-surface-2 shadow-[inset_2px_0_0_var(--accent)]",
              )}
            >
              <span className="flex w-full items-baseline gap-2">
                <span className="min-w-0 flex-1 truncate text-[13px]">{matrixName(m.file)}</span>
                <span className={clsx("text-[11px]", stats.failing ? "text-danger" : "text-muted")}>
                  {stats.passing}/{stats.rows}
                </span>
              </span>
              <span className="flex h-1 w-full gap-[2px]" aria-hidden="true">
                {stats.states.map((state, i) => (
                  <i key={i} className={clsx("block flex-1 rounded-full", STATE_DOT[state])} />
                ))}
              </span>
            </button>
          );
        })}
        {data.problems.map((p) => (
          <p key={p.file} className="px-2.5 py-1 text-[11px] text-danger" title={p.error}>
            {p.file} has a syntax error
          </p>
        ))}

        <SectionTitle onAdd={() => setDialog({ kind: "newTest", folder: "" })} addLabel="New test">
          Tests
        </SectionTitle>
        {data.tests.length === 0 && <p className="px-2.5 py-1 text-[12px] text-muted">No tests under .argent/e2e yet.</p>}
        {groupTests(data.tests).map((group) => (
          <div key={group.folder || "."}>
            {group.folder && (
              <div className="group flex items-center">
                <button
                  type="button"
                  aria-expanded={!collapsed[group.folder]}
                  onClick={() => setCollapsed((c) => ({ ...c, [group.folder]: !c[group.folder] }))}
                  className="focus-ring flex min-w-0 flex-1 items-center gap-1.5 rounded-[8px] px-2.5 py-1.5 text-left text-[12px] text-muted hover:bg-surface-2"
                >
                  <FolderOpen size={13} className="shrink-0" />
                  <span className="truncate">{group.folder}</span>
                </button>
                <Button
                  size="icon"
                  icon={Plus}
                  aria-label={`New test in ${group.folder}`}
                  className="opacity-0 focus:opacity-100 group-hover:opacity-100"
                  onClick={() => setDialog({ kind: "newTest", folder: group.folder })}
                />
              </div>
            )}
            {!collapsed[group.folder] &&
              group.tests.map((t) => (
                <button
                  key={t.path}
                  type="button"
                  title={t.path}
                  onClick={() => setSelection({ kind: "test", id: t.path })}
                  className={clsx(
                    "focus-ring flex w-full items-center gap-2 rounded-[8px] py-1.5 pr-2.5 text-left text-[12px] text-txt/85 hover:bg-surface-2",
                    group.folder ? "pl-7" : "pl-2.5",
                    t.path === test?.path && "bg-surface-2 shadow-[inset_2px_0_0_var(--accent)]",
                  )}
                >
                  <span className={clsx("h-[7px] w-[7px] shrink-0 rounded-full", STATE_DOT[testState(t, running)])} aria-hidden="true" />
                  <span className="min-w-0 flex-1 truncate">{testName(t.path).split("/").pop()}</span>
                </button>
              ))}
          </div>
        ))}
      </aside>

      {test ? (
        <TestPanel key={test.path} test={test} lab={data} serial={serial} openDialog={setDialog} onDeleted={clear} />
      ) : matrix ? (
        <MatrixPanel key={matrix.file} matrix={matrix} lab={data} serial={serial} openDialog={setDialog} onDeleted={clear} />
      ) : (
        <div className="min-w-0 flex-1 px-6 py-5">
          <RunBar running={running} />
          <EmptyState icon={<FlaskConical size={18} />} title="Pick a matrix or a test" hint="Or create one with the + buttons on the left." />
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
    </div>
  );
}
