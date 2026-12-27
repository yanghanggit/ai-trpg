import { unwrap } from "@ai-trpg/api-client/errors";
import type { components } from "@ai-trpg/api-client/schema";
import { useQuery } from "@tanstack/react-query";
import { api } from "../../api/client";

export type GameSnapshotEntry = components["schemas"]["GameSnapshotEntry"];

/** 存档列表项。 */
export type GameSnapshotSummary = Pick<GameSnapshotEntry, "snapshotId" | "createdAt">;

/** 某一局的快照清单；`game` 为空时不请求。 */
export function useGameSnapshots(game: string | undefined) {
  const slug = game ?? "";
  return useQuery({
    queryKey: ["games", slug, "snapshots"],
    queryFn: async () => {
      const snapshots = unwrap(
        await api.GET("/api/v1/games/{game}/snapshots", {
          params: { path: { game: slug } },
        }),
      ).snapshots;
      return [...snapshots].sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    },
    enabled: slug.length > 0,
  });
}
