import type { Database } from "../../db/pool";
import type { ActorTurnResult } from "../kernel/types";
import type { RouteQuestion } from "../route";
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
} from "./inputs";
import { submitPlayerTurn } from "./turn";

/** 玩家入口的动作表：每种动作一条糖，只把服务层输入拼成请求形状。
 *
 * 它们只落账；词缀、效果结算、外观与死亡宣布归 `game-ops`（`submitPlayerAction`）。
 */

export async function playerSay(
  db: Database,
  gameRef: string,
  actorRef: string,
  input: PlayerTalkInput,
  options: PlayerActionOptions = {},
): Promise<ActorTurnResult> {
  return submitPlayerTurn(
    db,
    gameRef,
    actorRef,
    { actions: [{ kind: "say", target: input.targetActorRef, message: input.message }] },
    options,
  );
}

export async function playerWhisper(
  db: Database,
  gameRef: string,
  actorRef: string,
  input: PlayerTalkInput,
  options: PlayerActionOptions = {},
): Promise<ActorTurnResult> {
  return submitPlayerTurn(
    db,
    gameRef,
    actorRef,
    { actions: [{ kind: "whisper", target: input.targetActorRef, message: input.message }] },
    options,
  );
}

export async function playerAnnounce(
  db: Database,
  gameRef: string,
  actorRef: string,
  input: PlayerAnnounceInput,
  options: PlayerActionOptions = {},
): Promise<ActorTurnResult> {
  return submitPlayerTurn(
    db,
    gameRef,
    actorRef,
    { actions: [{ kind: "announce", ...input }] },
    options,
  );
}

export async function playerCall(
  db: Database,
  gameRef: string,
  actorRef: string,
  input: PlayerCallInput,
  options: PlayerActionOptions = {},
): Promise<ActorTurnResult> {
  return submitPlayerTurn(
    db,
    gameRef,
    actorRef,
    { actions: [{ kind: "call", target: input.targetActorName, message: input.message }] },
    options,
  );
}

export async function playerMove(
  db: Database,
  gameRef: string,
  actorRef: string,
  input: PlayerMoveInput,
  options: PlayerActionOptions = {},
): Promise<ActorTurnResult> {
  return submitPlayerTurn(
    db,
    gameRef,
    actorRef,
    {
      actions: [
        {
          kind: "move",
          to: input.targetStageRef,
          ...(input.fromAnchor === undefined ? {} : { fromAnchor: input.fromAnchor }),
        },
      ],
    },
    options,
  );
}

export async function playerTeleport(
  db: Database,
  gameRef: string,
  actorRef: string,
  input: PlayerTeleportInput,
  options: PlayerActionOptions = {},
): Promise<ActorTurnResult> {
  return submitPlayerTurn(
    db,
    gameRef,
    actorRef,
    { actions: [{ kind: "teleport", to: input.targetStageRef }] },
    options,
  );
}

export async function playerWait(
  db: Database,
  gameRef: string,
  actorRef: string,
  options: PlayerActionOptions = {},
): Promise<ActorTurnResult> {
  return submitPlayerTurn(db, gameRef, actorRef, { actions: [{ kind: "wait" }] }, options);
}

/** 隐入暗处：不占旁人感知；移动、等待、换装、查看与远端传话不会暴露。 */
export async function playerHide(
  db: Database,
  gameRef: string,
  actorRef: string,
  options: PlayerActionOptions = {},
): Promise<ActorTurnResult> {
  return submitPlayerTurn(db, gameRef, actorRef, { actions: [{ kind: "hide" }] }, options);
}

/** 主动现身：解除隐匿并让同舞台旁人看见。 */
export async function playerReveal(
  db: Database,
  gameRef: string,
  actorRef: string,
  options: PlayerActionOptions = {},
): Promise<ActorTurnResult> {
  return submitPlayerTurn(db, gameRef, actorRef, { actions: [{ kind: "reveal" }] }, options);
}

export async function playerStrike(
  db: Database,
  gameRef: string,
  actorRef: string,
  input: PlayerStrikeInput,
  options: PlayerActionOptions = {},
): Promise<ActorTurnResult> {
  return submitPlayerTurn(
    db,
    gameRef,
    actorRef,
    { actions: [{ kind: "strike", target: input.targetActorRef }] },
    options,
  );
}

export async function playerBrawl(
  db: Database,
  gameRef: string,
  actorRef: string,
  input: PlayerBrawlInput,
  options: PlayerActionOptions = {},
): Promise<ActorTurnResult> {
  return submitPlayerTurn(
    db,
    gameRef,
    actorRef,
    { actions: [{ kind: "brawl", target: input.targetActorRef }] },
    options,
  );
}

