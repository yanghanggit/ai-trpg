/**
 * 观看者投影（客户端读模型）的读入口。
 *
 * `game/client-view` 定义了形状，这里只回答「看谁」：不指定 actor 时用默认可控角色。
 * 客户端不读活状态，也不需要知道上帝视角下别人叫什么——所以它只走这一条读路径。
 */

import type { Database } from "../db/pool";
import { defaultPlayerActor, findActorByRef } from "../game/actor-state/locate";
import { type ViewerAction, viewerActionsFor } from "../game/client-view/actions";
import { getActorLog, getActorView } from "../game/client-view/actor";
import type { ActorLogView, ActorView } from "../game/client-view/types";
import { getGameStateSlice } from "../game/game-state";
import type { GameStateSlice } from "../game/kernel/game-state";

/**
 * 一局对某个观看者的投影；不传 `actor` 时用默认可控角色。
 */
export async function readActorView(
  db: Database,
  gameRef: string,
  actorRef?: string,
): Promise<{ view: ActorView }> {
  const state: GameStateSlice = await getGameStateSlice(db, gameRef);
  const actor =
    actorRef === undefined ? defaultPlayerActor(state).actor : findActorByRef(state, actorRef);
  return { view: await getActorView(db, gameRef, actor.name, state) };
}

/**
 * 某个观看者的感知日志；不传 `actor` 时同样用默认可控角色。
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
    actorRef === undefined ? defaultPlayerActor(state).actor : findActorByRef(state, actorRef);
  return { log: await getActorLog(db, gameRef, actor.name, state) };
}

/**
 * 某个角色此刻能用的动作清单；不传 `actor` 时同样用默认可控角色。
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
    actorRef === undefined ? defaultPlayerActor(state).actor : findActorByRef(state, actorRef);
  return { actions: viewerActionsFor(state, actor) };
}
