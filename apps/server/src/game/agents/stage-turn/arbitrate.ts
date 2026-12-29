import { randomUUID } from "node:crypto";
import type { Database } from "../../../db/pool";
import { type TraceContext, traceEvent } from "../../../debug/trace";
import { recordStageTurn } from "../../action-order/turns";
import { normalizeEntityName } from "../../entity-identity/normalize";
import { GameError } from "../../errors";
import { assertStageFacingText } from "../../kernel/addressing/guard";
import type { StageEffectOutcome } from "../../kernel/game-state";
import type { StagePlan } from "../../kernel/plan/stage";
import { toStatusEffect } from "../../kernel/status-effects";
import { listActorNamesInWorld, listStageActorViews } from "../../lookup";
import { MEMORY_KINDS } from "../../memory/kinds";
import { ensureStageOpeningSnapshot } from "../../memory/stage-opening";
import { appendMemoryMessages, loadAgentMemory } from "../../memory/store";
import { isPassageSealed, listOpenNeighborStageNames } from "../../persistence/edges";
import { allocateEntitySeq } from "../../persistence/entity-seq";
import { advanceGameClock, bumpGameVersion, lockGameRow } from "../../persistence/games";
import { listStageItems } from "../../persistence/items";
import { consumeTurnPlanInTx } from "../../persistence/plans";
import { listStagesOfWorld, loadStageInWorldById } from "../../persistence/stages";
import { loadWorldByGame } from "../../persistence/worlds";
import {
  type AnchorChange,
  type AnchorEntry,
  type AnchorWrite,
  computeAnchorChange,
  isAnchorWrite,
} from "./anchors";
import { applyStageAction, type StageEffectChange, type StageEffectState } from "./effects";
import { computeGateChange, type GateEntry, type GateWrite, isGateWrite } from "./gates";
import { STAGE_TOOL_NAMES } from "./tool-names";

