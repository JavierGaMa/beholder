import type { LabMatrix, LabRow, LabRunning, LabTest } from "./types";

export type RowState = "pass" | "fail" | "running" | "queued" | "never";

export function matrixName(file: string): string {
  return file.replace(/^matrices\//, "").replace(/\.toml$/, "");
}

export function rowState(matrix: LabMatrix, row: LabRow, running: LabRunning | null): RowState {
  if (running && !running.done && running.matrix === matrix.file) {
    if (running.row === row.name) return "running";
    const at = running.queue.indexOf(row.name);
    if (at > running.queue.indexOf(running.row)) return "queued";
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

export function formatVars(vars: Record<string, string> | undefined): string {
  return Object.entries(vars ?? {})
    .map(([name, value]) => `${name}=${value}`)
    .join("\n");
}

export function parseVars(text: string): Record<string, string> {
  const vars: Record<string, string> = {};
  for (const line of text.split("\n")) {
    const at = line.indexOf("=");
    if (at <= 0) continue;
    const name = line.slice(0, at).trim();
    if (name) vars[name] = line.slice(at + 1).trim();
  }
  return vars;
}

export function isRunActive(running: LabRunning | null): running is LabRunning {
  return Boolean(running && !running.done);
}
