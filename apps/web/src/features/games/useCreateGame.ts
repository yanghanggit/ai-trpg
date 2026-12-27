import { unwrap } from "@ai-trpg/api-client/errors";
import { useMutation } from "@tanstack/react-query";
import { api } from "../../api/client";
import type { GameView } from "./useGameView";

export type CreateGameInput = {
  seed: string;
};

/** 建一局；服务端返回这一局的观看者投影，由调用页决定跳去哪里。 */
export function useCreateGame() {
  return useMutation({
    mutationFn: async (input: CreateGameInput): Promise<GameView> =>
      unwrap(
        await api.POST("/api/v1/games", {
          body: { seed: input.seed },
        }),
      ).view,
  });
}
