import type { Database } from "../../db/pool";
import { readActionOrder } from "../action-order";
import { parseCall } from "../actions/call";
import { parseTeleport } from "../actions/teleport";
import { defaultPlayerActor, findActorByRef, stageOfActor } from "../actor-state";
import { GameError } from "../errors";
import { getGameStateSlice } from "../game-state";
import { handleOf, parseSignatureName } from "../kernel/addressing";
import {
  type ActorAction,
  type ActorState,
  type ActorTurnResult,
  EQUIPMENT_SLOTS,
  type EquipmentSlots,
  type WearChange,
} from "../kernel/types";
import { type RouteQuestion, resolveRouteQuestion } from "../route";
import type {
  PlayerActionOptions,
  PlayerAnnounceInput,
  PlayerBrawlInput,
  PlayerCallInput,
  PlayerEquipInput,
  PlayerFitInput,
  PlayerGiveInput,
  PlayerInspectInput,
  PlayerLootInput,
  PlayerMoveInput,
  PlayerPickupInput,
  PlayerRecognizeInput,
  PlayerStealInput,
  PlayerStrikeInput,
  PlayerTalkInput,
  PlayerTeleportInput,
  PlayerUnequipInput,
  PlayerUseInput,
  PlayerWearInput,
} from "./inputs";
import { applyPlayerAction, applyPlayerCognitionOnState, applyPlayerWear } from "./turn";

/**
 * 每个动作一个入口：把服务层输入翻译成一条动作，再交给同一份计划落账。
 *
 * 这层薄是有意的——玩家入口没有计划与工具，只有「一个已经决定好的动作」；
 * 参数校验仍然复用模型工具的解析器（`parseCall` / `parseTeleport`），
 * 免得两个入口各写一份规则。
 */

function playerMind(reason: string | undefined): string {
  return reason?.trim() || "玩家直接提交";
}

export async function playerSay(
  db: Database,
  gameRef: string,
  actorRef: string,
  input: PlayerTalkInput,
  options: PlayerActionOptions = {},
): Promise<ActorTurnResult> {
  const action: ActorAction = {
    kind: "say",
    mind: playerMind(input.reason),
    targetActorHandle: input.targetActorRef,
    message: input.message,
  };
  return applyPlayerAction(db, gameRef, actorRef, action, options);
}

export async function playerWhisper(
  db: Database,
  gameRef: string,
  actorRef: string,
  input: PlayerTalkInput,
  options: PlayerActionOptions = {},
): Promise<ActorTurnResult> {
  const action: ActorAction = {
    kind: "whisper",
    mind: playerMind(input.reason),
    targetActorHandle: input.targetActorRef,
    message: input.message,
  };
  return applyPlayerAction(db, gameRef, actorRef, action, options);
}

export async function playerAnnounce(
  db: Database,
  gameRef: string,
  actorRef: string,
  input: PlayerAnnounceInput,
  options: PlayerActionOptions = {},
): Promise<ActorTurnResult> {
  const action: ActorAction = {
    kind: "announce",
    mind: playerMind(input.reason),
    message: input.message,
  };
  return applyPlayerAction(db, gameRef, actorRef, action, options);
}

export async function playerCall(
  db: Database,
  gameRef: string,
  actorRef: string,
  input: PlayerCallInput,
  options: PlayerActionOptions = {},
): Promise<ActorTurnResult> {
  const action = parseCall({
    mind: playerMind(input.reason),
    targetActorName: input.targetActorName,
    message: input.message,
  });
  return applyPlayerAction(db, gameRef, actorRef, action, options);
}

export async function playerMove(
  db: Database,
  gameRef: string,
  actorRef: string,
  input: PlayerMoveInput,
  options: PlayerActionOptions = {},
): Promise<ActorTurnResult> {
  const action: ActorAction = { kind: "move", targetStageName: input.targetStageRef };
  return applyPlayerAction(db, gameRef, actorRef, action, options);
}

export async function playerTeleport(
  db: Database,
  gameRef: string,
  actorRef: string,
  input: PlayerTeleportInput,
  options: PlayerActionOptions = {},
): Promise<ActorTurnResult> {
  // 玩家入口与模型工具共用同一份参数校验：`#编号` 在这里就该被拒。
  const action: ActorAction = parseTeleport({ targetStageName: input.targetStageRef });
  return applyPlayerAction(db, gameRef, actorRef, action, options);
}

export async function playerWait(
  db: Database,
  gameRef: string,
  actorRef: string,
  options: PlayerActionOptions = {},
): Promise<ActorTurnResult> {
  const action: ActorAction = { kind: "wait" };
  return applyPlayerAction(db, gameRef, actorRef, action, options);
}

