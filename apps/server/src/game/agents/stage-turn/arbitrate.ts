import type { Database } from "../../../db/pool";
import { type TraceContext, traceEvent } from "../../../var-files/trace";
import { actionAllowedInPhase } from "../../actions/catalog";
import type {
  StageStatusEffectChange,
  StageStatusEffectState,
} from "../../actions/stage/add-status-effect";
import { applyStageAction } from "../../actions/stage/apply";
import {
  computeGateChange,
  type GateEntry,
  type GateWrite,
  isGateWrite,
} from "../../actions/stage/update-gate";
import {
  computeZoneChange,
  isZoneWrite,
  type ZoneChange,
  type ZoneEntry,
  type ZoneWrite,
} from "../../actions/stage/update-zone";
import { STAGE_ACTION_TOOL_NAMES } from "../../actions/tool-names";
import { GameError } from "../../errors";
import { assertStageFacingText } from "../../kernel/addressing/guard";
import type { StageStatusEffectOutcome } from "../../kernel/game-state";
import type { StagePlan } from "../../kernel/plan/stage";
import type { StageActionKind } from "../../kernel/stage-action";
import { toStatusEffect } from "../../kernel/status-effects";
import { listActorNamesInWorld, listStageActorViews } from "../../lookup";
import { MEMORY_KINDS } from "../../memory/kinds";
import { ensureStageOpeningSnapshot } from "../../memory/stage-opening";
import { appendMemoryMessages, loadAgentMemory } from "../../memory/store";
import { isPassageSealed, listOpenNeighborStageNames } from "../../persistence/edges";
import { advanceTurnClock, bumpGameVersion, lockGameRow } from "../../persistence/games";
import { listStageItems } from "../../persistence/items";
import { consumeTurnPlanInTx } from "../../persistence/plans";
import { listStagesOfWorld, loadStageInWorldById } from "../../persistence/stages";
import { loadWorldByGame } from "../../persistence/worlds";
import { recordStageTurn } from "../../round/turns";

/**
 * environment / 区域 / 通路文本的写入守卫：角色名，以及「还没打通的舞台名」。
 *
 * 角色能看见的只有从本舞台走得到的地方；未开启通道对面叫什么，要靠发现和对话浮出来，
 * 不能由一句环境描写替你宣布。允许点名的集合在写入时现查，跟着通道开合一起变。
 */
function stageFacingGuard(input: {
  actorNames: readonly string[];
  stageNames: readonly string[];
  visibleStageNames: ReadonlySet<string>;
}) {
  return (text: string, label: string): void => assertStageFacingText(text, { ...input, label });
}

export type StagePlanResult = { ok: boolean; statusEffects: StageStatusEffectOutcome[] };

type StageApplyOutcome = StagePlanResult & { rejection?: string };

