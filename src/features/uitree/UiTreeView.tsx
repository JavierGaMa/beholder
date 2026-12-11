import { useEffect, useMemo, useRef, useState } from "react";
import clsx from "clsx";
import { ChevronDown, ChevronRight, Copy, RefreshCw, Search, TextCursorInput } from "lucide-react";
import { Button } from "../../components/ui/Button";
import { ErrorBox } from "../../components/ui/ErrorBox";
import { Input } from "../../components/ui/Input";
import { EmptyState } from "../../components/ui/primitives";
import { toast } from "../../components/ui/toast";
import { qError } from "../../lib/query";
import { useUiTree } from "../../queries/uitree";
import { useTraffic } from "../../store/traffic";
import {
  ancestorIds,
  countNodes,
  defaultExpanded,
  filterTree,
  findNode,
  formatBounds,
  nodeAt,
  rowLabel,
  shortClass,
  shortId,
  visibleRows,
  withIds,
} from "./tree";
import type { TreeNode, UiScreen } from "./types";

const INDENT = 14;

function copyText(value: string, message: string) {
  navigator.clipboard.writeText(value).then(
    () => toast(message),
    () => toast("Could not copy to the clipboard", "danger"),
  );
}

function Flags({ node }: { node: TreeNode }) {
  const flags = [
    node.clickable && "clickable",
    node.scrollable && "scrollable",
    node.focused && "focused",
    node.checked && "checked",
    !node.enabled && "disabled",
  ].filter(Boolean) as string[];
  return (
    <span className="flex shrink-0 gap-1">
      {flags.map((flag) => (
        <span
          key={flag}
          className={clsx(
            "rounded-[5px] bg-surface-2 px-1.5 py-0.5 text-[10px] ring-1 ring-line",
            flag === "disabled" ? "text-danger" : "text-accent",
          )}
        >
          {flag}
        </span>
      ))}
    </span>
  );
}

function Row({
  node,
  depth,
  open,
  selected,
  onToggle,
  onSelect,
  onHover,
}: {
  node: TreeNode;
  depth: number;
  open: boolean;
  selected: boolean;
  onToggle: () => void;
  onSelect: () => void;
  onHover: (id: string | null) => void;
}) {
  const branch = node.children.length > 0;
  const label = rowLabel(node);
  return (
    <div
      data-node={node.id}
      onMouseEnter={() => onHover(node.id)}
      onMouseLeave={() => onHover(null)}
      className={clsx(
        "flex items-center gap-1 rounded-[6px] pr-2 text-[12px]",
        selected ? "bg-surface-2 ring-1 ring-line" : "hover:bg-surface-2/60",
      )}
      style={{ paddingLeft: depth * INDENT + 4 }}
    >
      <button
        type="button"
        onClick={onToggle}
        disabled={!branch}
        aria-label={open ? "Collapse" : "Expand"}
        className={clsx("flex h-6 w-4 shrink-0 items-center justify-center text-muted", !branch && "invisible")}
      >
        {open ? <ChevronDown size={12} /> : <ChevronRight size={12} />}
      </button>
      <button
        type="button"
        onClick={onSelect}
        aria-pressed={selected}
        className="flex min-w-0 flex-1 items-center gap-2 py-1 text-left"
      >
        <span className="shrink-0 font-semibold text-txt">{shortClass(node.class)}</span>
        {label && <span className="min-w-0 truncate font-mono text-[11px] text-muted">{label}</span>}
        <span className="flex-1" />
        <Flags node={node} />
      </button>
    </div>
  );
}

function Attribute({ name, value, onCopy }: { name: string; value: string; onCopy?: () => void }) {
  return (
    <div className="flex items-start gap-3 border-b border-line px-3.5 py-2 text-[12px] last:border-b-0">
      <span className="w-[96px] shrink-0 text-muted">{name}</span>
      <span className="min-w-0 flex-1 break-all font-mono text-txt">{value || <span className="text-muted">empty</span>}</span>
      {onCopy && value && (
        <Button variant="ghost" size="icon" aria-label={`Copy ${name}`} title={`Copy ${name}`} onClick={onCopy}>
          <Copy size={13} />
        </Button>
      )}
    </div>
  );
}