/** 隐入暗处：不占旁人感知；移动、等待、换装、查看与远端传话不会暴露。 */
export async function playerHide(
  db: Database,
  gameRef: string,
  actorRef: string,
  options: PlayerActionOptions = {},
): Promise<ActorTurnResult> {
  const action: ActorAction = { kind: "hide" };
  return applyPlayerAction(db, gameRef, actorRef, action, options);
}

/** 主动现身：解除隐匿并让同舞台旁人看见。 */
export async function playerReveal(
  db: Database,
  gameRef: string,
  actorRef: string,
  options: PlayerActionOptions = {},
): Promise<ActorTurnResult> {
  const action: ActorAction = { kind: "reveal" };
  return applyPlayerAction(db, gameRef, actorRef, action, options);
}

export async function playerStrike(
  db: Database,
  gameRef: string,
  actorRef: string,
  input: PlayerStrikeInput,
  options: PlayerActionOptions = {},
): Promise<ActorTurnResult> {
  const action: ActorAction = {
    kind: "strike",
    targetActorHandle: input.targetActorRef,
  };
  return applyPlayerAction(db, gameRef, actorRef, action, options);
}

export async function playerBrawl(
  db: Database,
  gameRef: string,
  actorRef: string,
  input: PlayerBrawlInput,
  options: PlayerActionOptions = {},
): Promise<ActorTurnResult> {
  const action: ActorAction = {
    kind: "brawl",
    targetActorHandle: input.targetActorRef,
  };
  return applyPlayerAction(db, gameRef, actorRef, action, options);
}

export async function playerSteal(
  db: Database,
  gameRef: string,
  actorRef: string,
  input: PlayerStealInput,
  options: PlayerActionOptions = {},
): Promise<ActorTurnResult> {
  const action: ActorAction = {
    kind: "steal",
    targetActorHandle: input.targetActorRef,
    itemName: input.itemName,
  };
  return applyPlayerAction(db, gameRef, actorRef, action, options);
}

export async function playerInspect(
  db: Database,
  gameRef: string,
  actorRef: string,
  input: PlayerInspectInput,
  options: PlayerActionOptions = {},
): Promise<ActorTurnResult> {
  const action: ActorAction = {
    kind: "inspect",
    targetActorHandle: input.targetActorRef,
  };
  return applyPlayerAction(db, gameRef, actorRef, action, options);
}

export async function playerLoot(
  db: Database,
  gameRef: string,
  actorRef: string,
  input: PlayerLootInput,
  options: PlayerActionOptions = {},
): Promise<ActorTurnResult> {
  const action: ActorAction = {
    kind: "loot",
    targetActorHandle: input.targetActorRef,
    ...(input.itemNames === undefined ? {} : { itemNames: input.itemNames }),
  };
  return applyPlayerAction(db, gameRef, actorRef, action, options);
}

export async function playerGive(
  db: Database,
  gameRef: string,
  actorRef: string,
  input: PlayerGiveInput,
  options: PlayerActionOptions = {},
): Promise<ActorTurnResult> {
  const action: ActorAction = {
    kind: "give",
    targetActorHandle: input.targetActorRef,
    itemName: input.itemName,
  };
  return applyPlayerAction(db, gameRef, actorRef, action, options);
}

export async function playerPickup(
  db: Database,
  gameRef: string,
  actorRef: string,
  input: PlayerPickupInput,
  options: PlayerActionOptions = {},
): Promise<ActorTurnResult> {
  const action: ActorAction = {
    kind: "pickup",
    targetAnchor: input.targetAnchor,
    itemName: input.itemName,
  };
  return applyPlayerAction(db, gameRef, actorRef, action, options);
}

export async function playerEquip(
  db: Database,
  gameRef: string,
  actorRef: string,
  input: PlayerEquipInput,
  options: PlayerActionOptions = {},
): Promise<ActorTurnResult> {
  const action: ActorAction = { kind: "equip", itemName: input.itemName, slot: input.slot };
  return applyPlayerAction(db, gameRef, actorRef, action, options);
}

export async function playerUnequip(
  db: Database,
  gameRef: string,
  actorRef: string,
  input: PlayerUnequipInput,
  options: PlayerActionOptions = {},
): Promise<ActorTurnResult> {
  const action: ActorAction = { kind: "unequip", slot: input.slot };
  return applyPlayerAction(db, gameRef, actorRef, action, options);
}

