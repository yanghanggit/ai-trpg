import { type components, unwrap } from "@ai-trpg/api-client";
import { useQuery } from "@tanstack/react-query";
import { api } from "../../api/client";

/** 契约里的可用动作；来源、候选与上限都由服务端算好，页面不再推导。 */
export type ViewerAction = components["schemas"]["ViewerAction"];

/**
 * 某个角色此刻能用的动作。
 *
 * 观看者自己是谁由容器给（投影里有），所以这里显式传 actor，不靠服务端猜默认玩家。
 * 换装、捡起道具都会改变这份清单，所以它单列一个 query key，与观看者投影分开重读。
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
