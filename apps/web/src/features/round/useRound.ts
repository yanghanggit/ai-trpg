import { ApiError, unwrap } from "@ai-trpg/api-client/errors";
import type { components } from "@ai-trpg/api-client/schema";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useRef } from "react";
import { api } from "../../api/client";

/** 行动轮读数：页面读它判断「轮到谁、谁来动」。 */
export type Round = components["schemas"]["Round"];

/** 读当前进行中的行动轮；没有就回 null，不是错误。 */
export function useRound(game: string) {
  return useQuery({
    queryKey: ["games", game, "round"],
    queryFn: async () =>
      unwrap(
        await api.GET("/api/v1/games/{game}/rounds/current", {
          params: { path: { game } },
        }),
      ).round,
    // 行动轮会随别人的回合变；这一页开着时按间隔刷新，免得一直显示旧的名次。
    refetchInterval: 2_000,
  });
}

/** 开一轮：先后由服务端排，布局由客户端选定并定死。 */
export function useCreateRound(game: string, layout: "line" | "lanes" = "lanes") {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async () =>
      unwrap(
        await api.POST("/api/v1/games/{game}/rounds", {
          params: { path: { game } },
          body: { layout },
        }),
      ).round,
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["games", game, "round"] });
    },
  });
}

/**
 * 行动轮是客户端编排的标尺：这一局还没有，就用它开一轮。
 *
 * 开一轮只按此刻的敏捷排一次回合顺位，不算推进世界，所以页面一打开就可以要——
 * 卡片上的「顺序」要靠它才存在。走完一轮、上一条被删掉之后，这里会再开一轮：
 * 五步循环的第五步就落在这个 effect 上。
 *
 * 每次读到没有进行中的行动轮只开一次请求（挡住 StrictMode 的双次 effect）；撞上并发创建（409）
 * 重读已有那条，其余失败等下一次轮询再试。
 */
export function useEnsureRound(game: string, enabled: boolean) {
  const queryClient = useQueryClient();
  const round = useRound(game);
  const { mutate } = useCreateRound(game);
  const creating = useRef(false);
  const lastAttemptAt = useRef(0);

  useEffect(() => {
    if (!enabled || round.isPending || round.isError || round.data !== null) {
      return;
    }
    if (creating.current || lastAttemptAt.current === round.dataUpdatedAt) {
      return;
    }
    lastAttemptAt.current = round.dataUpdatedAt;
    creating.current = true;
    mutate(undefined, {
      onError: (error) => {
        if (error instanceof ApiError && error.status === 409) {
          void queryClient.invalidateQueries({
            queryKey: ["games", game, "round"],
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
    round.data,
    round.dataUpdatedAt,
    round.isError,
    round.isPending,
    queryClient,
  ]);

  return round;
}
