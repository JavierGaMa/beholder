import { useState } from "react";
import clsx from "clsx";
import { Check, Eraser, ListChecks, LogIn, Package, Search, Smartphone } from "lucide-react";
import { Input } from "../../components/ui/Input";
import { Toggle } from "../../components/ui/Toggle";
import { DEFAULT_CONFIG } from "../../lib/theme/config-types";
import { invoke, pickApk } from "../../lib/tauri";
import { useApksQuery, useLocalApksQuery } from "../../queries/apks";
import { useDeviceAppsQuery } from "../../queries/deviceProbe";
import { useAvdsQuery } from "../../queries/emulators";
import { useTraffic } from "../../store/traffic";
import type { ApkEntry } from "../../store/types";
import { testName } from "./summary";
import type { LabRunOptions, LabTest } from "./types";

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
  return [b.version, b.env, b.flavor, b.build != null ? `build ${b.build}` : null].filter(Boolean).join(" ") || b.name;
}

function fileName(path: string): string {
  return path.split("/").pop() ?? path;
}

type StepKey = "device" | "version" | "clean" | "signin";

function Option({
  selected,
  onClick,
  title,
  detail,
  tone,
}: {
  selected: boolean;
  onClick: () => void;
  title: string;
  detail?: string;
  tone?: "live" | "muted";
}) {
  return (
    <button
      type="button"
      aria-pressed={selected}
      title={title}
      onClick={onClick}
      className={clsx(
        "focus-ring flex min-w-0 items-start gap-2.5 rounded-[8px] px-3 py-2.5 text-left",
        selected ? "bg-accent/[0.1] ring-1 ring-accent/60" : "bg-surface-2 hover:brightness-110",
      )}
    >
      <span
        className={clsx(
          "mt-0.5 flex h-4 w-4 shrink-0 items-center justify-center rounded-full ring-1",
          selected ? "bg-accent text-accent-fg ring-accent" : "ring-line",
        )}
        aria-hidden="true"
      >
        {selected && <Check size={11} strokeWidth={3} />}
      </span>
      <span className="min-w-0">
        <span className="block truncate text-[12px] font-semibold text-txt">{title}</span>
        {detail && (
          <span className={clsx("mt-0.5 block truncate text-[11px]", tone === "live" ? "text-ok" : "text-muted")}>{detail}</span>
        )}
      </span>
    </button>
  );
}

function DevicePicker({ value, serial, onPick }: { value?: string; serial: string | null; onPick: (avd?: string) => void }) {
  const avds = useAvdsQuery().data ?? [];
  return (
    <div className="grid grid-cols-[repeat(auto-fill,minmax(200px,1fr))] gap-2">
      <Option
        selected={!value}
        onClick={() => onPick(undefined)}
        title="The device picked in the top bar"
        detail={serial ?? "None picked yet"}
        tone={serial ? "live" : "muted"}
      />
      {avds.map((avd) => (
        <Option
          key={avd.name}
          selected={value === avd.name}
          onClick={() => onPick(avd.name)}
          title={avd.name.replace(/_/g, " ")}
          detail={`${avd.api_level ? `Android API ${avd.api_level}, ` : ""}${avd.running ? "running" : "boots when the run starts"}`}
          tone={avd.running ? "live" : "muted"}
        />
      ))}
    </div>
  );
}

