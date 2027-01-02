import { GAMEPLAY_RULES, statusEffectStatKeysOf } from "@ai-trpg/engine/rule-slots";
import type { GameplayRules } from "@ai-trpg/engine/rule-slots/gameplay-rules";
import { SOURCE_STAT_KEYS, STAT_LABELS, type StatKey, toStats } from "@ai-trpg/engine/stats";
import type { Database } from "../../db/pool";
import { allActors, findActorByName } from "../actor-state/locate";
import { isPerceivedBy, perceivedActorsFor } from "../actor-state/perception";
import { sealedVisitedStagesForActor, visitedStageIds } from "../actor-state/visit";
import { getGameStateSlice } from "../game-state";
import { onBodyItems } from "../item-state/slots";
import type { ActorState } from "../kernel/actor-state";
import { addressLookupFor, nameOf } from "../kernel/addressing/projection";
import { signatureSeqOf, stageSeqOf, UNNAMED_STAGE_LABEL } from "../kernel/addressing/refs";
import type { GameStateSlice } from "../kernel/game-state";
import { EQUIPMENT_SLOTS } from "../kernel/item-kinds";
import {
  STATUS_EFFECT_OP_LABELS,
  type StatusEffect,
  statusEffectDuration,
  statusEffectMode,
  statusEffectParticipatesInAppearance,
} from "../kernel/status-effects";
import { getMemoryState } from "../memory/store";
import { latestMessageSequence } from "../persistence/game-messages";
import { adjacentStages } from "../stage-state/neighbors";
import { combatReadoutOf } from "../values/readout";
import { viewerGates } from "./gates";
import { actorLog } from "./log";
import { passagesOfStage } from "./passages";
import { actorItemOf, gameOf, slotOf } from "./project";
import type {
  ActorLogView,
  ActorView,
  ViewerAddress,
  ViewerName,
  ViewerRead,
  ViewerSheet,
  ViewerStat,
  ViewerStatusEffect,
} from "./types";
import { knownWorldOfActor } from "./world";
import { viewerZones } from "./zones";

/** actor 看到的世界面：舞台、名单、出口与记忆日志；日志直接读已按该观察者渲染的 memory。 */
export async function getActorView(
  db: Database,
  gameRef: string,
  actorRef: string,
  /** 已经装配好的状态；调用方刚读过就传进来，省一次水合。 */
  loaded?: GameStateSlice,
): Promise<ActorView> {
  const state = loaded ?? (await getGameStateSlice(db, gameRef));
  const { actor, stage } = findActorByName(state, actorRef);
  const address = addressLookupFor(state, actor, stage);

  const actors: ViewerAddress[] = perceivedActorsFor(stage, actor.id).map((candidate) => {
    const entry = address(candidate.id);
    return {
      actorId: candidate.id,
      signatureId: candidate.signature.id,
      signatureSeq: signatureSeqOf(candidate.signature.seq),
      unnamed: entry.unnamedOrAmbiguous,
      name: nameOf(entry),
      appearance: entry.appearance,
      form: candidate.signature.form,
      self: candidate.id === actor.id,
      alive: candidate.hp > 0,
      sheet: actorSheetOf(candidate, state.world.gameplayRules),
    };
  });

  /** 那边此刻看得见几个人：与在场名单同一条感知规则，隐匿的不数。 */
  const headcountOf = (stageId: string): number =>
    (state.world.stages.find((candidate) => candidate.id === stageId)?.actors ?? []).filter(
      (candidate) => isPerceivedBy(actor.id, candidate),
    ).length;

  const visited = visitedStageIds(state, actor.id);

  /** 认得的人：身份锚在签名上，所以拿签名 id 反查当前序号与形态。 */
  const names: ViewerName[] = state.signatureNames
    .filter((row) => row.observerActorId === actor.id)
    .flatMap((row) => {
      const subject = allActors(state).find(
        (candidate) => candidate.actor.signature.id === row.signatureId,
      );
      if (subject === undefined) {
        // 换成别的签名后，旧称呼不跟过去；对不上签名的行没有可展示的形态。
        return [];
      }
      const learnedStage = state.world.stages.find((stage) => stage.id === row.learnedStageId);
      return [
        {
          name: row.name,
          note: row.note,
          signatureSeq: signatureSeqOf(subject.actor.signature.seq),
          form: subject.actor.signature.form,
          source: row.source,
          learnedAt: learnedStage?.name ?? null,
        },
      ];
    });

  return {
    game: gameOf(state),
    viewer: {
      actorId: actor.id,
      signatureId: actor.signature.id,
      name: actor.name,
      appearance: actor.appearance.text,
      ...actorSheetOf(actor, state.world.gameplayRules),
    },
    // 未读数由客户端算：这里只报事件流走到第几条。
    messageCursor: await latestMessageSequence(db, state.game.id),
    stage: {
      id: stage.id,
      stageSeq: stageSeqOf(stage.seq),
      // 当前舞台照直给名字：人在里面就一定在 `visited` 里，落地与移动都记到访。
      name: stage.name,
      environment: stage.environment,
      zones: viewerZones(stage),
      // 通路带一条联通时，那头叫什么按到访遮蔽。
      gates: viewerGates(
        stage,
        passagesOfStage(state, stage.id, (targetId) =>
          visited.has(targetId)
            ? (state.world.stages.find((s) => s.id === targetId)?.name ?? null)
            : null,
        ),
      ),
      actors,
      // 没去过的出口只有展示占位：名字与人数要走进去才知道。
      exits: adjacentStages(state, stage.id).map((exit) => {
        const known = visited.has(exit.id);
        const name = known ? exit.name : null;
        return {
          stageId: exit.id,
          stageSeq: stageSeqOf(exit.seq),
          name,
          displayLabel: name ?? UNNAMED_STAGE_LABEL,
          headcount: known ? headcountOf(exit.id) : null,
        };
      }),
      sealedExits: sealedVisitedStagesForActor(state, { actor, stage }).map((sealed) => ({
        stageId: sealed.id,
        stageSeq: stageSeqOf(sealed.seq),
        name: sealed.name,
      })),
    },
    names,
    knownWorld: knownWorldOfActor(state, actor.id, headcountOf),
  };
}

