import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { invoke } from "../lib/tauri";
import type { ScreenMapStatus } from "../features/screenmap/types";

export const SCREENMAP_INTERVAL_MS = 2000;

export const screenmapQueryKey = ["screenmap"] as const;

export function useScreenMap() {
  return useQuery({
    queryKey: screenmapQueryKey,
    queryFn: () => invoke<ScreenMapStatus>("screenmap_current"),
    refetchInterval: SCREENMAP_INTERVAL_MS,
    placeholderData: keepPreviousData,
    retry: 0,
  });
}

export function screenshotQueryKey(app: string, name: string, visits: number) {
  return ["screenmap-screen", app, name, visits] as const;
}

export function useScreenshot(app: string, name: string, visits: number) {
  return useQuery({
    queryKey: screenshotQueryKey(app, name, visits),
    queryFn: () => invoke<string | null>("screenmap_screen", { mapApp: app, name }),
    enabled: visits > 0,
    staleTime: Infinity,
    retry: 0,
  });
}
