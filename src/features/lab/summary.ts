import type { LabMatrix, LabRow, LabRunning } from "./types";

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
