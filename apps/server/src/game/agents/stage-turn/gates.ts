import { normalizeEntityName } from "../../entity-identity/normalize";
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

/** 通路文本变更：只改名字与现状，不改布景与拓扑；名字在全局通路命名空间内唯一。 */
export function computeGateChange(
  current: readonly GateEntry[],
  action: GateWrite,
  guard: (text: string, label: string) => void,
  otherGateNames: ReadonlySet<string> = new Set(),
): { gates: GateEntry[]; summary: string } {
  const gates = current.map((gate) => ({ ...gate }));
  const index = gates.findIndex((gate) => gate.key === action.targetGateKey);
  const target = gates[index];
  if (!target) {
    throw new GameError("invalid_action", `当前舞台没有这条通路: ${action.targetGateKey}`);
  }
  const name = gateText(action.name, guard, "通路 name");
  const normalizedName = normalizeEntityName(name);
  if (
    otherGateNames.has(normalizedName) ||
    gates.some(
      (gate, currentIndex) =>
        currentIndex !== index && normalizeEntityName(gate.name) === normalizedName,
    )
  ) {
    throw new GameError("invalid_action", `通路 name 重复：${name}。`);
  }
  const situation =
    action.situation === undefined
      ? undefined
      : gateText(action.situation, guard, "通路 situation");
  gates[index] = {
    id: target.id,
    seq: target.seq,
    key: target.key,
    name,
    ...(situation === undefined ? {} : { situation }),
  };
  return {
    gates,
    summary: target.name === name ? `更新通路：${name}` : `更新通路：${target.name} → ${name}`,
  };
}
