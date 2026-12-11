import { useEffect, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { ChevronLeft, Save, Trash2, Waypoints } from "lucide-react";
import { Button } from "../../components/ui/Button";
import { ErrorBox } from "../../components/ui/ErrorBox";
import { Modal } from "../../components/ui/Modal";
import { EmptyState } from "../../components/ui/primitives";
import { SegmentedControl } from "../../components/ui/SegmentedControl";
import { toast } from "../../components/ui/toast";
import { invoke, pickScreenMapDestination } from "../../lib/tauri";
import { qError } from "../../lib/query";
import { screenmapAppsQueryKey, screenmapQueryKey, useScreenMap } from "../../queries/screenmap";
import { AppsDashboard, LiveDot } from "./AppsDashboard";
import { ScreenDetails } from "./ScreenDetails";
import { ScreenGraph } from "./ScreenGraph";
import { saveScreenMap } from "./save";
import { appLabel, countsLabel, mapCounts } from "./summary";
import type { MapFilter } from "./types";

const FILTERS = [
  { value: "all", label: "All" },
  { value: "unvisited", label: "Not visited" },
  { value: "new", label: "New this session" },
] as const satisfies readonly { value: MapFilter; label: string }[];

function ResetDialog({
  app,
  busy,
  onCancel,
  onConfirm,
}: {
  app: string;
  busy: boolean;
  onCancel: () => void;
  onConfirm: () => void;
}) {
  return (
    <Modal open onClose={onCancel} width={400} ariaLabel="Reset map">
      <div className="flex flex-col gap-3 p-4">
        <h2 className="text-[13px] font-semibold text-txt">Reset the map of {appLabel(app)}?</h2>
        <p className="text-[12px] text-muted">
          This deletes the stored map and the screenshots of this app. The next capture starts a new map. It cannot be undone.
        </p>
        <div className="flex justify-end gap-2">
          <Button variant="ghost" onClick={onCancel}>
            Cancel
          </Button>
          <Button variant="primary" icon={Trash2} disabled={busy} onClick={onConfirm}>
            Reset map
          </Button>
        </div>
      </div>
    </Modal>
  );
}

export function AppMap({ app, onBack }: { app: string; onBack: () => void }) {
  const query = useScreenMap(app);
  const client = useQueryClient();
  const [selected, setSelected] = useState<string | null>(null);
  const [filter, setFilter] = useState<MapFilter>("all");
  const [saving, setSaving] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [resetting, setResetting] = useState(false);
  const status = query.data;
  const map = status?.map;
  const screens = map?.screens ?? [];
  const current = screens.find((s) => s.name === selected);
  const live = status?.live ?? false;
  const sessionStartedAt = live ? (status?.sessionStartedAt ?? null) : null;

  useEffect(() => {
    if (selected == null || confirming) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setSelected(null);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [selected, confirming]);

  async function onSave() {
    setSaving(true);
    await saveScreenMap(app, {
      pick: pickScreenMapDestination,
      write: (path, target) => invoke<string>("screenmap_save", { path, app: target }),
      notify: toast,
    });
    setSaving(false);
  }

  async function onReset() {
    setResetting(true);
    try {
      await invoke<void>("screenmap_reset", { app });
      toast(`Reset the map of ${appLabel(app)}`);
      setConfirming(false);
      await client.invalidateQueries({ queryKey: screenmapAppsQueryKey });
      client.removeQueries({ queryKey: screenmapQueryKey(app) });
      onBack();
    } catch (e) {
      toast(`Could not reset the map: ${qError(e) ?? String(e)}`, "danger");
      setConfirming(false);
    } finally {
      setResetting(false);
    }
  }

  return (
    <div className="panel flex h-full min-h-0 flex-col overflow-hidden">
      <div className="flex h-12 shrink-0 items-center gap-3 border-b border-line pl-2 pr-2">
        <Button variant="ghost" size="sm" icon={ChevronLeft} aria-label="Back to apps" onClick={onBack}>
          Apps
        </Button>
        <h1 className="text-[13px] font-semibold text-txt">Screen map</h1>
        <span
          className="min-w-0 max-w-[240px] truncate rounded-full bg-surface-2 px-2 py-0.5 font-mono text-[11px] text-txt shadow-[inset_0_0_0_1px_var(--line)]"
          title={appLabel(app)}
        >
          {appLabel(app)}
        </span>
        {map != null && <span className="min-w-0 truncate text-[12px] text-muted">{countsLabel(mapCounts(map))}</span>}
        {live && (
          <span className="flex shrink-0 items-center gap-1.5 text-[11px] font-medium text-accent">
            <LiveDot />
            Recording taps
          </span>
        )}
        <div className="ml-auto flex shrink-0 items-center gap-2">
          <SegmentedControl ariaLabel="Filter screens" options={FILTERS} value={filter} onChange={setFilter} />
          <Button variant="ghost" icon={Trash2} onClick={() => setConfirming(true)}>
            Reset map
          </Button>
          <Button
            variant="primary"
            icon={Save}
            disabled={saving || screens.length === 0}
            title="Saving over an existing map merges both"
            onClick={() => void onSave()}
          >
            Export for agent
          </Button>
        </div>
      </div>
      {query.error != null && <ErrorBox message={qError(query.error) ?? ""} className="m-2" />}
      {status?.projectError != null && <ErrorBox message={status.projectError} className="m-2" />}
      {status?.tapError != null && <ErrorBox message={status.tapError} className="m-2" />}
      {status?.signalWarning != null && <ErrorBox message={status.signalWarning} className="m-2" />}
      {map == null || screens.length === 0 ? (
        <EmptyState
          icon={<Waypoints size={18} />}
          title="No screens yet"
          hint="Start capture and move through the app. Screen views are read as set in [screenmap] in config.toml."
        />
      ) : (
        <div className="flex min-h-0 flex-1">
          <ScreenGraph map={map} selected={selected} filter={filter} sessionStartedAt={sessionStartedAt} onSelect={setSelected} />
          {current != null && (
            <aside aria-label="Screen details" className="flex w-[320px] shrink-0 flex-col border-l border-line">
              <ScreenDetails map={map} screen={current} steps={status?.steps[current.name]} live={live} onClose={() => setSelected(null)} />
            </aside>
          )}
        </div>
      )}
      {confirming && (
        <ResetDialog app={app} busy={resetting} onCancel={() => setConfirming(false)} onConfirm={() => void onReset()} />
      )}
    </div>
  );
}

export function ScreenMapView() {
  const [app, setApp] = useState<string | null>(null);
  if (app == null) return <AppsDashboard onOpen={setApp} />;
  return <AppMap app={app} onBack={() => setApp(null)} />;
}
