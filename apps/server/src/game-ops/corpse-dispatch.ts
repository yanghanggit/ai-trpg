/** 已宣布尸体的收尾分发：`inline` 当场跑模型，`job` 入队。只执行调度，判定在 `death-after-turn`。 */

import type { Database } from "../db/pool";
import type { ChatCompletionService } from "../llm/protocol";
import type { Logger } from "../logging";
import type { TraceContext } from "../var-files/trace";
import { tryEnqueueCorpseTasks } from "./corpse-jobs";
import { type CorpseTaskOptions, settleDeclaredDeaths } from "./corpse-settle";
import type { DeclaredDeath } from "./death-report";

export type CorpseDispatchParams =
  | ({ dispatch: "inline"; service: ChatCompletionService } & CorpseTaskOptions)
  | { dispatch: "job"; logger?: Logger; trace?: TraceContext };

export async function dispatchDeclaredCorpses(
  db: Database,
  gameId: string,
  deaths: readonly DeclaredDeath[],
  params: CorpseDispatchParams,
): Promise<void> {
  if (params.dispatch === "inline") {
    await settleDeclaredDeaths(db, gameId, deaths, params.service, params);
    return;
  }
  await tryEnqueueCorpseTasks(db, gameId, params.logger);
}
