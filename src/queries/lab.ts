import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { invoke } from "../lib/tauri";
import type { Lab, LabRunOptions } from "../features/lab/types";

export const labQueryKey = ["lab"] as const;

export function useLab() {
  return useQuery({
    queryKey: labQueryKey,
    queryFn: () => invoke<Lab | null>("lab_read"),
    refetchInterval: (query) => (query.state.data?.running && !query.state.data.running.done ? 1000 : false),
    refetchOnWindowFocus: true,
    placeholderData: keepPreviousData,
    retry: 0,
  });
}

export interface LabRunArgs {
  matrix?: string;
  test?: string;
  rows: string[];
  serial: string | null;
  options: LabRunOptions;
}

export function useLabCommand<A extends object, R = void>(command: string) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (args: A) => invoke<R>(command, args as Record<string, unknown>),
    onSettled: () => client.invalidateQueries({ queryKey: labQueryKey }),
  });
}

export const useRunLab = () => useLabCommand<LabRunArgs>("lab_run");
export const useStopLab = () => useLabCommand<Record<string, never>>("lab_stop");
