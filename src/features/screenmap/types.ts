export interface ScreenCall {
  method: string;
  path: string;
  statuses: number[];
  count: number;
}

export interface Screen {
  name: string;
  navigator: string | null;
  visits: number;
  calls: ScreenCall[];
}

export interface Transition {
  from: string;
  to: string;
  count: number;
  declared: boolean;
}

export interface ScreenMap {
  version: 1;
  app: string;
  generatedAt: number;
  screens: Screen[];
  transitions: Transition[];
}

export interface ScreenMapStatus {
  map: ScreenMap;
  projectError: string | null;
}
