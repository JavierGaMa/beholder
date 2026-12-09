import { createRoutesMock, ROUTE_MOCK_COMMANDS } from "./mock";

export const isTauri =
  typeof window !== "undefined" &&
  typeof (window as unknown as { __TAURI_INTERNALS__?: unknown }).__TAURI_INTERNALS__ !== "undefined";

export async function listenTraffic(onBatch: (events: unknown[]) => void): Promise<() => void> {
  if (!isTauri) return () => {};
  const { listen } = await import("@tauri-apps/api/event");
  const unlisten = await listen("traffic-batch", (e) => onBatch(e.payload as unknown[]));
  return unlisten;
}

export async function invoke<T>(cmd: string, args?: Record<string, unknown>): Promise<T> {
  if (!isTauri) return mockInvoke<T>(cmd, args);
  const { invoke } = await import("@tauri-apps/api/core");
  return invoke<T>(cmd, args);
}

export async function pickRouteFile(): Promise<string | null> {
  if (!isTauri) return routesMock.pickFile();
  const { open } = await import("@tauri-apps/plugin-dialog");
  const chosen = await open({
    multiple: false,
    directory: false,
    filters: [{ name: "Route file", extensions: ["json"] }],
  });
  return typeof chosen === "string" ? chosen : null;
}

export async function pickApk(): Promise<string | null> {
  if (!isTauri) return null;
  const { open } = await import("@tauri-apps/plugin-dialog");
  const chosen = await open({
    multiple: false,
    directory: false,
    filters: [{ name: "Android package", extensions: ["apk"] }],
  });
  return typeof chosen === "string" ? chosen : null;
}

export async function pickScreenMapDestination(fileName: string): Promise<string | null> {
  if (!isTauri) return null;
  const { save } = await import("@tauri-apps/plugin-dialog");
  return save({ defaultPath: fileName, filters: [{ name: "Screen map", extensions: ["json"] }] });
}

export async function openExternal(url: string): Promise<void> {
  if (!isTauri) {
    window.open(url, "_blank", "noopener");
    return;
  }
  const { openUrl } = await import("@tauri-apps/plugin-opener");
  await openUrl(url);
}

const routesMock = createRoutesMock(typeof window === "undefined" ? "" : (window.location?.search ?? ""));

let mockHostRules: { host: string; action: "skip" | "block"; enabled: boolean; hits: number }[] = [
  { host: "*.b2clogin.com", action: "skip", enabled: true, hits: 14 },
  { host: "ads.example.com", action: "block", enabled: true, hits: 9 },
  { host: "old.example.com", action: "skip", enabled: false, hits: 0 },
];

let mockAlwaysHosts = ["www.google.com", "connectivitycheck.gstatic.com", "play.googleapis.com"];

function hostRulesSnapshot() {
  const ruled = new Set(mockHostRules.filter((r) => r.enabled).map((r) => r.host));
  return {
    rules: mockHostRules,
    failing: ["login.example.com"].filter((host) => !ruled.has(host)),
    always: mockAlwaysHosts,
  };
}

