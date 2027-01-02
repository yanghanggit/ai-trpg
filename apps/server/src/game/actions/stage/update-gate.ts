import type { ToolDefinition } from "../../../llm/types";
import type { TraceContext } from "../../../var-files/trace";
import { GameError } from "../../errors";
import { entityTextError } from "../../kernel/entity-text";
import type { StageAction } from "../../kernel/stage-action";
import type { Executor, StageRow } from "../../persistence/rows";
import { setStageGates } from "../../persistence/stages";
import { STAGE_ACTION_TOOL_NAMES } from "../tool-names";
import { recordStageEvent } from "./record-event";

export type GateEntry = {
  id: string;
  seq: number;
  key: string;
  name: string;
  situation?: string;
};
export type GateWrite = Extract<StageAction, { kind: "update_gate" }>;

export function isGateWrite(action: StageAction): action is GateWrite {
  return action.kind === "update_gate";
}

export function buildUpdateGateTool(availableGateKeys: readonly string[]): ToolDefinition {
  return {
    type: "function",
    function: {
      name: STAGE_ACTION_TOOL_NAMES.update_gate,
      description:
        "改写一条通路的现状（situation）；通路 key 与名字创建后冻结，挂载道具（含布景）与拓扑不可改写。注意这里是抽象通路本身，不是它上面的布景道具。",
      parameters: {
        type: "object",
        properties: {
          targetGateKey: {
            type: "string",
            description: "要改写的通路 key",
            ...(availableGateKeys.length > 0 ? { enum: [...availableGateKeys] } : {}),
          },
          situation: {
            type: "string",
            description:
              "改写后的通路现状；把当前状态与本回合变化合成一句完整快照，省略或空串表示没有现状",
          },
        },
        required: ["targetGateKey"],
      },
    },
  };
}

export function parseUpdateGate(args: Record<string, unknown>): StageAction {
  const targetGateKey = typeof args.targetGateKey === "string" ? args.targetGateKey.trim() : "";
  if (targetGateKey.length === 0) {
    throw new GameError(
      "invalid_action",
      `${STAGE_ACTION_TOOL_NAMES.update_gate} 需要非空 targetGateKey`,
    );
  }
  const situation = typeof args.situation === "string" ? args.situation.trim() : "";
  return {
    kind: "update_gate",
    targetGateKey,
    ...(situation.length > 0 ? { situation } : {}),
  };
}

function gateText(
  text: string,
  guard: (text: string, label: string) => void,
  what: string,
): string {
  const value = text.trim();
  const error = entityTextError(value, what);
  if (error !== undefined) {
    throw new GameError("invalid_action", error);
  }
  guard(value, what);
  return value;
}

/** 通路现状变更：只改 situation，不改冻结的 key / name，也不动挂载道具与拓扑。 */
export function computeGateChange(
  current: readonly GateEntry[],
  action: GateWrite,
  guard: (text: string, label: string) => void,
): { gates: GateEntry[]; summary: string } {
  const gates = current.map((gate) => ({ ...gate }));
  const index = gates.findIndex((gate) => gate.key === action.targetGateKey);
  const target = gates[index];
  if (!target) {
    throw new GameError("invalid_action", `当前舞台没有这条通路: ${action.targetGateKey}`);
  }
  const situation =
    action.situation === undefined
      ? undefined
      : gateText(action.situation, guard, "通路 situation");
  gates[index] = {
    id: target.id,
    seq: target.seq,
    key: target.key,
    name: target.name,
    ...(situation === undefined ? {} : { situation }),
  };
  return {
    gates,
    summary: `更新通路：${target.name}`,
  };
}

export async function applyUpdateGate(
  tx: Executor,
  input: {
    gameId: string;
    stage: StageRow;
    action: GateWrite;
    gateChange: { gates: GateEntry[]; summary: string };
    trace: TraceContext | undefined;
  },
): Promise<void> {
  const { gameId, stage, action, gateChange, trace } = input;
  await setStageGates(tx, stage.id, gateChange.gates);
  await recordStageEvent(tx, {
    gameId,
    stageId: stage.id,
    content: `${stage.name}的通路发生了变化。\n${gateChange.summary}`,
    meta: { eventKind: "gate_change" },
    actionKind: action.kind,
    trace,
  });
}
