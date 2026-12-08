import { useEffect, useMemo, useRef, useState } from "react";
import { GripHorizontal, Loader2 } from "lucide-react";
import { invoke, isTauri } from "../../lib/tauri";
import { qError } from "../../lib/query";
import { loadSqlHistory, loadSqlTabs, saveSqlHistory, saveSqlTabs } from "../../lib/prefs";
import { EmptyState } from "../../components/ui/primitives";
import { Button } from "../../components/ui/Button";
import { ErrorBox } from "../../components/ui/ErrorBox";
import { toast } from "../../components/ui/toast";
import {
  useAppDatabasesQuery,
  useAppPackagesQuery,
  useApplyDbToDevice,
  useDatabaseTablesQuery,
  useDeleteSnapshot,
  useInvalidateDatabases,
  usePullSnapshot,
  useRunDbMutation,
  useRunDbQuery,
  type MutationResult,
  type QueryResult,
  type SnapshotInfo,
} from "../../queries/databases";
import { DbSidebar } from "./DbSidebar";
import { PendingBar, type WritePanel } from "./PendingBar";
import { ResultFooter } from "./ResultFooter";
import { SqlConsole } from "./SqlConsole";
import { ResultBody } from "./ResultBody";
import { TablesTree } from "./TablesTree";
import { useDbExports } from "./useDbExports";
import { useDbLayout } from "./useDbLayout";
import { DEFAULT_DBS_WIDTH } from "./layout";
import {
  activeTab,
  addTab,
  closeTab,
  setActiveTabSql,
  switchTab,
  type SqlTabs,
} from "./tabs";
import {
  beginRun,
  clearTabResults,
  retainTabResults,
  setTabTotal,
  settleRun,
  tabResultFor,
  type TabResults,
} from "./tabResults";
import {
  filterTables,
  prefillQuery,
  pushHistory,
  snapshotKey,
  sortDatabases,
} from "./dbdisplay";
import {
  deriveTotal,
  isEditableResult,
  isPageableQuery,
  pageLabel,
  QUERY_PAGE_SIZE,
  resultSummary,
  wrapCountQuery,
  wrapPageQuery,
} from "./queryResults";
import {
  appendPending,
  cellUpdateSql,
  clearPending,
  deleteRowSql,
  isWriteStatement,
  repullNeedsConfirm,
  type PendingWrite,
} from "./writes";

const TABLE_FILTER_THRESHOLD = 8;

