/**
 * 这一回合里，这个 actor 看到的舞台面：environment 文本、同舞台角色名单、出口怎么叫、记得封着的门。
 *
 * 名字只来自到访（`stage_visits`），所以这里的写法与 `client-view/actor.ts` 的结构化视图是
 * 同一条规则的两个出口：查询共用 `actor-state` 的到访派生，渲染各管各的。
 */

import type { ActorWithStage } from "../../actor-state/locate";
import { sealedVisitedStagesForActor, visitedStageIds } from "../../actor-state/visit";
import {
  describeDropBagIndexItems,
  describeDropBagItems,
  describeEquipmentBrief,
} from "../../item-state/describe";
import type { ActorState } from "../../kernel/actor-state";
import { sanitizeActorFacingText } from "../../kernel/addressing/guard";
import { type AddressLookup, addressLookupFor, refOf } from "../../kernel/addressing/projection";
import {
  type StageSeq,
  stageSeqOf,
  UNNAMED_ACTOR_LABEL,
  UNNAMED_STAGE_LABEL,
} from "../../kernel/addressing/refs";
import type { GameStateSlice } from "../../kernel/game-state";
import type { ItemState } from "../../kernel/item-state";
import { isAlive } from "../../lookup";
import { adjacentStages } from "../../stage-state/neighbors";

/**
 * 把 environment 渲染成某个 actor 能读的版本。
 *
 * 只服务回合初始输入（环境段）：environment 是拉取入口，读取时按观察者再脱敏
 * 一次，不能只依赖写入守卫（建局数据与历史数据都可能绕过守卫）。
 */
export function renderStageEnvironmentForActor(
  state: GameStateSlice,
  current: ActorWithStage,
): string {
  const stage = current.stage;
  const address = addressLookupFor(state, current.actor, stage);
  const otherActorNames = state.world.stages
    .flatMap((candidate) => candidate.actors)
    .filter((actor) => !stage.actors.some((present) => present.id === actor.id))
    .map((actor) => actor.name);
  return sanitizeActorFacingText(stage.environment, stage.actors, address, otherActorNames);
}

/** 名单索引里的称呼：有名字写名字，否则写未命名占位（不展开外观）。 */
function indexLabel(actor: ActorState, address: AddressLookup): string {
  const addr = address(actor.id);
  if (addr.isSelf) {
    return "你自己";
  }
  const seq = actor.signature.seq;
  if (addr.name !== undefined) {
    return addr.name;
  }
  if (addr.knownName !== undefined) {
    return `${UNNAMED_ACTOR_LABEL}#${seq}（你的称呼：${addr.knownName}）`;
  }
  return `${UNNAMED_ACTOR_LABEL}#${seq}`;
}

/**
 * 同舞台角色名单索引：环境段用，只给指认与掉落背包索引。
 *
 * 可见性由调用方过滤；外观、穿戴与掉落背包明细留给 `look_stage` 的角色定点查询。
 */
export function describeActorRosterIndex(
  actors: readonly ActorState[],
  address: AddressLookup,
): string {
  if (actors.length === 0) {
    return "无";
  }
  return actors
    .map((actor) => {
      const dead = isAlive(actor) ? "" : "（已死亡）";
      const line = `目标序号 ${actor.signature.seq}｜${indexLabel(actor, address)}${dead}`;
      const dropBag = isAlive(actor) ? "" : describeDropBagIndexItems(actor.dropBagItems);
      return dropBag.length === 0 ? line : `${line}\n${dropBag}`;
    })
    .join("\n");
}

/** 同舞台角色细节：`look_stage` 角色定点查询用，带外观、可见穿戴与尸体掉落背包明细。 */
export function describeActorRosterDetail(
  actors: readonly ActorState[],
  address: AddressLookup,
): string {
  if (actors.length === 0) {
    return "无";
  }
  return actors
    .map((actor) => {
      const worn = describeEquipmentBrief(actor);
      const dead = isAlive(actor) ? "" : "（已死亡）";
      const line = `目标序号 ${actor.signature.seq}｜${refOf(address(actor.id))}${dead}${worn.length === 0 ? "" : `｜${worn}`}`;
      const dropBag = isAlive(actor) ? "" : describeDropBagItems(actor.dropBagItems);
      return dropBag.length === 0 ? line : `${line}\n${dropBag}`;
    })
    .join("\n");
}

/** 当前舞台上这个 actor 可见的道具：区域/通路挂载物加可见尸体的掉落背包。 */
export function visibleStageItemsForActor(
  current: ActorWithStage,
  others: readonly ActorState[],
): ItemState[] {
  return [
    ...current.stage.zones.flatMap((zone) => zone.items),
    ...current.stage.gates.flatMap((gate) => gate.items),
    ...others.flatMap((actor) => (isAlive(actor) ? [] : actor.dropBagItems)),
  ];
}

/**
 * actor 视角的可去方向：去过的写名字，没走过的只给展示占位与舞台序号。
 *
 * 名字只来自到访（`stage_visits`）。
 */
export type ActorStageRef = { stageSeq: StageSeq; displayLabel: string };

export function adjacentStageRefsForActor(
  state: GameStateSlice,
  current: ActorWithStage,
): ActorStageRef[] {
  const visited = visitedStageIds(state, current.actor.id);
  return adjacentStages(state, current.stage.id).map((stage) => ({
    stageSeq: stageSeqOf(stage.seq),
    displayLabel: visited.has(stage.id) ? stage.name : UNNAMED_STAGE_LABEL,
  }));
}

export type ActorMoveExit = {
  gateKey: string;
  gateName: string;
  targetStageSeq: StageSeq;
  displayLabel: string;
};

/** 当前开放出口；未到访目标用展示占位。 */
export function moveExitsForActor(state: GameStateSlice, current: ActorWithStage): ActorMoveExit[] {
  const visited = visitedStageIds(state, current.actor.id);
  const seen = new Set<string>();
  const exits: ActorMoveExit[] = [];
  for (const passage of state.world.passages) {
    const fromHere =
      passage.fromStageId === current.stage.id && passage.forward === "open"
        ? { targetId: passage.toStageId, gateKey: passage.fromGateKey }
        : passage.toStageId === current.stage.id && passage.backward === "open"
          ? { targetId: passage.fromStageId, gateKey: passage.toGateKey }
          : undefined;
    if (fromHere === undefined) {
      continue;
    }
    const target = state.world.stages.find((stage) => stage.id === fromHere.targetId);
    if (target === undefined) {
      continue;
    }
    const gate = current.stage.gates.find((candidate) => candidate.key === fromHere.gateKey);
    const gateName = gate?.name ?? fromHere.gateKey;
    const targetStageSeq = stageSeqOf(target.seq);
    const displayLabel = visited.has(target.id) ? target.name : UNNAMED_STAGE_LABEL;
    const key = `${fromHere.gateKey}\u0000${targetStageSeq}`;
    if (seen.has(key)) {
      continue;
    }
    seen.add(key);
    exits.push({
      gateKey: fromHere.gateKey,
      gateName,
      targetStageSeq,
      displayLabel,
    });
  }
  return exits;
}

/** 记得封着的出口：只列名字，走不通这件事由调用方写在提示词里。 */
export function sealedVisitedStageRefsForActor(
  state: GameStateSlice,
  current: ActorWithStage,
): string[] {
  return sealedVisitedStagesForActor(state, current).map((stage) => stage.name);
}
