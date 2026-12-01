import { useQuery } from "@tanstack/react-query";
import { fetchActiveTurnJobs } from "./api";

/**
 * 这一局的活跃作业：重载页面后用它接上正在跑的那一个。
 *
 * 不拿它数回合——「有没有回合在跑」是它唯一的用途。
 */
export function useActiveTurnJobs(game: string, options: { intervalMs?: number } = {}) {
  return useQuery({
    queryKey: ["games", game, "jobs", "active"],
    queryFn: () => fetchActiveTurnJobs(game),
    refetchInterval: options.intervalMs ?? 2_000,
  });
}
