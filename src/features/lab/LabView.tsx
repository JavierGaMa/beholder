import { useState } from "react";
import clsx from "clsx";
import { ExternalLink, FileText, FlaskConical, FolderOpen, Pencil, Play, Plus, RotateCcw, Square, Trash2 } from "lucide-react";
import { Button } from "../../components/ui/Button";
import { ErrorBox } from "../../components/ui/ErrorBox";
import { EmptyState } from "../../components/ui/primitives";
import { toast } from "../../components/ui/toast";
import { pickFolder } from "../../lib/tauri";
import { qError } from "../../lib/query";
import { useLab, useLabCommand, useRunLab, useStopLab } from "../../queries/lab";
import { useTraffic } from "../../store/traffic";
import { ConfirmDialog, NewMatrixDialog, NewTestDialog, RowDialog } from "./LabDialogs";
import { resolveApk, RunSettings, useRemoteBuilds } from "./RunSettings";
import { groupTests, isRunActive, matrixName, matrixStats, seconds, testName, testState, type RowState } from "./summary";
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
  | { kind: "row"; row: LabRow | null }
  | { kind: "confirm"; title: string; message: string; label: string; action: () => void }
  | null;

const fail = (fallback: string) => (e: unknown) => toast(qError(e) ?? fallback, "danger");

function SectionTitle({ children, onAdd, addLabel }: { children: string; onAdd?: () => void; addLabel?: string }) {
  return (
    <div className="mb-1.5 mt-5 flex items-center px-1.5 first:mt-0">
      <h3 className="flex-1 text-[11px] font-medium uppercase tracking-[0.08em] text-muted">{children}</h3>
      {onAdd && <Button size="icon" icon={Plus} aria-label={addLabel} title={addLabel} onClick={onAdd} />}
    </div>
  );
}

function Card({ title, hint, actions, children }: { title: string; hint?: string; actions?: React.ReactNode; children: React.ReactNode }) {
  return (
    <section className="mb-3.5 rounded-[10px] bg-surface ring-1 ring-line">
      <header className="flex items-center gap-2 border-b border-line px-3.5 py-2 text-[13px] font-semibold">
        <span>{title}</span>
        {hint && <span className="min-w-0 flex-1 truncate font-normal text-muted">· {hint}</span>}
        {actions && <span className="ml-auto flex shrink-0 gap-1">{actions}</span>}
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

function ResultCell({ last, state, running }: { last: LabRun | null; state: RowState; running: LabRunning | null }) {
  const total = (last?.passed ?? 0) + (last?.failed ?? 0) + (last?.errored ?? 0);
  const label =
    state === "running"
      ? `${running?.phase ?? "Running"} · step ${running?.step ?? 0}`
      : state === "queued"
        ? "Queued"
        : state === "never"
          ? "Not run yet"
          : `${state === "pass" ? "Pass" : "Fail"} ${last?.passed ?? 0}/${total}`;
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
          <span className={clsx("w-3 font-bold", step.status !== "pass" ? "text-danger" : step.shutdown ? "text-accent" : "text-ok")}>
            {step.status !== "pass" ? "✕" : step.shutdown ? "↺" : "✓"}
          </span>
          {step.kind === "echo" ? (
            <span className="min-w-0 flex-1 truncate italic text-muted">{step.message}</span>
          ) : (
            <span className="min-w-0 flex-1 truncate">
              <span className="text-muted">{step.kind}</span> <span className="font-mono">{step.target}</span>
            </span>
          )}
          {step.durationMs != null && step.kind !== "echo" && <span className="font-mono text-[11px] text-muted">{seconds(step.durationMs)}</span>}
        </li>
      ))}
    </ol>
  );
}

function LastRun({ last, empty }: { last: LabRun | null; empty: string }) {
  return last?.steps?.length ? <StepList steps={last.steps} /> : <p className="px-3.5 py-3 text-[12px] text-muted">{empty}</p>;
}

