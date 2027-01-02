import type { ToolDefinition } from "../../../llm/types";
import type { TraceContext } from "../../../var-files/trace";
import type { ActorTurnContext } from "../../agents/actor-turn/context";
import { GameError } from "../../errors";
import type { HitResult } from "../../hit-settlement/types";
import type { ActionGrant } from "../../item-state/slots";
import type { ActionKind, ActorAction } from "../../kernel/actor-action";
import type { AddressLookup } from "../../kernel/addressing/projection";
import { type SignatureSeq, stageSeqOf } from "../../kernel/addressing/refs";
import {
  type AffixesByTriggerKind,
  type AffixFollowUp,
  type AffixStaticResult,
  type AffixTriggerKind,
  agentAffixes,
} from "../../kernel/affixes";
import type {
  ActorRow,
  ActorWithStageRow,
  Executor,
  StageRow,
  WorldRow,
} from "../../persistence/rows";
import { stageItemChoices, stageSceneryChoices } from "../../stage-state/zones";
import type { RuleSnapshot } from "../../values/rule-snapshot";
import { applyAnnounce, buildAnnounceTool, parseAnnounce } from "./announce";
import { applyBrawl, buildBrawlTool, parseBrawl, resolveBrawl } from "./brawl";
import { applyCall, buildCallTool, parseCall, resolveCall } from "./call";
import { applyCleave, buildCleaveTool, parseCleave, resolveCleave } from "./cleave";
import { applyEmanate, buildEmanateTool, parseEmanate } from "./emanate";
import { applyEquip, buildEquipTool, parseEquip, resolveEquip } from "./equip";
import { applyExamine, buildExamineTool, parseExamine, resolveExamine } from "./examine";
import { applyFit, buildFitTool, parseFit, resolveFit } from "./fit";
import { applyGive, buildGiveTool, parseGive, resolveGive } from "./give";
import { applyHide, buildHideTool, parseHide, resolveHide } from "./hide";
import { applyLoot, buildLootTool, parseLoot, resolveLoot } from "./loot";
import { applyMove, buildMoveTool, parseMove, resolveMove } from "./move";
import { applyPickup, buildPickupTool, parsePickup, resolvePickup } from "./pickup";
import { applyReveal, buildRevealTool, parseReveal, resolveReveal } from "./reveal";
import { applySay, buildSayTool, parseSay, resolveSay } from "./say";
import { applySteal, buildStealTool, parseSteal, resolveSteal } from "./steal";
import { applyStrike, buildStrikeTool, parseStrike, resolveStrike } from "./strike";
import { applyTeleport, buildTeleportTool, parseTeleport, resolveTeleport } from "./teleport";
import type { ResolvedAction } from "./types";
import { applyUnequip, buildUnequipTool, parseUnequip, resolveUnequip } from "./unequip";
import { applyUse, buildUseTool, parseUse, resolveUse } from "./use";
import { applyWait, buildWaitTool, parseWait, resolveWait } from "./wait";
import { wearBlockedReason } from "./wear";
import { applyWhisper, buildWhisperTool, parseWhisper, resolveWhisper } from "./whisper";

/**
 * 动作调度表：一个动作一行，把「工具形状、参数解析、解析、落账」放在同一处。
 *
 * 归属游戏级动作能力目录 `game/actions/actor/`；stage / world 的调度表在相邻阶段目录；
 * 死亡动作（如 `drop_materials`）只在目录声明，由死亡计划执行，不走此表。
 *
 * 调度只查表——授权、解析、落账与词缀请求都不按动作名写分支。具体怎么结算仍由各自的
 * `apply*` 实现，穷举只允许发生在那一层；新增动作在这里补一行，漏写就是编译错误。
 */
export type ResolveContext = {
  executor: Executor;
  world: WorldRow;
  actorRow: ActorWithStageRow;
  /** 解析期此刻的舞台：位移动作会把它改成目标舞台。 */
  stage: StageRow;
  /** 本回合开始时的动作授予源快照；同一 kind 可有多条。 */
  actionGrants: readonly ActionGrant[];
  /** 把引用解析成本舞台内可见角色。 */
  visible: (seq: SignatureSeq) => Promise<ActorRow>;
};

/** 落账期共享的写入上下文；具体动作只取自己需要的部分。 */
export type ApplyContext = {
  executor: Executor;
  gameId: string;
  actorRow: ActorWithStageRow;
  now: Date;
  address: AddressLookup;
  /** 本次动作是否由隐匿中的自动现身触发；静态词缀的伏击条件读它。 */
  ambush?: boolean;
  /** 本局冻结的规则快照；动作不自己读全局常量。 */
  rules: RuleSnapshot;
  trace?: TraceContext;
};

