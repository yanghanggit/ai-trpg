import { unwrap } from "@ai-trpg/api-client";
import { api } from "../../api/client";

/** 直接记下或覆盖称呼：只写自己的认知，不占回合。 */
export async function submitIdentityCognition(
  game: string,
  actor: string,
  target: string,
  name: string,
) {
  return unwrap(
    await api.POST("/api/v1/games/{game}/actors/{actor}/identities", {
      params: { path: { game, actor } },
      body: { identities: [{ target, name }] },
    }),
  );
}

/** 直接回忆路线：只写自己的认知，不占回合。 */
export async function submitRouteCognition(
  game: string,
  actor: string,
  routes: readonly { from?: string; to: string }[],
) {
  return unwrap(
    await api.POST("/api/v1/games/{game}/actors/{actor}/routes", {
      params: { path: { game, actor } },
      body: { routes: routes.map((route) => ({ ...route })) },
    }),
  );
}