/**
 * environment / 锚点文本的写入守卫：角色名，以及「还没打通的舞台名」。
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

export type StagePlanResult = { ok: boolean; effects: StageEffectOutcome[] };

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
    // 先补基线，再写本轮结论与事件。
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
    const stageActions = stage.actions;

    const reject = async (content: string, kind: string): Promise<StageApplyOutcome> => {
      await appendMemoryMessages(tx, memory.row.id, [
        {
          type: "human",
          content: `# 仲裁结果\n${content}`,
          metadata: { kind, loopSuccess },
        },
      ]);
      await traceEvent(trace, { event: "rejected", code: kind, reason: content });
      return { ok: false, effects: [], rejection: content };
    };

    if (!plan) {
      // 走到这里只有一个来由：既没写下任何动作，也没调收尾（推理没落地）。
      // 提示词已经说过该怎么做，所以这里只补上「它什么都没落账」与下一步，
      // 让下一轮改写法，而不是重猜一遍做错了什么。
      return reject(
        "本轮既没写下动作、也没收尾，什么都没落账：下一轮先把要落的动作写下来，再收尾。",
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
    const effectWrites = plan.actions.flatMap((action) =>
      action.kind === "apply_status_effect" ? [action] : [],
    );
    const anchorWrites = plan.actions.filter(isAnchorWrite);
    const gateWrites = plan.actions.filter(isGateWrite);
    // 允许点名的舞台：本舞台自己的名字，加上开着的出入边对面，以及本轮就要打开的那条。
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
      return reject("本轮最多一次 environment 更新。", MEMORY_KINDS.actionRejected);
    }
    if (passages.length > 1) {
      return reject("本轮最多打开一条通道。", MEMORY_KINDS.actionRejected);
    }
    if (notifications.length > 0 && !stageActions.includes("notify_world")) {
      return reject(
        `通知被拒绝：本舞台没有 ${STAGE_TOOL_NAMES.notifyWorld} 能力。`,
        MEMORY_KINDS.actionRejected,
      );
    }
    if (passages.length > 0 && !stageActions.includes("open_passage")) {
      return reject(
        `通道变更被拒绝：本舞台没有 ${STAGE_TOOL_NAMES.openPassage} 能力。`,
        MEMORY_KINDS.actionRejected,
      );
    }
    if (effectWrites.length > 0 && !stageActions.includes("apply_status_effect")) {
      return reject(
        `施予被拒绝：本舞台没有 ${STAGE_TOOL_NAMES.applyStatusEffect} 能力。`,
        MEMORY_KINDS.actionRejected,
      );
    }
    for (const action of anchorWrites) {
      if (!stageActions.includes(action.kind)) {
        return reject(
          `锚点变更被拒绝：本舞台没有 ${action.kind} 能力。`,
          MEMORY_KINDS.actionRejected,
        );
      }
    }
    if (gateWrites.length > 0 && !stageActions.includes("update_gate")) {
      return reject(
        `通路更新被拒绝：本舞台没有 ${STAGE_TOOL_NAMES.updateGate} 能力。`,
        MEMORY_KINDS.actionRejected,
      );
    }
    const anchorChanges = new Map<AnchorWrite, AnchorChange>();
    const addedAnchors: AnchorEntry[] = [];
    if (anchorWrites.length > 0) {
      let anchorEntries: AnchorEntry[] = stage.anchors.map((anchor) => ({
        id: anchor.id,
        seq: anchor.seq,
        key: anchor.key,
        name: anchor.name,
        look: anchor.look,
        ...(anchor.situation === undefined ? {} : { situation: anchor.situation }),
      }));
      const itemsByAnchor = new Map<string, string[]>();
      for (const item of await listStageItems(tx, stage.id)) {
        if (item.anchorKey === null) {
          continue;
        }
        const list = itemsByAnchor.get(item.anchorKey) ?? [];
        list.push(item.name);
        itemsByAnchor.set(item.anchorKey, list);
      }
      for (const action of anchorWrites) {
        try {
          const change = computeAnchorChange(
            anchorEntries,
            itemsByAnchor,
            action,
            guardStageFacing,
            {
              id: randomUUID(),
              seq: 0,
            },
          );
          if (action.kind === "remove_anchor" && change.removedAnchorKey !== undefined) {
            itemsByAnchor.delete(change.removedAnchorKey);
          }
          if (action.kind === "add_anchor") {
            const added = change.anchors.at(-1);
            if (added) addedAnchors.push(added);
          }
          anchorChanges.set(action, {
            action,
            itemsByAnchor: new Map(itemsByAnchor),
            ...change,
          });
          anchorEntries = change.anchors;
        } catch (error) {
          if (!(error instanceof GameError)) {
            throw error;
          }
          return reject(`锚点变更被拒绝：${error.message}`, MEMORY_KINDS.actionRejected);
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
      const otherGateNames = new Set(
        stagesOfWorld
          .filter((candidate) => candidate.id !== stage.id)
          .flatMap((candidate) =>
            (candidate.gates ?? []).map((gate) => normalizeEntityName(gate.name)),
          ),
      );
      for (const action of gateWrites) {
        try {
          const change = computeGateChange(gateEntries, action, guardStageFacing, otherGateNames);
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
    const effectTargets = await listStageActorViews(tx, stage.id);
    const effectChanges: StageEffectChange[] = [];
    const seenEffectKeys = new Set<string>();
    for (const action of effectWrites) {
      const target = effectTargets.find((view) => view.actor.key === action.targetActorKey);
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
      const effect = toStatusEffect(action.effect);
      // 刷新不读 incoming 的文本；只校验真正会落库的新定义。
      const seenKey = `${target.actor.id}:${effect.key}`;
      const refresh =
        seenEffectKeys.has(seenKey) ||
        target.actor.statusEffects.some((item) => item.key === effect.key);
      if (!refresh) {
        try {
          guardStageFacing(effect.content, "状态效果的规则文本");
          if (effect.appearance !== undefined) {
            guardStageFacing(effect.appearance, "状态效果的可见文本");
          }
        } catch (error) {
          if (!(error instanceof GameError)) {
            throw error;
          }
          return reject(`施予被拒绝：${error.message}`, MEMORY_KINDS.actionRejected);
        }
      }
      seenEffectKeys.add(seenKey);
      effectChanges.push({ action, actor: target.actor, effect });
    }

    if (!apply) {
      return { ok: true, effects: [] };
    }

    // 序号等全部校验通过后才分配，避免被拒的计划消耗实体序号。
    if (addedAnchors.length > 0) {
      const seqById = new Map<string, number>();
      for (const anchor of addedAnchors) {
        const seq = await allocateEntitySeq(tx, gameId);
        seqById.set(anchor.id, seq);
      }
      for (const change of anchorChanges.values()) {
        change.anchors = change.anchors.map((anchor) => {
          const seq = seqById.get(anchor.id);
          return seq === undefined ? anchor : { ...anchor, seq };
        });
      }
    }

    // 校验全部通过 = 这一回合真的会落账：此后写的舞台记忆落在新的一刻；
    // 上面被拒的记忆还落在旧的一刻。
    await advanceGameClock(tx, gameId);
    await recordStageTurn(tx, gameId, stage);
    const now = new Date();
    const effects: StageEffectOutcome[] = [];
    const effectState: StageEffectState = new Map();
    for (const action of plan.actions) {
      const outcome = await applyStageAction(tx, {
        gameId,
        world,
        stage,
        stageBySeq,
        anchorChanges,
        gateChanges,
        effectChanges,
        effectState,
        action,
        trace,
      });
      if (outcome) {
        effects.push(outcome);
      }
    }

    await bumpGameVersion(tx, gameId, now);
    return { ok: true, effects };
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
  return { ok: outcome.ok, effects: outcome.effects };
}

/** 建 plan 时的当期校验：写拒绝记忆但不落账、不推进时刻。 */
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
