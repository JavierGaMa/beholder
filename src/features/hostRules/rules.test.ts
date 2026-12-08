import { describe, expect, it } from "vitest";
import {
  optimisticSnapshot,
  addRule,
  counterLabel,
  INVALID_HOST,
  DUPLICATE_HOST,
  removeRule,
  summaryLabel,
  switchAction,
  toggleRule,
  validateHost,
  type HostRule,
} from "./rules";

const skip: HostRule = { host: "*.b2clogin.com", action: "skip", enabled: true };
const block: HostRule = { host: "ads.example.com", action: "block", enabled: true };

describe("validateHost", () => {
  it("accepts exact hosts and wildcard hosts, lowercased and trimmed", () => {
    expect(validateHost("  API.Example.com ")).toEqual({ ok: true, host: "api.example.com" });
    expect(validateHost("*.b2clogin.com")).toEqual({ ok: true, host: "*.b2clogin.com" });
    expect(validateHost("localhost")).toEqual({ ok: true, host: "localhost" });
  });

  it("rejects schemes, ports, paths, empty labels and stray wildcards", () => {
    for (const bad of [
      "",
      "   ",
      "https://api.example.com",
      "api.example.com:443",
      "api.example.com/v1",
      "a..b.com",
      ".example.com",
      "example.com.",
      "*",
      "*.",
      "*example.com",
      "api.*.com",
      "**.example.com",
      "bad host.com",
    ]) {
      expect(validateHost(bad), bad).toEqual({ ok: false, error: INVALID_HOST });
    }
  });
});

describe("rule reducers", () => {
  it("adds an enabled skip rule at the end", () => {
    const next = addRule([block], "API.example.com");
    expect(next).toEqual({
      ok: true,
      rules: [block, { host: "api.example.com", action: "skip", enabled: true }],
    });
  });

  it("rejects invalid and duplicate hosts case-insensitively", () => {
    expect(addRule([], "nope://x")).toEqual({ ok: false, error: INVALID_HOST });
    expect(addRule([block], "ADS.example.com")).toEqual({ ok: false, error: DUPLICATE_HOST });
    expect(INVALID_HOST).toBe("Enter a host like api.example.com or *.example.com");
    expect(DUPLICATE_HOST).toBe("That host already has a rule");
  });

  it("toggles, switches action and removes by host without mutating", () => {
    const list = [skip, block];
    expect(toggleRule(list, "ads.example.com")[1].enabled).toBe(false);
    expect(switchAction(list, "*.b2clogin.com")[0].action).toBe("block");
    expect(switchAction(list, "ads.example.com")[1].action).toBe("skip");
    expect(removeRule(list, "*.b2clogin.com")).toEqual([block]);
    expect(list).toEqual([skip, block]);
  });
});

describe("labels", () => {
  it("describes the counter by state", () => {
    expect(counterLabel({ ...skip, hits: 14 })).toBe("14 skipped");
    expect(counterLabel({ ...block, hits: 9 })).toBe("9 blocked");
    expect(counterLabel({ ...block, hits: 0 })).toBe("Waiting");
    expect(counterLabel({ ...block, enabled: false, hits: 9 })).toBe("Captured");
  });

  it("summarizes how many rules are on", () => {
    expect(summaryLabel([skip, { ...block, enabled: false }])).toBe("1 of 2 on. Everything else is captured");
    expect(summaryLabel([])).toBe("0 of 0 on. Everything else is captured");
  });
});

describe("optimisticSnapshot", () => {
  it("applies the next list at once and keeps known hit counts", () => {
    const prev = {
      rules: [{ host: "a.example.com", action: "skip" as const, enabled: true, hits: 7 }],
      failing: ["b.example.com"],
      always: ["www.google.com"],
    };
    const next = optimisticSnapshot(prev, [
      { host: "a.example.com", action: "block", enabled: true },
      { host: "b.example.com", action: "skip", enabled: true },
    ]);
    expect(next.rules).toEqual([
      { host: "a.example.com", action: "block", enabled: true, hits: 7 },
      { host: "b.example.com", action: "skip", enabled: true, hits: 0 },
    ]);
    expect(next.failing).toEqual([]);
    expect(next.always).toEqual(["www.google.com"]);
  });
});
