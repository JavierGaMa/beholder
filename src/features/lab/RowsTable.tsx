import clsx from "clsx";
import { CopyPlus, Play, Plus, RotateCcw, Trash2 } from "lucide-react";
import { Button } from "../../components/ui/Button";
import { toast } from "../../components/ui/toast";
import { nextRowName, seconds, usedValues, varColumns, type RowState } from "./summary";
import type { LabRow, LabRunning, LabTest } from "./types";

const NAME = /^[A-Za-z0-9._-]+$/;

const DOT: Record<RowState, string> = {
  pass: "bg-ok",
  fail: "bg-danger",
  running: "bg-accent live-pulse",
  queued: "bg-muted",
  never: "bg-line",
};

const STATE_TEXT: Record<RowState, string> = {
  pass: "Passed",
  fail: "Failed",
  running: "Running",
  queued: "Queued",
  never: "Not run",
};

function Cell({
  value,
  placeholder,
  list,
  label,
  mono = true,
  onCommit,
}: {
  value: string;
  placeholder?: string;
  list?: string;
  label: string;
  mono?: boolean;
  onCommit: (next: string) => void;
}) {
  return (
    <input
      key={value}
      defaultValue={value}
      placeholder={placeholder}
      list={list}
      aria-label={label}
      autoComplete="off"
      spellCheck={false}
      onKeyDown={(e) => {
        if (e.key === "Enter") e.currentTarget.blur();
        if (e.key === "Escape") {
          e.currentTarget.value = value;
          e.currentTarget.blur();
        }
      }}
      onBlur={(e) => {
        const next = e.target.value.trim();
        if (next !== value) onCommit(next);
      }}
      className={clsx(
        "focus-ring h-7 w-full min-w-[72px] rounded-[6px] bg-transparent px-2 text-[12px] text-txt placeholder:text-muted/70",
        "hover:bg-surface-2 focus:bg-surface-2",
        mono && "font-mono",
      )}
    />
  );
}

export function RowsTable({
  rows,
  test,
  states,
  running,
  selected,
  busy,
  onSelect,
  onRun,
  onSave,
}: {
  rows: LabRow[];
  test?: LabTest;
  states: RowState[];
  running: LabRunning | null;
  selected?: string;
  busy: boolean;
  onSelect: (name: string) => void;
  onRun: (name: string) => void;
  onSave: (rows: LabRow[]) => void;
}) {
  const columns = varColumns(test, rows);
  const listId = (name: string) => `lab-var-${name}`;

  function update(index: number, change: (row: LabRow) => LabRow) {
    onSave(rows.map((row, i) => (i === index ? change(row) : row)));
  }

  function rename(index: number, name: string) {
    if (!NAME.test(name)) return toast("Row names use letters, numbers, dots, dashes and underscores", "danger");
    if (rows.some((r, i) => i !== index && r.name === name)) return toast(`Another row is already called ${name}`, "danger");
    update(index, (row) => ({ ...row, name }));
  }

  function setVar(index: number, name: string, value: string) {
    update(index, (row) => {
      const vars = { ...row.vars };
      if (value) vars[name] = value;
      else delete vars[name];
      return { ...row, vars };
    });
  }

  function add(from?: LabRow) {
    const vars = from?.vars ?? Object.fromEntries(columns.filter((c) => c.default && !c.secret).map((c) => [c.name, c.default]));
    onSave([...rows, { name: nextRowName(rows), vars, last: null }]);
  }

  return (
    <div>
      {columns.map((c) => (
        <datalist key={c.name} id={listId(c.name)}>
          {usedValues(rows, c.name).map((v) => (
            <option key={v} value={v} />
          ))}
        </datalist>
      ))}
      <table className="w-full border-collapse text-[13px]">
        <thead>
          <tr className="text-left text-[11px] text-muted">
            <th className="w-8" />
            <th className="px-2 py-2 font-medium">Variant</th>
            {columns.map((c) => (
              <th key={c.name} className="px-2 py-2 font-mono font-medium" title={c.default ? `Defaults to ${c.default} in the test` : undefined}>
                {c.name}
              </th>
            ))}
            <th className="px-2 py-2 font-medium">Last result</th>
            <th className="w-[108px]" />
          </tr>
        </thead>
        <tbody>
          {rows.map((row, i) => {
            const state = states[i];
            const total = (row.last?.passed ?? 0) + (row.last?.failed ?? 0) + (row.last?.errored ?? 0);
            return (
              <tr
                key={row.name}
                onClick={() => onSelect(row.name)}
                className={clsx(
                  "group border-t border-line",
                  selected === row.name ? "bg-accent/[0.06] shadow-[inset_2px_0_0_var(--accent)]" : "hover:bg-surface-2/50",
                )}
              >
                <td className="pl-3.5">
                  <span className={clsx("block h-2 w-2 rounded-full", DOT[state])} aria-label={STATE_TEXT[state]} />
                </td>
                <td className="px-1 py-1.5 font-semibold">
                  <Cell value={row.name} label="Row name" mono={false} onCommit={(name) => rename(i, name)} />
                </td>
                {columns.map((c) => (
                  <td key={c.name} className="px-1 py-1.5">
                    <Cell
                      value={row.vars?.[c.name] ?? ""}
                      placeholder={c.secret ? "secret" : c.default || "empty"}
                      list={listId(c.name)}
                      label={`${c.name} for ${row.name}`}
                      onCommit={(value) => setVar(i, c.name, value)}
                    />
                  </td>
                ))}
                <td className="whitespace-nowrap px-2 py-1.5 text-[12px]">
                  {state === "running" && running ? (
                    <span className="font-semibold text-accent">
                      {running.phase ?? "Running"}, step {running.step}
                    </span>
                  ) : row.last ? (
                    <span className={row.last.ok ? "text-ok" : "text-danger"}>
                      <b className="font-semibold">{row.last.ok ? "Passed" : "Failed"}</b>
                      <span className="text-muted">
                        {" "}
                        {row.last.passed}/{total} in {seconds(row.last.durationMs)}
                      </span>
                    </span>
                  ) : (
                    <span className="text-muted">{STATE_TEXT[state]}</span>
                  )}
                </td>
                <td className="px-2 py-1.5" onClick={(e) => e.stopPropagation()}>
                  <span className="flex justify-end gap-0.5">
                    <Button size="icon" icon={CopyPlus} aria-label={`Duplicate ${row.name}`} title="Duplicate" onClick={() => add(row)} />
                    <Button
                      size="icon"
                      icon={Trash2}
                      aria-label={`Delete ${row.name}`}
                      title={rows.length === 1 ? "A matrix needs at least one row" : "Delete"}
                      disabled={busy || rows.length === 1}
                      onClick={() => onSave(rows.filter((_, j) => j !== i))}
                    />
                    <Button
                      size="icon"
                      icon={row.last ? RotateCcw : Play}
                      aria-label={`Run ${row.name}`}
                      title={row.last ? "Run again" : "Run"}
                      disabled={busy}
                      onClick={() => onRun(row.name)}
                    />
                  </span>
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
      <div className="border-t border-line px-2 py-1.5">
        <Button size="sm" icon={Plus} onClick={() => add()}>
          Add variant
        </Button>
      </div>
    </div>
  );
}