async function mockInvoke<T>(cmd: string, args?: Record<string, unknown>): Promise<T> {
  if (ROUTE_MOCK_COMMANDS.includes(cmd)) return routesMock.invoke(cmd, args) as Promise<T>;
  switch (cmd) {
    case "screenmap_screen":
      return null as T;
    case "screenmap_current":
      return {
        projectError: null,
        map: {
          version: 1,
          app: "com.example.shop",
          generatedAt: Date.now(),
          screens: [
            { name: "CART", navigator: "ShopNavigator", visits: 1, calls: [{ method: "POST", path: "/v1/orders", statuses: [201, 500], count: 2 }] },
            { name: "HOME", navigator: "ShopNavigator", visits: 2, calls: [{ method: "GET", path: "/v1/products/{id}", statuses: [200], count: 5 }] },
            { name: "SETTINGS", navigator: "ShopNavigator", visits: 0, calls: [] },
          ],
          transitions: [
            { from: "CART", to: "HOME", count: 1, declared: false },
            { from: "HOME", to: "CART", count: 1, declared: true },
            { from: "HOME", to: "SETTINGS", count: 0, declared: true },
          ],
        },
      } as T;
    case "adb_status":
      return "/opt/mock/adb" as T;
    case "list_devices":
      return [
        { serial: "emulator-5554", state: "Online", is_emulator: true, model: "sdk gphone64 arm64" },
        { serial: "ABC123", state: "Online", is_emulator: false, model: "SM S911B" },
      ] as T;
    case "probe_device":
      return {
        probe: {
          serial: String(args?.serial ?? "ABC123"),
          model: "SM-S911B",
          android_release: "14",
          sdk: 34,
          is_emulator: false,
          root: "none",
          system_ca_installed: false,
          companion_version: "0.3.0",
          user_ca_installed: false,
        },
        companion_desktop: true,
        tiers: [
          { tier: "basic", state: "ready", detail: "Logcat, shell, APK install, plain HTTP and Metro." },
          { tier: "user_ca", state: "action", detail: "Install the certificate in Settings and add the config to your debug build." },
          { tier: "full", state: "locked", detail: "Needs Magisk root. Unlocks HTTPS of any app without pinning and the database viewer." },
        ],
      } as T;
    case "console_apps":
      return [
        { package: "com.example.shop", pid: 4211 },
        { package: "com.example.bank", pid: null },
      ] as T;
    case "host_rules":
      return hostRulesSnapshot() as T;
    case "set_host_rules":
      mockHostRules = ((args?.rules as { host: string; action: "skip" | "block"; enabled: boolean }[]) ?? []).map(
        (r) => ({ ...r, hits: mockHostRules.find((m) => m.host === r.host)?.hits ?? 0 }),
      );
      mockAlwaysHosts = (args?.always as string[] | undefined) ?? mockAlwaysHosts;
      return hostRulesSnapshot() as T;
    case "current_proxy":
      return null as T;
    case "format_curl":
      return "curl -X GET 'https://mock.dev/api/x'" as T;
    case "export_har":
      return "{}" as T;
    case "list_avds":
      return [
        { name: "Pixel_10_Pro_XL", device: "pixel_10_pro_xl", image_tag: "google_apis_playstore_ps16k", abi: "arm64-v8a", api_level: 36, beholder_ready: false, running: true },
        { name: "Beholder_Dev", device: "pixel_7", image_tag: "google_apis", abi: "arm64-v8a", api_level: 32, beholder_ready: true, running: false },
      ] as T;
    case "list_images":
      return [
        { pkg: "system-images;android-37;google_apis;arm64-v8a", api: 37, tag: "google_apis", abi: "arm64-v8a", installed: false },
        { pkg: "system-images;android-36;google_apis;arm64-v8a", api: 36, tag: "google_apis", abi: "arm64-v8a", installed: true },
      ] as T;
    case "list_device_profiles":
      return ["pixel_7", "pixel_9_pro", "pixel_10_pro_xl"] as T;
    case "run_host_doctor":
      return [] as T;
    case "preview_shell_env":
      return ["export ANDROID_HOME=\"$HOME/Library/Android/sdk\""] as T;
    case "list_apks":
      return [
        { name: "advisor-v2.0.12-QA-build-2012-release-RN-from-10-07-2026.apk", url: "https://example.dev/advisor-v2.0.12.apk", version: "2.0.12", env: "QA", build: 2012, flavor: "release", date: "10-07-2026", size_bytes: 85689296, last_modified: "Fri, 10 Jul 2026 09:12:44 GMT" },
        { name: "advisor-v0.0.5-PROD-build-5-release-RN-from-07-07-2026.apk", url: "https://example.dev/advisor-v0.0.5-PROD.apk", version: "0.0.5", env: "PROD", build: 5, flavor: "release", date: "07-07-2026", size_bytes: 220145971, last_modified: "Tue, 07 Jul 2026 10:30:00 GMT" },
        { name: "advisor-v0.0.0.1-QA-build-1-automation-RN-from-17-07-2026.apk", url: "https://example.dev/advisor-v0.0.0.1.apk", version: "0.0.0.1", env: "QA", build: 1, flavor: "automation", date: "17-07-2026", size_bytes: 91245184, last_modified: "Fri, 17 Jul 2026 08:00:00 GMT" },
        { name: "advisor-v0.0.4-QA-build-4-release-RN-from-07-07-2026.apk", url: "https://example.dev/advisor-v0.0.4.apk", version: "0.0.4", env: "QA", build: 4, flavor: "release", date: "07-07-2026", size_bytes: 85404672, last_modified: "Mon, 07 Jul 2026 09:12:44 GMT" },
        { name: "advisor-v0.0.0-jdv-QA-build-1-release-RN-from-20-04-2026.apk", url: "https://example.dev/advisor-v0.0.0-jdv.apk", version: "0.0.0", env: "QA", build: 1, flavor: "release", date: "20-04-2026", size_bytes: 83856384, last_modified: "Mon, 20 Apr 2026 16:45:12 GMT" },
      ] as T;
    case "apks_download_dir":
      return { dir: "~/Downloads/beholder-apks" } as T;
    case "list_local_apks":
      return [] as T;
    default:
      return undefined as T;
  }
}
