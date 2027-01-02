import type { ToolDefinition } from "../../../llm/types";
import type { TraceContext } from "../../../var-files/trace";
import { GameError } from "../../errors";
import { parseStageSeq, type StageSeq } from "../../kernel/addressing/refs";
import type { StageAction } from "../../kernel/stage-action";
import { openPassage } from "../../persistence/edges";
import type { Executor, StageRow, WorldRow } from "../../persistence/rows";
import { STAGE_ACTION_TOOL_NAMES } from "../tool-names";
import { recordStageEvent } from "./record-event";

/** 候选只含本舞台已声明、仍未开启的邻边。 */
export function buildOpenPassageTool(sealedStageSeqs: readonly StageSeq[]): ToolDefinition {
  return {
    type: "function",
    function: {
      name: STAGE_ACTION_TOOL_NAMES.open_passage,
      description: `把本舞台通往某个尚未开启的相邻舞台的通道打开，算本回合的一条写库动作。`,
      parameters: {
        type: "object",
        properties: {
          targetStageSeq: {
            type: "integer",
            description: "要打开通道的相邻舞台序号；只能从尚未开启的通道中选择",
            ...(sealedStageSeqs.length > 0 ? { enum: [...sealedStageSeqs] } : {}),
          },
        },
        required: ["targetStageSeq"],
      },
    },
  };
}

export function parseOpenPassage(args: Record<string, unknown>): StageAction {
  const targetStageSeq = parseStageSeq(
    args.targetStageSeq,
    `${STAGE_ACTION_TOOL_NAMES.open_passage} 的 targetStageSeq`,
  );
  return { kind: "open_passage", targetStageSeq };
}

export async function applyOpenPassage(
  tx: Executor,
  input: {
    gameId: string;
    world: WorldRow;
    stage: StageRow;
    target: StageRow;
    action: Extract<StageAction, { kind: "open_passage" }>;
    trace: TraceContext | undefined;
  },
): Promise<void> {
  const { gameId, world, stage, target, action, trace } = input;
  const opened = await openPassage(tx, world.id, stage.id, target.id);
  if (!opened) {
    throw new GameError("invalid_state", `没有通往 ${target.name} 的未开启通道: ${stage.name}`);
  }
  const gate = stage.gates.find((candidate) => candidate.key === opened.gateKey);
  await recordStageEvent(tx, {
    gameId,
    stageId: stage.id,
    content: `${stage.name}通往${target.name}的通道开启了${gate ? `（${gate.name}）` : ""}。`,
    meta: { eventKind: "passage_change", targetStageId: target.id },
    actionKind: action.kind,
    trace,
  });
}