function VersionPicker({ value, onPick }: { value?: string; onPick: (apk?: string) => void }) {
  const local = useLocalApksQuery(true).data ?? [];
  const remote = useRemoteBuilds();
  const [query, setQuery] = useState("");
  const [env, setEnv] = useState<string | null>(null);
  const [all, setAll] = useState(false);
  const needle = query.trim().toLowerCase();
  const keep = (text: string) => (!needle || text.toLowerCase().includes(needle)) && (!env || text.toLowerCase().includes(env.toLowerCase()));
  const known = !value || local.some((f) => f.path === value) || remote.some((b) => b.url === value);
  const envs = [...new Set(remote.map((b) => b.env).filter((e): e is string => Boolean(e)))];
  const shownLocal = local.filter((f) => keep(f.name));
  const matchingRemote = remote.filter((b) => keep(`${buildLabel(b)} ${b.name}`));
  const shownRemote = all || needle ? matchingRemote : matchingRemote.slice(0, 8);
  return (
    <div className="flex flex-col gap-3">
      {local.length + remote.length > 6 && (
        <div className="flex items-center gap-2">
          <div className="w-[240px]">
            <Input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Find a version" aria-label="Find a version" trailingIcon={Search} />
          </div>
          {envs.length > 1 &&
            [null, ...envs].map((e) => (
              <button
                key={e ?? "all"}
                type="button"
                aria-pressed={env === e}
                onClick={() => setEnv(e)}
                className={clsx(
                  "focus-ring h-7 rounded-full px-3 text-[12px]",
                  env === e ? "bg-accent font-semibold text-accent-fg" : "bg-surface-2 text-muted hover:text-txt",
                )}
              >
                {e ?? "All"}
              </button>
            ))}
        </div>
      )}
      <div className="grid grid-cols-[repeat(auto-fill,minmax(200px,1fr))] gap-2">
        <Option selected={!value} onClick={() => onPick(undefined)} title="Keep the installed app" detail="Nothing is installed" />
        {!known && value && <Option selected onClick={() => onPick(value)} title={fileName(value)} detail="Chosen file" />}
        <Option
          selected={false}
          onClick={async () => {
            const path = await pickApk();
            if (path) onPick(path);
          }}
          title="Choose an APK file"
          detail="From your disk"
        />
      </div>
      {shownLocal.length > 0 && (
        <div>
          <p className="mb-1.5 text-[11px] text-muted">Downloaded</p>
          <div className="grid grid-cols-[repeat(auto-fill,minmax(200px,1fr))] gap-2">
            {shownLocal.map((f) => (
              <Option key={f.path} selected={value === f.path} onClick={() => onPick(f.path)} title={f.name.replace(/\.apk$/, "")} detail={`${(f.size_bytes / 1e6).toFixed(0)} MB on disk`} />
            ))}
          </div>
        </div>
      )}
      {shownRemote.length > 0 && (
        <div>
          <p className="mb-1.5 text-[11px] text-muted">Available, downloads when the run starts</p>
          <div className="grid grid-cols-[repeat(auto-fill,minmax(200px,1fr))] gap-2">
            {shownRemote.map((b) => (
              <Option key={b.url} selected={value === b.url} onClick={() => onPick(b.url)} title={buildLabel(b)} detail={b.date ?? b.name} />
            ))}
          </div>
          {shownRemote.length < matchingRemote.length && (
            <button type="button" onClick={() => setAll(true)} className="focus-ring mt-2 rounded-[6px] px-1 text-[12px] text-accent hover:underline">
              Show all {matchingRemote.length} versions
            </button>
          )}
        </div>
      )}
    </div>
  );
}

function CleanPicker({
  value,
  serial,
  appHint,
  onChange,
}: {
  value: LabRunOptions;
  serial: string | null;
  appHint?: string | null;
  onChange: (patch: Partial<LabRunOptions>) => void;
}) {
  const apps = useDeviceAppsQuery(serial ?? "", Boolean(serial)).data ?? [];
  const listId = "lab-app-packages";
  const app = value.app ?? appHint ?? "";
  return (
    <div className="flex flex-col gap-3">
      <div className="flex items-center justify-between gap-4 rounded-[8px] bg-surface-2 px-3 py-2.5">
        <span className="text-[12px]">
          <span className="block font-semibold">Clear the app data before every row</span>
          <span className="text-muted">Each row starts like a fresh install, signed out and without cached data.</span>
        </span>
        <Toggle
          checked={Boolean(value.clear_data)}
          disabled={!app}
          onChange={(on) => onChange({ clear_data: on || undefined, app: value.app ?? appHint ?? undefined })}
          label="Clear the app data before every row"
        />
      </div>
      <div className="w-[320px]">
        <Input
          label="App to clear"
          mono
          list={listId}
          placeholder="com.example.app"
          defaultValue={app}
          key={app}
          onBlur={(e) => {
            const next = e.target.value.trim() || undefined;
            if (next !== value.app) onChange({ app: next });
          }}
        />
        <datalist id={listId}>
          {appHint && <option value={appHint} />}
          {apps.map((a) => (
            <option key={a.package} value={a.package} />
          ))}
        </datalist>
        {!app && <p className="mt-1 text-[11px] text-warn">Pick the app before turning this on.</p>}
      </div>
    </div>
  );
}

