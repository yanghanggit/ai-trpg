import { unwrap } from "@ai-trpg/api-client/errors";
import type { components } from "@ai-trpg/api-client/schema";
import { useQuery } from "@tanstack/react-query";
import { api } from "../../api/client";
import { displayActorName } from "./actorName";

/** 一个舞台的在场名单（`GameStageMap.stages`）：id、真名、舞台序号与 actor 签名序号，是世界状态。 */
export type StageRoster = components["schemas"]["GameStageMap"]["stages"][number];

/** 一个舞台的真名与舞台序号。 */
export type StageTrueName = { name: string; stageSeq: number };

/** 查一个舞台的真名与序号；名单没读到或查不到时给 null。 */
export type StageTrueNameOf = (stageId: string) => StageTrueName | null;

/** 真名的几种查法：本舞台、全名单、按签名序号、按舞台 id。 */
export type TrueNames = {
  /** 本舞台的 actorId。 */
  ofActor: (actorId: string) => string | null;
  /** 全名单的 actorId。 */
  ofAnyActor: (actorId: string) => string | null;
  /** 全名单的 actorId，写成带序号的展示名（`温娜#2`）。 */
  ofAnyActorLabel: (actorId: string) => string | null;
  /** 全名单的签名序号。 */
  ofSignatureSeq: (signatureSeq: number) => string | null;
  /** 全名单的舞台名与序号。 */
  ofStage: (stageId: string) => StageTrueName | null;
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
    (roster ?? []).flatMap((entry) => entry.actors.map((actor) => [actor.id, actor] as const)),
  );
  const seqs = new Map(
    (roster ?? []).flatMap((entry) =>
      entry.actors.map((actor) => [String(actor.signatureSeq), actor.name] as const),
    ),
  );
  const stages = new Map((roster ?? []).map((entry) => [entry.id, entry]));
  return {
    ofActor: (actorId) => actors.get(actorId) ?? null,
    ofAnyActor: (actorId) => anywhere.get(actorId)?.name ?? null,
    ofAnyActorLabel: (actorId) => {
      const actor = anywhere.get(actorId);
      return actor === undefined ? null : displayActorName(actor.name, actor.signatureSeq);
    },
    ofSignatureSeq: (signatureSeq) => seqs.get(String(signatureSeq)) ?? null,
    ofStage: (stageId) => {
      const stage = stages.get(stageId);
      return stage === undefined ? null : { name: stage.name, stageSeq: stage.stageSeq };
    },
  };
}
