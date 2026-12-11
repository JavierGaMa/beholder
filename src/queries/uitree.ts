import { useQuery } from "@tanstack/react-query";
import { invoke } from "../lib/tauri";
import type { UiNode } from "../features/uitree/types";

export function useUiTree(serial: string | null) {
  return useQuery({
    queryKey: ["uitree", serial],
    queryFn: async () => (await invoke<UiNode[] | undefined>("ui_tree", { serial })) ?? [],
    enabled: false,
    staleTime: Infinity,
    gcTime: Infinity,
    retry: 0,
  });
}
