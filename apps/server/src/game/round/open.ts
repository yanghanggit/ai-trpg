import type { Stats } from "@ai-trpg/engine/stats";
import type { Database } from "../../db/pool";
import { allActors } from "../actor-state/locate";
import { GameError } from "../errors";
import type { GameStateSlice } from "../kernel/game-state";
import type {
  RoundState,
  TurnOrderLane,
  TurnOrderLayout,
  TurnOrderSlot,
  TurnOrderSnapshot,
} from "../kernel/round";
import { findActiveRound, insertRound } from "../persistence/rounds";
import { orderActors } from "../values/ordering";
import { readRound } from "./read";

/**
 * 分车道的快照：每个舞台一条线，线内按敏捷。
 *
 * 车道只按非空舞台开（没人或全死了就没有线）；车道之间的次序只为读出可复现。
 */
function lanesForStages(
  state: GameStateSlice,
  actors: ReturnType<typeof allActors>,
  slotOf: (actorId: string, stats: Stats) => TurnOrderSlot,
): TurnOrderLane[] {
  const rules = state.world.gameplayRules;
  return [...state.world.stages]
    .sort((left, right) => left.seq - right.seq)
    .map((stage) => {
      const ordered = orderActors(
        actors.filter((entry) => entry.stage.id === stage.id).map(({ actor }) => actor),
        rules,
      );
      return {
        stageId: stage.id,
        stageName: stage.name,
        slots: ordered.map(({ actorId, stats }) => slotOf(actorId, stats)),
      };
    })
    .filter((lane) => lane.slots.length > 0);
}

/** 部分唯一索引会挡住第二个进行中的行动轮：那是「已有并发请求先开了」，不是服务器故障。 */
function isUniqueViolation(error: unknown): boolean {
  if (typeof error !== "object" || error === null) {
    return false;
  }
  if ((error as { code?: unknown }).code === "23505") {
    return true;
  }
  return isUniqueViolation((error as { cause?: unknown }).cause);
}

/**
 * 开一轮：先后由服务端算，调用方只回答「现在开一轮、用哪种布局」。
 *
 * 先后归 `values/ordering.ts` 与本局的 `gameplayRules`，本文件不认识敏捷。
 * 快照写下之后不再改，所以这里没有事务。
 */
export async function openRound(
  db: Database,
  state: GameStateSlice,
  layout: TurnOrderLayout = "line",
): Promise<RoundState> {
  if (state.game.status !== "active") {
    throw new GameError("invalid_state", `游戏已结束: ${state.game.status}`);
  }
  if (await findActiveRound(db, state.game.id)) {
    throw new GameError("invalid_state", "已有进行中的行动轮，先收轮或移除它");
  }

  const actors = allActors(state);
  const names = new Map(actors.map(({ actor }) => [actor.id, actor.name]));
  const slotOf = (actorId: string, stats: Stats): TurnOrderSlot => ({
    actorId,
    actorName: names.get(actorId) ?? actorId,
    stats,
  });
  const ordered = orderActors(
    actors.map(({ actor }) => actor),
    state.world.gameplayRules,
  );
  if (ordered.length === 0) {
    throw new GameError("invalid_state", "没有可进入回合顺位的 actor");
  }
  const snapshot: TurnOrderSnapshot =
    layout === "line"
      ? {
          layout: "line",
          slots: ordered.map(({ actorId, stats }) => slotOf(actorId, stats)),
        }
      : {
          layout: "lanes",
          lanes: lanesForStages(state, actors, slotOf),
        };

  // 先查再插只是为了让失败带上人话；真正的兜底是 `rounds_game_active_unique`。
  // 连点或两个入口同时开时，后来那条撞索引，仍然当成「已有进行中的行动轮」。
  const roundId = await insertRound(db, { gameId: state.game.id, snapshot }).catch(
    (error: unknown) => {
      if (isUniqueViolation(error)) {
        throw new GameError("invalid_state", "已有进行中的行动轮，先收轮或移除它");
      }
      throw error;
    },
  );
  const round = await readRound(db, state.game.id, roundId);
  if (!round) {
    throw new GameError("invalid_state", `行动轮写入后读不回来: ${roundId}`);
  }
  return round;
}
