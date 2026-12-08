import { Database, Loader2 } from "lucide-react";
import { EmptyState } from "../../components/ui/primitives";
import { ErrorBox } from "../../components/ui/ErrorBox";
import type { QueryResult } from "../../queries/databases";
import { copyText } from "./clipboard";
import { queryResultToPage } from "./dbdisplay";
import { QUERY_PAGE_SIZE } from "./queryResults";
import { TableGrid } from "./TableGrid";

export function ResultBody({
  queryError,
  tabRunning,
  result,
  selectedDb,
  page,
  editing,
  onCommitCell,
  onDeleteRow,
}: {
  queryError: string | null;
  tabRunning: boolean;
  result: QueryResult | null;
  selectedDb: string | null;
  page: number;
  editing: boolean;
  onCommitCell: (col: string, value: number | string | null, rowid: number) => void;
  onDeleteRow: (rowid: number) => void;
}) {
  return queryError != null ? (
    <div className="p-3">
      <ErrorBox message={queryError} />
    </div>
  ) : tabRunning ? (
    <div className="flex h-full items-center justify-center">
      <Loader2 size={16} className="animate-spin text-accent" />
    </div>
  ) : result == null ? (
    <EmptyState
      icon={<Database size={20} />}
      title="Run a query to see results"
      hint={`Type SQL above or click a table in the sidebar · ${selectedDb}`}
    />
  ) : result.rows.length === 0 ? (
    <EmptyState title="No rows" hint="The query ran successfully and returned nothing" />
  ) : (
    <TableGrid
      page={queryResultToPage(result)}
      offsetBase={page * QUERY_PAGE_SIZE}
      editing={editing}
      onCommitCell={onCommitCell}
      onDeleteRow={onDeleteRow}
      copyText={copyText}
    />
  );
}
