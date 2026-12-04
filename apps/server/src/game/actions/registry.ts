import type { TraceContext } from "../../debug/trace";
import type { ToolDefinition } from "../../llm/types";
import type { ActorTurnContext } from "../agents/actor-turn/context";
import type { AffixRequest } from "../agents/affixes";
import { GameError } from "../errors";
import type { AddressLookup } from "../kernel/addressing";
import { assertNoSystemReference } from "../kernel/addressing";
import { agentAffixes } from "../kernel/affixes";
import type { ActionKind, ActorAction, AffixTrigger, AffixTriggers } from "../kernel/types";
import type {
  ActorRow,
  ActorWithStageRow,
  Executor,
  StageRow,
  WorldRow,
} from "../persistence/rows";
import type { ResolvedAction } from "../settle-plan/types";
import type { SettlementHitResult, SettlementOutcome } from "../settlement";
import { stageItemNames } from "../stage-state/describe";

import { applyAnnounce, buildAnnounceTool, parseAnnounce } from "./announce";
import { applyBrawl, buildBrawlTool, parseBrawl, resolveBrawl } from "./brawl";
import { applyCall, buildCallTool, parseCall, resolveCall } from "./call";
import { applyCleave, buildCleaveTool, parseCleave, resolveCleave } from "./cleave";
import { applyEquip, buildEquipTool, parseEquip, resolveEquip } from "./equip";
import { applyFit, buildFitTool, parseFit, resolveFit } from "./fit";
import { applyGive, buildGiveTool, parseGive, resolveGive } from "./give";
import { applyHide, buildHideTool, parseHide, resolveHide } from "./hide";
import { applyInspect, buildInspectTool, parseInspect, resolveInspect } from "./inspect";
import { applyLoot, buildLootTool, parseLoot, resolveLoot } from "./loot";
import { applyMove, buildMoveTool, parseMove, resolveMove } from "./move";
import { applyPickup, buildPickupTool, parsePickup, resolvePickup } from "./pickup";
import { applyReveal, buildRevealTool, parseReveal, resolveReveal } from "./reveal";
import { applySay, buildSayTool, parseSay, resolveSay } from "./say";
import { applySteal, buildStealTool, parseSteal, resolveSteal } from "./steal";
import { applyStrike, buildStrikeTool, parseStrike, resolveStrike } from "./strike";
import { applyTeleport, buildTeleportTool, parseTeleport, resolveTeleport } from "./teleport";
import { applyUnequip, buildUnequipTool, parseUnequip, resolveUnequip } from "./unequip";
import { applyUse, buildUseTool, parseUse, resolveUse } from "./use";
import { applyWait, buildWaitTool, parseWait, resolveWait } from "./wait";
import { applyWear, parseWear, resolveWear } from "./wear";
import { applyWhisper, buildWhisperTool, parseWhisper, resolveWhisper } from "./whisper";

/**
 * 动作调度表：一个动作一行，把「工具形状、参数解析、解析、落账」放在同一处。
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
  /** 把引用解析成本舞台内可见角色。 */
  visible: (ref: string) => Promise<ActorRow>;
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
  trace?: TraceContext;
};

/** 一次动作落账的结果；带词缀的动作额外交回静态结果，供增量阶段使用。 */
export type ActionResult = {
  feedback: string;
  settlement?: SettlementOutcome;
  /** 每个目标的实际结果；单体动作至多一项，多目标动作一项一个。 */
  outcomes?: readonly SettlementHitResult[];
  /**
   * 这次落账是否可能改变角色可见外观。只有换装会设置它，且由道具是否参与外观决定——
   * 增量阶段靠它决定要不要重算外观，而不是看动作名。
   */
  affectsAppearance?: boolean;
};

export type AffixRequestInput = {
  actorId: string;
  defaultFeedback: string;
  settlement?: SettlementOutcome;
  outcomes?: readonly SettlementHitResult[];
};

