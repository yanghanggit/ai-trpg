import type {
  ActionOrderSlotPlan,
  ActionOrderState,
  ActionOrderStatus,
  ActionOrderTurnKind,
} from "../kernel/types";

/**
 * 计划与事实：顺位不存进度，只存「一个时刻的计划」；走得怎么样全部从账上折。
 *
 * 本文件是唯一做这件事的地方——读出、推进、对账都问这里的三个纯函数，不各写一遍。
 */

/** 账上拿来折两件事的最小形状；`subjectName` 只有舞台计数要用。 */
export type TurnFactsInput = {
  kind: ActionOrderTurnKind;
  subjectId: string;
  subjectName: string;
  stageId: string | null;
};

/** 这一遍的事实：谁走过、谁空过、哪个舞台推过几次、world 收过没有。 */
export type OrderFacts = {
  acted: ReadonlySet<string>;
  empty: ReadonlySet<string>;
  stages: readonly { stageId: string; name: string; turns: number }[];
  world: boolean;
};

/** 把这一遍的账折成事实。只读，不改账。 */
export function foldTurns(turns: readonly TurnFactsInput[]): OrderFacts {
  const acted = new Set<string>();
  const empty = new Set<string>();
  const stages = new Map<string, { stageId: string; name: string; turns: number }>();
  let world = false;
  for (const turn of turns) {
    if (turn.kind === "actor" || turn.kind === "pass") {
      acted.add(turn.subjectId);
      if (turn.kind === "pass") {
        empty.add(turn.subjectId);
      }
      continue;
    }
    if (turn.kind === "stage") {
      const stageId = turn.stageId ?? turn.subjectId;
      const existing = stages.get(stageId);
      if (existing === undefined) {
        stages.set(stageId, { stageId, name: turn.subjectName, turns: 1 });
      } else {
        existing.turns += 1;
      }
      continue;
    }
    world = true;
  }
  return { acted, empty, stages: [...stages.values()], world };
}

/**
 * 下一个该轮到谁：计划里第一个还没走过账的槽位。
 *
 * 没有「跳过」这一步：死者轮到他也算一个回合，只是客户端会替他记一个空回合。
 * 于是这里连 `alive` 都不看——能不能动手是客户端要判的事，不是次序要判的事。
 *
 * 直线不需要公平算法：次序已经在计划里，没有任何人可以「落后」。推错人也不拦，
 * 他多一行账，槽位被标记为走过，下一个照旧指向没走的人。
 */
export function nextSlotOf(
  slots: readonly ActionOrderSlotPlan[],
  facts: Pick<OrderFacts, "acted">,
): ActionOrderSlotPlan | null {
  for (const slot of slots) {
    if (facts.acted.has(slot.actorId)) {
      continue;
    }
    return slot;
  }
  return null;
}

/**
 * 是不是该收尾了：每个槽位都走过、world 还没收。
 *
 * 死者也计入——他那一格会被记成空回合，所以「人都走完」不需要再按生死筛一遍。
 * 计划为空时不收：那是「收工」，由调用方决定。
 */
export function worldPendingOf(input: {
  status: ActionOrderStatus;
  slots: readonly ActionOrderSlotPlan[];
  facts: OrderFacts;
}): boolean {
  if (input.status !== "active" || input.facts.world || input.slots.length === 0) {
    return false;
  }
  return input.slots.every((slot) => input.facts.acted.has(slot.actorId));
}

/** 一次推进的对账三元组：计划期望的人、实际推的人、是否一致；不在计划上就是空。 */
export type TurnDispatchFacts = {
  expectedPosition: number | null;
  actualPosition: number | null;
  followed: boolean | null;
};

/** 从回合之前读到的那份顺位算出来：判据只有次序，不看别的。 */
export function dispatchFacts(order: ActionOrderState, actorId: string): TurnDispatchFacts {
  const expected = order.nextActor;
  const actualPosition = order.slots.findIndex((slot) => slot.actorId === actorId) + 1;
  const expectedPosition =
    expected === null
      ? null
      : order.slots.findIndex((slot) => slot.actorId === expected.actorId) + 1;
  return {
    expectedPosition: expectedPosition === 0 ? null : expectedPosition,
    actualPosition: actualPosition === 0 ? null : actualPosition,
    followed:
      expectedPosition === 0 || actualPosition === 0 ? null : expectedPosition === actualPosition,
  };
}
