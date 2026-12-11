import clsx from "clsx";
import { ArrowRight, CloudDownload, Eraser, FileText, Layers, LogIn, Package, Play, Plus, Trash2, X } from "lucide-react";
import { ErrorBox } from "../../components/ui/ErrorBox";
import { Button } from "../../components/ui/Button";
import { Menu } from "../../components/ui/Menu";
import { toast } from "../../components/ui/toast";
import { qError } from "../../lib/query";
import { useLabCommand } from "../../queries/lab";
import { environmentTitle } from "./environment";
import { failedStep, matrixName, matrixStats, testName } from "./summary";
import type { Lab, LabEnvironment, LabRun, LabRunOptions, LabRunning, LabSuite } from "./types";

type LabResult = NonNullable<LabRunning["results"]>[number];

const fail = (fallback: string) => (e: unknown) => toast(qError(e) ?? fallback, "danger");

export function suiteName(file: string): string {
  return file.replace(/^suites\//, "").replace(/\.toml$/, "");
}

interface Item {
  scenario: string;
  title: string;
  detail: string;
  passing: number;
  total: number;
  empty: boolean;
  error: string | null;
  overrides: string[];
}

function stepError(run: LabRun | null | undefined): string | null {
  const step = failedStep(run ?? null);
  if (!step) return run && !run.ok ? "Failed" : null;
  return `Step ${step.index + 1}: ${step.message ?? step.reason ?? `${step.kind} ${step.target ?? ""}`.trim()}`;
}

function overrideNotes(run: LabRunOptions | undefined): string[] {
  if (!run) return [];
  const notes: string[] = [];
  if (run.clear_data === false) notes.push("keeps app data");
  if (run.clear_data === true) notes.push("clears app data");
  if (run.setup === "") notes.push("no sign-in");
  else if (run.setup) notes.push(`signs in with ${testName(run.setup)}`);
  if (run.apk === "") notes.push("keeps the installed app");
  else if (run.apk) notes.push(`installs ${run.apk.split("/").pop()}`);
  return notes;
}

function describe(lab: Lab, scenario: string, results: LabResult[] | null): Item {
  const mine = results?.filter((r) => r.scenario === scenario) ?? null;
  const matrix = lab.matrices.find((m) => m.file === scenario);
  if (matrix) {
    const stats = matrixStats(matrix, lab.running);
    const failing = (matrix.rows ?? []).find((r) => r.last && !r.last.ok);
    const fromRun = mine?.find((r) => !r.ok);
    return {
      scenario,
      title: matrixName(matrix.file),
      detail: `${testName(matrix.test)} · ${stats.rows} variants`,
      passing: stats.passing,
      total: stats.rows,
      empty: false,
      error: fromRun ? `${fromRun.row}: ${fromRun.error ?? stepError(matrix.rows?.find((r) => r.name === fromRun.row)?.last) ?? "Failed"}` : failing ? `${failing.name}: ${stepError(failing.last)}` : null,
      overrides: overrideNotes(matrix.run),
    };
  }
  const test = lab.tests.find((t) => t.path === scenario);
  const fromRun = mine?.find((r) => !r.ok);
  return {
    scenario,
    title: testName(scenario),
    detail: test ? (test.steps === 0 ? "no steps yet" : "one run") : "missing",
    passing: test?.last?.ok ? 1 : 0,
    total: 1,
    empty: test?.steps === 0 || !test,
    error: fromRun ? (fromRun.error ?? stepError(test?.last)) : stepError(test?.last),
    overrides: [],
  };
}

export function suiteSummary(lab: Lab, suite: LabSuite): { text: string; failing: boolean } {
  const items = suite.scenarios.map((s) => describe(lab, s, null));
  const total = items.reduce((n, i) => n + i.total, 0);
  const passing = items.reduce((n, i) => n + i.passing, 0);
  const ran = items.some((i) => i.passing > 0 || i.error);
  if (!total) return { text: "empty", failing: false };
  if (!ran) return { text: "not run", failing: false };
  return { text: `${passing} of ${total}`, failing: passing < total };
}

function BeforeEach({ env }: { env: LabEnvironment | undefined }) {
  if (!env) {
    return <p className="px-3.5 py-2.5 text-[12px] text-muted">No environment: each test runs with its own settings. Pick one in Run in to install, clean and sign in first.</p>;
  }
  const grants = (env.grant ?? []).map((g) => g.split(".").pop()?.toLowerCase().replace(/_/g, " ")).join(", ");
  const steps: { icon: typeof Package; text: string; note: string }[] = [];
  if (env.apk) steps.push({ icon: Package, text: `Install ${env.apk.split("/").pop()}`, note: "once, if it changed" });
  if (env.clear_data || grants) steps.push({ icon: Eraser, text: [env.clear_data && "Clear data", grants && `grant ${grants}`].filter(Boolean).join(", "), note: "before every test" });
  if (env.wait_updates) steps.push({ icon: CloudDownload, text: "Wait for app updates", note: "waits for a CodePush update to apply and restart" });
  if (env.sign_in) steps.push({ icon: LogIn, text: `Sign in with ${testName(env.sign_in)}`, note: env.clear_data ? "after every clear" : "once" });
  if (!steps.length) return <p className="px-3.5 py-2.5 text-[12px] text-muted">{environmentTitle(env.file)} adds nothing before the tests.</p>;
  return (
    <ol>
      {steps.map((step) => (
        <li key={step.text} className="flex items-center gap-3 border-t border-line px-3.5 py-2 text-[13px] first:border-t-0">
          <step.icon size={14} className="shrink-0 text-muted" />
          <span className="min-w-0 flex-1 truncate">{step.text}</span>
          <span className="text-[11px] text-muted">{step.note}</span>
        </li>
      ))}
    </ol>
  );
}

export function SuitePanel({
  suite,
  lab,
  env,
  runBar,
  busy,
  onRun,
  onOpen,
  onEditEnvironment,
  onDelete,
}: {
  suite: LabSuite;
  lab: Lab;
  env: LabEnvironment | undefined;
  runBar: React.ReactNode;
  busy: boolean;
  onRun: (scenarios: string[]) => void;
  onOpen: (scenario: string) => void;
  onEditEnvironment: () => void;
  onDelete: () => void;
}) {
  const save = useLabCommand<{ file: string; scenarios: string[] }, string>("lab_save_suite");
  const open = useLabCommand<{ path: string }>("lab_open");
  const setScenarios = (next: string[]) => save.mutate({ file: suite.file, scenarios: next }, { onError: fail("Could not save the suite") });
  const running = lab.running?.suite === suite.file ? lab.running : null;
  const items = suite.scenarios.map((s) => describe(lab, s, running?.results ?? null));
  const runnable = items.filter((i) => !i.empty).map((i) => i.scenario);
  const skipped = items.filter((i) => i.empty).length;
  const summary = suiteSummary(lab, suite);
  const candidates = [
    ...lab.tests.map((t) => ({ key: t.path, label: testName(t.path) + (t.steps === 0 ? " (no steps yet)" : ""), icon: Play })),
    ...lab.matrices.map((m) => ({ key: m.file, label: `${matrixName(m.file)} (variants of ${testName(m.test)})`, icon: Layers })),
  ].filter((c) => !suite.scenarios.includes(c.key) && c.key !== env?.sign_in);

  return (
    <div className="min-w-0 flex-1 overflow-auto px-6 py-5">
      {runBar}
      <div className="mb-4 flex items-start gap-4">
        <div className="min-w-0">
          <h1 className="text-[22px] font-semibold tracking-tight">{suiteName(suite.file)}</h1>
          <p className={clsx("mt-1 truncate text-[12px]", summary.failing ? "text-danger" : "text-muted")}>
            {summary.text === "not run" || summary.text === "empty" ? `${items.length} ${items.length === 1 ? "test" : "tests"}, not run yet` : `${summary.text} passing`}
            {skipped ? ` · ${skipped} without steps are skipped` : ""}
          </p>
        </div>
        <div className="ml-auto flex shrink-0 items-center gap-1.5">
          <Button icon={FileText} onClick={() => open.mutate({ path: suite.file }, { onError: fail("Could not open the file") })}>
            Open file
          </Button>
          <Button variant="danger" icon={Trash2} disabled={busy} onClick={onDelete}>
            Delete
          </Button>
          <Button variant="primary" icon={Play} disabled={busy || runnable.length === 0} onClick={() => onRun(runnable)}>
            {env ? `Run in ${environmentTitle(env.file)}` : "Run suite"}
          </Button>
        </div>
      </div>

      {running?.done && running.error && <ErrorBox className="mb-4" message={running.error} />}
      {running?.warnings?.map((w) => (
        <p key={w} className="mb-2 rounded-[8px] bg-warn/10 px-3.5 py-2 text-[12px] text-warn">
          {w}
        </p>
      ))}

      <section className="mb-4 rounded-[10px] bg-surface ring-1 ring-line">
        <div className="flex items-center gap-2 border-b border-line px-3.5 py-2.5">
          <h2 className="text-[13px] font-semibold">Before each test</h2>
          <span className="text-[12px] text-muted">{env ? `from ${environmentTitle(env.file)}` : "no environment"}</span>
          {env && (
            <Button size="sm" className="ml-auto" onClick={onEditEnvironment}>
              Edit environment
            </Button>
          )}
        </div>
        <BeforeEach env={env} />
      </section>

      <section className="rounded-[10px] bg-surface ring-1 ring-line">
        <div className="flex items-center gap-2 border-b border-line px-3.5 py-2.5">
          <h2 className="text-[13px] font-semibold">Tests, in order</h2>
          <div className="ml-auto">
            <Menu
              onClose={() => {}}
              items={
                candidates.length
                  ? candidates.map((c) => ({ ...c, onSelect: () => setScenarios([...suite.scenarios, c.key]) }))
                  : [{ key: "none", label: "Every test is already here", disabled: true, onSelect: () => {} }]
              }
              trigger={(t) => (
                <Button ref={t.ref} size="sm" icon={Plus} onClick={t.onClick} aria-haspopup={t["aria-haspopup"]} aria-expanded={t["aria-expanded"]}>
                  Add test or variants
                </Button>
              )}
            />
          </div>
        </div>
        {items.length === 0 && <p className="px-3.5 py-3 text-[12px] text-muted">Empty. Add the tests and variants that cover your test matrix.</p>}
        <ol>
          {items.map((item, i) => (
            <li key={item.scenario} className="flex items-start gap-3 border-t border-line px-3.5 py-2 first:border-t-0">
              <span className="mt-0.5 w-5 text-right font-mono text-[11px] text-muted">{i + 1}</span>
              <button type="button" className="focus-ring min-w-0 flex-1 rounded text-left" onClick={() => onOpen(item.scenario)}>
                <span className="block truncate text-[13px] font-medium">{item.title}</span>
                <span className={clsx("block truncate text-[11px]", item.empty ? "text-warn" : "text-muted")}>{item.detail}</span>
                {item.error && <span className="block truncate text-[11px] text-danger">{item.error}</span>}
                {item.overrides.length > 0 && <span className="block truncate text-[11px] text-muted">Overrides: {item.overrides.join(", ")}, from its variants file</span>}
              </button>
              <span className={clsx("mt-0.5 text-[12px]", item.error ? "text-danger" : item.passing ? "text-ok" : "text-muted")}>
                {item.empty ? "skipped" : item.total === 1 ? (item.error ? "failed" : item.passing ? "passed" : "not run") : `${item.passing}/${item.total} passing`}
              </span>
              <Button size="sm" icon={Play} disabled={busy || item.empty} onClick={() => onRun([item.scenario])}>
                Run
              </Button>
              <Button size="icon" icon={X} aria-label={`Remove ${item.title}`} onClick={() => setScenarios(suite.scenarios.filter((s) => s !== item.scenario))} />
            </li>
          ))}
        </ol>
      </section>

      <p className="mt-4 flex flex-wrap items-center gap-1.5 text-[11px] text-muted">
        Settings win in this order:
        <span className="rounded bg-surface-2 px-1.5 py-0.5 ring-1 ring-line">environment</span>
        <ArrowRight size={11} />
        <span className="rounded bg-surface-2 px-1.5 py-0.5 ring-1 ring-line">variants file</span>
        <ArrowRight size={11} />
        <span className="rounded bg-surface-2 px-1.5 py-0.5 ring-1 ring-line">one variant</span>
      </p>
    </div>
  );
}
