import { describe, expect, it } from "vitest";
import type { Screen, ScreenMap, Transition } from "./types";
import { layoutScreenMap, NODE_HEIGHT, NODE_WIDTH } from "./layout";

function screen(name: string, visits = 1): Screen {
  return { name, navigator: null, visits, calls: [] };
}

function link(from: string, to: string, count = 1): Transition {
  return { from, to, count, declared: count === 0 };
}

function map(screens: Screen[], transitions: Transition[]): ScreenMap {
  return { version: 1, app: "com.test", generatedAt: 1, screens, transitions };
}

function overlapping(nodes: { x: number; y: number }[]): boolean {
  return nodes.some((a, i) =>
    nodes.slice(i + 1).some((b) => Math.abs(a.x - b.x) < NODE_WIDTH && Math.abs(a.y - b.y) < NODE_HEIGHT),
  );
}

describe("layoutScreenMap", () => {
  it("places each screen once, to the right of the screen that leads to it", () => {
    const layout = layoutScreenMap(
      map([screen("B"), screen("A"), screen("C")], [link("A", "B"), link("B", "C")]),
    );
    const x = Object.fromEntries(layout.nodes.map((n) => [n.screen.name, n.x]));
    expect(layout.nodes).toHaveLength(3);
    expect(x.A).toBeLessThan(x.B);
    expect(x.B).toBeLessThan(x.C);
    expect(layout.edges).toHaveLength(2);
  });

  it("handles cycles and screens without transitions without overlaps", () => {
    const layout = layoutScreenMap(
      map(
        [screen("A"), screen("B"), screen("C", 0), screen("D", 0), screen("E", 0)],
        [link("A", "B"), link("B", "A"), link("A", "C", 0)],
      ),
    );
    expect(layout.nodes).toHaveLength(5);
    expect(overlapping(layout.nodes)).toBe(false);
    expect(layout.edges).toHaveLength(2);
    for (const node of layout.nodes) {
      expect(node.x + NODE_WIDTH).toBeLessThanOrEqual(layout.width);
      expect(node.y + NODE_HEIGHT).toBeLessThanOrEqual(layout.height);
    }
  });

  it("skips transitions that point at unknown screens", () => {
    expect(layoutScreenMap(map([screen("A")], [link("A", "GONE")])).edges).toEqual([]);
  });

  it("draws a screen pair visited both ways as one two-way edge", () => {
    const layout = layoutScreenMap({
      version: 1,
      app: "a",
      generatedAt: 1,
      screens: [
        { name: "Home", navigator: null, visits: 2, calls: [] },
        { name: "MY_ROUTE", navigator: null, visits: 2, calls: [] },
      ],
      transitions: [
        { from: "Home", to: "MY_ROUTE", count: 1, declared: false },
        { from: "MY_ROUTE", to: "Home", count: 2, declared: false },
      ],
    });
    expect(layout.nodes.map((n) => n.screen.name)).toEqual(["Home", "MY_ROUTE"]);
    expect(layout.edges).toHaveLength(1);
    expect(layout.edges[0].transition.from).toBe("Home");
    expect(layout.edges[0].back?.from).toBe("MY_ROUTE");
  });
});
