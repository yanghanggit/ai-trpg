import { unwrap } from "@ai-trpg/api-client/errors";
import { useQuery } from "@tanstack/react-query";
import { api } from "../../api/client";
import { useAutoRefreshInterval } from "../autoRefresh";

/**
 * 调试产物：磁盘上的快照（`var/snapshots`）与回顾（`var/recaps`），不是数据库行。
 */
export function useSnapshots(slug: string) {
  return useQuery({
    queryKey: ["games", slug, "snapshots"],
    queryFn: async () =>
      unwrap(await api.GET("/api/v1/games/{game}/snapshots", { params: { path: { game: slug } } })),
    enabled: slug.length > 0,
    refetchInterval: useAutoRefreshInterval(),
  });
}

export function useSnapshot(slug: string, snapshotId: string, part?: string) {
  return useQuery({
    queryKey: ["games", slug, "snapshot", snapshotId, part ?? ""],
    queryFn: async () =>
      unwrap(
        await api.GET("/api/v1/games/{game}/snapshots/{snapshot}", {
          params: {
            path: { game: slug, snapshot: snapshotId },
            query: part === undefined ? {} : { part },
          },
        }),
      ),
    enabled: slug.length > 0 && snapshotId.length > 0,
  });
}

export function useRecaps(slug: string) {
  return useQuery({
    queryKey: ["games", slug, "recaps"],
    queryFn: async () =>
      unwrap(await api.GET("/api/v1/games/{game}/recaps", { params: { path: { game: slug } } })),
    enabled: slug.length > 0,
    refetchInterval: useAutoRefreshInterval(),
  });
}

export function useRecap(slug: string, name: string) {
  return useQuery({
    queryKey: ["games", slug, "recap", name],
    queryFn: async () =>
      unwrap(
        await api.GET("/api/v1/games/{game}/recaps/{recap}", {
          params: { path: { game: slug, recap: name } },
        }),
      ),
    enabled: slug.length > 0 && name.length > 0,
  });
}
