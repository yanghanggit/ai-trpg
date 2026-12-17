import { type components, unwrap } from "@ai-trpg/api-client";
import { useQuery } from "@tanstack/react-query";
import { api } from "../../api/client";

/** 一个舞台的在场名单（`GameStageMap.stages`）：id、真名、编号与隐匿，是世界状态。 */
export type StageRoster = components["schemas"]["GameStageMap"]["stages"][number];

/** 查一个舞台的真名；名单没读到或查不到时给 null。 */
export type StageTrueNameOf = (stageId: string) => string | null;

/** 真名的几种查法：本舞台、全名单、按编号、按舞台 id。 */
export type TrueNames = {
  /** 本舞台的 actorId。 */
  ofActor: (actorId: string) => string | null;
  /** 全名单的 actorId。 */
  ofAnyActor: (actorId: string) => string | null;
  /** 全名单的签名编号。 */
  ofHandle: (handle: string) => string | null;
  /** 全名单的舞台名。 */
  ofStage: (stageId: string) => string | null;
};

/**
 * 全舞台的在场名单：世界状态，进页面读一次；回合推进后的刷新走 `advance`。
 */
export function useStageRoster(game: string) {
  return useQuery({
    queryKey: ["games", game, "stage-map"],
    queryFn: async () =>
      unwrap(await api.GET("/api/v1/games/{game}/stage-map", { params: { path: { game } } }))
        .stages,
    enabled: game.length > 0,
  });
}

/** 名单里的真名；没有这个舞台就返回 `null`。 */
export function trueNamesIn(
  roster: readonly StageRoster[] | undefined,
  stageId: string,
): TrueNames | null {
  const row = roster?.find((entry) => entry.id === stageId);
  if (row === undefined) {
    return null;
  }
  const actors = new Map(row.actors.map((actor) => [actor.id, actor.name]));
  const anywhere = new Map(
    (roster ?? []).flatMap((entry) => entry.actors.map((actor) => [actor.id, actor.name] as const)),
  );
  const handles = new Map(
    (roster ?? []).flatMap((entry) =>
      entry.actors.map((actor) => [actor.handle, actor.name] as const),
    ),
  );
  const stages = new Map((roster ?? []).map((entry) => [entry.id, entry.name]));
  return {
    ofActor: (actorId) => actors.get(actorId) ?? null,
    ofAnyActor: (actorId) => anywhere.get(actorId) ?? null,
    ofHandle: (handle) => handles.get(handle) ?? null,
    ofStage: (stageId) => stages.get(stageId) ?? null,
  };
}
