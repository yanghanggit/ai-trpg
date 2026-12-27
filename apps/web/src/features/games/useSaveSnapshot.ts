import { unwrap } from "@ai-trpg/api-client/errors";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { api } from "../../api/client";

/** 把当前局存档；成功后刷新这一局的存档列表。 */
export function useSaveSnapshot(game: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (): Promise<void> => {
      unwrap(
        await api.POST("/api/v1/games/{game}/snapshot", {
          params: { path: { game } },
          body: {},
        }),
      );
    },
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["games", game, "snapshots"] }),
  });
}
