export interface LabStep {
  index: number;
  kind: string;
  target?: string;
  message?: string;
  status: string;
  durationMs?: number;
  shutdown?: boolean;
  reason?: string;
  artifacts?: { screen?: string };
}

export interface LabRun {
  ok: boolean;
  passed: number;
  failed: number;
  errored: number;
  skipped: number;
  startedAt: number;
  durationMs: number;
  device?: string;
  steps?: LabStep[];
  vars?: Record<string, string>;
  guard?: string[];
}

export interface LabRow {
  name: string;
  vars?: Record<string, string>;
  last: LabRun | null;
}

export interface LabRunOptions {
  avd?: string;
  apk?: string;
  app?: string;
  clear_data?: boolean;
  setup?: string;
}

export interface LabMatrix {
  file: string;
  test: string;
  environment?: string;
  app?: string;
  prerequisite?: string;
  rows?: LabRow[];
  run?: LabRunOptions;
}

export interface LabVar {
  name: string;
  default: string;
  secret: boolean;
}

export interface LabTest {
  path: string;
  last: LabRun | null;
  vars?: LabVar[];
  app?: string | null;
  steps?: number;
}

export interface LabRunning {
  matrix: string | null;
  test?: string | null;
  phase?: string;
  device?: string;
  stopped?: boolean;
  row: string;
  queue: string[];
  step: number;
  target?: string;
  startedAt: number;
  error?: string;
  done?: boolean;
  suite?: string | null;
  index?: number;
  total?: number;
  results?: { scenario: string; row: string; ok: boolean; error: string | null }[];
  warnings?: string[];
  update?: string | null;
}

export interface LabGuardRequest {
  method: string;
  path: string;
  host?: string;
}

export interface LabSuite {
  file: string;
  scenarios: string[];
}

export interface LabEnvironment {
  routes?: string[];
  file: string;
  app: string;
  apk?: string;
  avd?: string;
  role?: string;
  vars?: Record<string, string>;
  sign_in?: string;
  clear_data?: boolean;
  grant?: string[];
  sync_clock?: boolean;
  capture?: boolean;
  wait_updates?: boolean;
  secrets?: string[];
  guard?: { allow_writes?: boolean; requests?: LabGuardRequest[] };
  secretsNeeded?: string[];
}

export interface LabReadyCheck {
  id: string;
  title: string;
  ok: boolean;
  detail: string;
}

export interface LabArgent {
  found: boolean;
  ok: boolean;
  version: string | null;
  minimum: string;
  command: string;
  output: string;
}

export interface Lab {
  dir: string;
  tests: LabTest[];
  matrices: LabMatrix[];
  environments?: LabEnvironment[];
  suites?: LabSuite[];
  secretsSet?: string[];
  problems: { file: string; error: string }[];
  running: LabRunning | null;
}
