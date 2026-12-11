import { describe, expect, it } from "vitest";
import { parseApk, sortApks, suggestName } from "./apkChoice";

const file = (name: string) => ({ name, path: `/apks/${name}`, size_bytes: 1 });

describe("apk choice", () => {
  it("reads app, version, env, build and date from the file name", () => {
    expect(parseApk(file("advisor-v2.0.59-QA-build-2059-release-RN-from-26-11-2026.apk"))).toMatchObject({
      app: "advisor",
      version: "2.0.59",
      env: "QA",
      build: 2059,
      date: "26-11-2026",
    });
    expect(parseApk(file("custom.apk"))).toMatchObject({ app: "custom", version: "" });
  });

  it("puts the newest version and build first", () => {
    const sorted = sortApks([
      file("advisor-v2.0.6-QA-build-2006-release.apk"),
      file("advisor-v2.0.59-QA-build-2059-release.apk"),
      file("advisor-v2.0.57-QA-build-2057-release-RN-from-21-11-2026.apk"),
      file("advisor-v2.0.57-QA-build-2058-release-RN-from-24-11-2026.apk"),
    ]);
    expect(sorted.map((a) => `${a.version}/${a.build}`)).toEqual(["2.0.59/2059", "2.0.57/2058", "2.0.57/2057", "2.0.6/2006"]);
  });

  it("suggests an environment name", () => {
    expect(suggestName(parseApk(file("advisor-v2.0.59-QA-build-2059.apk")), "MX")).toBe("advisor-qa-mx");
    expect(suggestName(null, "")).toBe("");
  });
});
