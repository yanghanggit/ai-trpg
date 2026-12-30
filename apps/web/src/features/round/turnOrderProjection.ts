import { selfLabelOf } from "../games/actorName";
import { displayStageName, labeledStageName, stageTargetLabel } from "../games/stageName";
import type { GameView } from "../games/useGameView";
import type { StageTrueNameOf, TrueNames } from "../games/useStageRoster";
import { nameIn } from "../turns/stepWords";
import type { Round } from "./useRound";

/**
 * 把回合顺位投影到当前观看面：舞台展开本舞台，世界展开整条线或整棵树。
 * `line` 在舞台视图给别处节点保留占位；角色名走 `nameIn` 与 `trueNames`，舞台名走 `trueStageNameOf`。
 */

export type TurnOrderSurface = "stage" | "world";

export type TurnOrderEntryState = "acted" | "empty" | "next" | "waiting" | "dead";

export const TURN_ORDER_STATE_LABELS: Record<TurnOrderEntryState, string> = {
  acted: "已走",
  empty: "空过",
  next: "轮到",
  waiting: "待走",
  dead: "已死",
};

/** 直线或车道上的一个节点；`placeholder` 为真时没有名字。 */
export type TurnOrderEntry = {
  actorId: string;
  /** `line` 是全场名次；`lanes` 是这条车道里的次序。 */
  position: number;
  name: string | null;
  state: TurnOrderEntryState;
  /** 在 `nextActors` 里。 */
  next: boolean;
  /** 此刻在本舞台。 */
  here: boolean;
  /** 舞台视图的 `line` 只给别处留位置。 */
  placeholder: boolean;
};

export type TurnOrderLineProjection = {
  layout: "line";
  surface: TurnOrderSurface;
  total: number;
  hereCount: number;
  entries: TurnOrderEntry[];
};

export type TurnOrderLaneBranch = {
  laneId: string;
  name: string;
  current: boolean;
  entries: TurnOrderEntry[];
};

export type TurnOrderLanesProjection = {
  layout: "lanes";
  surface: TurnOrderSurface;
  branches: TurnOrderLaneBranch[];
};

export type TurnOrderProjection = TurnOrderLineProjection | TurnOrderLanesProjection;

type Slot = Round["slots"][number];

function stateOf(slot: Slot, nextIds: ReadonlySet<string>): Pick<TurnOrderEntry, "state" | "next"> {
  const next = nextIds.has(slot.actorId);
  if (!slot.alive) {
    return { state: "dead", next };
  }
  if (slot.empty) {
    return { state: "empty", next };
  }
  if (slot.acted) {
    return { state: "acted", next };
  }
  return { state: next ? "next" : "waiting", next };
}

function nameOf(view: GameView, actorId: string, trueNames: TrueNames | null): string {
  if (actorId === view.viewer.actorId) {
    return selfLabelOf(view);
  }
  return nameIn(view.stage.actors, actorId, trueNames?.ofAnyActorLabel ?? null);
}

function entriesOf(
  slots: readonly Slot[],
  view: GameView,
  nextIds: ReadonlySet<string>,
  trueNames: TrueNames | null,
  /** 舞台视图的直线不露别处名字。 */
  hideElsewhere: boolean,
): TurnOrderEntry[] {
  const hereIds = new Set(view.stage.actors.map((actor) => actor.actorId));
  return slots.map((slot, index) => {
    const here = hereIds.has(slot.actorId);
    const placeholder = hideElsewhere && !here;
    return {
      actorId: slot.actorId,
      position: index + 1,
      name: placeholder ? null : nameOf(view, slot.actorId, trueNames),
      here,
      placeholder,
      ...stateOf(slot, nextIds),
    };
  });
}

function stageLabelOf(
  laneId: string,
  view: GameView,
  trueStageNameOf: StageTrueNameOf | null,
): string {
  if (laneId === view.stage.id) {
    return labeledStageName(view.stage);
  }
  const trueStage = trueStageNameOf?.(laneId) ?? null;
  if (trueStage !== null) {
    return displayStageName(trueStage.name);
  }
  const place = view.knownWorld.places.find((entry) => entry.stageId === laneId);
  return place === undefined ? "别处" : stageTargetLabel(place);
}

function lanesOf(round: Round): { laneId: string; slots: Slot[] }[] {
  const lanes = new Map<string, Slot[]>();
  for (const slot of round.slots) {
    // 缺失的 laneId 归到 `?`，不丢节点。
    const laneId = slot.laneId ?? "?";
    const lane = lanes.get(laneId);
    if (lane === undefined) {
      lanes.set(laneId, [slot]);
    } else {
      lane.push(slot);
    }
  }
  return [...lanes].map(([laneId, slots]) => ({ laneId, slots }));
}

export function projectTurnOrder(
  round: Round,
  view: GameView,
  surface: TurnOrderSurface,
  trueNames: TrueNames | null = null,
  trueStageNameOf: StageTrueNameOf | null = null,
): TurnOrderProjection {
  const nextIds = new Set(round.nextActors.map((next) => next.actorId));

  if (round.layout === "line") {
    const entries = entriesOf(round.slots, view, nextIds, trueNames, surface === "stage");
    return {
      layout: "line",
      surface,
      total: round.slots.length,
      hereCount: entries.filter((entry) => entry.here).length,
      entries,
    };
  }

  const lanes =
    surface === "stage"
      ? lanesOf(round).filter((lane) => lane.laneId === view.stage.id)
      : lanesOf(round);

  return {
    layout: "lanes",
    surface,
    branches: lanes.map((lane) => ({
      laneId: lane.laneId,
      name: stageLabelOf(lane.laneId, view, trueStageNameOf),
      current: lane.laneId === view.stage.id,
      entries: entriesOf(lane.slots, view, nextIds, trueNames, false),
    })),
  };
}
