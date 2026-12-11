import { describe, expect, it } from "vitest";
import { formatVars, groupTests, matrixName, matrixStats, parseVars, rowState, testState } from "./summary";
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

  it("groups tests by folder and tracks a test run on its own", () => {
    const login = { path: ".argent/e2e/app/auth/login.yaml", last: run(true, 1000) };
    const tests = [login, { path: ".argent/e2e/app/auth/logout.yaml", last: null }, { path: ".argent/e2e/smoke.yaml", last: null }];
    expect(groupTests(tests).map((g) => [g.folder, g.tests.length])).toEqual([["", 1], ["app/auth", 2]]);
    const running: LabRunning = { matrix: null, test: login.path, row: login.path, queue: [login.path], step: 1, startedAt: 0 };
    expect(testState(login, running)).toBe("running");
    expect(testState(login, { ...running, done: true, stopped: true })).toBe("pass");
    expect(testState(tests[1], null)).toBe("never");
  });

  it("round-trips row vars through the editor text", () => {
    expect(parseVars("lang = es\n\nbad line\n=x\nurl=https://a.b/?q=1")).toEqual({ lang: "es", url: "https://a.b/?q=1" });
    expect(formatVars({ lang: "es", n: "2" })).toBe("lang=es\nn=2");
  });
});
