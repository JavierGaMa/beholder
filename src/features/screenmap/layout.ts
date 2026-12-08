import type { Screen, ScreenMap, Transition } from "./types";

export const NODE_WIDTH = 144;
export const SHOT_HEIGHT = 288;
export const NODE_HEIGHT = SHOT_HEIGHT + 44;
const COLUMN_GAP = 72;
const ROW_GAP = 16;
const PADDING = 16;
const LOOP = 36;
const GRID_COLUMNS = 4;

export interface PlacedScreen {
  screen: Screen;
  x: number;
  y: number;
}

export interface PlacedEdge {
  transition: Transition;
  back: Transition | null;
  d: string;
}

export interface ScreenLayout {
  nodes: PlacedScreen[];
  edges: PlacedEdge[];
  width: number;
  height: number;
}

function column(index: number): number {
  return PADDING + index * (NODE_WIDTH + COLUMN_GAP);
}

function row(index: number): number {
  return PADDING + index * (NODE_HEIGHT + ROW_GAP);
}

function rankColumns(screens: Screen[], transitions: Transition[]): Screen[][] {
  const byName = new Map(screens.map((s) => [s.name, s]));
  const next = new Map<string, string[]>();
  const incoming = new Set<string>();
  for (const { from, to } of transitions) {
    next.set(from, [...(next.get(from) ?? []), to]);
    incoming.add(to);
  }
  const roots = [...screens].sort(
    (a, b) =>
      Number(incoming.has(a.name)) - Number(incoming.has(b.name)) ||
      b.visits - a.visits ||
      a.name.localeCompare(b.name),
  );
  const placed = new Set<string>();
  const columns: Screen[][] = [];
  for (const root of roots) {
    if (placed.has(root.name) || (!next.has(root.name) && !incoming.has(root.name))) continue;
    placed.add(root.name);
    const queue = [{ screen: root, rank: 0 }];
    for (const { screen, rank } of queue) {
      (columns[rank] ??= []).push(screen);
      for (const name of next.get(screen.name) ?? []) {
        const target = byName.get(name);
        if (!target || placed.has(name)) continue;
        placed.add(name);
        queue.push({ screen: target, rank: rank + 1 });
      }
    }
  }
  return columns;
}

function edgePath(from: PlacedScreen, to: PlacedScreen): string {
  if (to.x > from.x) {
    const x1 = from.x + NODE_WIDTH;
    const y1 = from.y + NODE_HEIGHT / 2;
    const y2 = to.y + NODE_HEIGHT / 2;
    const bend = COLUMN_GAP / 2;
    return `M ${x1} ${y1} C ${x1 + bend} ${y1}, ${to.x - bend} ${y2}, ${to.x} ${y2}`;
  }
  const x1 = from.x + NODE_WIDTH / 2;
  const x2 = to.x + NODE_WIDTH / 2 + COLUMN_GAP / 4;
  const y1 = from.y + NODE_HEIGHT;
  const y2 = to.y + NODE_HEIGHT;
  const low = Math.max(y1, y2) + LOOP;
  return `M ${x1} ${y1} C ${x1} ${low}, ${x2} ${low}, ${x2} ${y2}`;
}

function pairEdges(links: Transition[]): { transition: Transition; back: Transition | null }[] {
  const pairs = new Map<string, { transition: Transition; back: Transition | null }>();
  for (const link of links) {
    const reverse = pairs.get(JSON.stringify([link.to, link.from]));
    if (reverse && link.from !== link.to) reverse.back = link;
    else pairs.set(JSON.stringify([link.from, link.to]), { transition: link, back: null });
  }
  return [...pairs.values()];
}

export function layoutScreenMap(map: ScreenMap): ScreenLayout {
  const known = new Set(map.screens.map((s) => s.name));
  const links = map.transitions.filter((t) => known.has(t.from) && known.has(t.to));
  const columns = rankColumns(map.screens, links);
  const nodes: PlacedScreen[] = columns.flatMap((screens, x) =>
    screens.map((screen, y) => ({ screen, x: column(x), y: row(y) })),
  );
  const placed = new Set(nodes.map((n) => n.screen.name));
  const top = Math.max(0, ...columns.map((c) => c.length));
  const gridColumns = Math.max(GRID_COLUMNS, columns.length);
  map.screens
    .filter((s) => !placed.has(s.name))
    .forEach((screen, i) => {
      nodes.push({ screen, x: column(i % gridColumns), y: row(top + Math.floor(i / gridColumns)) });
    });
  const at = new Map(nodes.map((n) => [n.screen.name, n]));
  return {
    nodes,
    edges: pairEdges(links).map(({ transition, back }) => {
      const [from, to] = [at.get(transition.from)!, at.get(transition.to)!];
      const flip = back !== null && to.x < from.x;
      return {
        transition: flip ? back : transition,
        back: flip ? transition : back,
        d: flip ? edgePath(to, from) : edgePath(from, to),
      };
    }),
    width: Math.max(0, ...nodes.map((n) => n.x + NODE_WIDTH)) + PADDING,
    height: Math.max(0, ...nodes.map((n) => n.y + NODE_HEIGHT)) + PADDING + LOOP,
  };
}
