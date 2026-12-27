import { unwrap } from "@ai-trpg/api-client/errors";
import { useMutation } from "@tanstack/react-query";
import { api } from "../../api/client";

export type RestoreSnapshotInput = {
  game: string;
  snapshot: string;
};

/** 读旧档：服务端自动放弃源局并新建一局，返回新局 slug。 */
export function useRestoreSnapshot() {
  return useMutation({
    mutationFn: async ({ game, snapshot }: RestoreSnapshotInput): Promise<string> => {
      const result = unwrap(
        await api.POST("/api/v1/games/{game}/snapshots/{snapshot}/restore", {
          params: { path: { game, snapshot } },
          body: {},
        }),
      );
      const slug = result.game.slug;
      if (typeof slug !== "string" || slug.length === 0) {
        throw new Error("读档响应缺少新局 slug");
      }
      return slug;
    },
  });
}
