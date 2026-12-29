import { GameError } from "../../errors";
import type { StageAction } from "../../kernel/actor-action";
import { entityTextError } from "../../kernel/entity-text";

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
