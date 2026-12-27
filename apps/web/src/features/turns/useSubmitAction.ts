import type { PlayerTurn } from "@ai-trpg/api-client/orchestration";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { runTurnAndWait } from "./advance";

/**
 * 提交一次玩家动作：入队一个回合、等它到终态，再把这一局的读法整片放掉。
 *
 * 穿脱也算一次提交（换装触发外观重算）；按前缀放，不逐个列 key。
 */
export function useSubmitAction(game: string, actor: string) {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: (turn: PlayerTurn) => runTurnAndWait(game, { kind: "player", actor, turn }),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ["games", game] });
    },
  });
}
