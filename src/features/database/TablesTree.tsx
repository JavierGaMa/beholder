import clsx from "clsx";
import { Loader2 } from "lucide-react";
import { ErrorBox } from "../../components/ui/ErrorBox";
import type { TableSummary } from "../../queries/databases";
import { formatRowCount, prefillQuery } from "./dbdisplay";

export function TablesTree({
  tables,
  visibleTables,
  tableFilter,
  onFilterChange,
  showTableFilter,
  tableFilterActive,
  tablesError,
  tablesPending,
  activeTable,
  editMode,
  onTableClick,
}: {
  tables: TableSummary[];
  visibleTables: TableSummary[];
  tableFilter: string;
  onFilterChange: (value: string) => void;
  showTableFilter: boolean;
  tableFilterActive: boolean;
  tablesError: string | null;
  tablesPending: boolean;
  activeTable: string | null;
  editMode: boolean;
  onTableClick: (name: string) => void;
}) {
  return (
    <div className="flex flex-col gap-px pb-1">
      {showTableFilter && (
        <div className="py-1 pl-6 pr-1">
          <input
            value={tableFilter}
            onChange={(e) => onFilterChange(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && visibleTables.length > 0) {
                onTableClick(visibleTables[0].name);
              }
              if (e.key === "Escape") onFilterChange("");
            }}
            placeholder={`Filter ${formatRowCount(tables.length)} tables`}
            aria-label="Filter tables"
            className="focus-ring h-7 w-full rounded-[var(--radius-md)] border border-line bg-surface-2 px-2 font-mono text-[11px] text-txt transition-colors placeholder:text-muted/60 focus:border-accent"
          />
        </div>
      )}
      {tablesError != null && (
        <div className="pl-6">
          <ErrorBox message={tablesError} compact />
        </div>
      )}
      {tablesError == null && tablesPending && (
        <p className="flex items-center gap-2 py-1.5 pl-6 text-[11px] text-muted">
          <Loader2 size={12} className="animate-spin" /> Loading tables…
        </p>
      )}
      {tablesError == null && !tablesPending && tables.length === 0 && (
        <p className="py-1.5 pl-6 text-[11px] text-muted">No tables in this database.</p>
      )}
      {tableFilterActive && visibleTables.length === 0 && (
        <p className="py-1.5 pl-6 text-[11px] text-muted">
          No tables match “{tableFilter.trim()}”.
        </p>
      )}
      {visibleTables.map((t) => (
        <button
          key={t.name}
          type="button"
          onClick={() => onTableClick(t.name)}
          title={prefillQuery(t.name, editMode)}
          aria-current={activeTable === t.name ? "true" : undefined}
          className={clsx(
            "focus-ring flex h-[30px] w-full items-center gap-2 rounded-[var(--radius-md)] pl-6 pr-2.5 text-left text-[12px] transition-colors",
            activeTable === t.name
              ? "bg-accent/12 text-txt"
              : "text-muted hover:bg-surface-2 hover:text-txt",
          )}
        >
          <span className="min-w-0 flex-1 truncate">{t.name}</span>
          <span className="shrink-0 font-mono text-[10px] tabular-nums text-muted">
            {formatRowCount(t.row_count)}
          </span>
        </button>
      ))}
    </div>
  );
}
