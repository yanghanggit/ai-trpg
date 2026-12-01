import { type components, unwrap } from "@ai-trpg/api-client";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useRef } from "react";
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

/** 开一条顺位：按敏捷现值排序由服务端算，客户端不传顺序。 */
export function useCreateActionOrder(game: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async () =>
      unwrap(
        await api.POST("/api/v1/games/{game}/action-orders", {
          params: { path: { game } },
        }),
      ).order,
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["games", game, "action-order"] });
    },
  });
}

/** 完成一条顺位：打标记，之后不再记数。 */
export function useCompleteActionOrder(game: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (order: string) =>
      unwrap(
        await api.POST("/api/v1/games/{game}/action-orders/{order}/complete", {
          params: { path: { game, order } },
        }),
      ).order,
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["games", game, "action-order"] });
    },
  });
}

/** 移除一条顺位：删行，条目级联。 */
export function useRemoveActionOrder(game: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (order: string) =>
      unwrap(
        await api.DELETE("/api/v1/games/{game}/action-orders/{order}", {
          params: { path: { game, order } },
        }),
      ).removed,
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["games", game, "action-order"] });
    },
  });
}

/**
 * 顺位是客户端编排的标尺：这一局还没有，就用它开一条。
 *
 * 开一条顺位只按此刻的敏捷排一次快照，不算推进世界，所以页面一打开就可以要——
 * 卡片上的「顺序」要靠它才存在。撞上「已有进行中的顺位」只说明别人先开了：
 * 那不是什么错误，重读一次就能拿到同一条，因此这里不重试、不报红。
 */
export function useEnsureActionOrder(game: string, enabled: boolean) {
  const order = useActionOrder(game);
  const create = useCreateActionOrder(game);
  // 只试一次：失败也不该把页面变成重试循环。
  const tried = useRef(false);
  const { mutate } = create;

  useEffect(() => {
    if (!enabled || tried.current || order.isPending || order.isError) {
      return;
    }
    if (order.data !== null) {
      return;
    }
    tried.current = true;
    mutate();
  }, [enabled, mutate, order.data, order.isError, order.isPending]);

  return order;
}
