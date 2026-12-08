import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { invoke } from "../lib/tauri";
import { useTraffic } from "../store/traffic";
import { toPayload, type HostRule, type HostRulesSnapshot } from "../features/hostRules/rules";

export const HOST_RULES_POLL_MS = 2000;

export const hostRulesQueryKey = ["host-rules"] as const;

export function useHostRules() {
  const captureOn = useTraffic((s) => s.captureOn);
  return useQuery({
    queryKey: hostRulesQueryKey,
    queryFn: () => invoke<HostRulesSnapshot>("host_rules"),
    refetchInterval: captureOn ? HOST_RULES_POLL_MS : false,
    retry: 0,
  });
}

export function useSetHostRules() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (rules: HostRule[]) => invoke<HostRulesSnapshot>("set_host_rules", { rules: toPayload(rules) }),
    onSuccess: (snapshot) => client.setQueryData(hostRulesQueryKey, snapshot),
  });
}
