import { ApiError, unwrap } from "@ai-trpg/api-client/errors";
import type { components } from "@ai-trpg/api-client/schema";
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
 * 每次读到空顺位只开一次请求（挡住 StrictMode 的双次 effect）；撞上并发创建（409）
 * 重读已有那条，其余失败等下一次轮询再试。
 */
export function useEnsureActionOrder(game: string, enabled: boolean) {
  const queryClient = useQueryClient();
  const order = useActionOrder(game);
  const { mutate } = useCreateActionOrder(game);
  const creating = useRef(false);
  const lastAttemptAt = useRef(0);

  useEffect(() => {
    if (!enabled || order.isPending || order.isError || order.data !== null) {
      return;
    }
    if (creating.current || lastAttemptAt.current === order.dataUpdatedAt) {
      return;
    }
    lastAttemptAt.current = order.dataUpdatedAt;
    creating.current = true;
    mutate(undefined, {
      onError: (error) => {
        if (error instanceof ApiError && error.status === 409) {
          void queryClient.invalidateQueries({
            queryKey: ["games", game, "action-order"],
          });
        }
      },
      onSettled: () => {
        creating.current = false;
      },
    });
  }, [
    enabled,
    game,
    mutate,
    order.data,
    order.dataUpdatedAt,
    order.isError,
    order.isPending,
    queryClient,
  ]);

  return order;
}