async function runStagePlanTransaction(
  db: Database,
  gameId: string,
  stageId: string,
  plan: StagePlan | null,
  loopSuccess: boolean,
  trace: TraceContext | undefined,
  options: { consumePlanId?: string },
  apply: boolean,
): Promise<StageApplyOutcome> {
  return db.transaction(async (tx) => {
    const game = await lockGameRow(tx, gameId);
    if (!game) {
      throw new GameError("not_found", `游戏不存在: ${gameId}`);
    }
    if (game.status !== "active") {
      throw new GameError("invalid_state", `游戏已结束，不能继续行动: ${game.status}`);
    }
    if (options.consumePlanId !== undefined) {
      await consumeTurnPlanInTx(tx, {
        gameId,
        planId: options.consumePlanId,
        kind: "stage",
        subjectId: stageId,
      });
    }
    const world = await loadWorldByGame(tx, gameId);
    if (!world) {
      throw new GameError("invalid_state", `游戏缺少 world: ${gameId}`);
    }
    const stage = await loadStageInWorldById(tx, world.id, stageId);
    if (!stage) {
      throw new GameError("not_found", `stage 不存在: ${stageId}`);
    }
    const memory = await loadAgentMemory(tx, gameId, "stage", stage.id);
    if (!memory) {
      throw new GameError("invalid_state", `stage 缺少 memory: ${stage.id}`);
    }
    // 先补基线，再写本回合结论与事件。
    if (await ensureStageOpeningSnapshot(tx, memory, stage)) {
      await traceEvent(trace, {
        event: "observed",
        via: "stage-memory",
        kind: MEMORY_KINDS.stageOpeningSnapshot,
        stageId: stage.id,
      });
    }
    const actorNames = (await listActorNamesInWorld(tx, world.id)).map((actor) => actor.name);
    const stagesOfWorld = await listStagesOfWorld(tx, world.id);
    const stageBySeq = new Map(stagesOfWorld.map((candidate) => [candidate.seq, candidate]));
    const allowsStageAction = (kind: StageActionKind): boolean =>
      actionAllowedInPhase(stage.actions, kind, "stage-turn");

    const reject = async (content: string, kind: string): Promise<StageApplyOutcome> => {
      await appendMemoryMessages(tx, memory.row.id, [
        {
          type: "human",
          content: `# 仲裁结果\n${content}`,
          metadata: { kind, loopSuccess },
        },
      ]);
      await traceEvent(trace, { event: "rejected", code: kind, reason: content });
      return { ok: false, statusEffects: [], rejection: content };
    };

    if (!plan) {
      // 走到这里只有一个来由：既没写下任何动作，也没调终结（推理没落地）。
      // 提示词已经说过该怎么做，所以这里只补上「它什么都没落账」与下一步，
      // 让下一回合改写法，而不是重猜一遍做错了什么。
      return reject(
        "本回合既没写下动作、也没终结，什么都没落账：下一回合先把要落的动作写下来，再终结。",
        MEMORY_KINDS.planFailed,
      );
    }

    const environments = plan.actions.flatMap((action) =>
      action.kind === "submit_environment" ? [action.environment] : [],
    );
    const notifications = plan.actions.flatMap((action) =>
      action.kind === "notify_world" ? [action.notification] : [],
    );
    const passages = plan.actions.flatMap((action) =>
      action.kind === "open_passage" ? [action.targetStageSeq] : [],
    );
    const statusEffectWrites = plan.actions.flatMap((action) =>
      action.kind === "add_status_effect" ? [action] : [],
    );
    const zoneWrites = plan.actions.filter(isZoneWrite);
    const gateWrites = plan.actions.filter(isGateWrite);
    // 允许点名的舞台：本舞台自己的名字，加上开着的出入边对面，以及本回合就要打开的那条。
    // 边表只有本 world 的十几行，跟着回合查一次比按需缓存更好读。
    const guardStageFacing = stageFacingGuard({
      actorNames,
      stageNames: stagesOfWorld.map((candidate) => candidate.name),
      visibleStageNames: new Set([
        stage.name,
        ...(await listOpenNeighborStageNames(tx, world.id, stage.id)),
        ...passages.flatMap((targetStageSeq) => {
          const target = stageBySeq.get(targetStageSeq);
          return target ? [target.name] : [];
        }),
      ]),
    });
    if (environments.length > 1) {
      return reject("本回合最多一次 environment 更新。", MEMORY_KINDS.actionRejected);
    }
    if (passages.length > 1) {
      return reject("本回合最多打开一条通道。", MEMORY_KINDS.actionRejected);
    }
    if (notifications.length > 0 && !allowsStageAction("notify_world")) {
      return reject(
        `通知被拒绝：本舞台没有 ${STAGE_ACTION_TOOL_NAMES.notify_world} 能力。`,
        MEMORY_KINDS.actionRejected,
      );
    }
    if (passages.length > 0 && !allowsStageAction("open_passage")) {
      return reject(
        `通道变更被拒绝：本舞台没有 ${STAGE_ACTION_TOOL_NAMES.open_passage} 能力。`,
        MEMORY_KINDS.actionRejected,
      );
    }
    if (statusEffectWrites.length > 0 && !allowsStageAction("add_status_effect")) {
      return reject(
        `施予被拒绝：本舞台没有 ${STAGE_ACTION_TOOL_NAMES.add_status_effect} 能力。`,
        MEMORY_KINDS.actionRejected,
      );
    }
    if (zoneWrites.length > 0 && !allowsStageAction("update_zone")) {
      return reject(
        `区域更新被拒绝：本舞台没有 ${STAGE_ACTION_TOOL_NAMES.update_zone} 能力。`,
        MEMORY_KINDS.actionRejected,
      );
    }
    if (gateWrites.length > 0 && !allowsStageAction("update_gate")) {
      return reject(
        `通路更新被拒绝：本舞台没有 ${STAGE_ACTION_TOOL_NAMES.update_gate} 能力。`,
        MEMORY_KINDS.actionRejected,
      );
    }
    const zoneChanges = new Map<ZoneWrite, ZoneChange>();
    if (zoneWrites.length > 0) {
      let zoneEntries: ZoneEntry[] = stage.zones.map((zone) => ({
        id: zone.id,
        key: zone.key,
        name: zone.name,
        ...(zone.situation === undefined ? {} : { situation: zone.situation }),
      }));
      const itemsByZone = new Map<string, string[]>();
      for (const item of await listStageItems(tx, stage.id)) {
        if (item.zoneKey === null || item.kind === "scenery") {
          continue;
        }
        const list = itemsByZone.get(item.zoneKey) ?? [];
        list.push(item.name);
        itemsByZone.set(item.zoneKey, list);
      }
      for (const action of zoneWrites) {
        try {
          const change = computeZoneChange(zoneEntries, action, guardStageFacing);
          zoneChanges.set(action, {
            ...change,
            itemsByZone,
          });
          zoneEntries = change.zones;
        } catch (error) {
          if (!(error instanceof GameError)) {
            throw error;
          }
          return reject(`区域更新被拒绝：${error.message}`, MEMORY_KINDS.actionRejected);
        }
      }
    }

    const gateChanges = new Map<GateWrite, { gates: GateEntry[]; summary: string }>();
    if (gateWrites.length > 0) {
      let gateEntries: GateEntry[] = stage.gates.map((gate) => ({
        id: gate.id,
        seq: gate.seq,
        key: gate.key,
        name: gate.name,
        ...(gate.situation === undefined ? {} : { situation: gate.situation }),
      }));
      for (const action of gateWrites) {
        try {
          const change = computeGateChange(gateEntries, action, guardStageFacing);
          gateChanges.set(action, change);
          gateEntries = change.gates;
        } catch (error) {
          if (!(error instanceof GameError)) {
            throw error;
          }
          return reject(`通路更新被拒绝：${error.message}`, MEMORY_KINDS.actionRejected);
        }
      }
    }

    for (const targetStageSeq of passages) {
      const target = stageBySeq.get(targetStageSeq);
      if (!target) {
        return reject(
          `通道变更被拒绝：目标舞台不存在（舞台序号 ${targetStageSeq}）。`,
          MEMORY_KINDS.actionRejected,
        );
      }
      if (!(await isPassageSealed(tx, world.id, stage.id, target.id))) {
        return reject(
          `通道变更被拒绝：没有从 ${stage.name} 到 ${target.name} 的未开启通道。`,
          MEMORY_KINDS.actionRejected,
        );
      }
    }
    for (const environment of environments) {
      try {
        guardStageFacing(environment, "environment");
      } catch (error) {
        if (!(error instanceof GameError)) {
          throw error;
        }
        return reject(`环境更新被拒绝：${error.message}`, MEMORY_KINDS.actionRejected);
      }
    }

    // 目标必须在本舞台且活着；新效果定义过舞台面守卫。隐匿者不额外排除。
    const statusEffectTargets = await listStageActorViews(tx, stage.id);
    const statusEffectChanges: StageStatusEffectChange[] = [];
    const seenStatusEffectKeys = new Set<string>();
    for (const action of statusEffectWrites) {
      const target = statusEffectTargets.find((view) => view.actor.key === action.targetActorKey);
      if (!target) {
        return reject(
          `施予被拒绝：本舞台没有角色 key「${action.targetActorKey}」。`,
          MEMORY_KINDS.actionRejected,
        );
      }
      if (target.actor.hp <= 0) {
        return reject(
          `施予被拒绝：「${target.actor.name}」已经死亡，状态效果没有意义。`,
          MEMORY_KINDS.actionRejected,
        );
      }
      const statusEffect = toStatusEffect(action.statusEffect);
      // 刷新不读 incoming 的文本；只校验真正会落库的新定义。
      const seenKey = `${target.actor.id}:${statusEffect.key}`;
      const refresh =
        seenStatusEffectKeys.has(seenKey) ||
        target.actor.statusEffects.some((item) => item.key === statusEffect.key);
      if (!refresh) {
        try {
          guardStageFacing(statusEffect.content, "状态效果的规则文本");
          if (statusEffect.appearance !== undefined) {
            guardStageFacing(statusEffect.appearance, "状态效果的可见文本");
          }
        } catch (error) {
          if (!(error instanceof GameError)) {
            throw error;
          }
          return reject(`施予被拒绝：${error.message}`, MEMORY_KINDS.actionRejected);
        }
      }
      seenStatusEffectKeys.add(seenKey);
      statusEffectChanges.push({ action, actor: target.actor, statusEffect });
    }

    if (!apply) {
      return { ok: true, statusEffects: [] };
    }

    // 校验全部通过 = 这一回合真的会落账：此后写的舞台记忆落在新的一刻；
    // 上面被拒的记忆还落在旧的一刻。
    await advanceTurnClock(tx, gameId);
    await recordStageTurn(tx, gameId, stage);
    const now = new Date();
    const statusEffects: StageStatusEffectOutcome[] = [];
    const statusEffectState: StageStatusEffectState = new Map();
    for (const action of plan.actions) {
      const outcome = await applyStageAction(tx, {
        gameId,
        world,
        stage,
        stageBySeq,
        zoneChanges,
        gateChanges,
        statusEffectChanges,
        statusEffectState,
        action,
        trace,
      });
      if (outcome) {
        statusEffects.push(outcome);
      }
    }

    await bumpGameVersion(tx, gameId, now);
    return { ok: true, statusEffects };
  });
}

