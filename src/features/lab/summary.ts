import type { LabMatrix, LabRow, LabRun, LabRunning, LabStep, LabTest, LabVar } from "./types";

export type RowState = "pass" | "fail" | "running" | "queued" | "never";

export function matrixName(file: string): string {
  return file.replace(/^matrices\//, "").replace(/\.toml$/, "");
}

export function rowState(matrix: LabMatrix, row: LabRow, running: LabRunning | null): RowState {
  if (running && !running.done && running.matrix === matrix.file) {
    if (running.row === row.name) return "running";
    if (running.queue.includes(row.name)) return "queued";
  }
  if (!row.last) return "never";
  return row.last.ok ? "pass" : "fail";
}

export function matrixStats(matrix: LabMatrix, running: LabRunning | null) {
  const states = (matrix.rows ?? []).map((row) => rowState(matrix, row, running));
  const runs = (matrix.rows ?? []).flatMap((row) => (row.last ? [row.last.durationMs] : [])).sort((a, b) => a - b);
  return {
    states,
    rows: states.length,
    passing: states.filter((s) => s === "pass").length,
    failing: states.filter((s) => s === "fail").length,
    never: states.filter((s) => s === "never").length,
    medianMs: runs.length ? runs[Math.floor((runs.length - 1) / 2)] : null,
  };
}

export function seconds(ms: number): string {
  return `${(ms / 1000).toFixed(1)}s`;
}

export function testState(test: LabTest, running: LabRunning | null): RowState {
  if (running && !running.done && running.test === test.path) return "running";
  if (!test.last) return "never";
  return test.last.ok ? "pass" : "fail";
}

export function testName(path: string): string {
  return path.replace(/^\.argent\/e2e\//, "").replace(/\.yaml$/, "");
}

export interface TestGroup {
  folder: string;
  tests: LabTest[];
}

export function groupTests(tests: LabTest[]): TestGroup[] {
  const groups = new Map<string, LabTest[]>();
  for (const test of tests) {
    const name = testName(test.path);
    const folder = name.includes("/") ? name.slice(0, name.lastIndexOf("/")) : "";
    groups.set(folder, [...(groups.get(folder) ?? []), test]);
  }
  return [...groups.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([folder, tests]) => ({ folder, tests }));
}

export function isRunActive(running: LabRunning | null): running is LabRunning {
  return Boolean(running && !running.done);
}

export function varColumns(test: LabTest | undefined, rows: LabRow[]): LabVar[] {
  const columns = [...(test?.vars ?? [])];
  for (const row of rows) {
    for (const name of Object.keys(row.vars ?? {})) {
      if (!columns.some((c) => c.name === name)) columns.push({ name, default: "", secret: false });
    }
  }
  return columns;
}

export function usedValues(rows: LabRow[], name: string): string[] {
  return [...new Set(rows.map((r) => r.vars?.[name]).filter((v): v is string => Boolean(v)))].sort();
}

export function nextRowName(rows: LabRow[]): string {
  const taken = new Set(rows.map((r) => r.name));
  let n = rows.length + 1;
  while (taken.has(`row-${n}`)) n += 1;
  return `row-${n}`;
}

export function failedStep(run: LabRun | null): LabStep | null {
  return run?.steps?.find((s) => s.status === "fail") ?? null;
}

export function lastRunOf(rows: LabRow[]): LabRun | null {
  return rows.reduce<LabRun | null>((latest, row) => (row.last && (!latest || row.last.startedAt > latest.startedAt) ? row.last : latest), null);
}

export function testLabel(test: LabTest, running: LabRunning | null, signIn: string | undefined): { text: string; tone: string } {
  if (test.path === signIn) return { text: "sign-in", tone: "text-muted" };
  if (test.steps === 0) return { text: "no steps", tone: "text-warn" };
  const state = testState(test, running);
  if (state === "running") return { text: "running", tone: "text-accent" };
  if (state === "pass") return { text: "passed", tone: "text-ok" };
  if (state === "fail") return { text: "failed", tone: "text-danger" };
  return { text: "not run", tone: "text-muted" };
}
