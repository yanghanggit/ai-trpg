import { type components, unwrap } from "@ai-trpg/api-client";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect } from "react";
import { api } from "../../api/client";

/** 顺位：控制面投影，页面读它判断「轮到谁、谁来动」。 */
export type ActionOrder = components["schemas"]["ActionOrder"];

/** 读当前进行中的顺位；没有就回 null，不是错误。 */
export function useActionOrder(game: string) {
  return useQuery({
    queryKey: ["games", game, "action-order"],
    queryFn: async () =>
      unwrap(
        await api.GET("/api/v1/games/{game}/action-orders/current", {
          params: { path: { game } },
        }),
      ).order,
    // 顺位会随别人的回合变；这一页开着时按间隔刷新，免得一直显示旧的名次。
    refetchInterval: 2_000,
  });
}

/** 开一条顺位：先后由服务端排，客户端只选布局；布局在这一刻定死。 */
export function useCreateActionOrder(game: string, strategy: "line" | "lanes" = "lanes") {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async () =>
      unwrap(
        await api.POST("/api/v1/games/{game}/action-orders", {
          params: { path: { game } },
          body: { strategy },
        }),
      ).order,
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["games", game, "action-order"] });
    },
  });
}

/**
 * 顺位是客户端编排的标尺：这一局还没有，就用它开一条。
 *
 * 开一条顺位只按此刻的敏捷排一次快照，不算推进世界，所以页面一打开就可以要——
 * 卡片上的「顺序」要靠它才存在。走完一遍、上一条被删掉之后，这里会再开一条：
 * 五步循环的第五步就落在这个 effect 上。
 *
 * 失败不重试：`isError` 一起挡在条件里，一次开不成就停手，不把页面变成重试循环。
 * 撞上「已有进行中的顺位」只说明并发请求先开了，重读一次就能拿到同一条。
 */
export function useEnsureActionOrder(game: string, enabled: boolean) {
  const order = useActionOrder(game);
  const create = useCreateActionOrder(game);
  const { mutate, isPending, isError } = create;

  useEffect(() => {
    if (!enabled || isPending || isError || order.isPending || order.isError) {
      return;
    }
    if (order.data !== null) {
      return;
    }
    mutate();
  }, [enabled, mutate, isPending, isError, order.data, order.isError, order.isPending]);

  return order;
}
