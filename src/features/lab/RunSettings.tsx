import { Input } from "../../components/ui/Input";
import { Select } from "../../components/ui/Select";
import { Toggle } from "../../components/ui/Toggle";
import { DEFAULT_CONFIG } from "../../lib/theme/config-types";
import { invoke, pickApk } from "../../lib/tauri";
import { useApksQuery, useLocalApksQuery } from "../../queries/apks";
import { useAvdsQuery } from "../../queries/emulators";
import { useTraffic } from "../../store/traffic";
import type { ApkEntry } from "../../store/types";
import { testName } from "./summary";
import type { LabRunOptions, LabTest } from "./types";

const PICK = "__pick__";

export function useRemoteBuilds(): ApkEntry[] {
  const listUrl = useTraffic((s) => s.uiConfig?.apks?.list_url ?? DEFAULT_CONFIG.apks?.list_url ?? "");
  return useApksQuery(listUrl, listUrl.trim() !== "").data ?? [];
}

export async function resolveApk(apk: string | undefined, builds: ApkEntry[]): Promise<string | undefined> {
  if (!apk || !/^https?:\/\//.test(apk)) return apk;
  const entry = builds.find((b) => b.url === apk);
  return invoke<string>("download_apk", {
    url: apk,
    name: entry?.name ?? apk.split("/").pop() ?? "app.apk",
    expectedSizeBytes: entry?.size_bytes || undefined,
  });
}

function buildLabel(b: ApkEntry): string {
  return [b.version, b.env, b.flavor, b.build != null ? `#${b.build}` : null].filter(Boolean).join(" ") || b.name;
}

export function RunSettings({
  value,
  onChange,
  tests,
  serial,
}: {
  value: LabRunOptions;
  onChange: (next: LabRunOptions) => void;
  tests: LabTest[];
  serial: string | null;
}) {
  const avds = useAvdsQuery().data ?? [];
  const local = useLocalApksQuery(true).data ?? [];
  const remote = useRemoteBuilds();
  const set = (patch: Partial<LabRunOptions>) => onChange({ ...value, ...patch });
  const apk = value.apk ?? "";
  const known = apk === "" || local.some((f) => f.path === apk) || remote.some((b) => b.url === apk);

  return (
    <div className="grid grid-cols-2 gap-x-4 gap-y-3 px-3.5 py-3.5">
      <Select label="Device" value={value.avd ?? ""} onChange={(e) => set({ avd: e.target.value || undefined })}>
        <option value="">{serial ? `Selected device (${serial})` : "Selected device (none)"}</option>
        {avds.map((avd) => (
          <option key={avd.name} value={avd.name}>
            {avd.name.replace(/_/g, " ")}
            {avd.api_level ? ` · Android API ${avd.api_level}` : ""}
            {avd.running ? " · running" : " · boots on run"}
          </option>
        ))}
      </Select>
      <Select
        label="App version"
        value={apk}
        onChange={async (e) => {
          if (e.target.value === PICK) {
            const path = await pickApk();
            if (path) set({ apk: path });
            return;
          }
          set({ apk: e.target.value || undefined });
        }}
      >
        <option value="">Keep the installed app</option>
        {!known && <option value={apk}>{apk.split("/").pop()}</option>}
        {local.length > 0 && (
          <optgroup label="Downloaded">
            {local.map((f) => (
              <option key={f.path} value={f.path}>
                {f.name}
              </option>
            ))}
          </optgroup>
        )}
        {remote.length > 0 && (
          <optgroup label="Download and install">
            {remote.map((b) => (
              <option key={b.url} value={b.url}>
                {buildLabel(b)}
              </option>
            ))}
          </optgroup>
        )}
        <option value={PICK}>Choose an APK file...</option>
      </Select>
      <Select label="Sign in first with" value={value.setup ?? ""} onChange={(e) => set({ setup: e.target.value || undefined })}>
        <option value="">No sign-in test</option>
        {tests.map((t) => (
          <option key={t.path} value={t.path}>
            {testName(t.path)}
          </option>
        ))}
      </Select>
      <Input
        label="App package"
        mono
        placeholder="com.example.app"
        defaultValue={value.app ?? ""}
        key={value.app ?? ""}
        onBlur={(e) => {
          const next = e.target.value.trim() || undefined;
          if (next !== value.app) set({ app: next });
        }}
      />
      <div className="col-span-2 flex items-center justify-between rounded-[8px] bg-surface-2 px-3 py-2">
        <span className="text-[12px]">
          Clear app data before each run
          <span className="ml-1.5 text-muted">{value.app ? "" : "· needs the app package"}</span>
        </span>
        <Toggle checked={Boolean(value.clear_data)} disabled={!value.app} onChange={(on) => set({ clear_data: on || undefined })} label="Clear app data" />
      </div>
      <p className="col-span-2 text-[11px] text-muted">
        Each run: boot the device if needed, install the chosen version, then before every row clear data and run the sign-in test.
      </p>
    </div>
  );
}
