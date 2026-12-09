import { useMemo } from "react";
import clsx from "clsx";
import { useScreenshot } from "../../queries/screenmap";
import { layoutScreenMap, NODE_HEIGHT, NODE_WIDTH, SHOT_HEIGHT } from "./layout";
import type { PlacedEdge } from "./layout";
import { isNewThisSession, matchesFilter, plural, tappedElements } from "./summary";
import type { MapFilter, Screen, ScreenMap } from "./types";

const NEUTRAL = "color-mix(in srgb, var(--muted) 55%, var(--line))";
const GLOW = "drop-shadow(0 0 3px var(--accent))";

function visitsLabel(screen: Screen): string {
  return screen.visits === 0 ? "not visited" : plural(screen.visits, "visit");
}

function metaLine(screen: Screen): string {
  if (screen.visits === 0) return "declared in source";
  return `${plural(screen.visits, "visit")} · ${tappedElements(screen)} tapped`;
}

function ScreenNode({
  app,
  screen,
  x,
  y,
  selected,
  dimmed,
  isNew,
  onSelect,
}: {
  app: string;
  screen: Screen;
  x: number;
  y: number;
  selected: boolean;
  dimmed: boolean;
  isNew: boolean;
  onSelect: (name: string) => void;
}) {
  const shot = useScreenshot(app, screen.name, screen.lastSeen).data;
  return (
    <button
      type="button"
      aria-label={`${screen.name}, ${visitsLabel(screen)}`}
      aria-pressed={selected}
      title={screen.name}
      onClick={() => onSelect(screen.name)}
      className={clsx(
        "press focus-ring absolute flex flex-col overflow-hidden rounded-[8px] border text-left transition-opacity",
        screen.visits === 0 ? "border-dashed border-muted/60 bg-transparent text-muted" : "border-line bg-surface-2 text-txt",
        selected && "ring-2 ring-accent",
      )}
      style={{ left: x, top: y, width: NODE_WIDTH, height: NODE_HEIGHT, opacity: dimmed ? 0.28 : 1 }}
    >
      <span className="relative block w-full shrink-0 border-b border-line bg-surface" style={{ height: SHOT_HEIGHT }}>
        {shot != null && <img src={shot} alt="" className="h-full w-full object-cover object-top" />}
        {isNew && (
          <span className="absolute right-1.5 top-1.5 rounded-full bg-accent px-1.5 py-0.5 text-[10px] font-semibold leading-none text-accent-fg">
            New
          </span>
        )}
      </span>
      <span className="flex w-full flex-1 flex-col justify-center px-2.5">
        <span className="w-full truncate text-[12px] font-medium">{screen.name}</span>
        <span className="w-full truncate text-[11px] text-muted">{metaLine(screen)}</span>
      </span>
    </button>
  );
}

function Chevron({ x, y, angle, color, glow }: { x: number; y: number; angle: number; color: string; glow: boolean }) {
  return (
    <path
      d="M -6 -4.5 L 0 0 L -6 4.5"
      fill="none"
      strokeWidth={2}
      strokeLinecap="round"
      strokeLinejoin="round"
      transform={`translate(${x} ${y}) rotate(${angle})`}
      style={{ stroke: color, filter: glow ? GLOW : undefined }}
    />
  );
}