/** 一个角色感知到的事，按发生顺序；数据来自他自己的记忆。 */
export async function getActorLog(
  db: Database,
  gameRef: string,
  actorRef: string,
  /** 已经装配好的状态；调用方刚读过就传进来，省一次水合。 */
  loaded?: GameStateSlice,
): Promise<ActorLogView> {
  const state = loaded ?? (await getGameStateSlice(db, gameRef));
  const { actor } = findActorByName(state, actorRef);
  const memory = await getMemoryState(db, state.game.id, "actor", actor.id);
  return {
    owner: { actorId: actor.id, name: actor.name },
    entries: actorLog(memory?.messages ?? []),
  };
}

/**
 * 一个角色的面板读数：`viewer` 与在场名单的 `sheet` 都由这里出。
 */
export function actorSheetOf(
  actor: ActorState,
  rules: GameplayRules = GAMEPLAY_RULES,
): ViewerSheet {
  return {
    hp: actor.hp,
    stats: statPanelOf(actor, rules),
    finals: finalsPanelOf(actor, rules),
    items: onBodyItems(actor).map((item) => actorItemOf(item, actor.equipment)),
    equipmentSlots: EQUIPMENT_SLOTS.map(slotOf),
    statusEffects: actor.statusEffects.map((statusEffect) => statusEffectOf(statusEffect, rules)),
    concealed: actor.concealed,
  };
}

/** 一条状态效果的面板读数：时长、参不参与外观，以及它改了什么。 */
function statusEffectOf(statusEffect: StatusEffect, rules: GameplayRules): ViewerStatusEffect {
  return {
    key: statusEffect.key,
    name: statusEffect.name,
    content: statusEffect.content,
    duration: statusEffectDuration(statusEffect),
    ...(statusEffect.appearance === undefined ? {} : { appearance: statusEffect.appearance }),
    mode: statusEffectMode(statusEffect),
    participatesInAppearance: statusEffectParticipatesInAppearance(statusEffect),
    stats: statReadsOf(statusEffect, statusEffectStatKeysOf(rules.statusEffectStats)),
    turnReads: (statusEffect.ops ?? []).map((op) => ({
      label: STATUS_EFFECT_OP_LABELS[op.kind],
      value: op.kind === "damage" ? op.damageAmount : op.healAmount,
    })),
  };
}

/** 属性调整只读本局白名单里的键：效果改不动的字段不出现在面板上。 */
function statReadsOf(statusEffect: StatusEffect, keys: readonly StatKey[]): ViewerRead[] {
  const stats = toStats(statusEffect.stats);
  return keys
    .filter((key) => stats[key] !== 0)
    .map((key) => ({ label: STAT_LABELS[key], value: stats[key] }));
}

/** 面板读数：只取源属性，生命上限走同一份规则读数。 */
export function statPanelOf(
  actor: ActorState,
  rules: GameplayRules = GAMEPLAY_RULES,
): ViewerStat[] {
  const readout = combatReadoutOf(actor, rules);
  return SOURCE_STAT_KEYS.map((key) => ({
    key,
    label: STAT_LABELS[key],
    value: key === "maxHp" ? readout.stats.maxHp : readout.sources[key],
  }));
}

/**
 * 结算期读数：伤害与格挡，与结算那条公式同一份（`values/combat.ts`）。
 *
 * 它们是顺时值，不写回角色；面板上展示的是「此刻动手会是这个数」。
 */
export function finalsPanelOf(
  actor: ActorState,
  rules: GameplayRules = GAMEPLAY_RULES,
): ViewerStat[] {
  const readout = combatReadoutOf(actor, rules);
  return [
    { key: "damage", label: STAT_LABELS.damage, value: readout.stats.damage },
    { key: "block", label: STAT_LABELS.block, value: readout.stats.block },
  ];
}
