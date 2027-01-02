import type { ToolDefinition } from "../../../llm/types";
import { type TraceContext, traceEvent } from "../../../var-files/trace";
import { claimIdentity } from "../../entity-identity/registry";
import { GameError } from "../../errors";
import type { StageStatusEffectOutcome } from "../../kernel/game-state";
import { statusEffectChangeText } from "../../kernel/observation-text/action";
import type { StageAction } from "../../kernel/stage-action";
import {
  type StatusEffect,
  statusEffectParticipatesInAppearance,
} from "../../kernel/status-effects";
import { appendSelfObservation } from "../../observations/direct";
import { setActorStatusEffects } from "../../persistence/actors";
import type { ActorRow, Executor, StageRow } from "../../persistence/rows";
import { STAGE_ACTION_TOOL_NAMES } from "../tool-names";
import { recordStageEvent } from "./record-event";

/**
 * 施予状态效果：目标限同舞台角色，效果定义照记忆里的开场简报抄。
 */
export function buildAddStatusEffectTool(input: {
  targetActorKeys: readonly string[];
}): ToolDefinition {
  return {
    type: "function",
    function: {
      name: STAGE_ACTION_TOOL_NAMES.add_status_effect,
      description:
        "给本舞台的一个角色施予一条状态效果，算本回合的一条写库动作。效果的定义必须照记忆里开场简报给出的抄，不要自己编；目标身上已经有同 key 的效果时，这一步只刷新它的剩余时长。",
      parameters: {
        type: "object",
        properties: {
          targetActorKey: {
            type: "string",
            description: "要施予的目标：同舞台角色的角色 key",
            ...(input.targetActorKeys.length > 0 ? { enum: [...input.targetActorKeys] } : {}),
          },
          statusEffectKey: { type: "string", description: "效果的稳定 key，照开场简报抄" },
          statusEffectName: { type: "string", description: "效果的名字，照开场简报抄" },
          statusEffectContent: {
            type: "string",
            description: "写给当事人的规则文本，照开场简报抄",
          },
          statusEffectDuration: {
            type: "integer",
            description: "剩余 actor 回合数：照开场简报抄，-1 表示不会自己消退",
          },
          statusEffectAppearance: {
            type: "string",
            description: "看得见的样子，一句；开场简报没给就不填",
          },
          statusEffectMode: {
            type: "string",
            enum: ["static", "agent"],
            description:
              "谁来结算：static 是引擎按固定数值，agent 是每回合由推理端按规则文本判定；开场简报没给就不填",
          },
        },
        required: [
          "targetActorKey",
          "statusEffectKey",
          "statusEffectName",
          "statusEffectContent",
          "statusEffectDuration",
        ],
      },
    },
  };
}

export function parseAddStatusEffect(args: Record<string, unknown>): StageAction {
  const text = (value: unknown): string => (typeof value === "string" ? value.trim() : "");
  const targetActorKey = text(args.targetActorKey);
  const key = text(args.statusEffectKey);
  const name = text(args.statusEffectName);
  const content = text(args.statusEffectContent);
  const appearance = text(args.statusEffectAppearance);
  const duration =
    typeof args.statusEffectDuration === "number" ? args.statusEffectDuration : Number.NaN;
  const mode =
    args.statusEffectMode === "agent"
      ? "agent"
      : args.statusEffectMode === "static"
        ? "static"
        : undefined;
  if (
    targetActorKey.length === 0 ||
    key.length === 0 ||
    name.length === 0 ||
    content.length === 0 ||
    !Number.isInteger(duration)
  ) {
    throw new GameError(
      "invalid_action",
      `${STAGE_ACTION_TOOL_NAMES.add_status_effect} 需要 targetActorKey 与完整的 statusEffectKey / statusEffectName / statusEffectContent / statusEffectDuration`,
    );
  }
  return {
    kind: "add_status_effect",
    targetActorKey,
    statusEffect: {
      key,
      name,
      content,
      duration,
      ...(appearance.length === 0 ? {} : { appearance }),
      ...(mode === undefined ? {} : { mode }),
    },
  };
}

