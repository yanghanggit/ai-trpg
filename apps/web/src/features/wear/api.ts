import { unwrap } from "@ai-trpg/api-client/errors";
import type { Job } from "@ai-trpg/api-client/job";
import { waitForJob } from "@ai-trpg/api-client/orchestration";
import type { components } from "@ai-trpg/api-client/schema";
import { api } from "../../api/client";
import { fetchTurnJob } from "../turns/api";
import type { DraftRequest } from "../turns/turnPlan";

export type WearDraftView = components["schemas"]["WearDraft"];
export type WearPreview = components["schemas"]["WearDraftPreview"];

/** 一条草稿命令：道具按序号寻址，与玩家回合里的同名动作同形。 */
export type WearAction = { kind: "equip"; item: number } | { kind: "unequip"; item: number };

export async function createWearDraft(
  game: string,
  actor: string,
  action?: WearAction,
): Promise<WearDraftView> {
  return unwrap(
    await api.POST("/api/v1/games/{game}/actors/{actor}/wear-drafts", {
      params: { path: { game, actor } },
      body: action === undefined ? {} : { action },
    }),
  );
}

export async function editWearDraft(
  game: string,
  actor: string,
  draft: string,
  action: WearAction,
): Promise<WearDraftView> {
  return unwrap(
    await api.POST("/api/v1/games/{game}/actors/{actor}/wear-drafts/{draft}/edits", {
      params: { path: { game, actor, draft } },
      body: { action },
    }),
  );
}

export async function abandonWearDraft(game: string, actor: string, draft: string): Promise<void> {
  unwrap(
    await api.DELETE("/api/v1/games/{game}/actors/{actor}/wear-drafts/{draft}", {
      params: { path: { game, actor, draft } },
    }),
  );
}

/** 确认草稿并入队，等终态。 */
export async function confirmWearDraftAndWait(
  game: string,
  actor: string,
  draft: string,
  turn: DraftRequest,
): Promise<Job> {
  const { job } = unwrap(
    await api.POST("/api/v1/games/{game}/actors/{actor}/wear-drafts/{draft}/confirm", {
      params: { path: { game, actor, draft } },
      body: turn.actions.length === 0 ? {} : { actions: turn.actions },
    }),
  );
  return waitForJob(job, (jobId) => fetchTurnJob(game, jobId));
}
