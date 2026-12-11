export interface LabStep {
  index: number;
  kind: string;
  target?: string;
  message?: string;
  status: string;
  durationMs?: number;
  shutdown?: boolean;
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
  app?: string;
  prerequisite?: string;
  rows?: LabRow[];
  run?: LabRunOptions;
}

export interface LabTest {
  path: string;
  last: LabRun | null;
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
}

export interface Lab {
  dir: string;
  tests: LabTest[];
  matrices: LabMatrix[];
  problems: { file: string; error: string }[];
  running: LabRunning | null;
}