function SignInPicker({ value, tests, onPick }: { value?: string; tests: LabTest[]; onPick: (setup?: string) => void }) {
  return (
    <div className="flex flex-col gap-2">
      <p className="text-[11px] text-muted">The chosen test runs before every row, after the app data is cleared.</p>
      <div className="grid grid-cols-[repeat(auto-fill,minmax(200px,1fr))] gap-2">
        <Option selected={!value} onClick={() => onPick(undefined)} title="Don't sign in" detail="Rows start where the app is" />
        {tests.map((t) => (
          <Option key={t.path} selected={value === t.path} onClick={() => onPick(t.path)} title={testName(t.path).split("/").pop() ?? t.path} detail={testName(t.path)} />
        ))}
      </div>
    </div>
  );
}

function Step({
  icon: Icon,
  title,
  value,
  on,
  open,
  onClick,
}: {
  icon: React.ComponentType<{ size?: number; className?: string }>;
  title: string;
  value: string;
  on: boolean;
  open?: boolean;
  onClick?: () => void;
}) {
  const body = (
    <>
      <span
        className={clsx(
          "flex h-7 w-7 shrink-0 items-center justify-center rounded-full",
          on ? "bg-accent text-accent-fg" : "bg-surface-2 text-muted ring-1 ring-line",
        )}
      >
        <Icon size={14} />
      </span>
      <span className="min-w-0">
        <span className="block text-[11px] text-muted">{title}</span>
        <span className={clsx("block truncate text-[12px] font-semibold", on ? "text-txt" : "text-muted")}>{value}</span>
      </span>
    </>
  );
  if (!onClick) return <div className="flex min-w-0 flex-1 items-center gap-2.5 px-2.5 py-2">{body}</div>;
  return (
    <button
      type="button"
      onClick={onClick}
      aria-expanded={open}
      className={clsx(
        "focus-ring flex min-w-0 flex-1 items-center gap-2.5 rounded-[8px] px-2.5 py-2 text-left",
        open ? "bg-surface-2 ring-1 ring-accent/50" : "hover:bg-surface-2",
      )}
    >
      {body}
    </button>
  );
}

function Link() {
  return <span className="h-px w-4 shrink-0 bg-line" aria-hidden="true" />;
}

export function RunRecipe({
  value,
  onChange,
  tests,
  serial,
  appHint,
  rowsLabel,
}: {
  value: LabRunOptions;
  onChange: (next: LabRunOptions) => void;
  tests: LabTest[];
  serial: string | null;
  appHint?: string | null;
  rowsLabel: string;
}) {
  const [open, setOpen] = useState<StepKey | null>(null);
  const local = useLocalApksQuery(true).data ?? [];
  const remote = useRemoteBuilds();
  const set = (patch: Partial<LabRunOptions>) => onChange({ ...value, ...patch });
  const toggle = (key: StepKey) => setOpen((current) => (current === key ? null : key));
  const build = remote.find((b) => b.url === value.apk);
  const version = !value.apk
    ? "Keep installed app"
    : build
      ? buildLabel(build)
      : (local.find((f) => f.path === value.apk)?.name ?? fileName(value.apk));

  return (
    <div>
      <div className="flex items-center px-1.5 py-1.5" role="group" aria-label="What a run does">
        <Step icon={Smartphone} title="Device" value={value.avd ? value.avd.replace(/_/g, " ") : (serial ?? "Pick a device")} on open={open === "device"} onClick={() => toggle("device")} />
        <Link />
        <Step icon={Package} title="App version" value={version} on={Boolean(value.apk)} open={open === "version"} onClick={() => toggle("version")} />
        <Link />
        <Step icon={Eraser} title="Clean start" value={value.clear_data ? "Clear data" : "Off"} on={Boolean(value.clear_data)} open={open === "clean"} onClick={() => toggle("clean")} />
        <Link />
        <Step
          icon={LogIn}
          title="Starts signed in"
          value={value.setup ? (testName(value.setup).split("/").pop() ?? value.setup) : "Off"}
          on={Boolean(value.setup)}
          open={open === "signin"}
          onClick={() => toggle("signin")}
        />
        <Link />
        <Step icon={ListChecks} title="Then run" value={rowsLabel} on />
      </div>
      {open && (
        <div className="anim-pop-in border-t border-line px-3.5 py-3.5">
          {open === "device" && <DevicePicker value={value.avd} serial={serial} onPick={(avd) => set({ avd })} />}
          {open === "version" && <VersionPicker value={value.apk} onPick={(apk) => set({ apk })} />}
          {open === "clean" && <CleanPicker value={value} serial={serial} appHint={appHint} onChange={set} />}
          {open === "signin" && <SignInPicker value={value.setup} tests={tests} onPick={(setup) => set({ setup })} />}
        </div>
      )}
    </div>
  );
}