export async function playerSteal(
  db: Database,
  gameRef: string,
  actorRef: string,
  input: PlayerStealInput,
  options: PlayerActionOptions = {},
): Promise<ActorTurnResult> {
  return submitPlayerTurn(
    db,
    gameRef,
    actorRef,
    { actions: [{ kind: "steal", target: input.targetActorRef, item: input.itemName }] },
    options,
  );
}

export async function playerInspect(
  db: Database,
  gameRef: string,
  actorRef: string,
  input: PlayerInspectInput,
  options: PlayerActionOptions = {},
): Promise<ActorTurnResult> {
  return submitPlayerTurn(
    db,
    gameRef,
    actorRef,
    { actions: [{ kind: "inspect", target: input.targetActorRef }] },
    options,
  );
}

export async function playerLoot(
  db: Database,
  gameRef: string,
  actorRef: string,
  input: PlayerLootInput,
  options: PlayerActionOptions = {},
): Promise<ActorTurnResult> {
  return submitPlayerTurn(
    db,
    gameRef,
    actorRef,
    {
      actions: [
        {
          kind: "loot",
          target: input.targetActorRef,
          ...(input.itemNames === undefined ? {} : { items: input.itemNames }),
        },
      ],
    },
    options,
  );
}

export async function playerGive(
  db: Database,
  gameRef: string,
  actorRef: string,
  input: PlayerGiveInput,
  options: PlayerActionOptions = {},
): Promise<ActorTurnResult> {
  return submitPlayerTurn(
    db,
    gameRef,
    actorRef,
    { actions: [{ kind: "give", target: input.targetActorRef, item: input.itemName }] },
    options,
  );
}

export async function playerPickup(
  db: Database,
  gameRef: string,
  actorRef: string,
  input: PlayerPickupInput,
  options: PlayerActionOptions = {},
): Promise<ActorTurnResult> {
  return submitPlayerTurn(
    db,
    gameRef,
    actorRef,
    { actions: [{ kind: "pickup", anchor: input.targetAnchor, item: input.itemName }] },
    options,
  );
}

/** 换装在玩家手里是编辑：落账，但不烧回合；回合留给「交出去」那一次。 */
export async function playerEquip(
  db: Database,
  gameRef: string,
  actorRef: string,
  input: PlayerEquipInput,
  options: PlayerActionOptions = {},
): Promise<ActorTurnResult> {
  return submitPlayerTurn(
    db,
    gameRef,
    actorRef,
    { actions: [{ kind: "equip", item: input.itemNames }] },
    options,
  );
}

export async function playerUnequip(
  db: Database,
  gameRef: string,
  actorRef: string,
  input: PlayerUnequipInput,
  options: PlayerActionOptions = {},
): Promise<ActorTurnResult> {
  return submitPlayerTurn(
    db,
    gameRef,
    actorRef,
    {
      actions: [
        {
          kind: "unequip",
          ...(input.itemNames === undefined ? {} : { item: input.itemNames }),
          ...(input.slots === undefined ? {} : { slot: input.slots }),
        },
      ],
    },
    options,
  );
}

export async function playerUse(
  db: Database,
  gameRef: string,
  actorRef: string,
  input: PlayerUseInput,
  options: PlayerActionOptions = {},
): Promise<ActorTurnResult> {
  return submitPlayerTurn(
    db,
    gameRef,
    actorRef,
    {
      actions: [
        {
          kind: "use",
          item: input.itemName,
          ...(input.targetActorRef === undefined ? {} : { target: input.targetActorRef }),
          ...(input.targetStageName === undefined ? {} : { stage: input.targetStageName }),
          ...(input.targetAnchor === undefined ? {} : { anchor: input.targetAnchor }),
        },
      ],
    },
    options,
  );
}

/** 对上：把一件道具对上当前舞台的一个锚点。 */
export async function playerFit(
  db: Database,
  gameRef: string,
  actorRef: string,
  input: PlayerFitInput,
  options: PlayerActionOptions = {},
): Promise<ActorTurnResult> {
  return submitPlayerTurn(
    db,
    gameRef,
    actorRef,
    { actions: [{ kind: "fit", item: input.itemName, anchor: input.targetAnchor }] },
    options,
  );
}

/** 玩家替自己控制的角色记下一个名字；与模型侧的名字更新走同一份计划。 */
export async function playerRecognizeIdentity(
  db: Database,
  gameRef: string,
  actorRef: string,
  input: PlayerRecognizeInput,
  options: PlayerActionOptions = {},
): Promise<ActorTurnResult> {
  return submitPlayerTurn(
    db,
    gameRef,
    actorRef,
    { identities: [{ target: input.targetActorRef, name: input.name }] },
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
  return submitPlayerTurn(
    db,
    gameRef,
    actorRef,
    {
      routes: [
        {
          ...(input.fromStageRef === undefined ? {} : { from: input.fromStageRef }),
          to: input.toStageRef,
        },
      ],
    },
    options,
  );
}
