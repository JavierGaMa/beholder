import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { invoke } from "../lib/tauri";
import { useTraffic } from "../store/traffic";
import type { ShareStatus } from "../store/types";

export const SHARE_HEALTH_INTERVAL_MS = 5000;

export function shareQueryKey(health: boolean) {
  return ["share", health] as const;
}

export function useShareStatus(health: boolean) {
  const visible = useTraffic((s) => s.activeView === "routes");
  return useQuery({
    queryKey: shareQueryKey(health),
    queryFn: () => invoke<ShareStatus>("share_status", { health }),
    refetchInterval: health && visible ? SHARE_HEALTH_INTERVAL_MS : false,
    staleTime: SHARE_HEALTH_INTERVAL_MS - 1000,
    placeholderData: keepPreviousData,
    retry: 0,
  });
}
