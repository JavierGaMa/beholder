import clsx from "clsx";
import { Plus, Settings2, Smartphone } from "lucide-react";
import { Button } from "../../components/ui/Button";
import { Select } from "../../components/ui/Select";
import { useAdbDevicesQuery } from "../../queries/devices";
import { useTraffic } from "../../store/traffic";
import { environmentTitle } from "./environment";
import type { LabEnvironment } from "./types";

export function RunInCard({
  environments,
  value,
  missing,
  onChange,
  onEdit,
  onNew,
}: {
  environments: LabEnvironment[];
  value: LabEnvironment | undefined;
  missing: boolean;
  onChange: (file: string) => void;
  onEdit: () => void;
  onNew: () => void;
}) {
  const devices = (useAdbDevicesQuery().data ?? []).filter((d) => d.state === "Online");
  const serial = useTraffic((s) => s.targetSerial);
  const setTarget = useTraffic((s) => s.setTarget);
  return (
    <div className="mt-3 flex flex-col gap-1.5 rounded-[8px] bg-surface-2 px-2.5 py-2 ring-1 ring-line">
      <div className="flex items-center">
        <p className="text-[11px] font-medium text-muted">Run in</p>
        <Button size="icon" icon={Plus} aria-label="New environment" title="New environment" className="ml-auto" onClick={onNew} />
      </div>
      <Select aria-label="Environment" value={value?.file ?? ""} onChange={(e) => onChange(e.target.value)}>
        <option value="">No environment</option>
        {environments.map((e) => (
          <option key={e.file} value={e.file}>
            {environmentTitle(e.file)}
          </option>
        ))}
      </Select>
      <div className="flex items-center gap-1.5">
        <Smartphone size={13} className="shrink-0 text-muted" />
        <Select
          aria-label="Device"
          value={serial ?? ""}
          onChange={(e) => {
            const d = devices.find((x) => x.serial === e.target.value);
            setTarget(d?.serial ?? null, d ? (d.model ?? d.serial) : null, d?.is_emulator ? "emulator" : "device");
          }}
        >
          <option value="">{devices.length ? "Pick a device" : "No device online"}</option>
          {devices.map((d) => (
            <option key={d.serial} value={d.serial}>
              {d.serial}
            </option>
          ))}
        </Select>
      </div>
      <div className="flex items-center gap-2 text-[11px]">
        <span className={clsx(missing || !serial ? "text-warn" : "text-ok")}>
          {!serial ? "Pick a device to run" : missing ? "Test account secrets missing" : value ? "Ready" : "Runs with each test's own settings"}
        </span>
        {value && (
          <button type="button" onClick={onEdit} className="focus-ring ml-auto flex items-center gap-1 rounded text-muted hover:text-txt">
            <Settings2 size={12} /> Edit
          </button>
        )}
      </div>
    </div>
  );
}