function Box({ node, screen, tone }: { node: TreeNode; screen: UiScreen; tone: "selected" | "hover" }) {
  const [left, top, right, bottom] = node.bounds;
  return (
    <div
      aria-hidden="true"
      className={clsx(
        "pointer-events-none absolute",
        tone === "selected"
          ? "bg-accent/20 shadow-[0_0_0_2px_var(--accent),0_0_0_9999px_rgba(0,0,0,0.35)]"
          : "shadow-[0_0_0_1px_var(--accent)]",
      )}
      style={{
        left: `${(left / screen.width) * 100}%`,
        top: `${(top / screen.height) * 100}%`,
        width: `${((right - left) / screen.width) * 100}%`,
        height: `${((bottom - top) / screen.height) * 100}%`,
      }}
    />
  );
}

function ScreenPreview({
  screen,
  roots,
  selected,
  hovered,
  onPick,
  onHover,
}: {
  screen: UiScreen;
  roots: TreeNode[];
  selected: TreeNode | null;
  hovered: TreeNode | null;
  onPick: (node: TreeNode) => void;
  onHover: (id: string | null) => void;
}) {
  const point = (e: React.MouseEvent<HTMLDivElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    return nodeAt(roots, ((e.clientX - rect.left) / rect.width) * screen.width, ((e.clientY - rect.top) / rect.height) * screen.height);
  };
  return (
    <div className="flex h-full min-h-0 flex-col items-center gap-2">
      <div
        className="relative max-h-full cursor-crosshair overflow-hidden rounded-[14px] ring-1 ring-line"
        style={{ aspectRatio: `${screen.width} / ${screen.height}`, height: "100%" }}
        onMouseMove={(e) => onHover(point(e)?.id ?? null)}
        onMouseLeave={() => onHover(null)}
        onClick={(e) => {
          const node = point(e);
          if (node) onPick(node);
        }}
      >
        <img src={screen.src} alt="The device screen when the tree was read" className="block h-full w-full select-none" draggable={false} />
        {hovered && hovered.id !== selected?.id && <Box node={hovered} screen={screen} tone="hover" />}
        {selected && <Box node={selected} screen={screen} tone="selected" />}
      </div>
      <p className="shrink-0 text-[11px] text-muted">
        {hovered ? `${shortClass(hovered.class)} ${rowLabel(hovered)}`.trim() : "Click the screen to find an element in the tree"}
      </p>
    </div>
  );
}

function Details({ node }: { node: TreeNode }) {
  const flag = (value: boolean) => String(value);
  return (
    <section className="rounded-[10px] bg-surface ring-1 ring-line">
      <header className="flex items-center gap-2 border-b border-line px-3.5 py-2.5 text-[13px] font-semibold">
        {shortClass(node.class)}
        <span className="flex-1" />
        <Button
          variant="subtle"
          size="sm"
          icon={TextCursorInput}
          disabled={!node.resourceId}
          onClick={() => copyText(node.resourceId, "Resource id copied to clipboard")}
        >
          Copy resource-id
        </Button>
      </header>
      <Attribute name="class" value={node.class} />
      <Attribute
        name="resource-id"
        value={node.resourceId}
        onCopy={() => copyText(node.resourceId, "Resource id copied to clipboard")}
      />
      <Attribute name="id (short)" value={shortId(node.resourceId)} />
      <Attribute name="text" value={node.text} onCopy={() => copyText(node.text, "Text copied to clipboard")} />
      <Attribute
        name="content-desc"
        value={node.contentDesc}
        onCopy={() => copyText(node.contentDesc, "Content description copied to clipboard")}
      />
      <Attribute name="package" value={node.package} />
      <Attribute name="bounds" value={formatBounds(node.bounds)} />
      <Attribute name="clickable" value={flag(node.clickable)} />
      <Attribute name="enabled" value={flag(node.enabled)} />
      <Attribute name="focused" value={flag(node.focused)} />
      <Attribute name="checked" value={flag(node.checked)} />
      <Attribute name="scrollable" value={flag(node.scrollable)} />
      <Attribute name="children" value={String(node.children.length)} />
    </section>
  );
}

