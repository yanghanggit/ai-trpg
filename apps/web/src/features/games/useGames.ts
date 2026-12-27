import { unwrap } from "@ai-trpg/api-client/errors";
import type { components } from "@ai-trpg/api-client/schema";
import { useQuery } from "@tanstack/react-query";
import { api } from "../../api/client";

export type GameSummary = components["schemas"]["GameSummary"];
export type GameListStatus = "active" | "closed";

/** 当前身份可见的局；省略 status 时含已关闭的局。 */
export function useGames(status?: GameListStatus) {
  return useQuery({
    queryKey: ["games", "mine", status ?? "all"],
    queryFn: async () =>
      unwrap(
        await api.GET("/api/v1/games", {
          params: { query: status === undefined ? {} : { status } },
        }),
      ).games,
  });
}
