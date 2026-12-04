/**
 * 观看者投影（客户端读模型）的读入口。
 *
 * `game/client-view` 定义了形状，这里只回答「看谁」：不指定 actor 时就是玩家操控的那个角色。
 * 客户端不读活状态，也不需要知道上帝视角下别人叫什么——所以它只走这一条读路径。
 */

import type { Database } from "../db/pool";
import { defaultPlayerActor, findActorByRef } from "../game/actor-state";
import {
  type ActorLogView,
  type ActorView,
  getActorLog,
  getActorView,
  type ViewerAction,
  viewerActionsFor,
} from "../game/client-view";
import { GameError } from "../game/errors";
import { getGameStateSlice } from "../game/game-state";
import type { GameStateSlice } from "../game/kernel/types";
import { isPlayerControlled } from "../game/persistence/actor-controls";

/**
 * 一局对某个观看者的投影；不传 `actor` 时用默认玩家角色。
 *
 * 内容层可以不标主角，那时没有默认观看者，只能显式指定——这是内容问题，不是权限问题。
 */
export async function readActorView(
  db: Database,
  gameRef: string,
  actorRef?: string,
): Promise<{ view: ActorView }> {
  const state: GameStateSlice = await getGameStateSlice(db, gameRef);
  const actor =
    actorRef === undefined
      ? (defaultPlayerActor(state)?.actor ?? noPlayerActor(gameRef))
      : findActorByRef(state, actorRef);
  return { view: await getActorView(db, gameRef, actor.name, state) };
}

function noPlayerActor(gameRef: string): never {
  throw new GameError(
    "invalid_state",
    `这一局没有默认玩家角色，读取投影需要显式指定 actor: ${gameRef}`,
  );
}

/**
 * 某个观看者的感知日志；不传 `actor` 时同样用默认玩家角色。
 *
 * 与 `readActorView` 分开：投影回答「现在是什么样」，日志回答「我经历过什么」，
 * 前者每次都要，后者只在回看时需要。
 */
export async function readActorLog(
  db: Database,
  gameRef: string,
  actorRef?: string,
): Promise<{ log: ActorLogView }> {
  const state: GameStateSlice = await getGameStateSlice(db, gameRef);
  const actor =
    actorRef === undefined
      ? (defaultPlayerActor(state)?.actor ?? noPlayerActor(gameRef))
      : findActorByRef(state, actorRef);
  return { log: await getActorLog(db, gameRef, actor.name, state) };
}

/**
 * 某个角色此刻能用的动作清单；不传 `actor` 时同样用默认玩家角色。
 *
 * 与投影分开：投影回答「现在是什么样」，这份回答「我现在能做什么」——它随穿戴变化，
 * 而客户端只在需要摆动作面板时才要它。
 */
export async function readActorActions(
  db: Database,
  gameRef: string,
  actorRef?: string,
): Promise<{ actions: ViewerAction[] }> {
  const state: GameStateSlice = await getGameStateSlice(db, gameRef);
  const actor =
    actorRef === undefined
      ? (defaultPlayerActor(state)?.actor ?? noPlayerActor(gameRef))
      : findActorByRef(state, actorRef);
  const controlled = await isPlayerControlled(db, state.game.id, actor.id);
  return { actions: viewerActionsFor(state, actor, controlled ? "player" : "agent") };
}
