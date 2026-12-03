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
  type EquipmentPreview,
  finalsPanelOf,
  getActorLog,
  getActorView,
  statPanelOf,
  type ViewerAction,
  viewerActionsFor,
} from "../game/client-view";
import { actorItemOf } from "../game/client-view/project";
import { GameError } from "../game/errors";
import { getGameStateSlice } from "../game/game-state";
import { equipSlot } from "../game/item-state";
import {
  type ActorState,
  EQUIPMENT_SLOTS,
  type EquipmentSlot,
  type EquipmentSlots,
  type GameStateSlice,
} from "../game/kernel/types";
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
 * 批量换装的预览：只读，不写库、不写事件、不跑推理（外观保持提交前那一份）。
 *
 * 只对玩家席位开放，服务的是客户端试衣间；其余角色只有单件 `equip` / `unequip`。
 */
export async function readEquipmentPreview(
  db: Database,
  gameRef: string,
  actorRef: string,
  slots: EquipmentSlots,
): Promise<{ preview: EquipmentPreview }> {
  const state: GameStateSlice = await getGameStateSlice(db, gameRef);
  const actor = findActorByRef(state, actorRef);
  const playerActor = defaultPlayerActor(state)?.actor;
  if (playerActor === undefined || playerActor.id !== actor.id) {
    throw new GameError(
      "invalid_action",
      `${actor.name}不是玩家角色：批量换装只对默认玩家开放，其余角色用 equip / unequip`,
    );
  }
  if (!(await isPlayerControlled(db, state.game.id, actor.id))) {
    throw new GameError("invalid_action", `actor 未被玩家接管: ${actor.name}`);
  }

  const equipment = equipmentFromSlots(actor, slots);
  return {
    preview: {
      items: actor.items.map((item) => actorItemOf(item, equipment)),
      stats: statPanelOf({ ...actor, equipment }),
      finals: finalsPanelOf({ ...actor, equipment }),
      actions: viewerActionsFor(state, { ...actor, equipment }),
      unchanged: EQUIPMENT_SLOTS.every((slot) => actor.equipment[slot] === equipment[slot]),
    },
  };
}

/** 整份布局 → 槽位索引，顺带整份校验；任一件不成立就整份拒绝。 */
function equipmentFromSlots(actor: ActorState, slots: EquipmentSlots): EquipmentSlots {
  let equipment: EquipmentSlots = {};
  for (const slot of EQUIPMENT_SLOTS) {
    const name = slots[slot as EquipmentSlot];
    if (name === undefined) {
      continue;
    }
    const item = actor.items.find((candidate) => candidate.name === name);
    if (item === undefined) {
      throw new GameError("invalid_action", `${actor.name}身上没有这件道具: ${name}`);
    }
    equipment = equipSlot(equipment, slot, item);
  }
  return equipment;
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
  return { actions: viewerActionsFor(state, actor) };
}