export function DatabasesView() {
  const [serial, setSerial] = useState("");
  const [pkg, setPkg] = useState<string | null>(null);
  const [selectedDb, setSelectedDb] = useState<string | null>(null);
  const [snapshots, setSnapshots] = useState<Record<string, SnapshotInfo>>({});
  const [pullError, setPullError] = useState<string | null>(null);
  const [sqlOpen, setSqlOpen] = useState(false);
  const [sqlTabs, setSqlTabs] = useState<SqlTabs>(loadSqlTabs);
  const [sqlHistory, setSqlHistory] = useState<string[]>(loadSqlHistory);
  const [tabResults, setTabResults] = useState<TabResults>(clearTabResults);
  const [editMode, setEditMode] = useState(false);
  const [pendingWrites, setPendingWrites] = useState<PendingWrite[]>([]);
  const [snapshotDirty, setSnapshotDirty] = useState(false);
  const [lastMutation, setLastMutation] = useState<MutationResult | null>(null);
  const [writePanel, setWritePanel] = useState<WritePanel>("none");
  const [tableFilter, setTableFilter] = useState("");
  const runIdRef = useRef(0);

  useEffect(() => {
    saveSqlTabs(sqlTabs);
  }, [sqlTabs]);

  useEffect(() => {
    saveSqlHistory(sqlHistory);
  }, [sqlHistory]);

  useEffect(() => {
    setTabResults((r) => retainTabResults(r, sqlTabs.tabs.map((t) => t.id)));
  }, [sqlTabs.tabs]);

  const activeSql = activeTab(sqlTabs).sql;
  const activeTabId = sqlTabs.activeId;
  const current = tabResultFor(tabResults, activeTabId);
  const { result, error: queryError, lastRunSql, page, total, activeTable } = current;
  const { exporting, exportingResult, onCopyResult, onExportResult, onRevealDb, onExport } =
    useDbExports({ serial, pkg, selectedDb, result });

  const packagesQ = useAppPackagesQuery(serial, isTauri && serial !== "");
  const dbsQ = useAppDatabasesQuery(serial, pkg ?? "", isTauri && serial !== "" && pkg != null);
  const pull = usePullSnapshot();
  const deleteSnap = useDeleteSnapshot();
  const invalidateAll = useInvalidateDatabases(serial, pkg);
  const run = useRunDbQuery();
  const runMutation = useRunDbMutation();
  const applyToDevice = useApplyDbToDevice();

  const apps = packagesQ.data ?? [];
  const dbs = useMemo(() => sortDatabases(dbsQ.data ?? []), [dbsQ.data]);
  const dbsError = qError(dbsQ.error);
  const dbsLoading = dbsQ.isPending && pkg != null;

  const activeKey =
    serial !== "" && pkg != null && selectedDb != null
      ? snapshotKey(serial, pkg, selectedDb)
      : null;
  const activeSnapshot = activeKey != null ? snapshots[activeKey] : undefined;
  const viewerReady = activeKey != null && activeSnapshot != null;

  const tablesQ = useDatabaseTablesQuery(serial, pkg ?? "", selectedDb ?? "", viewerReady);
  const tables = useMemo(
    () => [...(tablesQ.data ?? [])].sort((a, b) => a.name.localeCompare(b.name)),
    [tablesQ.data],
  );
  const visibleTables = useMemo(() => filterTables(tables, tableFilter), [tables, tableFilter]);
  const tableFilterActive = tableFilter.trim() !== "";
  const tablesError = qError(tablesQ.error);

  const { layout, setLayout, columnRef, dbsResize, dockResize, dockHeight } =
    useDbLayout(viewerReady);

  useEffect(() => {
    setPkg(null);
    setSnapshots({});
    setEditMode(false);
    setPendingWrites(clearPending());
    setSnapshotDirty(false);
    setLastMutation(null);
    setWritePanel("none");
  }, [serial]);

  useEffect(() => {
    setSelectedDb(null);
    setPullError(null);
    setEditMode(false);
    setPendingWrites(clearPending());
    setSnapshotDirty(false);
    setLastMutation(null);
    setWritePanel("none");
  }, [pkg]);

  useEffect(() => {
    setSqlOpen(false);
    setTabResults(clearTabResults());
    setEditMode(false);
    setPendingWrites(clearPending());
    setSnapshotDirty(false);
    setLastMutation(null);
    setWritePanel("none");
    setTableFilter("");
  }, [selectedDb]);

  useEffect(() => {
    if (!viewerReady) return;
    setSqlOpen(true);
  }, [viewerReady]);

  function storeSnapshot(dev: string, app: string, name: string, info: SnapshotInfo) {
    setSnapshots((cur) => ({ ...cur, [snapshotKey(dev, app, name)]: info }));
    setTabResults(clearTabResults());
  }

  async function openDb(name: string) {
    if (serial === "" || pkg == null || pull.isPending) return;
    const viewerOpen = viewerReady && name === selectedDb;
    const confirmNeeded = repullNeedsConfirm({
      viewerOpen,
      snapshotDirty,
      pendingCount: pendingWrites.length,
    });
    if (confirmNeeded) {
      const { confirm } = await import("@tauri-apps/plugin-dialog");
      const yes = await confirm(
        `Discard unapplied changes and re-pull ${name} from the device?`,
        { title: "Re-pull database", kind: "warning" },
      );
      if (!yes) return;
    }
    setSelectedDb(name);
    setPullError(null);
    try {
      const info = await pull.mutateAsync({ serial, pkg, dbName: name });
      storeSnapshot(serial, pkg, name, info);
      if (confirmNeeded) {
        setPendingWrites(clearPending());
        setSnapshotDirty(false);
        setLastMutation(null);
        setWritePanel("none");
      }
    } catch (e) {
      const message = qError(e) ?? String(e);
      if (viewerOpen) toast(message, "danger");
      else setPullError(message);
    }
  }

  async function runSql(
    sqlArg: string,
    opts: { manual: boolean; activeTable?: string | null },
  ) {
    const sql = sqlArg.trim();
    if (sql === "" || run.isPending || runMutation.isPending || !viewerReady) return;
    const tabId = activeTabId;
    const runId = ++runIdRef.current;
    const table = opts.activeTable !== undefined ? opts.activeTable : opts.manual ? null : undefined;
    setTabResults((r) => beginRun(r, tabId, runId, { sql, activeTable: table }));
    if (editMode && isWriteStatement(sql)) {
      await executeWrite(sql);
      setTabResults((r) => settleRun(r, tabId, runId, {}));
      return;
    }
    try {
      const res = await run.mutateAsync({ serial, pkg: pkg ?? "", dbName: selectedDb ?? "", sql });
      setTabResults((r) =>
        settleRun(r, tabId, runId, {
          result: res,
          error: null,
          total: res.truncated ? null : deriveTotal(false, 0, res.row_count, QUERY_PAGE_SIZE),
        }),
      );
      setSqlHistory((h) => pushHistory(h, sql));
      if (res.truncated) void resolveTotal(tabId, sql);
    } catch (e) {
      const message = qError(e) ?? String(e);
      setTabResults((r) => settleRun(r, tabId, runId, { result: null, error: message }));
    }
  }

  async function executeWrite(sql: string): Promise<boolean> {
    if (!viewerReady || selectedDb == null) return false;
    try {
      const res = await runMutation.mutateAsync({
        serial,
        pkg: pkg ?? "",
        dbName: selectedDb,
        sql,
      });
      setPendingWrites((w) => appendPending(w, { sql, changes: res.changes, at: Date.now() }));
      setSnapshotDirty(true);
      setLastMutation(res);
      return true;
    } catch (e) {
      toast(qError(e) ?? String(e), "danger");
      return false;
    }
  }

  async function onApplyToDevice() {
    if (!viewerReady || selectedDb == null || pkg == null || applyToDevice.isPending) return;
    try {
      await applyToDevice.mutateAsync({ serial, pkg, dbName: selectedDb });
      setPendingWrites(clearPending());
      setSnapshotDirty(false);
      setWritePanel("none");
      const info = await pull.mutateAsync({ serial, pkg, dbName: selectedDb });
      storeSnapshot(serial, pkg, selectedDb, info);
      toast(`Applied ${selectedDb} to ${serial}`);
    } catch (e) {
      toast(qError(e) ?? String(e), "danger");
    }
  }

  async function onRevert() {
    if (!viewerReady || selectedDb == null || pkg == null || pull.isPending) return;
    const { confirm } = await import("@tauri-apps/plugin-dialog");
    const yes = await confirm(
      `Discard local changes and re-pull ${selectedDb} from the device?`,
      { title: "Revert to device state", kind: "warning" },
    );
    if (!yes) return;
    try {
      const info = await pull.mutateAsync({ serial, pkg, dbName: selectedDb });
      storeSnapshot(serial, pkg, selectedDb, info);
      setPendingWrites(clearPending());
      setSnapshotDirty(false);
      setLastMutation(null);
      setWritePanel("none");
      toast(`Reverted ${selectedDb} to device state`);
    } catch (e) {
      toast(qError(e) ?? String(e), "danger");
    }
  }

  async function onDeleteSnapshot(name: string) {
    if (serial === "" || pkg == null || deleteSnap.isPending) return;
    const { confirm } = await import("@tauri-apps/plugin-dialog");
    const yes = await confirm(
      `Delete the local snapshot of ${name}? Opening it again pulls a fresh copy from the device.`,
      { title: "Delete local snapshot", kind: "warning" },
    );
    if (!yes) return;
    try {
      await deleteSnap.mutateAsync({ serial, pkg, dbName: name });
      const key = snapshotKey(serial, pkg, name);
      setSnapshots((cur) => {
        const next = { ...cur };
        delete next[key];
        return next;
      });
      if (selectedDb === name) {
        setSelectedDb(null);
        setPullError(null);
      }
      toast(`Deleted local snapshot of ${name}`);
    } catch (e) {
      toast(qError(e) ?? String(e), "danger");
    }
  }

  async function refreshAfterWrite() {
    if (lastRunSql != null) await runSql(lastRunSql, { manual: false });
  }

  async function commitCellEdit(
    col: string,
    value: number | string | null,
    rowid: number,
  ) {
    if (!viewerReady || activeTable == null) return;
    const ok = await executeWrite(cellUpdateSql(activeTable, col, value, rowid));
    if (ok) await refreshAfterWrite();
  }

  async function onDeleteRow(rowid: number) {
    if (!viewerReady || activeTable == null) return;
    const { confirm } = await import("@tauri-apps/plugin-dialog");
    const yes = await confirm(
      `Delete row ${rowid} from "${activeTable}" on the local snapshot?`,
      { title: "Delete row", kind: "warning" },
    );
    if (!yes) return;
    const ok = await executeWrite(deleteRowSql(activeTable, rowid));
    if (ok) await refreshAfterWrite();
  }

  async function runPage(nextPage: number) {
    if (lastRunSql == null || run.isPending || runMutation.isPending || !viewerReady || nextPage < 0)
      return;
    const tabId = activeTabId;
    const sourceSql = lastRunSql;
    const knownTotal = total;
    const runId = ++runIdRef.current;
    const offset = nextPage * QUERY_PAGE_SIZE;
    setTabResults((r) => beginRun(r, tabId, runId));
    try {
      const res = await run.mutateAsync({
        serial,
        pkg: pkg ?? "",
        dbName: selectedDb ?? "",
        sql: wrapPageQuery(sourceSql, QUERY_PAGE_SIZE, offset),
      });
      const derived = deriveTotal(true, offset, res.row_count, QUERY_PAGE_SIZE);
      setTabResults((r) => {
        const prevTotal = tabResultFor(r, tabId).total;
        return settleRun(r, tabId, runId, {
          result: res,
          error: null,
          page: nextPage,
          total: derived != null && prevTotal == null ? derived : prevTotal,
        });
      });
      if (knownTotal == null && (res.truncated || res.row_count >= QUERY_PAGE_SIZE)) {
        void resolveTotal(tabId, sourceSql);
      }
    } catch (e) {
      const message = qError(e) ?? String(e);
      setTabResults((r) => settleRun(r, tabId, runId, { result: null, error: message }));
    }
  }

  async function resolveTotal(tabId: string, sourceSql: string) {
    try {
      const res = await invoke<QueryResult>("run_db_query", {
        serial,
        package: pkg ?? "",
        dbName: selectedDb ?? "",
        sql: wrapCountQuery(sourceSql),
      });
      const count = res.rows[0]?.[0];
      if (typeof count === "number") {
        setTabResults((r) => setTabTotal(r, tabId, sourceSql, count));
      }
    } catch {
      return;
    }
  }

  function onTableClick(name: string, includeRowid = editMode) {
    const sql = prefillQuery(name, includeRowid);
    setSqlTabs((cur) => setActiveTabSql(cur, sql));
    setSqlOpen(true);
    void runSql(sql, { manual: false, activeTable: name });
  }

  function onSqlTextChange(next: string) {
    setSqlTabs((cur) => setActiveTabSql(cur, next));
  }

  function onToggleEditMode() {
    const next = !editMode;
    setEditMode(next);
    if (!next || activeTable == null || isEditableResult(result)) return;
    onTableClick(activeTable, true);
  }

  if (!isTauri) {
    return (
      <div className="panel h-full">
        <EmptyState
          title="Databases runs inside the Beholder app"
          hint="Browse an app's SQLite files on a connected emulator."
        />
      </div>
    );
  }

  const refreshing =
    (packagesQ.isFetching && !packagesQ.isPending) || (dbsQ.isFetching && !dbsQ.isPending);
  const busy = run.isPending || runMutation.isPending;
  const tabRunning = current.running;

  const summaryText =
    tabRunning
      ? "running…"
      : result != null && queryError == null
        ? resultSummary(result)
        : "no result";

  const gridEditable = editMode && activeTable != null && isEditableResult(result);

  const pagerVisible =
    result != null && queryError == null && lastRunSql != null && isPageableQuery(lastRunSql);
  const pagerFrom = result != null && result.rows.length > 0 ? page * QUERY_PAGE_SIZE + 1 : 0;
  const pagerTo = result != null ? page * QUERY_PAGE_SIZE + result.rows.length : 0;
  const pagerOnLastPage =
    total != null ? (page + 1) * QUERY_PAGE_SIZE >= total : result == null || !result.truncated;


  const showTableFilter = tables.length > TABLE_FILTER_THRESHOLD || tableFilterActive;

  const tablesTree = viewerReady ? (
    <TablesTree
      tables={tables}
      visibleTables={visibleTables}
      tableFilter={tableFilter}
      onFilterChange={setTableFilter}
      showTableFilter={showTableFilter}
      tableFilterActive={tableFilterActive}
      tablesError={tablesError}
      tablesPending={tablesQ.isPending}
      activeTable={activeTable}
      editMode={editMode}
      onTableClick={onTableClick}
    />
  ) : null;

  const leftPanel = (
    <DbSidebar
      layout={layout}
      setLayout={setLayout}
      dbs={dbs}
      serial={serial}
      onSelectSerial={setSerial}
      pkg={pkg}
      onSelectPkg={setPkg}
      apps={apps}
      packagesPending={packagesQ.isPending}
      refreshing={refreshing}
      pulling={pull.isPending}
      onRepull={() => {
        void invalidateAll();
        if (selectedDb != null && activeSnapshot != null) void openDb(selectedDb);
      }}
      dbsError={dbsError}
      dbsLoading={dbsLoading}
      onRetryDbs={() => void dbsQ.refetch()}
      selectedDb={selectedDb}
      activeSnapshot={activeSnapshot}
      snapshots={snapshots}
      onOpenDb={(name) => void openDb(name)}
      onDeleteSnapshot={(name) => void onDeleteSnapshot(name)}
      onRevealSnapshot={(name) => void onRevealDb(name)}
    >
      {tablesTree}
    </DbSidebar>
  );

  const pendingBar = snapshotDirty ? (
    <PendingBar
      writePanel={writePanel}
      setWritePanel={setWritePanel}
      pendingWrites={pendingWrites}
      onClearPending={() => setPendingWrites(clearPending())}
      selectedDb={selectedDb}
      pkg={pkg}
      serial={serial}
      applying={applyToDevice.isPending}
      pulling={pull.isPending}
      onRevert={() => void onRevert()}
      onApplyToDevice={() => void onApplyToDevice()}
    />
  ) : null;

  const viewer = (
    <div ref={columnRef} className="flex min-h-0 flex-1 flex-col">
      <SqlConsole
        serial={serial}
        pkg={pkg ?? ""}
        dbName={selectedDb ?? ""}
        text={activeSql}
        onTextChange={onSqlTextChange}
        tabs={sqlTabs.tabs}
        activeId={sqlTabs.activeId}
        onSwitchTab={(id) => setSqlTabs((cur) => switchTab(cur, id))}
        onCloseTab={(id) => setSqlTabs((cur) => closeTab(cur, id))}
        onAddTab={() => setSqlTabs((cur) => addTab(cur))}
        history={sqlHistory}
        running={busy}
        onRun={(sql) => void runSql(sql, { manual: true })}
        editorOpen={sqlOpen}
        onToggleEditor={() => setSqlOpen((o) => !o)}
        editorHeight={dockHeight}
        resizer={
          <div
            {...dockResize}
            onDoubleClick={() => setLayout((l) => ({ ...l, sqlDockHeight: null }))}
            title="Drag to resize, double-click to reset"
            className="flex h-1.5 shrink-0 cursor-row-resize touch-none select-none items-center justify-center hover:bg-surface-2"
          >
            <GripHorizontal size={11} className="text-muted/70" />
          </div>
        }
      />
      <div className="relative min-h-0 flex-1">
        <ResultBody
          queryError={queryError}
          tabRunning={tabRunning}
          result={result}
          selectedDb={selectedDb}
          page={page}
          editing={editMode && activeTable != null}
          onCommitCell={(col, value, rowid) => void commitCellEdit(col, value, rowid)}
          onDeleteRow={(rowid) => void onDeleteRow(rowid)}
        />
        {pendingBar}
      </div>
      <ResultFooter
        pagerVisible={pagerVisible}
        pagerText={pageLabel(pagerFrom, pagerTo, total)}
        page={page}
        busy={busy}
        pagerOnLastPage={pagerOnLastPage}
        onPage={(next) => void runPage(next)}
        summaryText={summaryText}
        lastMutation={lastMutation}
        tabRunning={tabRunning}
        queryError={queryError}
        result={result}
        editMode={editMode}
        gridEditable={gridEditable}
        onToggleEditMode={onToggleEditMode}
        exporting={exporting}
        exportingResult={exportingResult}
        onCopyResult={() => void onCopyResult()}
        onExportResult={() => void onExportResult()}
        onExport={() => void onExport()}
      />
    </div>
  );

  return (
    <div className="flex h-full min-h-0">
      {leftPanel}
      {layout.dbsCollapsed ? (
        <div className="w-2 shrink-0" />
      ) : (
        <div
          {...dbsResize}
          onDoubleClick={() => setLayout((l) => ({ ...l, dbsWidth: DEFAULT_DBS_WIDTH }))}
          title="Drag to resize, double-click to reset"
          className="w-2 shrink-0 cursor-col-resize touch-none select-none"
        />
      )}
      <section className="panel relative flex min-h-0 min-w-0 flex-1 flex-col">
        {selectedDb == null ? (
          <EmptyState
            title={pkg == null ? "Select a package to browse its databases" : "Select a database"}
            hint={
              pkg == null
                ? "Pick an installed app, then choose one of its SQLite files."
                : "A read-only snapshot is pulled from the device on demand. The device file is never modified."
            }
          />
        ) : !viewerReady && pull.isPending ? (
          <div className="flex h-full flex-col items-center justify-center gap-2 text-center">
            <Loader2 size={18} className="animate-spin text-accent" />
            <p className="text-sm text-muted">
              Pulling <span className="font-mono text-txt/90">{selectedDb}</span> from the device…
            </p>
            <p className="text-xs text-muted/70">adb pull of the db, -wal and -shm files</p>
          </div>
        ) : !viewerReady && pullError != null ? (
          <div className="mx-auto flex w-full max-w-xl flex-col gap-2 p-6">
            <ErrorBox message={pullError} />
            <Button
              variant="ghost"
              size="sm"
              onClick={() => void openDb(selectedDb)}
              className="self-start"
            >
              Retry pull
            </Button>
          </div>
        ) : viewerReady ? (
          viewer
        ) : null}
      </section>
    </div>
  );
}