function EdgeLines({ edge, touches, dimmed }: { edge: PlacedEdge; touches: boolean; dimmed: boolean }) {
  const twoWay = edge.back !== null;
  const color = touches ? "var(--accent)" : NEUTRAL;
  return (
    <g data-edge={`${edge.transition.from}>${edge.transition.to}`} style={{ opacity: dimmed ? 0.28 : 1 }}>
      <path
        d={edge.d}
        fill="none"
        strokeWidth={2}
        strokeLinecap="round"
        style={{ stroke: edge.seen ? color : NEUTRAL, opacity: touches ? 1 : edge.seen ? 0.55 : 0.7 }}
        strokeDasharray={edge.seen ? undefined : "2 7"}
      />
      {edge.seen && !twoWay && (
        <path
          d={edge.d}
          fill="none"
          strokeWidth={2.5}
          strokeLinecap="round"
          strokeDasharray="2 12"
          className="screen-flow"
          style={{ stroke: touches ? "var(--accent)" : "var(--muted)", filter: touches ? GLOW : undefined }}
        />
      )}
      {!twoWay && <circle cx={edge.start.x} cy={edge.start.y} r={3.5} style={{ fill: color }} />}
      <Chevron x={edge.end.x} y={edge.end.y} angle={edge.endAngle} color={color} glow={touches && edge.seen} />
      {twoWay && (
        <Chevron x={edge.start.x} y={edge.start.y} angle={edge.startAngle + 180} color={color} glow={touches && edge.seen} />
      )}
    </g>
  );
}

function Pill({ text, x, y, active, dimmed, title }: { text: string; x: number; y: number; active: boolean; dimmed: boolean; title: string }) {
  return (
    <span
      title={title}
      className={clsx(
        "pointer-events-none absolute z-10 max-w-[132px] -translate-x-1/2 -translate-y-1/2 truncate rounded-[10px] px-2 py-[2px] font-mono text-[10px] leading-[14px]",
        active
          ? "bg-accent font-semibold text-accent-fg shadow-[0_0_0_1px_var(--accent),0_1px_3px_rgb(0_0_0/0.28)]"
          : "bg-surface-2 text-muted shadow-[inset_0_0_0_1px_var(--line),0_1px_3px_rgb(0_0_0/0.28)]",
      )}
      style={{ left: x, top: y, opacity: dimmed ? 0.28 : 1 }}
    >
      {text}
    </span>
  );
}

export function ScreenGraph({
  map,
  selected,
  filter,
  sessionStartedAt,
  onSelect,
}: {
  map: ScreenMap;
  selected: string | null;
  filter: MapFilter;
  sessionStartedAt: number | null;
  onSelect: (name: string) => void;
}) {
  const layout = useMemo(() => layoutScreenMap(map), [map]);
  const byName = useMemo(() => new Map(map.screens.map((s) => [s.name, s])), [map]);
  const matches = (name: string) => {
    const screen = byName.get(name);
    return screen != null && matchesFilter(screen, filter, sessionStartedAt);
  };
  return (
    <div role="region" aria-label="Screen graph" tabIndex={0} className="focus-ring min-h-0 min-w-0 flex-1 overflow-auto">
      <div className="relative" style={{ width: layout.width, height: layout.height }}>
        <svg width={layout.width} height={layout.height} className="absolute inset-0" aria-hidden="true">
          {layout.edges.map((edge) => {
            const ends = [edge.transition.from, edge.transition.to];
            return (
              <EdgeLines
                key={JSON.stringify(ends)}
                edge={edge}
                touches={selected != null && ends.includes(selected)}
                dimmed={filter !== "all" && !ends.some(matches)}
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
            dimmed={!matches(screen.name)}
            isNew={isNewThisSession(screen, sessionStartedAt)}
            onSelect={onSelect}
          />
        ))}
        {layout.edges.map((edge) => {
          const ends = [edge.transition.from, edge.transition.to];
          const touches = selected != null && ends.includes(selected);
          const dimmed = filter !== "all" && !ends.some(matches);
          return (
            <div key={JSON.stringify(ends)}>
              <Pill text={edge.label} title={edge.label} x={edge.anchor.x} y={edge.anchor.y} active={touches} dimmed={dimmed} />
              {edge.backLabel != null && (
                <Pill
                  text={edge.backLabel}
                  title={edge.backLabel}
                  x={edge.anchor.x}
                  y={edge.anchor.y + 20}
                  active={touches}
                  dimmed={dimmed}
                />
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}