/** 一条已解析好的施予：谁、哪条效果。 */
export type StageStatusEffectChange = {
  action: Extract<StageAction, { kind: "add_status_effect" }>;
  actor: ActorRow;
  statusEffect: StatusEffect;
};

/** 本回合已经落上的效果：一个人可能被施予多次，后一次必须看得见前一次。 */
export type StageStatusEffectState = Map<string, StatusEffect[]>;

/** 落账一条施予：刷新只改时长、不认新名字；返回值决定是否补外观重算。 */
export async function applyStatusEffectChange(
  tx: Executor,
  input: {
    gameId: string;
    stage: StageRow;
    change: StageStatusEffectChange;
    statusEffectState: StageStatusEffectState;
    trace: TraceContext | undefined;
  },
): Promise<StageStatusEffectOutcome> {
  const { gameId, stage, change, statusEffectState, trace } = input;
  const { actor, statusEffect: incoming } = change;
  const current = statusEffectState.get(actor.id) ?? [...actor.statusEffects];
  const carried = current.find((item) => item.key === incoming.key);

  // 刷新只改时长，其余字段以已挂着的那条为准。
  if (carried !== undefined) {
    const outcome = (state: StageStatusEffectOutcome["change"]): StageStatusEffectOutcome => ({
      actorId: actor.id,
      actorName: actor.name,
      statusEffectName: carried.name,
      change: state,
      appearanceChanged: false,
    });
    // 时长相同：不写库、不写事件、不写观察。
    if (carried.duration === incoming.duration) {
      await traceEvent(trace, {
        event: "applied",
        actionKind: change.action.kind,
        feedback: `${carried.name} 已在 ${actor.name} 身上，时长未变`,
      });
      return outcome("unchanged");
    }
    // 补登记已挂着的那条：开发期直挂的效果没经过这里占名。
    await claimIdentity(tx, {
      gameId,
      kind: "statusEffect",
      key: carried.key,
      name: carried.name,
      errorCode: "invalid_action",
    });
    const next = current.map((item) =>
      item.key === carried.key ? { ...item, duration: incoming.duration } : item,
    );
    statusEffectState.set(actor.id, next);
    await setActorStatusEffects(tx, actor.id, next, new Date());
    await recordStageEvent(tx, {
      gameId,
      stageId: stage.id,
      content: `${stage.name}：${actor.name}身上的「${carried.name}」还没有消退。`,
      meta: {
        eventKind: "status_effect_change",
        targetActorId: actor.id,
        statusEffectName: carried.name,
        statusEffectChange: "refreshed",
      },
      actionKind: change.action.kind,
      trace,
    });
    await appendSelfObservation(
      tx,
      gameId,
      stage.id,
      actor.id,
      statusEffectChangeText(carried.name, carried.content, "refreshed"),
      { statusEffectName: carried.name, statusEffectChange: "refreshed" },
      trace,
    );
    return outcome("refreshed");
  }

  await claimIdentity(tx, {
    gameId,
    kind: "statusEffect",
    key: incoming.key,
    name: incoming.name,
    errorCode: "invalid_action",
  });
  const next = [...current, incoming];
  statusEffectState.set(actor.id, next);
  await setActorStatusEffects(tx, actor.id, next, new Date());
  await recordStageEvent(tx, {
    gameId,
    stageId: stage.id,
    content: `${stage.name}：${actor.name}身上的「${incoming.name}」多了一条。`,
    meta: {
      eventKind: "status_effect_change",
      targetActorId: actor.id,
      statusEffectName: incoming.name,
      statusEffectChange: "added",
    },
    actionKind: change.action.kind,
    trace,
  });
  await appendSelfObservation(
    tx,
    gameId,
    stage.id,
    actor.id,
    statusEffectChangeText(incoming.name, incoming.content, "added"),
    { statusEffectName: incoming.name, statusEffectChange: "added" },
    trace,
  );
  return {
    actorId: actor.id,
    actorName: actor.name,
    statusEffectName: incoming.name,
    change: "added",
    appearanceChanged: statusEffectParticipatesInAppearance(incoming),
  };
}
