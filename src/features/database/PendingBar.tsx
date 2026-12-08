import { Loader2, RotateCcw, Upload, X } from "lucide-react";
import { Button } from "../../components/ui/Button";
import { formatRowCount } from "./dbdisplay";
import type { PendingWrite } from "./writes";

export type WritePanel = "none" | "history" | "apply";

export function PendingBar({
  writePanel,
  setWritePanel,
  pendingWrites,
  onClearPending,
  selectedDb,
  pkg,
  serial,
  applying,
  pulling,
  onRevert,
  onApplyToDevice,
}: {
  writePanel: WritePanel;
  setWritePanel: (panel: WritePanel) => void;
  pendingWrites: PendingWrite[];
  onClearPending: () => void;
  selectedDb: string | null;
  pkg: string | null;
  serial: string;
  applying: boolean;
  pulling: boolean;
  onRevert: () => void;
  onApplyToDevice: () => void;
}) {
  const pendingCount = pendingWrites.length;

  const pendingList = (
    <ul className="flex max-h-48 flex-col gap-1 overflow-y-auto">
      {pendingWrites.map((w, i) => (
        <li key={`${w.at}-${i}`} className="flex items-baseline gap-2 font-mono text-[11px]">
          <span className="shrink-0 tabular-nums text-muted">
            {formatRowCount(w.changes)} change{w.changes === 1 ? "" : "s"}
          </span>
          <span className="min-w-0 break-all text-txt/90">{w.sql}</span>
        </li>
      ))}
    </ul>
  );
  return (
    <div className="pointer-events-none absolute inset-x-0 bottom-3 z-20 flex justify-center px-3">
      <div className="pointer-events-auto relative flex max-w-full flex-col items-center">
        {writePanel === "history" && (
          <section className="anim-pop-in absolute bottom-full mb-2 w-[min(560px,90vw)] rounded-[var(--radius-lg)] border border-line bg-surface-2 p-3 shadow-[var(--shadow-3)]">
            <header className="mb-1.5 flex items-center gap-2">
              <span className="text-[11px] font-medium text-muted">Applied to snapshot</span>
              <span className="ml-auto flex items-center gap-1">
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={() => onClearPending()}
                  disabled={pendingCount === 0}
                  title="Clear this list only; statements already applied to the snapshot stay applied"
                >
                  Clear
                </Button>
                <Button
                  variant="ghost"
                  size="icon"
                  onClick={() => setWritePanel("none")}
                  title="Close the statement list"
                  aria-label="Close statement list"
                >
                  <X size={14} />
                </Button>
              </span>
            </header>
            {pendingCount > 0 ? (
              pendingList
            ) : (
              <p className="text-[11px] text-muted">
                History is empty; the snapshot still contains any writes you applied.
              </p>
            )}
          </section>
        )}
        {writePanel === "apply" && (
          <section className="anim-pop-in absolute bottom-full mb-2 w-[min(520px,90vw)] rounded-[var(--radius-lg)] border border-line bg-surface-2 p-3 shadow-[var(--shadow-3)]">
            <header className="flex items-center gap-2">
              <span className="text-[11px] font-medium text-txt">Push to device</span>
              <Button
                variant="ghost"
                size="icon"
                onClick={() => setWritePanel("none")}
                title="Close without pushing"
                aria-label="Close apply panel"
                className="ml-auto"
              >
                <X size={14} />
              </Button>
            </header>
            <p className="mt-1 text-[11px] leading-relaxed text-muted">
              Pushes the local snapshot of{" "}
              <span className="font-mono text-txt/90">{selectedDb}</span> to{" "}
              <span className="font-mono text-txt/90">{pkg}</span> on{" "}
              <span className="font-mono text-txt/90">{serial}</span>. This{" "}
              <span className="text-warn">force-stops {pkg}</span> before pushing and removes its
              -wal and -shm files.
            </p>
            <div className="mt-2.5 flex items-center justify-end gap-1.5">
              <Button variant="ghost" size="sm" onClick={() => setWritePanel("none")}>
                Cancel
              </Button>
              <Button
                variant="primary"
                size="sm"
                onClick={onApplyToDevice}
                disabled={applying || pulling}
              >
                {applying ? (
                  <Loader2 size={14} className="animate-spin" />
                ) : (
                  <Upload size={14} />
                )}
                Push to device
              </Button>
            </div>
          </section>
        )}
        <div
          role="status"
          className="flex items-center gap-1.5 rounded-[var(--radius-lg)] border border-line bg-surface-2 py-1.5 pl-3.5 pr-1.5 shadow-[var(--shadow-3)]"
        >
          <span className="mr-1 whitespace-nowrap text-[12px]">
            <span className="font-semibold text-txt">
              {pendingCount > 0
                ? `${formatRowCount(pendingCount)} pending change${pendingCount === 1 ? "" : "s"}`
                : "Unpushed changes"}
            </span>{" "}
            <span className="text-muted">in the snapshot</span>
          </span>
          <Button
            variant="ghost"
            size="sm"
            onClick={() => setWritePanel(writePanel === "history" ? "none" : "history")}
            aria-pressed={writePanel === "history"}
            title="Statements applied to the local snapshot since the last apply or revert"
          >
            Review
          </Button>
          <Button
            variant="ghost"
            size="sm"
            onClick={onRevert}
            disabled={pulling}
            title="Discard local changes and re-pull the snapshot from the device"
          >
            <RotateCcw size={13} className={pulling ? "animate-spin" : ""} />
            Revert
          </Button>
          <Button
            variant="primary"
            size="sm"
            onClick={() => setWritePanel(writePanel === "apply" ? "none" : "apply")}
            disabled={applying || pulling}
            aria-expanded={writePanel === "apply"}
            title="Push the local snapshot to the device (force-stops the app first)"
          >
            {applying ? (
              <Loader2 size={14} className="animate-spin" />
            ) : (
              <Upload size={14} />
            )}
            Push to device
          </Button>
        </div>
      </div>
    </div>
  );
}
