import { useState } from "react";
import { Button } from "../../components/ui/Button";
import { Input } from "../../components/ui/Input";
import { Modal } from "../../components/ui/Modal";
import { Select } from "../../components/ui/Select";
import { testName } from "./summary";
import type { LabTest } from "./types";

function DialogShell({
  title,
  onClose,
  onSubmit,
  submitLabel,
  danger,
  disabled,
  children,
}: {
  title: string;
  onClose: () => void;
  onSubmit: () => void;
  submitLabel: string;
  danger?: boolean;
  disabled?: boolean;
  children: React.ReactNode;
}) {
  return (
    <Modal open onClose={onClose} ariaLabel={title} width={440}>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          if (!disabled) onSubmit();
        }}
      >
        <header className="border-b border-line px-4 py-3 text-[13px] font-semibold">{title}</header>
        <div className="flex flex-col gap-3 px-4 py-4">{children}</div>
        <footer className="flex justify-end gap-2 border-t border-line px-4 py-3">
          <Button onClick={onClose}>Cancel</Button>
          <Button type="submit" variant={danger ? "danger" : "primary"} disabled={disabled}>
            {submitLabel}
          </Button>
        </footer>
      </form>
    </Modal>
  );
}

const NAME = /^[A-Za-z0-9._-]+$/;

export function NewMatrixDialog({
  tests,
  initialTest,
  onClose,
  onCreate,
}: {
  tests: LabTest[];
  initialTest?: string;
  onClose: () => void;
  onCreate: (name: string, test: string) => void;
}) {
  const [name, setName] = useState(initialTest ? testName(initialTest).split("/").pop() ?? "" : "");
  const [test, setTest] = useState(initialTest ?? tests[0]?.path ?? "");
  const valid = NAME.test(name) && test !== "";
  return (
    <DialogShell title="New variants" submitLabel="Create" onClose={onClose} onSubmit={() => onCreate(name, test)} disabled={!valid}>
      <Input label="Name" mono autoFocus value={name} onChange={(e) => setName(e.target.value)} placeholder="checkout-languages" />
      <Select label="Scenario it runs" value={test} onChange={(e) => setTest(e.target.value)}>
        {tests.length === 0 && <option value="">Create a scenario first</option>}
        {tests.map((t) => (
          <option key={t.path} value={t.path}>
            {testName(t.path)}
          </option>
        ))}
      </Select>
      <p className="text-[11px] text-muted">Saved as matrices/{name || "name"}.toml with one variant named default.</p>
    </DialogShell>
  );
}

export function NewTestDialog({
  folder,
  onClose,
  onCreate,
}: {
  folder: string;
  onClose: () => void;
  onCreate: (name: string, app: string) => void;
}) {
  const [name, setName] = useState(folder ? `${folder}/` : "");
  const [app, setApp] = useState("");
  const valid = name.split("/").every((part) => NAME.test(part)) && (app === "" || /^[A-Za-z0-9._]+$/.test(app));
  return (
    <DialogShell title="New scenario" submitLabel="Create" onClose={onClose} onSubmit={() => onCreate(name, app)} disabled={!valid}>
      <Input label="Path under .argent/e2e" mono autoFocus value={name} onChange={(e) => setName(e.target.value)} placeholder="app/auth/login" />
      <Input label="App package it launches (optional)" mono value={app} onChange={(e) => setApp(e.target.value)} placeholder="com.example.app" />
      <p className="text-[11px] text-muted">Creates an empty Argent e2e file. Record its steps with Argent, or edit it in your editor.</p>
    </DialogShell>
  );
}

export function NewEnvironmentDialog({
  appHint,
  onClose,
  onCreate,
}: {
  appHint: string;
  onClose: () => void;
  onCreate: (name: string, app: string) => void;
}) {
  const [name, setName] = useState("");
  const [app, setApp] = useState(appHint);
  const valid = /^[A-Za-z0-9_][A-Za-z0-9_-]*$/.test(name) && /^[A-Za-z0-9._]+$/.test(app);
  return (
    <DialogShell title="New environment" submitLabel="Create" onClose={onClose} onSubmit={() => onCreate(name, app)} disabled={!valid}>
      <Input label="Name" mono autoFocus value={name} onChange={(e) => setName(e.target.value)} placeholder="shop-qa-mx" />
      <Input label="App package" mono value={app} onChange={(e) => setApp(e.target.value)} placeholder="com.example.app" />
      <p className="text-[11px] text-muted">Saved as environments/{name || "name"}.toml. Set the version, account and guard on the next screen.</p>
    </DialogShell>
  );
}

export function NewSuiteDialog({ onClose, onCreate }: { onClose: () => void; onCreate: (name: string) => void }) {
  const [name, setName] = useState("");
  const valid = /^[A-Za-z0-9_][A-Za-z0-9_-]*$/.test(name);
  return (
    <DialogShell title="New suite" submitLabel="Create" onClose={onClose} onSubmit={() => onCreate(name)} disabled={!valid}>
      <Input label="Name" mono autoFocus value={name} onChange={(e) => setName(e.target.value)} placeholder="orders-regression" />
      <p className="text-[11px] text-muted">Saved as suites/{name || "name"}.toml. Add scenarios on the next screen; pick where it runs in Run in.</p>
    </DialogShell>
  );
}

export function ConfirmDialog({
  title,
  message,
  confirmLabel,
  onClose,
  onConfirm,
}: {
  title: string;
  message: string;
  confirmLabel: string;
  onClose: () => void;
  onConfirm: () => void;
}) {
  return (
    <DialogShell title={title} submitLabel={confirmLabel} danger onClose={onClose} onSubmit={onConfirm}>
      <p className="text-[12px] text-txt/90">{message}</p>
    </DialogShell>
  );
}
