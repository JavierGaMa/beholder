import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { invoke } from "../lib/tauri";
import type { Lab } from "../features/lab/types";

export const labQueryKey = ["lab"] as const;

export function useLab() {
  return useQuery({
    queryKey: labQueryKey,
    queryFn: () => invoke<Lab | null>("lab_read"),
    refetchInterval: (query) => (query.state.data?.running && !query.state.data.running.done ? 1000 : 4000),
    placeholderData: keepPreviousData,
    retry: 0,
  });
}

export function useRunLab() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (args: { matrix: string; rows: string[]; serial: string | null }) => invoke<void>("lab_run", args),
    onSettled: () => client.invalidateQueries({ queryKey: labQueryKey }),
  });
}
