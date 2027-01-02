import { type TraceContext, traceEvent } from "../../../var-files/trace";
import type { StageEventMetadata } from "../../kernel/observation-text/types";
import type { StageAction } from "../../kernel/stage-action";
import { appendStageMemory } from "../../observations/direct";
import { appendPublicMessage } from "../../persistence/game-messages";
import type { Executor } from "../../persistence/rows";

/**
 * 一次舞台级事件的三个落点：公共事件、舞台记忆、轨迹。
 *
 * 仲裁的每个分支都要落这三样，顺序也固定；抽成一处，免得某个分支漏掉记忆或轨迹。
 */
export async function recordStageEvent(
  tx: Executor,
  input: {
    gameId: string;
    stageId: string;
    content: string;
    meta: StageEventMetadata;
    actionKind: StageAction["kind"];
    trace: TraceContext | undefined;
  },
): Promise<void> {
  await appendPublicMessage(tx, input.gameId, null, {
    kind: input.meta.eventKind,
    stageId: input.stageId,
    content: input.content,
  });
  await appendStageMemory(
    tx,
    input.gameId,
    input.stageId,
    `# 舞台事件\n${input.content}`,
    input.meta,
    input.trace,
  );
  await traceEvent(input.trace, {
    event: "applied",
    actionKind: input.actionKind,
    feedback: input.content,
  });
}
