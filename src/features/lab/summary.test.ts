import { describe, expect, it } from "vitest";
import { matrixName, matrixStats, rowState } from "./summary";
import type { LabMatrix, LabRun, LabRunning } from "./types";

const run = (ok: boolean, durationMs: number): LabRun => ({ ok, passed: 1, failed: ok ? 0 : 1, errored: 0, skipped: 0, startedAt: 0, durationMs });

const matrix: LabMatrix = {
  file: "matrices/oe.toml",
  test: "t.yaml",
  rows: [
    { name: "a", last: run(true, 30000) },
    { name: "b", last: run(false, 10000) },
    { name: "c", last: null },
  ],
};

describe("lab summary", () => {
  it("reads row states from their last run", () => {
    expect(matrix.rows!.map((row) => rowState(matrix, row, null))).toEqual(["pass", "fail", "never"]);
  });

  it("marks the running row and the rows queued after it", () => {
    const running: LabRunning = { matrix: "matrices/oe.toml", row: "b", queue: ["a", "b", "c"], step: 3, startedAt: 0 };
    expect(matrix.rows!.map((row) => rowState(matrix, row, running))).toEqual(["pass", "running", "queued"]);
    expect(rowState(matrix, matrix.rows![1], { ...running, done: true, error: "boom" })).toBe("fail");
    expect(rowState(matrix, matrix.rows![1], { ...running, matrix: "matrices/other.toml" })).toBe("fail");
  });

  it("counts results and takes the median duration of rows that ran", () => {
    expect(matrixStats(matrix, null)).toMatchObject({ rows: 3, passing: 1, failing: 1, never: 1, medianMs: 10000 });
    expect(matrixName("matrices/advisor-oe-plp.toml")).toBe("advisor-oe-plp");
  });
});