/** 一次动作落账的结果；带词缀的动作额外交回静态结果，供落账之后的结算使用。 */
export type ActionResult = {
  feedback: string;
  /** 静态结算交给推理端的结构化结果；多目标一项一个。 */
  staticResult?: AffixStaticResult;
  /** 每个目标的实际结果；单体动作至多一项，多目标动作一项一个。 */
  outcomes?: readonly HitResult[];
  /** 这次落账是否改变了行动者自己的穿戴引用；结算层靠它决定要不要重算外观。 */
  affectsAppearance?: boolean;
  /** 这次落账顺带改变了穿戴引用的其他角色（离身自动脱装）；外观由编排层重算。 */
  appearanceVictims?: readonly string[];
};

export type AffixFollowUpInput = {
  actorId: string;
  defaultFeedback: string;
  staticResult?: AffixStaticResult;
};

export type ActorActionSpec<K extends ActionKind = ActionKind> = {
  /** 给模型看的工具形状；按本回合可见范围生成，所以是函数。 */
  buildTool: (context: ActorTurnContext) => ToolDefinition;
  parse: (args: Record<string, unknown>) => Extract<ActorAction, { kind: K }>;
  resolve: (
    context: ResolveContext,
    action: Extract<ActorAction, { kind: K }>,
  ) => Promise<Extract<ResolvedAction, { kind: K }>>;
  apply: (
    context: ApplyContext,
    resolved: Extract<ResolvedAction, { kind: K }>,
  ) => Promise<ActionResult>;
  /** 这个动作不在可用清单里时的定向说明；省略则用通用文案。 */
  blockedReason?: (actorName: string) => string;
  /** 要不要把静态结果交给推理端补词缀；不实现就是不补。 */
  affixFollowUp?: (
    resolved: Extract<ResolvedAction, { kind: K }>,
    input: AffixFollowUpInput,
  ) => AffixFollowUp | null;
  /**
   * 这次落账之后要不要跑一个舞台回合；省略为需要。
   *
   * 舞台回合不是「动作的展示」，而是 environment / 区域 / 通路 / 通道的写入时机，也是舞台
   * 对本舞台事件做仲裁的时机。只有动作不可能改变这些、或明确不需要舞台即时表达时才跳过；
   * 新增动作默认需要，避免漏掉舞台后果。
   */
  needsStage?: boolean | ((result: ActionResult) => boolean);
  /** 需要舞台回合时由哪一处表达；省略为动手时所在的舞台。 */
  expressStage?: (resolved: Extract<ResolvedAction, { kind: K }>) => { id: string; name: string };
};

/** 只回反馈文本的落账实现包一层，省得每一行都写一遍结果对象。 */
function feedbackOnly<R>(
  apply: (context: ApplyContext, resolved: R) => Promise<string>,
): (context: ApplyContext, resolved: R) => Promise<ActionResult> {
  return async (context, resolved) => ({ feedback: await apply(context, resolved) });
}

