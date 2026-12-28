/** 直驱补跑：收完已宣布、还没到终态的尸体。 */

import type { Database } from "../db/pool";
import type { DeathSettlement } from "../game/kernel/death";
import { listCorpseTasks, markCorpseTaskFinished } from "../game/persistence/corpse-tasks";
import { getGameMeta } from "../game/persistence/games";
import type { ChatCompletionService } from "../llm/protocol";
import { type CorpseTaskOptions, corpseFailureText, settleCorpsePhases } from "./corpse-settle";

export type SettledCorpse = {
  actorName: string;
  settlement: DeathSettlement;
  /** 任务行的终态原因；三段都没失败时为 null。 */
  error: string | null;
};

/**
 * 扫任务表而不是某次行动的结果：刚宣布的与上次断在收尾之前的都在里面。
 */
export async function settlePendingCorpses(
  db: Database,
  gameRef: string,
  service: ChatCompletionService,
  options: CorpseTaskOptions = {},
): Promise<SettledCorpse[]> {
  const game = await getGameMeta(db, gameRef);
  const tasks = await listCorpseTasks(db, game.id, {
    includeFinished: false,
    announcedOnly: true,
  });
  const settled: SettledCorpse[] = [];
  for (const task of tasks) {
    const settlement = await settleCorpsePhases(db, game.id, task, service, options);
    const error = corpseFailureText(settlement);
    await markCorpseTaskFinished(db, task.id, { error });
    settled.push({ actorName: task.actorName, settlement, error });
  }
  return settled;
}
