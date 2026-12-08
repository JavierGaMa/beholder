import { describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { ScreenMap } from "./types";
import { ScreenDetails, ScreenMapView } from "./ScreenMapView";
import { screenmapQueryKey, screenshotQueryKey } from "../../queries/screenmap";
import { defaultFileName, saveScreenMap } from "./save";

const map: ScreenMap = {
  version: 1,
  app: "com.test.app",
  generatedAt: 1,
  screens: [
    {
      name: "HOME",
      navigator: "AppNavigator",
      visits: 2,
      calls: [{ method: "GET", path: "/v1/route/{id}", statuses: [200, 500], count: 3 }],
    },
    { name: "SETTINGS", navigator: null, visits: 0, calls: [] },
  ],
  transitions: [{ from: "HOME", to: "SETTINGS", count: 0, declared: true }],
};

function render(data: ScreenMap, projectError: string | null = null, shots: Record<string, string> = {}): string {
  const client = new QueryClient();
  client.setQueryData(screenmapQueryKey, { map: data, projectError });
  for (const screen of data.screens) {
    if (shots[screen.name]) client.setQueryData(screenshotQueryKey(data.app, screen.name, screen.visits), shots[screen.name]);
  }
  return renderToStaticMarkup(
    <QueryClientProvider client={client}>
      <ScreenMapView />
    </QueryClientProvider>,
  );
}

describe("ScreenMapView", () => {
  it("shows the screenshot of each screen that has one", () => {
    const html = render(map, null, { HOME: "data:image/png;base64,AAAA" });
    expect(html).toMatch(/aria-label="HOME, 2 visits"[\s\S]*?<img src="data:image\/png;base64,AAAA"/);
    expect(html.match(/<img /g)).toHaveLength(1);
  });

  it("draws the screens and marks the unvisited ones", () => {
    const html = render(map);
    expect(html).toContain('aria-label="HOME, 2 visits"');
    expect(html).toContain('aria-label="SETTINGS, not visited"');
    expect(html).toMatch(/aria-label="SETTINGS, not visited"[^>]*border-dashed/);
    expect(html).not.toMatch(/aria-label="HOME, 2 visits"[^>]*border-dashed/);
    expect(html).toContain("2 screens");
    expect(html).toContain("1 not visited");
    expect(html).toContain("Save map");
    expect(html).toContain("Select a screen to see its calls");
  });

  it("explains how to fill an empty map and disables saving", () => {
    const html = render({ ...map, screens: [], transitions: [] });
    expect(html).toContain("No screens yet");
    expect(html).toMatch(/<button[^>]*disabled=""[^>]*>(?:(?!<\/button>).)*Save map/);
  });

  it("shows why the project folder could not be read", () => {
    expect(render(map, "project must be an absolute folder path: x")).toContain(
      "project must be an absolute folder path: x",
    );
  });

  it("lists the calls of a screen", () => {
    const html = renderToStaticMarkup(<ScreenDetails screen={map.screens[0]} />);
    for (const text of ["HOME", "AppNavigator", "GET", "/v1/route/{id}", "200, 500", "3"]) {
      expect(html).toContain(text);
    }
    expect(renderToStaticMarkup(<ScreenDetails screen={map.screens[1]} />)).toContain(
      "No calls captured on this screen",
    );
  });
});

describe("saveScreenMap", () => {
  function deps(destination: string | null, result: Promise<string>) {
    return {
      pick: vi.fn(async () => destination),
      write: vi.fn(() => result),
      notify: vi.fn(),
    };
  }

  it("names the file after the app", () => {
    expect(defaultFileName("com.test.app")).toBe("com.test.app.screenmap.json");
    expect(defaultFileName("")).toBe("app.screenmap.json");
  });

  it("writes to the chosen destination and reports the saved path", async () => {
    const d = deps("/tmp/a.json", Promise.resolve("/tmp/a.screenmap.json"));
    await saveScreenMap("com.test.app", d);
    expect(d.pick).toHaveBeenCalledWith("com.test.app.screenmap.json");
    expect(d.write).toHaveBeenCalledWith("/tmp/a.json");
    expect(d.notify).toHaveBeenCalledWith("Saved /tmp/a.screenmap.json");
  });

  it("does nothing when the dialog is cancelled", async () => {
    const d = deps(null, Promise.resolve(""));
    await saveScreenMap("", d);
    expect(d.write).not.toHaveBeenCalled();
    expect(d.notify).not.toHaveBeenCalled();
  });

  it("reports a failed save", async () => {
    const d = deps("/tmp/a.json", Promise.reject(new Error("read only")));
    await saveScreenMap("", d);
    expect(d.notify).toHaveBeenCalledWith("Could not save the map: read only", "danger");
  });
});