/** 计划非法时写入 stage memory 并返回 ok=false；数据库错误继续抛出。 */
export async function applyStagePlan(
  db: Database,
  gameId: string,
  stageId: string,
  plan: StagePlan | null,
  loopSuccess: boolean,
  trace?: TraceContext,
  options: { consumePlanId?: string; tracePlan?: boolean } = {},
): Promise<StagePlanResult> {
  if (options.tracePlan !== false) {
    await traceEvent(trace, { event: "plan", actions: plan?.actions ?? [] });
  }
  const outcome = await runStagePlanTransaction(
    db,
    gameId,
    stageId,
    plan,
    loopSuccess,
    trace,
    options.consumePlanId === undefined ? {} : { consumePlanId: options.consumePlanId },
    true,
  );
  return { ok: outcome.ok, statusEffects: outcome.statusEffects };
}

/** 建 plan 时的当期校验：写拒绝记忆但不落账、不推进回合时刻。 */
export async function validateStagePlan(
  db: Database,
  gameId: string,
  stageId: string,
  plan: StagePlan | null,
  loopSuccess: boolean,
  trace?: TraceContext,
): Promise<{ ok: boolean; rejection?: string }> {
  const outcome = await runStagePlanTransaction(
    db,
    gameId,
    stageId,
    plan,
    loopSuccess,
    trace,
    {},
    false,
  );
  return {
    ok: outcome.ok,
    ...(outcome.rejection === undefined ? {} : { rejection: outcome.rejection }),
  };
}