function RunBar({ running, lab }: { running: LabRunning | null; lab: Lab }) {
  const stop = useStopLab();
  if (!running) return null;
  const what = running.matrix ? `${matrixName(running.matrix)} · ${running.row}` : testName(running.test ?? running.row);
  if (running.done) {
    if (!running.stopped && !running.error) return null;
    return (
      <div className="mb-3.5 flex items-center gap-2 rounded-[10px] bg-surface px-3.5 py-2.5 text-[12px] ring-1 ring-line">
        <Square size={12} className={running.error ? "text-danger" : "text-muted"} />
        <span className="font-semibold">{running.stopped ? "Run stopped" : "Run failed"}</span>
        <span className="truncate text-muted">{what}</span>
      </div>
    );
  }
  const position = running.queue.indexOf(running.row) + 1;
  return (
    <div className="mb-3.5 flex items-center gap-3 rounded-[10px] bg-accent/[0.08] px-3.5 py-2.5 text-[12px] ring-1 ring-accent/40">
      <span className="h-2 w-2 rounded-full bg-accent live-pulse" aria-hidden="true" />
      <span className="font-semibold">{running.phase ?? "Running"}</span>
      <span className="min-w-0 flex-1 truncate text-muted">
        {what}
        {running.queue.length > 1 && ` · row ${position} of ${running.queue.length}`}
        {running.step > 0 && ` · step ${running.step}`}
        {running.target ? ` · ${running.target}` : ""}
        {running.device ? ` · on ${running.device}` : ""}
      </span>
      <span className="font-mono text-muted">{seconds(Date.now() - running.startedAt)}</span>
      <Button variant="danger" icon={Square} disabled={running.stopped || stop.isPending} onClick={() => stop.mutate({}, { onError: fail("Could not stop the run") })}>
        {running.stopped ? "Stopping" : "Stop"}
      </Button>
      <span className="sr-only">{lab.dir}</span>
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

function RunButton({ busy, pending, downloading, onClick, label }: { busy: boolean; pending: boolean; downloading: boolean; onClick: () => void; label: string }) {
  return (
    <Button variant="primary" icon={Play} disabled={busy || pending} onClick={onClick}>
      {downloading ? "Downloading app" : label}
    </Button>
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
  const [selected, setSelected] = useState<string | null>(null);
  const stats = matrixStats(matrix, running);
  const busy = isRunActive(running);
  const current = rows.find((r) => r.name === selected) ?? rows.find((r) => r.last) ?? rows[0];
  const options: LabRunOptions = { app: matrix.app, ...matrix.run };

  const saveRows = (next: LabRow[]) =>
    setRows.mutate({ file: matrix.file, rows: next.map(({ name, vars }) => ({ name, vars, last: null })) }, { onError: fail("Could not save the rows") });

  return (
    <div className="min-w-0 flex-1 overflow-auto px-6 py-5">
      <RunBar running={running} lab={lab} />
      <div className="flex items-start gap-4">
        <div className="min-w-0">
          <h1 className="text-[20px] font-semibold tracking-tight">{matrixName(matrix.file)}</h1>
          <p className="mt-1 truncate font-mono text-[12px] text-muted">
            {matrix.file} · runs {testName(matrix.test)}
          </p>
        </div>
        <div className="ml-auto flex shrink-0 items-center gap-1.5">
          <Button icon={FileText} title="Open the matrix file" onClick={() => open.mutate({ path: matrix.file }, { onError: fail("Could not open the file") })}>
            Edit file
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
          <RunButton
            busy={busy || rows.length === 0}
            pending={pending}
            downloading={downloading}
            label="Run matrix"
            onClick={() => start({ matrix: matrix.file, rows: rows.map((r) => r.name) }, options)}
          />
        </div>
      </div>

      <div className="my-5 grid grid-cols-4 gap-2.5">
        <Stat label="Rows" value={stats.rows} />
        <Stat label="Passing" value={stats.passing} tone="text-ok" />
        <Stat label={stats.failing ? "Failing" : "Not run yet"} value={stats.failing || stats.never} tone={stats.failing ? "text-danger" : "text-warn"} />
        <Stat label="Median duration" value={stats.medianMs == null ? "–" : seconds(stats.medianMs)} />
      </div>

      {running?.error && running.matrix === matrix.file && <ErrorBox className="mb-3.5" message={running.error} />}

      <Card title="Run settings" hint="saved in the matrix file">
        <RunSettings
          value={options}
          tests={lab.tests}
          serial={serial}
          onChange={(next) => saveOptions.mutate({ file: matrix.file, options: next }, { onError: fail("Could not save the run settings") })}
        />
      </Card>

      {matrix.prerequisite && (
        <Card title="Before running" hint="the run starts from this state">
          <p className="px-3.5 py-3 text-[12px] text-txt/90">{matrix.prerequisite}</p>
        </Card>
      )}

      <Card
        title="Rows"
        hint="each row runs the test with its vars"
        actions={
          <Button size="sm" icon={Plus} onClick={() => openDialog({ kind: "row", row: null })}>
            Add row
          </Button>
        }
      >
        <table className="w-full border-collapse text-[13px]">
          <thead>
            <tr className="text-left text-[11px] uppercase tracking-[0.06em] text-muted">
              <th className="px-3.5 py-2 font-medium">Row</th>
              <th className="px-3.5 py-2 font-medium">Vars</th>
              <th className="px-3.5 py-2 font-medium">Last result</th>
              <th className="px-3.5 py-2 font-medium">Duration</th>
              <th className="w-28" />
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
                  className={clsx("group cursor-pointer border-t border-line hover:bg-surface-2", active && "bg-accent/[0.07] shadow-[inset_2px_0_0_var(--accent)]")}
                >
                  <td className="px-3.5 py-2.5 font-semibold">{row.name}</td>
                  <td className="px-3.5 py-2.5">
                    <VarChips vars={row.vars} />
                  </td>
                  <td className="px-3.5 py-2.5">
                    <ResultCell last={row.last} state={state} running={running} />
                  </td>
                  <td className="px-3.5 py-2.5 font-mono text-[12px]">
                    {state === "running" && running ? seconds(Date.now() - running.startedAt) : row.last ? seconds(row.last.durationMs) : "–"}
                  </td>
                  <td className="px-2 py-2.5" onClick={(e) => e.stopPropagation()}>
                    <span className="flex justify-end gap-0.5">
                      <Button size="icon" icon={Pencil} aria-label={`Edit ${row.name}`} onClick={() => openDialog({ kind: "row", row })} />
                      <Button
                        size="icon"
                        icon={Trash2}
                        aria-label={`Delete ${row.name}`}
                        disabled={busy || rows.length === 1}
                        title={rows.length === 1 ? "A matrix needs at least one row" : undefined}
                        onClick={() => saveRows(rows.filter((r) => r.name !== row.name))}
                      />
                      <Button
                        size="icon"
                        icon={row.last ? RotateCcw : Play}
                        aria-label={`Run ${row.name}`}
                        disabled={busy || pending}
                        onClick={() => start({ matrix: matrix.file, rows: [row.name] }, options)}
                      />
                    </span>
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
          hint={current.last ? `last run ${new Date(current.last.startedAt).toLocaleString()} on ${current.last.device ?? "device"}` : "not run yet"}
        >
          <LastRun last={current.last} empty="Run this row to see its steps." />
        </Card>
      )}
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
  const [options, setOptions] = useState<LabRunOptions>(() => ({ ...users[0]?.run, app: users[0]?.app ?? users[0]?.run?.app }));
  const busy = isRunActive(running);
  const state = testState(test, running);

  return (
    <div className="min-w-0 flex-1 overflow-auto px-6 py-5">
      <RunBar running={running} lab={lab} />
      <div className="flex items-start gap-4">
        <div className="min-w-0">
          <h1 className="text-[20px] font-semibold tracking-tight">{testName(test.path)}</h1>
          <p className="mt-1 truncate font-mono text-[12px] text-muted">{test.path}</p>
        </div>
        <div className="ml-auto flex shrink-0 items-center gap-1.5">
          <Button icon={FileText} onClick={() => open.mutate({ path: test.path }, { onError: fail("Could not open the file") })}>
            Edit file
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
          <RunButton busy={busy} pending={pending} downloading={downloading} label="Run test" onClick={() => start({ test: test.path, rows: [test.path] }, options)} />
        </div>
      </div>

      <div className="my-4">
        <ResultCell last={test.last} state={state} running={running} />
      </div>

      {running?.error && running.test === test.path && <ErrorBox className="mb-3.5" message={running.error} />}

      <Card title="Run settings" hint="for this run only; matrices keep their own">
        <RunSettings value={options} onChange={setOptions} tests={lab.tests.filter((t) => t.path !== test.path)} serial={serial} />
      </Card>

      {users.length > 0 && (
        <Card title="Used by">
          <p className="px-3.5 py-3 font-mono text-[12px] text-txt/90">{users.map((m) => matrixName(m.file)).join(", ")}</p>
        </Card>
      )}

      <Card title="Last run" hint={test.last ? new Date(test.last.startedAt).toLocaleString() : "not run yet"}>
        <LastRun last={test.last} empty="Run this test to see its steps." />
      </Card>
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
        className="focus-ring min-w-0 flex-1 truncate rounded-[8px] px-2.5 py-2 text-left font-mono text-[12px] text-txt ring-1 ring-dashed ring-line hover:bg-surface-2"
      >
        {dir ?? "Choose a folder..."}
      </button>
      {dir && <Button size="icon" icon={ExternalLink} aria-label="Open the lab folder" onClick={() => open.mutate({ path: "" }, { onError: fail("Could not open the folder") })} />}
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
  const setRows = useLabCommand<{ file: string; rows: LabRow[] }>("lab_set_rows");
  const data = lab.data;

  if (lab.error) return <ErrorBox className="m-6" message={qError(lab.error) ?? "Could not read the lab"} />;
  if (!data) {
    return (
      <div className="flex h-full flex-col items-center justify-center gap-3">
        <EmptyState icon={<FlaskConical size={18} />} title="No test lab yet" hint="Pick a folder with .argent/e2e tests and matrices/*.toml, or an empty one to start." />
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
      <aside className="w-[270px] shrink-0 overflow-auto border-r border-line px-3 py-4">
        <SectionTitle>Lab folder</SectionTitle>
        <FolderCard dir={data.dir} />

        <SectionTitle onAdd={() => setDialog({ kind: "newMatrix" })} addLabel="New matrix">
          Matrices
        </SectionTitle>
        {data.matrices.length === 0 && <p className="px-2.5 py-1 text-[12px] text-muted">No matrices yet.</p>}
        {data.matrices.map((m) => {
          const stats = matrixStats(m, running);
          return (
            <button
              key={m.file}
              type="button"
              onClick={() => setSelection({ kind: "matrix", id: m.file })}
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
                  onClick={() => setCollapsed((c) => ({ ...c, [group.folder]: !c[group.folder] }))}
                  className="focus-ring flex min-w-0 flex-1 items-center gap-1.5 rounded-[8px] px-2.5 py-1.5 text-left text-[12px] text-muted hover:bg-surface-2"
                >
                  <FolderOpen size={13} className="shrink-0" />
                  <span className="truncate font-mono">{group.folder}</span>
                </button>
                <Button
                  size="icon"
                  icon={Plus}
                  aria-label={`New test in ${group.folder}`}
                  className="opacity-0 group-hover:opacity-100 focus:opacity-100"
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
                    "focus-ring flex w-full items-center gap-2 rounded-[8px] py-1.5 pr-2.5 text-left font-mono text-[12px] text-txt/85 hover:bg-surface-2",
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
          <RunBar running={running} lab={data} />
          <EmptyState icon={<FlaskConical size={18} />} title="Nothing selected" hint="Pick a matrix or a test, or create one with +." />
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
      {dialog?.kind === "row" && matrix && (
        <RowDialog
          row={dialog.row}
          taken={(matrix.rows ?? []).map((r) => r.name)}
          onClose={() => setDialog(null)}
          onSave={(name, vars) => {
            const rows = matrix.rows ?? [];
            const next = dialog.row ? rows.map((r) => (r.name === dialog.row?.name ? { ...r, name, vars } : r)) : [...rows, { name, vars, last: null }];
            setRows.mutate(
              { file: matrix.file, rows: next.map((r) => ({ name: r.name, vars: r.vars, last: null })) },
              { onSuccess: () => setDialog(null), onError: fail("Could not save the row") },
            );
          }}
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
