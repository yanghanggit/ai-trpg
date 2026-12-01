import { useMutation, useQueryClient } from "@tanstack/react-query";
import { runTurnAndWait } from "./advance";
import type { PlayerAction } from "./api";

/**
 * 提交一次玩家动作：入队一个回合、等它到终态，再把被它改过的读法放掉。
 *
 * 一次提交就是一个回合——穿脱也算，因为换装会触发外观重算，旁人看得见。
 * 所以三条读法都要重读：世界（外观与属性）、可用动作（拿上武器才有挥击）、顺位（计数 +1）。
 */
export function useSubmitAction(game: string, actor: string) {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: (action: PlayerAction) => runTurnAndWait(game, { kind: "player", actor, action }),
    onSuccess: async () => {
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["games", game, "view"] }),
        queryClient.invalidateQueries({ queryKey: ["games", game, "actions"] }),
        queryClient.invalidateQueries({ queryKey: ["games", game, "action-order"] }),
      ]);
    },
  });
}