/** 玩家席位的批量换装：整份布局与当前穿戴比出差异，一次落账。 */
export async function playerWear(
  db: Database,
  gameRef: string,
  actorRef: string,
  input: PlayerWearInput,
  options: PlayerActionOptions = {},
): Promise<ActorTurnResult> {
  const state = await getGameStateSlice(db, gameRef);
  const actor = findActorByRef(state, actorRef);
  const playerActor = defaultPlayerActor(state)?.actor;
  if (playerActor === undefined || playerActor.id !== actor.id) {
    throw new GameError(
      "invalid_action",
      `${actor.name}不是玩家角色：批量换装只对默认玩家开放，其余角色用 equip / unequip`,
    );
  }
  await assertPlayerTurn(db, state.game.id, actor);
  return applyPlayerWear(db, state, actor, wearChangesFor(actor, input.slots), options);
}

/** 顺位门：没轮到他就不收这批换装；没有进行中的顺位时不判。 */
async function assertPlayerTurn(db: Database, gameId: string, actor: ActorState): Promise<void> {
  const order = await readActionOrder(db, gameId);
  const next = order?.nextActor ?? null;
  if (next === null || next.actorId === actor.id) {
    return;
  }
  throw new GameError("invalid_action", `${actor.name}还没轮到自己：换装只在它的回合里做`);
}

/** 整份布局 → 与当前穿戴的差异，按槽位表排序；空差异直接拒绝。 */
function wearChangesFor(actor: ActorState, slots: EquipmentSlots): WearChange[] {
  const changes: WearChange[] = [];
  for (const slot of EQUIPMENT_SLOTS) {
    const from = actor.equipment[slot];
    const to = slots[slot];
    if (from === to) {
      continue;
    }
    changes.push(
      to === undefined ? { kind: "unequip", slot } : { kind: "equip", itemName: to, slot },
    );
  }
  if (changes.length === 0) {
    throw new GameError("invalid_action", "没有需要提交的换装：目标布局与当前穿戴一致");
  }
  return changes;
}

export async function playerUse(
  db: Database,
  gameRef: string,
  actorRef: string,
  input: PlayerUseInput,
  options: PlayerActionOptions = {},
): Promise<ActorTurnResult> {
  const action: ActorAction = {
    kind: "use",
    itemName: input.itemName,
    ...(input.targetActorRef !== undefined ? { targetActorHandle: input.targetActorRef } : {}),
    ...(input.targetStageName !== undefined ? { targetStageName: input.targetStageName } : {}),
    ...(input.targetAnchor !== undefined ? { targetAnchor: input.targetAnchor } : {}),
  };
  return applyPlayerAction(db, gameRef, actorRef, action, options);
}

/** 对上：把一件道具对上当前舞台的一个锚点。 */
export async function playerFit(
  db: Database,
  gameRef: string,
  actorRef: string,
  input: PlayerFitInput,
  options: PlayerActionOptions = {},
): Promise<ActorTurnResult> {
  const action: ActorAction = {
    kind: "fit",
    itemName: input.itemName,
    targetAnchor: input.targetAnchor,
  };
  return applyPlayerAction(db, gameRef, actorRef, action, options);
}

/** 玩家替自己控制的角色记下一个名字；与模型侧的名字更新走同一份计划。 */
export async function playerRecognizeIdentity(
  db: Database,
  gameRef: string,
  actorRef: string,
  input: PlayerRecognizeInput,
  options: PlayerActionOptions = {},
): Promise<ActorTurnResult> {
  const state = await getGameStateSlice(db, gameRef);
  const actor = findActorByRef(state, actorRef);
  const target = findActorByRef(state, input.targetActorRef);
  return applyPlayerCognitionOnState(
    db,
    state,
    actor,
    {
      identities: [
        { handle: handleOf(target.signature.seq), name: parseSignatureName(input.name) },
      ],
    },
    options,
  );
}

/** 玩家替自己控制的角色回忆一条路线；结论只进自己的认知，不占行动名额。 */
export async function playerRecallRoute(
  db: Database,
  gameRef: string,
  actorRef: string,
  input: RouteQuestion,
  options: PlayerActionOptions = {},
): Promise<ActorTurnResult> {
  const state = await getGameStateSlice(db, gameRef);
  const actor = findActorByRef(state, actorRef);
  const resolution = resolveRouteQuestion(state, stageOfActor(state, actor.id), input);
  // 地名对不上也是一次回忆的结论：落成「无法寻路」的认知，而不是把整个回合判成失败。
  return applyPlayerCognitionOnState(
    db,
    state,
    actor,
    resolution.ok ? { routes: [resolution.query] } : { routeFailures: [resolution.failure] },
    options,
  );
}
