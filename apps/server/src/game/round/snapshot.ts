import type {
  RoundState,
  RoundStatus,
  RoundTurnKind,
  TurnOrderSlot,
  TurnOrderSnapshot,
} from "../kernel/round";

/**
 * 回合顺位与事实：行动轮不存进度，只存开轮那一刻的回合顺位；走得怎么样全部从账上折。
 *
 * 本文件是唯一做这件事的地方——读出、推进、对账都问这里的纯函数，不各写一遍。
 */

/** 账上拿来折两件事的最小形状；`subjectName` 只有舞台计数要用。 */
export type TurnFactsInput = {
  kind: RoundTurnKind;
  subjectId: string;
  subjectName: string;
  stageId: string | null;
};

/** 这一轮的事实：谁走过、谁空过、哪个舞台推过几次、world 收过没有。 */
export type RoundFacts = {
  acted: ReadonlySet<string>;
  empty: ReadonlySet<string>;
  stageTurns: readonly { stageId: string; name: string; turns: number }[];
  world: boolean;
};

/** 把这一轮的账折成事实。只读，不改账。 */
export function foldTurns(turns: readonly TurnFactsInput[]): RoundFacts {
  const acted = new Set<string>();
  const empty = new Set<string>();
  const stageTurns = new Map<string, { stageId: string; name: string; turns: number }>();
  let world = false;
  for (const turn of turns) {
    if (turn.kind === "actor" || turn.kind === "empty") {
      acted.add(turn.subjectId);
      if (turn.kind === "empty") {
        empty.add(turn.subjectId);
      }
      continue;
    }
    if (turn.kind === "stage") {
      const stageId = turn.stageId ?? turn.subjectId;
      const existing = stageTurns.get(stageId);
      if (existing === undefined) {
        stageTurns.set(stageId, { stageId, name: turn.subjectName, turns: 1 });
      } else {
        existing.turns += 1;
      }
      continue;
    }
    world = true;
  }
  return { acted, empty, stageTurns: [...stageTurns.values()], world };
}

/** 布局归一之后的形状：`line` 是一条没有舞台的车道（`laneId` 为 null）。 */
export type TurnOrderLaneView = {
  laneId: string | null;
  slots: readonly TurnOrderSlot[];
};

/** 把布局摊平成车道：`line` 一条，`lanes` 按快照里的车道顺序。 */
export function lanesOf(snapshot: TurnOrderSnapshot): TurnOrderLaneView[] {
  if (snapshot.layout === "line") {
    return [{ laneId: null, slots: snapshot.slots }];
  }
  return snapshot.lanes.map((lane) => ({ laneId: lane.stageId, slots: lane.slots }));
}

/** 快照上所有人，按布局展开。 */
export function slotsOf(snapshot: TurnOrderSnapshot): TurnOrderSlot[] {
  return lanesOf(snapshot).flatMap((lane) => [...lane.slots]);
}

/**
 * 此刻可以推进的人：每条车道第一个还没走过账的槽位，走完的车道不出人。
 *
 * 不看 `alive`——死者也是一回合，由客户端记空回合。推错人不拦：他多一行账，
 * 槽位被勾掉，下一个照旧指向没走的人。
 */
export function nextSlotsOf(
  lanes: readonly TurnOrderLaneView[],
  facts: Pick<RoundFacts, "acted">,
): { laneId: string | null; slot: TurnOrderSlot }[] {
  const next: { laneId: string | null; slot: TurnOrderSlot }[] = [];
  for (const lane of lanes) {
    const slot = lane.slots.find((candidate) => !facts.acted.has(candidate.actorId));
    if (slot !== undefined) {
      next.push({ laneId: lane.laneId, slot });
    }
  }
  return next;
}

/**
 * 是不是该收轮了：每个槽位都走过、world 还没收。
 *
 * 传摊平之后的槽位，所以与布局无关。死者计入（记成空回合）；快照为空时不收轮。
 */
export function worldTurnPendingOf(input: {
  status: RoundStatus;
  slots: readonly TurnOrderSlot[];
  facts: RoundFacts;
}): boolean {
  if (input.status !== "active" || input.facts.world || input.slots.length === 0) {
    return false;
  }
  return input.slots.every((slot) => input.facts.acted.has(slot.actorId));
}

/** 一次推进的对账三元组：快照期望的人、实际推的人、是否一致；不在快照上就是空。 */
export type TurnDispatchFacts = {
  expectedPosition: number | null;
  actualPosition: number | null;
  followed: boolean | null;
};

/** 从回合之前读到的那份回合顺位算出来：判据只有次序，不看别的。 */
export function dispatchFacts(round: RoundState, actorId: string): TurnDispatchFacts {
  const indexOf = (id: string) => {
    const position = round.slots.findIndex((slot) => slot.actorId === id);
    return position === -1 ? null : position + 1;
  };
  const slot = round.slots.find((candidate) => candidate.actorId === actorId);
  // 车道下的「期望」是同一车道里该轮到的那个；找不到退回合上第一个。
  const expected =
    round.nextActors.find((candidate) => candidate.laneId === (slot?.laneId ?? null)) ??
    round.nextActors[0];
  const expectedPosition = expected === undefined ? null : indexOf(expected.actorId);
  const actualPosition = indexOf(actorId);
  return {
    expectedPosition,
    actualPosition,
    followed:
      expectedPosition === null || actualPosition === null
        ? null
        : expectedPosition === actualPosition,
  };
}