export type ActorActionSpec<K extends ActionKind = ActionKind> = {
  /** 给模型看的工具形状；按本回合可见范围生成，所以是函数。玩家专属动作没有这一项。 */
  buildTool?: ((context: ActorTurnContext) => ToolDefinition) | undefined;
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
  /** 隐匿中执行时是否先解除隐匿；省略为否。判定可依赖解析结果。 */
  reveals?: (resolved: Extract<ResolvedAction, { kind: K }>) => boolean;
  /** 自动现身时是否另补一条舞台可见的现身事件；动作自身写给舞台时省略。 */
  revealEvent?: boolean;
  /** 要不要把静态结果交给推理端补词缀；不实现就是不补。 */
  affixRequest?: (
    resolved: Extract<ResolvedAction, { kind: K }>,
    input: AffixRequestInput,
  ) => AffixRequest | null;
  /**
   * 这次落账之后要不要跑一个舞台回合；省略为需要。
   *
   * 舞台回合不是「动作的展示」，而是 environment / 锚点 / 通道的写入时机，也是舞台
   * 对本舞台事件做仲裁的时机。只有动作不可能改变这些、或明确不需要舞台即时表达时才跳过；
   * 新增动作默认需要，避免漏掉舞台后果。
   */
  needsStage?: boolean | ((result: ActionResult) => boolean);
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
        await context.visible(action.targetActorHandle),
      ),
    reveals: () => true,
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
        await context.visible(action.targetActorHandle),
      ),
    reveals: () => true,
    revealEvent: true,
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
    // 无目标公开说话：舞台可以据此仲裁（例如“芝麻开门”），所以默认需要舞台回合。
    buildTool: () => buildAnnounceTool(),
    parse: parseAnnounce,
    resolve: async (context, action) => {
      assertNoSystemReference(action.message);
      return { kind: "announce", action, stage: context.stage };
    },
    reveals: () => true,
    apply: feedbackOnly<Extract<ResolvedAction, { kind: "announce" }>>(async (context, resolved) =>
      applyAnnounce(context.executor, context.gameId, context.actorRow, resolved, context.trace),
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
    needsStage: false,
    buildTool: (context) => buildMoveTool(context.stageRefs),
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
    needsStage: false,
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
    apply: feedbackOnly<Extract<ResolvedAction, { kind: "hide" }>>(async (context) =>
      applyHide(context.executor, context.actorRow, context.now),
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
    buildTool: (context) => buildStrikeTool(context.targets),
    parse: parseStrike,
    resolve: async (context, action) =>
      resolveStrike(
        context.executor,
        context.stage,
        context.actorRow,
        action,
        await context.visible(action.targetActorHandle),
      ),
    reveals: () => true,
    apply: async (context, resolved) =>
      applyStrike(
        context.executor,
        context.gameId,
        context.actorRow,
        resolved,
        context.now,
        context.address,
        context.ambush ?? false,
        context.trace,
      ),
    affixRequest: (resolved, input) =>
      itemAffixRequest("strike", resolved.item, { targetActorIds: [resolved.target.id] }, input),
  },
  cleave: {
    // 只有真的造成伤害才需要舞台表达；未命中不留下环境后果。
    needsStage: (result) =>
      (result.outcomes ?? []).some((outcome) => outcome.dealtDamage > 0 || outcome.targetDied),
    buildTool: (context) => buildCleaveTool(context.targets, context.actionCaps.cleave),
    parse: parseCleave,
    resolve: async (context, action) => {
      // 目标逐个解析：每个目标都在当前舞台，且不受本回合位移影响。
      const targets: ActorRow[] = [];
      for (const handle of action.targetActorHandles) {
        targets.push(await context.visible(handle));
      }
      return resolveCleave(context.executor, context.stage, context.actorRow, action, targets);
    },
    reveals: () => true,
    apply: async (context, resolved) =>
      applyCleave(
        context.executor,
        context.gameId,
        context.actorRow,
        resolved,
        context.now,
        context.address,
        context.ambush ?? false,
        context.trace,
      ),
    // 目标是名单：单体的 strike 传一项，横扫把每个被扫到的人都交出去。
    affixRequest: (resolved, input) =>
      itemAffixRequest(
        "cleave",
        resolved.item,
        { targetActorIds: resolved.targets.map((target) => target.id) },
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
        await context.visible(action.targetActorHandle),
      ),
    reveals: () => true,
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
        await context.visible(action.targetActorHandle),
      ),
    reveals: () => true,
    revealEvent: true,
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
  inspect: {
    needsStage: false,
    buildTool: (context) => buildInspectTool(context.targets),
    parse: parseInspect,
    resolve: async (context, action) =>
      resolveInspect(
        context.stage,
        context.actorRow,
        action,
        await context.visible(action.targetActorHandle),
      ),
    apply: feedbackOnly<Extract<ResolvedAction, { kind: "inspect" }>>(async (context, resolved) =>
      applyInspect(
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
        await context.visible(action.targetActorHandle),
      ),
    reveals: () => true,
    apply: feedbackOnly<Extract<ResolvedAction, { kind: "loot" }>>(async (context, resolved) =>
      applyLoot(
        context.executor,
        context.gameId,
        context.actorRow,
        resolved,
        context.address,
        context.trace,
      ),
    ),
  },
  give: {
    needsStage: false,
    buildTool: (context) => buildGiveTool(context.targets),
    parse: parseGive,
    resolve: async (context, action) =>
      resolveGive(
        context.executor,
        context.stage,
        context.actorRow.actor.id,
        action,
        await context.visible(action.targetActorHandle),
      ),
    reveals: () => true,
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
    buildTool: (context) =>
      buildPickupTool(
        context.current.stage.anchors.map((anchor) => anchor.label),
        stageItemNames(context.current.stage),
      ),
    parse: parsePickup,
    resolve: async (context, action) => resolvePickup(context.executor, context.stage, action),
    reveals: () => true,
    apply: feedbackOnly<Extract<ResolvedAction, { kind: "pickup" }>>(async (context, resolved) =>
      applyPickup(context.executor, context.gameId, context.actorRow, resolved, context.trace),
    ),
  },
  use: {
    buildTool: (context) =>
      buildUseTool(
        context.triggerItems.use,
        context.selfAndTargets,
        context.current.stage.name,
        context.current.stage.anchors.map((anchor) => anchor.label),
      ),
    parse: parseUse,
    resolve: async (context, action) => {
      // 目标可选：不点名角色就是对当前舞台本身使用。
      const target = action.targetActorHandle
        ? await context.visible(action.targetActorHandle)
        : undefined;
      return resolveUse(context.executor, context.stage, context.actorRow, action, target);
    },
    reveals: () => true,
    apply: async (context, resolved) =>
      applyUse(
        context.executor,
        context.gameId,
        context.actorRow,
        resolved,
        context.now,
        context.address,
        context.ambush ?? false,
        context.trace,
      ),
    // 授权来自道具而非角色天赋：玩家入口绕过工具列表，不可用时要说明原因。
    blockedReason: (actorName) => `${actorName}没有可用的道具：use 需要一件声明了使用词缀的道具`,
    affixRequest: (resolved, input) =>
      itemAffixRequest(
        "use",
        resolved.transferItem,
        {
          ...(resolved.target ? { targetActorIds: [resolved.target.id] } : {}),
          ...(resolved.targetStage ? { targetStageId: resolved.targetStage.id } : {}),
          ...(resolved.targetAnchor !== undefined ? { targetAnchor: resolved.targetAnchor } : {}),
        },
        input,
      ),
  },
  fit: {
    buildTool: (context) =>
      buildFitTool(
        context.triggerItems.fit,
        context.current.stage.anchors.map((anchor) => anchor.label),
      ),
    parse: parseFit,
    resolve: async (context, action) =>
      resolveFit(context.executor, context.stage, context.actorRow, action),
    reveals: () => true,
    apply: async (context, resolved) =>
      applyFit(
        context.executor,
        context.gameId,
        context.actorRow,
        resolved,
        context.now,
        context.address,
        context.ambush ?? false,
        context.trace,
      ),
    affixRequest: (resolved, input) =>
      itemAffixRequest("fit", resolved.transferItem, { targetAnchor: resolved.anchorLabel }, input),
  },
  equip: {
    needsStage: false,
    buildTool: (context) => buildEquipTool(context.wearableItemNames),
    parse: parseEquip,
    resolve: async (context, action) => resolveEquip(context.executor, context.actorRow, action),
    blockedReason: (actorName) => `${actorName}不会装备：equip 是固有动作，需要在角色内容里声明`,
    apply: (context, resolved) =>
      applyEquip(context.executor, context.gameId, context.actorRow, resolved, context.now),
  },
  unequip: {
    needsStage: false,
    buildTool: (context) => buildUnequipTool(context.wornItemNames),
    parse: parseUnequip,
    resolve: async (context, action) => resolveUnequip(context.executor, context.actorRow, action),
    blockedReason: (actorName) => `${actorName}不会卸装：unequip 是固有动作，需要在角色内容里声明`,
    apply: (context, resolved) =>
      applyUnequip(context.executor, context.gameId, context.actorRow, resolved, context.now),
  },
  // 玩家专属：没有工具（模型那侧拿不到），只从控制面与客户端进来。
  wear: {
    needsStage: false,
    buildTool: undefined,
    parse: parseWear,
    resolve: async (context, action) => resolveWear(context.executor, context.actorRow, action),
    blockedReason: (actorName) => `${actorName}不会换装：wear 是固有动作，需要在角色内容里声明`,
    apply: (context, resolved) =>
      applyWear(context.executor, context.gameId, context.actorRow, resolved, context.now),
  },
} satisfies { [K in ActionKind]: ActorActionSpec<K> };

/** 词缀请求的目标：角色、舞台或锚点，按动作各自给得出哪个填哪个。 */
type AffixTargetRefs = {
  targetActorIds?: readonly string[];
  targetStageId?: string;
  targetAnchor?: string;
};

/**
 * 道具触发的动作要不要交给推理端补词缀：有 agent 词缀才交。
 *
 * 每个带道具的触发共用这一份判断，目标由调用方给（单体一项，多目标一份名单）。
 */
function itemAffixRequest(
  trigger: AffixTrigger,
  item: { id: string; affixes: AffixTriggers },
  target: AffixTargetRefs,
  input: AffixRequestInput,
): AffixRequest | null {
  if (agentAffixes(item, trigger).length === 0) {
    return null;
  }
  return {
    actorId: input.actorId,
    itemId: item.id,
    trigger,
    ...target,
    defaultFeedback: input.defaultFeedback,
    ...(input.settlement ? { settlement: input.settlement } : {}),
    ...(input.outcomes ? { outcomes: input.outcomes } : {}),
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