export const ACTOR_ACTIONS = {
  say: {
    needsStage: false,
    buildTool: (context) => buildSayTool(context.targets),
    parse: parseSay,
    resolve: async (context, action) =>
      resolveSay(
        context.stage,
        context.actorRow.actor.id,
        action,
        await context.visible(action.targetSignatureSeq),
      ),
    apply: feedbackOnly<Extract<ResolvedAction, { kind: "say" }>>(async (context, resolved) =>
      applySay(
        context.executor,
        context.gameId,
        context.actorRow,
        resolved,
        context.address,
        context.trace,
      ),
    ),
  },
  whisper: {
    needsStage: false,
    buildTool: (context) => buildWhisperTool(context.targets),
    parse: parseWhisper,
    resolve: async (context, action) =>
      resolveWhisper(
        context.stage,
        context.actorRow.actor.id,
        action,
        await context.visible(action.targetSignatureSeq),
      ),
    apply: feedbackOnly<Extract<ResolvedAction, { kind: "whisper" }>>(async (context, resolved) =>
      applyWhisper(
        context.executor,
        context.gameId,
        context.actorRow,
        resolved,
        context.address,
        context.trace,
      ),
    ),
  },
  announce: {
    needsStage: false,
    buildTool: () => buildAnnounceTool(),
    parse: parseAnnounce,
    resolve: async (context, action) => ({ kind: "announce", action, stage: context.stage }),
    apply: feedbackOnly<Extract<ResolvedAction, { kind: "announce" }>>(async (context, resolved) =>
      applyAnnounce(context.executor, context.gameId, context.actorRow, resolved, context.trace),
    ),
  },
  emanate: {
    needsStage: false,
    buildTool: () => buildEmanateTool(),
    parse: parseEmanate,
    resolve: async (context, action) => ({ kind: "emanate", action, stage: context.stage }),
    apply: feedbackOnly<Extract<ResolvedAction, { kind: "emanate" }>>(async (context, resolved) =>
      applyEmanate(context.executor, context.gameId, context.actorRow, resolved, context.trace),
    ),
  },
  call: {
    needsStage: false,
    buildTool: () => buildCallTool(),
    parse: parseCall,
    resolve: async (context, action) =>
      resolveCall(
        context.executor,
        context.world,
        context.stage,
        context.actorRow.actor.id,
        action,
      ),
    apply: feedbackOnly<Extract<ResolvedAction, { kind: "call" }>>(async (context, resolved) =>
      applyCall(context.executor, context.gameId, resolved, context.trace),
    ),
  },
  move: {
    needsStage: true,
    expressStage: (resolved) => resolved.targetStage,
    buildTool: (context) => buildMoveTool(context.moveExits, context.stageRefs),
    parse: parseMove,
    resolve: async (context, action) =>
      resolveMove(context.executor, context.world, context.stage, action),
    apply: feedbackOnly<Extract<ResolvedAction, { kind: "move" }>>(async (context, resolved) =>
      applyMove(
        context.executor,
        context.gameId,
        context.actorRow,
        resolved,
        context.now,
        context.trace,
      ),
    ),
  },
  teleport: {
    needsStage: true,
    expressStage: (resolved) => resolved.targetStage,
    buildTool: () => buildTeleportTool(),
    parse: parseTeleport,
    resolve: async (context, action) =>
      resolveTeleport(context.executor, context.world, context.stage, action),
    apply: feedbackOnly<Extract<ResolvedAction, { kind: "teleport" }>>(async (context, resolved) =>
      applyTeleport(
        context.executor,
        context.gameId,
        context.actorRow,
        resolved,
        context.now,
        context.trace,
      ),
    ),
  },
  wait: {
    needsStage: false,
    buildTool: () => buildWaitTool(),
    parse: () => parseWait(),
    resolve: async (context, action) => resolveWait(context.stage, action),
    apply: feedbackOnly<Extract<ResolvedAction, { kind: "wait" }>>(async (context, resolved) =>
      applyWait(context.executor, context.gameId, context.actorRow, resolved, context.trace),
    ),
  },
  hide: {
    needsStage: false,
    buildTool: () => buildHideTool(),
    parse: () => parseHide(),
    resolve: async (context, action) => resolveHide(context.stage, action),
    apply: feedbackOnly<Extract<ResolvedAction, { kind: "hide" }>>(async (context, resolved) =>
      applyHide(context.executor, context.gameId, context.actorRow, resolved.stage, context.now),
    ),
  },
  reveal: {
    needsStage: false,
    buildTool: () => buildRevealTool(),
    parse: () => parseReveal(),
    resolve: async (context, action) => resolveReveal(context.stage, action),
    apply: feedbackOnly<Extract<ResolvedAction, { kind: "reveal" }>>(async (context, resolved) =>
      applyReveal(
        context.executor,
        context.gameId,
        context.actorRow,
        resolved,
        context.now,
        context.trace,
      ),
    ),
  },
  strike: {
    // 只有真的造成伤害才需要舞台表达；未命中不留下环境后果。
    needsStage: (result) =>
      (result.outcomes ?? []).some((outcome) => outcome.dealtDamage > 0 || outcome.targetDied),
    buildTool: (context) => buildStrikeTool(context.targets, context.actionGrants),
    parse: parseStrike,
    resolve: async (context, action) =>
      resolveStrike(
        context.executor,
        context.stage,
        context.actorRow,
        action,
        await context.visible(action.targetSignatureSeq),
        context.actionGrants,
      ),
    apply: async (context, resolved) =>
      applyStrike(
        context.executor,
        context.gameId,
        context.actorRow,
        resolved,
        context.now,
        context.address,
        context.ambush ?? false,
        context.rules,
        context.trace,
      ),
    affixFollowUp: (resolved, input) =>
      itemAffixFollowUp("strike", resolved.item, [resolved.target.id], input),
  },
  cleave: {
    // 只有真的造成伤害才需要舞台表达；未命中不留下环境后果。
    needsStage: (result) =>
      (result.outcomes ?? []).some((outcome) => outcome.dealtDamage > 0 || outcome.targetDied),
    buildTool: (context) =>
      buildCleaveTool(context.targets, context.actionCaps.cleave, context.actionGrants),
    parse: parseCleave,
    resolve: async (context, action) => {
      // 目标逐个解析：每个目标都在当前舞台，且不受本回合位移影响。
      const targets: ActorRow[] = [];
      for (const seq of action.targetSignatureSeqs) {
        targets.push(await context.visible(seq));
      }
      return resolveCleave(
        context.executor,
        context.stage,
        context.actorRow,
        action,
        targets,
        context.actionGrants,
      );
    },
    apply: async (context, resolved) =>
      applyCleave(
        context.executor,
        context.gameId,
        context.actorRow,
        resolved,
        context.now,
        context.address,
        context.ambush ?? false,
        context.rules,
        context.trace,
      ),
    // 目标是名单：单体的 strike 传一项，横扫把每个被扫到的人都交出去。
    affixFollowUp: (resolved, input) =>
      itemAffixFollowUp(
        "cleave",
        resolved.item,
        resolved.targets.map((target) => target.id),
        input,
      ),
  },
  brawl: {
    buildTool: (context) => buildBrawlTool(context.targets),
    parse: parseBrawl,
    resolve: async (context, action) =>
      resolveBrawl(
        context.stage,
        context.actorRow,
        action,
        await context.visible(action.targetSignatureSeq),
      ),
    apply: feedbackOnly<Extract<ResolvedAction, { kind: "brawl" }>>(
      async (context, resolved) =>
        (
          await applyBrawl(
            context.executor,
            context.gameId,
            context.actorRow,
            resolved,
            context.now,
            context.address,
            context.ambush ?? false,
            context.rules,
            context.trace,
          )
        ).feedback,
    ),
  },
  steal: {
    needsStage: false,
    buildTool: (context) => buildStealTool(context.targets),
    parse: parseSteal,
    resolve: async (context, action) =>
      resolveSteal(
        context.executor,
        context.stage,
        context.actorRow,
        action,
        await context.visible(action.targetSignatureSeq),
      ),
    apply: feedbackOnly<Extract<ResolvedAction, { kind: "steal" }>>(async (context, resolved) =>
      applySteal(
        context.executor,
        context.gameId,
        context.actorRow,
        resolved,
        context.now,
        context.address,
        context.trace,
      ),
    ),
  },
  examine: {
    needsStage: false,
    buildTool: (context) => buildExamineTool(context.targets),
    parse: parseExamine,
    resolve: async (context, action) =>
      resolveExamine(
        context.stage,
        context.actorRow,
        action,
        await context.visible(action.targetSignatureSeq),
      ),
    apply: feedbackOnly<Extract<ResolvedAction, { kind: "examine" }>>(async (context, resolved) =>
      applyExamine(
        context.executor,
        context.gameId,
        context.actorRow,
        resolved,
        context.address,
        context.trace,
      ),
    ),
  },
  loot: {
    needsStage: false,
    buildTool: (context) => buildLootTool(context.targets),
    parse: parseLoot,
    resolve: async (context, action) =>
      resolveLoot(
        context.executor,
        context.stage,
        context.actorRow.actor.id,
        action,
        await context.visible(action.targetSignatureSeq),
      ),
    apply: (context, resolved) =>
      applyLoot(
        context.executor,
        context.gameId,
        context.actorRow,
        resolved,
        context.now,
        context.address,
        context.trace,
      ),
  },
  give: {
    needsStage: false,
    buildTool: (context) => buildGiveTool(context.targets, context.ownItems),
    parse: parseGive,
    resolve: async (context, action) =>
      resolveGive(
        context.executor,
        context.stage,
        context.actorRow.actor.id,
        action,
        await context.visible(action.targetSignatureSeq),
      ),
    apply: (context, resolved) =>
      applyGive(
        context.executor,
        context.gameId,
        context.actorRow,
        resolved,
        context.now,
        context.address,
        context.trace,
      ),
  },
  pickup: {
    buildTool: (context) => buildPickupTool(stageItemChoices(context.current.stage)),
    parse: parsePickup,
    resolve: async (context, action) => resolvePickup(context.executor, context.stage, action),
    apply: feedbackOnly<Extract<ResolvedAction, { kind: "pickup" }>>(async (context, resolved) =>
      applyPickup(context.executor, context.gameId, context.actorRow, resolved, context.trace),
    ),
  },
  use: {
    buildTool: (context) =>
      buildUseTool(
        context.triggerItems.use,
        context.selfAndTargets,
        stageSeqOf(context.current.stage.seq),
        stageSceneryChoices(context.current.stage),
      ),
    parse: parseUse,
    resolve: async (context, action) => {
      // 目标可选：不点名角色就是对当前舞台本身使用。
      const target = action.targetSignatureSeq
        ? await context.visible(action.targetSignatureSeq)
        : undefined;
      return resolveUse(
        context.executor,
        context.stage,
        context.actorRow,
        action,
        context.actionGrants,
        target,
      );
    },
    apply: async (context, resolved) =>
      applyUse(
        context.executor,
        context.gameId,
        context.actorRow,
        resolved,
        context.now,
        context.address,
        context.ambush ?? false,
        context.rules,
        context.trace,
      ),
    // 授权来自道具而非角色天赋：玩家入口绕过工具列表，不可用时要说明原因。
    blockedReason: (actorName) => `${actorName}没有可用的道具：use 需要一件声明了使用词缀的道具`,
    affixFollowUp: (resolved, input) =>
      itemAffixFollowUp(
        "use",
        resolved.transferItem,
        resolved.target ? [resolved.target.id] : undefined,
        input,
      ),
  },
  fit: {
    buildTool: (context) =>
      buildFitTool(context.triggerItems.fit, stageSceneryChoices(context.current.stage)),
    parse: parseFit,
    resolve: async (context, action) =>
      resolveFit(context.executor, context.stage, context.actorRow, action, context.actionGrants),
    apply: async (context, resolved) =>
      applyFit(
        context.executor,
        context.gameId,
        context.actorRow,
        resolved,
        context.now,
        context.address,
        context.ambush ?? false,
        context.rules,
        context.trace,
      ),
    blockedReason: (actorName) => `${actorName}没有可用的道具：fit 需要一件能拿去对上的道具`,
    affixFollowUp: (resolved, input) =>
      itemAffixFollowUp("fit", resolved.transferItem, undefined, input),
  },
  equip: {
    needsStage: false,
    buildTool: (context) => buildEquipTool(context.wearableItems),
    parse: parseEquip,
    resolve: async (context, action) => resolveEquip(context.executor, context.actorRow, action),
    blockedReason: (actorName) => wearBlockedReason("equip", actorName),
    apply: (context, resolved) =>
      applyEquip(
        context.executor,
        context.gameId,
        context.actorRow,
        resolved,
        context.now,
        context.trace,
      ),
  },
  unequip: {
    needsStage: false,
    buildTool: (context) => buildUnequipTool(context.wornItems),
    parse: parseUnequip,
    resolve: async (context, action) => resolveUnequip(context.executor, context.actorRow, action),
    blockedReason: (actorName) => wearBlockedReason("unequip", actorName),
    apply: (context, resolved) =>
      applyUnequip(
        context.executor,
        context.gameId,
        context.actorRow,
        resolved,
        context.now,
        context.trace,
      ),
  },
} satisfies { [K in ActionKind]: ActorActionSpec<K> };

/**
 * 道具触发的动作要不要交给推理端补词缀：有 agent 词缀才交。
 *
 * 每个带道具的触发共用这一份判断，目标由调用方给（单体一项，多目标一份名单）。
 */
function itemAffixFollowUp(
  trigger: AffixTriggerKind,
  item: { id: string; affixes: AffixesByTriggerKind },
  targetActorIds: readonly string[] | undefined,
  input: AffixFollowUpInput,
): AffixFollowUp | null {
  if (agentAffixes(item, trigger).length === 0) {
    return null;
  }
  return {
    actorId: input.actorId,
    itemId: item.id,
    trigger,
    ...(targetActorIds === undefined ? {} : { targetActorIds }),
    defaultFeedback: input.defaultFeedback,
    ...(input.staticResult ? { staticResult: input.staticResult } : {}),
  };
}

/** 调度入口：按 kind 取一行；类型之外的 kind 直接拒绝，不静默跳过。 */
export function actionSpec(kind: ActionKind): ActorActionSpec {
  const spec = (ACTOR_ACTIONS as Record<string, ActorActionSpec | undefined>)[kind];
  if (!spec) {
    throw new GameError("invalid_action", `未知动作: ${kind}`);
  }
  return spec;
}
