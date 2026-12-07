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
