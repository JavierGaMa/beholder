import type { TreeNode, TreeRow, UiNode } from "./types";

export function withIds(nodes: UiNode[], prefix = ""): TreeNode[] {
  return nodes.map((node, index) => {
    const id = prefix ? `${prefix}.${index}` : String(index);
    return { ...node, id, children: withIds(node.children, id) };
  });
}

export function shortClass(name: string): string {
  const at = name.lastIndexOf(".");
  return at === -1 ? name : name.slice(at + 1);
}

export function shortId(resourceId: string): string {
  const at = resourceId.indexOf(":id/");
  return at === -1 ? resourceId : resourceId.slice(at + 4);
}

export function matches(node: TreeNode, query: string): boolean {
  const needle = query.trim().toLowerCase();
  if (!needle) return true;
  return [node.class, node.resourceId, node.text, node.contentDesc, node.package].some((field) =>
    field.toLowerCase().includes(needle),
  );
}

export function filterTree(nodes: TreeNode[], query: string): TreeNode[] {
  if (!query.trim()) return nodes;
  const out: TreeNode[] = [];
  for (const node of nodes) {
    const children = filterTree(node.children, query);
    if (children.length > 0 || matches(node, query)) out.push({ ...node, children });
  }
  return out;
}

export function defaultExpanded(nodes: TreeNode[], depth = 2): Set<string> {
  const open = new Set<string>();
  const walk = (list: TreeNode[], level: number) => {
    for (const node of list) {
      if (node.children.length === 0 || level >= depth) continue;
      open.add(node.id);
      walk(node.children, level + 1);
    }
  };
  walk(nodes, 0);
  return open;
}

export function visibleRows(nodes: TreeNode[], expanded: Set<string>, openAll: boolean): TreeRow[] {
  const rows: TreeRow[] = [];
  const walk = (list: TreeNode[], depth: number) => {
    for (const node of list) {
      rows.push({ node, depth });
      if (node.children.length > 0 && (openAll || expanded.has(node.id))) walk(node.children, depth + 1);
    }
  };
  walk(nodes, 0);
  return rows;
}

export function findNode(nodes: TreeNode[], id: string | null): TreeNode | null {
  if (!id) return null;
  for (const node of nodes) {
    if (node.id === id) return node;
    const found = findNode(node.children, id);
    if (found) return found;
  }
  return null;
}

export function countNodes(nodes: TreeNode[]): number {
  return nodes.reduce((sum, node) => sum + 1 + countNodes(node.children), 0);
}

export function rowLabel(node: TreeNode): string {
  return node.text || node.contentDesc || shortId(node.resourceId);
}

export function formatBounds(bounds: [number, number, number, number]): string {
  const [left, top, right, bottom] = bounds;
  return `[${left},${top}][${right},${bottom}] ${right - left}x${bottom - top}`;
}
