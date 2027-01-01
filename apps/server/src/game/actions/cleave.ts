import type { ToolDefinition } from "../../llm/types";
import type { TraceContext } from "../../var-files/trace";
import { GameError } from "../errors";
import { applyHitSettlement } from "../hit-settlement/apply";
import { settleHit } from "../hit-settlement/settle";
import { buildHitActorSnapshot } from "../hit-settlement/snapshot";
import type { HitResult } from "../hit-settlement/types";
import { toItemState } from "../item-state/project";
import { grantOf } from "../item-state/slots";
import type { CleaveAction } from "../kernel/actor-action";
import type { AddressLookup } from "../kernel/addressing/projection";
import { parseSignatureSeq, type SignatureSeq } from "../kernel/addressing/refs";
import { type AffixStaticEntry, type AffixStaticResult, hasAffixesFor } from "../kernel/affixes";
import { assertNotSelf, resolveEquippedItems } from "../lookup";
import type { ActorRow, ActorWithStageRow, Executor } from "../persistence/rows";
import type { RuleSnapshot } from "../values/rule-snapshot";
import { ACTION_TOOL_NAMES } from "./tool-names";
import type { ResolvedCleave } from "./types";

/**
 * 武器动作：一次挥击命中多个目标，动作本身不带道具参数，武器隐式来自 `weapon` 槽。
 *
 * 上限由武器的 `maxTargets` 给出；工具形状里写 `maxItems` 只是给模型看的形状，
 * 真正的约束在 `resolveCleave` 里按武器行复核一次。
 */
export function buildCleaveTool(
  targetSignatureSeqs: readonly SignatureSeq[],
  maxTargets: number,
): ToolDefinition {
  return {
    type: "function",
    function: {
      name: ACTION_TOOL_NAMES.cleave,
      description: "用装备的武器同时攻击同舞台的多个角色。",
      parameters: {
        type: "object",
        properties: {
          targets: {
            type: "array",
            items: {
              type: "integer",
              description: "要攻击的同舞台角色目标序号；尸体也可以",
              ...(targetSignatureSeqs.length > 0 ? { enum: [...targetSignatureSeqs] } : {}),
            },
            minItems: 1,
            maxItems: maxTargets,
            description: `这次横扫的目标，按顺序结算；最多 ${maxTargets} 个`,
          },
        },
        required: ["targets"],
      },
    },
  };
}

/**
 * 目标允许写成任意多条的列表；解析只做形状校验，不给数量上限。
 *
 * 上限属于武器，不属于动作语法：解析层拿不到武器，硬编码一个数字会让两处规则打架。
 */
export function parseCleave(args: Record<string, unknown>): CleaveAction {
  const raw = args.targets;
  if (!Array.isArray(raw)) {
    throw new GameError("invalid_action", `${ACTION_TOOL_NAMES.cleave} 需要非空的 targets 列表`);
  }
  const targetSignatureSeqs = raw.map((value) =>
    parseSignatureSeq(value, `${ACTION_TOOL_NAMES.cleave} 的 targets`),
  );
  if (targetSignatureSeqs.length === 0) {
    throw new GameError("invalid_action", `${ACTION_TOOL_NAMES.cleave} 需要非空的 targets 列表`);
  }
  return { kind: "cleave", targetSignatureSeqs };
}

/**
 * 目标不要求存活：尸体也能被扫到，伤害结算会在 `isAlive` 处空转；
 * 唯一的存活要求是行动者自己。
 *
 * 武器由 `grantOf` 定位，必须声明 `cleave` 词缀，且带 `maxTargets` 约束目标数。
 * `maxTargets` 之外还有两条静态约束：目标不能重复、不能包含自己。
 */
export async function resolveCleave(
  executor: Executor,
  stage: ResolvedCleave["stage"],
  actorRow: ActorWithStageRow,
  action: CleaveAction,
  targets: readonly ActorRow[],
): Promise<ResolvedCleave> {
  const equipped = await resolveEquippedItems(executor, actorRow.actor);
  // 授予只看穿戴槽里的道具：用已取出的装备行拼最小状态视图。
  const grant = grantOf(
    { equipment: actorRow.actor.equipment, items: equipped.map(toItemState) },
    "cleave",
  );
  const item = grant ? equipped.find((row) => row.seq === grant.itemSeq) : undefined;
  if (!item) {
    throw new GameError("invalid_action", "没有能提供 cleave 的装备（weapon 槽）");
  }
  // 横扫有自己的触发：同一个动作最多引用一件道具，后果全由该触发的词缀承担。
  if (!hasAffixesFor(item, "cleave")) {
    throw new GameError("invalid_action", `weapon 槽的武器没有横扫词缀: ${item.name}`);
  }
  if (targets.length === 0) {
    throw new GameError("invalid_action", `${ACTION_TOOL_NAMES.cleave} 需要至少一个目标`);
  }
  if (targets.length > item.maxTargets) {
    throw new GameError(
      "invalid_action",
      `${item.name} 一次最多横扫 ${item.maxTargets} 个目标，实际给了 ${targets.length} 个`,
    );
  }
  for (const target of targets) {
    assertNotSelf(target, actorRow.actor.id);
  }
  const unique = new Set(targets.map((target) => target.id));
  if (unique.size !== targets.length) {
    throw new GameError("invalid_action", `${ACTION_TOOL_NAMES.cleave} 的目标不能重复`);
  }
  return { kind: "cleave", action, stage, targets: [...targets], item };
}

/** 横扫的静态结果：逐目标的命中与结构化事实，供推理端按角色对齐。 */
export type CleaveResult = {
  feedback: string;
  staticResult?: AffixStaticResult;
  outcomes: readonly HitResult[];
};

/**
 * 应用 cleave：共享一份发起者快照，逐目标各结算一次。
 *
 * 快照在横扫开始时一次生成，之后不再回库；每个目标按自己的格挡与剩余生命结算，
 * 因此不会出现「一次横扫只算总伤害」。
 */
export async function applyCleave(
  executor: Executor,
  gameId: string,
  actorRow: ActorWithStageRow,
  resolved: ResolvedCleave,
  now: Date,
  address: AddressLookup,
  ambush = false,
  rules: RuleSnapshot,
  trace?: TraceContext,
): Promise<CleaveResult> {
  const initiator = await buildHitActorSnapshot({
    executor,
    actor: actorRow.actor,
    role: "initiator",
    mode: "armed",
    concealed: ambush,
    rules,
    instrument: resolved.item,
  });
  const lines: string[] = [];
  const outcomes: HitResult[] = [];
  const entries: AffixStaticEntry[] = [];
  for (const target of resolved.targets) {
    const affected = await buildHitActorSnapshot({
      executor,
      actor: target,
      role: "affected",
      mode: "armed",
      concealed: false,
      rules,
    });
    const outcome = settleHit({
      action: "cleave",
      initiator,
      affected,
      item: resolved.item,
      rules,
      ambush,
    });
    const applied = await applyHitSettlement({
      executor,
      gameId,
      stage: resolved.stage,
      address,
      now,
      action: "cleave",
      itemName: resolved.item.name,
      initiator,
      affected,
      outcome,
      ...(trace ? { trace } : {}),
    });
    lines.push(applied.feedback);
    entries.push(applied.staticEntry);
    if (applied.hit) {
      outcomes.push(applied.hit);
    }
  }
  // 逐目标的句子并排；一次横扫是一条行动事实。
  return {
    feedback: lines.join("\n"),
    ...(entries.length > 0 ? { staticResult: { entries } } : {}),
    outcomes,
  };
}
