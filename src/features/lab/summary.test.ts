import { describe, expect, it } from "vitest";
import { failedStep, groupTests, lastRunOf, matrixName, matrixStats, nextRowName, rowState, testLabel, testState, usedValues, varColumns } from "./summary";
import type { LabMatrix, LabRow, LabRun, LabRunning } from "./types";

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

  it("marks the running row and the rows still queued", () => {
    const running: LabRunning = { matrix: "matrices/oe.toml", row: "b", queue: ["c"], step: 3, startedAt: 0 };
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

  it("builds one column per var the test declares, then vars only rows use", () => {
    const test = { path: "t.yaml", last: null, vars: [{ name: "category", default: "1", secret: false }] };
    const rows: LabRow[] = [
      { name: "a", vars: { category: "2", extra: "x" }, last: null },
      { name: "b", vars: { category: "2" }, last: null },
      { name: "c", vars: { category: "5" }, last: null },
    ];
    expect(varColumns(test, rows).map((c) => c.name)).toEqual(["category", "extra"]);
    expect(usedValues(rows, "category")).toEqual(["2", "5"]);
    expect(nextRowName([{ name: "row-4", last: null }, { name: "x", last: null }, { name: "y", last: null }])).toBe("row-5");
  });

  it("finds the failing step and the latest run", () => {
    const failing: LabRun = { ...run(false, 1), startedAt: 5, steps: [
      { index: 0, kind: "tap", status: "pass" },
      { index: 1, kind: "await", target: "home", status: "fail" },
      { index: 2, kind: "tap", target: "later", status: "skip" },
    ] };
    expect(failedStep(failing)?.target).toBe("home");
    expect(failedStep({ ...run(false, 1), steps: [{ index: 0, kind: "tap", status: "skip" }] })).toBeNull();
    expect(failedStep(run(true, 1))).toBeNull();
    expect(lastRunOf(matrix.rows!.concat({ name: "d", last: failing }))).toBe(failing);
  });

  it("labels a test by its role, its steps and its last run", () => {
    const signIn = { path: "s.yaml", last: null, steps: 0 };
    expect(testLabel(signIn, null, "s.yaml").text).toBe("sign-in");
    expect(testLabel({ path: "e.yaml", last: null, steps: 0 }, null, "s.yaml").text).toBe("no steps");
    expect(testLabel({ path: "p.yaml", last: run(true, 1), steps: 4 }, null, undefined).text).toBe("passed");
    expect(testLabel({ path: "n.yaml", last: null, steps: 4 }, null, undefined).text).toBe("not run");
  });
});