export function UiTreeView() {
  const serial = useTraffic((s) => s.targetSerial);
  const query = useUiTree(serial);
  const [filter, setFilter] = useState("");
  const [expanded, setExpanded] = useState<Set<string>>(new Set());
  const [selected, setSelected] = useState<string | null>(null);
  const [hover, setHover] = useState<string | null>(null);
  const treeRef = useRef<HTMLDivElement>(null);

  const roots = useMemo(() => withIds(query.data?.roots ?? []), [query.data]);
  const screen = query.data?.screen ?? null;
  const filtering = filter.trim().length > 0;
  const shown = useMemo(() => filterTree(roots, filter), [roots, filter]);
  const rows = useMemo(() => visibleRows(shown, expanded, filtering), [shown, expanded, filtering]);
  const current = findNode(roots, selected);
  const hovered = findNode(roots, hover);

  function pick(node: TreeNode) {
    setFilter("");
    setExpanded((prev) => new Set([...prev, ...ancestorIds(node.id)]));
    setSelected(node.id);
    requestAnimationFrame(() => treeRef.current?.querySelector(`[data-node="${node.id}"]`)?.scrollIntoView({ block: "center" }));
  }

  useEffect(() => {
    setExpanded(defaultExpanded(roots));
    setSelected(null);
  }, [roots]);

  function refresh() {
    if (serial) query.refetch();
  }

  function toggle(id: string) {
    setExpanded((prev) => {
      const next = new Set(prev);
      if (!next.delete(id)) next.add(id);
      return next;
    });
  }

  if (!serial) {
    return <EmptyState icon={<Search size={18} />} title="No device selected" hint="Pick an emulator or device to read its UI tree." />;
  }

  const error = query.error ? (qError(query.error) ?? "Could not read the UI tree") : null;

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex shrink-0 items-center gap-2 border-b border-line px-4 py-2.5">
        <Button variant="primary" size="sm" icon={RefreshCw} onClick={refresh} disabled={query.isFetching}>
          {query.isFetching ? "Reading..." : "Refresh"}
        </Button>
        <div className="w-[280px]">
          <Input
            mono
            value={filter}
            onChange={(e) => setFilter(e.target.value)}
            placeholder="Filter by class, id, text, description"
            aria-label="Filter nodes"
            trailingIcon={Search}
          />
        </div>
        {roots.length > 0 && (
          <span className="ml-auto font-mono text-[11px] text-muted">
            {filtering ? `${countNodes(shown)} of ${countNodes(roots)}` : countNodes(roots)} nodes
          </span>
        )}
      </div>

      {error && <ErrorBox className="m-4" message={error} />}

      {roots.length === 0 && !error ? (
        <EmptyState
          icon={<Search size={18} />}
          title={query.isFetching ? "Reading the screen" : "No UI tree yet"}
          hint="Refresh to capture the hierarchy of the app in the foreground."
        />
      ) : (
        <div className="flex min-h-0 flex-1">
          <div ref={treeRef} className="min-w-0 flex-1 overflow-auto px-3 py-3" role="tree" aria-label="UI tree">
            {rows.length === 0 && <p className="px-2 py-3 text-[12px] text-muted">No node matches this filter.</p>}
            {rows.map(({ node, depth }) => (
              <Row
                key={node.id}
                node={node}
                depth={depth}
                open={filtering || expanded.has(node.id)}
                selected={node.id === selected}
                onToggle={() => toggle(node.id)}
                onSelect={() => setSelected(node.id)}
                onHover={setHover}
              />
            ))}
          </div>
          {screen && (
            <div className="w-[320px] shrink-0 border-l border-line px-4 py-4">
              <ScreenPreview screen={screen} roots={roots} selected={current} hovered={hovered} onPick={pick} onHover={setHover} />
            </div>
          )}
          <aside className="w-[340px] shrink-0 overflow-auto border-l border-line px-4 py-4">
            {current ? (
              <Details node={current} />
            ) : (
              <p className="px-1.5 text-[12px] text-muted">Select a node to see its attributes.</p>
            )}
          </aside>
        </div>
      )}
    </div>
  );
}
