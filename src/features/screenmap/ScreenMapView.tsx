import { useMemo, useState } from "react";
import clsx from "clsx";
import { Save, Waypoints } from "lucide-react";
import { Button } from "../../components/ui/Button";
import { ErrorBox } from "../../components/ui/ErrorBox";
import { EmptyState } from "../../components/ui/primitives";
import { toast } from "../../components/ui/toast";
import { invoke, pickScreenMapDestination } from "../../lib/tauri";
import { qError } from "../../lib/query";
import { useScreenMap, useScreenshot } from "../../queries/screenmap";
import { layoutScreenMap, NODE_HEIGHT, NODE_WIDTH, SHOT_HEIGHT } from "./layout";
import { saveScreenMap } from "./save";
import type { Screen, ScreenMap } from "./types";

function plural(count: number, word: string): string {
  return `${count} ${word}${count === 1 ? "" : "s"}`;
}

function visitsLabel(screen: Screen): string {
  return screen.visits === 0 ? "not visited" : plural(screen.visits, "visit");
}

export function ScreenDetails({ screen }: { screen: Screen }) {
  return (
    <div className="flex min-h-0 flex-col">
      <div className="border-b border-line px-3 py-2">
        <h2 className="break-all text-[13px] font-semibold text-txt">{screen.name}</h2>
        <p className="text-[11px] text-muted">
          {[screen.navigator, visitsLabel(screen)].filter(Boolean).join(" · ")}
        </p>
      </div>
      {screen.calls.length === 0 ? (
        <p className="px-3 py-3 text-[12px] text-muted">No calls captured on this screen</p>
      ) : (
        <ul className="min-h-0 overflow-auto" aria-label="Calls">
          {screen.calls.map((call) => (
            <li key={`${call.method} ${call.path}`} className="border-b border-line px-3 py-2 text-[12px]">
              <div className="flex gap-2 font-mono">
                <span className="w-12 shrink-0 text-muted">{call.method}</span>
                <span className="min-w-0 break-all text-txt">{call.path}</span>
              </div>
              <div className="flex justify-between pl-14 text-[11px] text-muted">
                <span className={clsx(call.statuses.some((s) => s >= 400) && "text-danger")}>
                  {call.statuses.length > 0 ? call.statuses.join(", ") : "no response"}
                </span>
                <span className="tabular-nums">{plural(call.count, "call")}</span>
              </div>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function ScreenNode({
  app,
  screen,
  x,
  y,
  selected,
  onSelect,
}: {
  app: string;
  screen: Screen;
  x: number;
  y: number;
  selected: boolean;
  onSelect: (name: string) => void;
}) {
  const shot = useScreenshot(app, screen.name, screen.visits).data;
  return (
    <button
      type="button"
      aria-label={`${screen.name}, ${visitsLabel(screen)}`}
      aria-pressed={selected}
      title={screen.name}
      onClick={() => onSelect(screen.name)}
      className={clsx(
        "press focus-ring absolute flex flex-col overflow-hidden rounded-[8px] border text-left",
        screen.visits === 0 ? "border-dashed border-muted/60 bg-transparent text-muted" : "border-line bg-surface-2 text-txt",
        selected && "ring-2 ring-accent",
      )}
      style={{ left: x, top: y, width: NODE_WIDTH, height: NODE_HEIGHT }}
    >
      <span className="block w-full shrink-0 border-b border-line bg-surface" style={{ height: SHOT_HEIGHT }}>
        {shot != null && <img src={shot} alt="" className="h-full w-full object-cover object-top" />}
      </span>
      <span className="flex w-full flex-1 flex-col justify-center px-2.5">
        <span className="w-full truncate text-[12px] font-medium">{screen.name}</span>
        <span className="w-full truncate text-[11px] text-muted">
          {screen.visits === 0 ? "not visited" : `${plural(screen.visits, "visit")} · ${plural(screen.calls.length, "endpoint")}`}
        </span>
      </span>
    </button>
  );
}

function ScreenGraph({
  map,
  selected,
  onSelect,
}: {
  map: ScreenMap;
  selected: string | null;
  onSelect: (name: string) => void;
}) {
  const layout = useMemo(() => layoutScreenMap(map), [map]);
  return (
    <div role="region" aria-label="Screen graph" tabIndex={0} className="focus-ring min-h-0 min-w-0 flex-1 overflow-auto">
      <div className="relative" style={{ width: layout.width, height: layout.height }}>
        <svg width={layout.width} height={layout.height} className="absolute inset-0" aria-hidden="true">
          <defs>
            <marker id="screen-arrow" viewBox="0 0 8 8" refX="8" refY="4" markerUnits="userSpaceOnUse" markerWidth="8" markerHeight="8" orient="auto">
              <path d="M 0 0 L 8 4 L 0 8 z" fill="var(--muted)" />
            </marker>
            <marker id="screen-arrow-start" viewBox="0 0 8 8" refX="0" refY="4" markerUnits="userSpaceOnUse" markerWidth="8" markerHeight="8" orient="auto">
              <path d="M 8 0 L 0 4 L 8 8 z" fill="var(--muted)" />
            </marker>
          </defs>
          {layout.edges.map(({ transition, back, d }) => {
            const ends = [transition.from, transition.to];
            const touches = selected != null && ends.includes(selected);
            const seen = transition.count > 0 || (back?.count ?? 0) > 0;
            return (
              <path
                key={JSON.stringify(ends)}
                d={d}
                fill="none"
                stroke={touches ? "var(--accent)" : "var(--muted)"}
                strokeWidth={touches ? 2 : 1}
                strokeOpacity={touches ? 1 : 0.5}
                strokeDasharray={seen ? undefined : "4 4"}
                markerEnd="url(#screen-arrow)"
                markerStart={back ? "url(#screen-arrow-start)" : undefined}
              />
            );
          })}
        </svg>
        {layout.nodes.map(({ screen, x, y }) => (
          <ScreenNode
            key={screen.name}
            app={map.app}
            screen={screen}
            x={x}
            y={y}
            selected={selected === screen.name}
            onSelect={onSelect}
          />
        ))}
      </div>
    </div>
  );
}

export function ScreenMapView() {
  const query = useScreenMap();
  const [selected, setSelected] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const map = query.data?.map;
  const projectError = query.data?.projectError;
  const screens = map?.screens ?? [];
  const current = screens.find((s) => s.name === selected);
  const unvisited = screens.filter((s) => s.visits === 0).length;

  async function onSave() {
    setSaving(true);
    await saveScreenMap(map?.app ?? "", {
      pick: pickScreenMapDestination,
      write: (path) => invoke<string>("screenmap_save", { path }),
      notify: toast,
    });
    setSaving(false);
  }

  return (
    <div className="panel flex h-full min-h-0 flex-col overflow-hidden">
      <div className="flex h-12 shrink-0 items-center gap-3 border-b border-line pl-4 pr-2">
        <h1 className="text-[13px] font-semibold text-txt">Screen map</h1>
        <span className="text-[12px] text-muted">{plural(screens.length, "screen")}</span>
        <span className="text-[12px] text-muted">{unvisited} not visited</span>
        <Button
          variant="primary"
          icon={Save}
          className="ml-auto"
          disabled={saving || screens.length === 0}
          title="Saving over an existing map merges both"
          onClick={() => void onSave()}
        >
          Save map
        </Button>
      </div>
      {query.error != null && <ErrorBox message={qError(query.error) ?? ""} className="m-2" />}
      {projectError != null && <ErrorBox message={projectError} className="m-2" />}
      {map == null || screens.length === 0 ? (
        <EmptyState
          icon={<Waypoints size={18} />}
          title="No screens yet"
          hint="Start capture and move through the app. Screen views are read as set in [screenmap] in config.toml."
        />
      ) : (
        <div className="flex min-h-0 flex-1">
          <ScreenGraph map={map} selected={selected} onSelect={setSelected} />
          <aside aria-label="Screen details" className="flex w-[300px] shrink-0 flex-col border-l border-line">
            {current ? (
              <ScreenDetails screen={current} />
            ) : (
              <p className="px-3 py-3 text-[12px] text-muted">Select a screen to see its calls</p>
            )}
          </aside>
        </div>
      )}
    </div>
  );
}
