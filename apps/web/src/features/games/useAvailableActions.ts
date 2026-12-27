import { unwrap } from "@ai-trpg/api-client/errors";
import type { components } from "@ai-trpg/api-client/schema";
import { useQuery } from "@tanstack/react-query";
import { api } from "../../api/client";

/** 契约里的可用动作；来源、候选与上限都由服务端算好，页面不再推导。 */
export type ViewerAction = components["schemas"]["ViewerAction"];

/**
 * 某个角色此刻能用的动作：界面的兜底读数，手牌只是它的子集。
 *
 * actor 由调用方给（不靠服务端猜默认角色）。世界一变就要重读，所以跟着
 * `["games", game]` 前缀一起放掉。
 */
export function useAvailableActions(slug: string, actor: string) {
  return useQuery({
    queryKey: ["games", slug, "actions", actor],
    queryFn: async () =>
      unwrap(
        await api.GET("/api/v1/games/{game}/actors/{actor}/actions", {
          params: { path: { game: slug, actor } },
        }),
      ).actions,
    enabled: slug.length > 0 && actor.length > 0,
  });
}
