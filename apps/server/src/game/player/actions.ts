import type { Database } from "../../db/pool";
import { WEAR_ACTION_KINDS } from "../actions";
import { parseCall } from "../actions/call";
import { parseEquip } from "../actions/equip";
import { parseTeleport } from "../actions/teleport";
import { parseUnequip } from "../actions/unequip";
import { findActorByRef, stageOfActor } from "../actor-state";
import { GameError } from "../errors";
import { getGameStateSlice } from "../game-state";
import { handleOf, parseSignatureName } from "../kernel/addressing";
import type {
  ActorAction,
  ActorPlan,
  ActorState,
  ActorTurnResult,
  GameStateSlice,
  RouteFailure,
  RouteQuery,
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
} from "./inputs";
import {
  asList,
  type PlayerActionRequest,
  type PlayerTurnRequest,
  turnActions,
  WEAR_WITH_COGNITION,
} from "./request";
import { settlePlayerPlan } from "./turn";

/**
 * 玩家入口的动作表：服务层输入 → 请求形状 → 一条引擎动作，交给同一份计划落账。
 *
 * 玩家入口没有计划与工具，只有「一个已经决定好的回合」；参数校验仍复用模型工具的
 * 解析器（`parseCall` / `parseTeleport` / `parseEquip`），免得两个入口各写一份规则。
 * 认知不是动作：它可以和这一条动作同车，也可以单独成一个回合。
 */

/** 请求里那一条动作 → 引擎动作。 */
function actionOf(request: PlayerActionRequest): ActorAction {
  switch (request.kind) {
    case "say":
      return {
        kind: "say",
        targetActorHandle: request.target,
        message: request.message,
      };
    case "whisper":
      return {
        kind: "whisper",
        targetActorHandle: request.target,
        message: request.message,
      };
    case "call":
      return parseCall({ targetActorName: request.target, message: request.message });
    case "announce":
      return { kind: "announce", message: request.message };
    case "move":
      return {
        kind: "move",
        targetStageName: request.to,
        fromAnchor: request.fromAnchor,
      };
    case "teleport":
      return parseTeleport({ targetStageName: request.to });
    case "wait":
      return { kind: "wait" };
    case "hide":
      return { kind: "hide" };
    case "reveal":
      return { kind: "reveal" };
    case "strike":
      return { kind: "strike", targetActorHandle: request.target };
    case "brawl":
      return { kind: "brawl", targetActorHandle: request.target };
    case "steal":
      return {
        kind: "steal",
        targetActorHandle: request.target,
        itemName: request.item,
      };
    case "give":
      return {
        kind: "give",
        targetActorHandle: request.target,
        itemName: request.item,
      };
    case "inspect":
      return { kind: "inspect", targetActorHandle: request.target };
    case "loot":
      return {
        kind: "loot",
        targetActorHandle: request.target,
        ...(request.items === undefined ? {} : { itemNames: request.items }),
      };
    case "pickup":
      return {
        kind: "pickup",
        targetAnchor: request.anchor,
        itemName: request.item,
      };
    case "use":
      return {
        kind: "use",
        itemName: request.item,
        ...(request.target === undefined ? {} : { targetActorHandle: request.target }),
        ...(request.stage === undefined ? {} : { targetStageName: request.stage }),
        ...(request.anchor === undefined ? {} : { targetAnchor: request.anchor }),
      };
    case "fit":
      return {
        kind: "fit",
        itemName: request.item,
        targetAnchor: request.anchor,
      };
    case "equip":
      // 批量规则只有一份：这里复用模型工具的解析器，参数错时的文案两边一致。
      return parseEquip({ itemNames: asList(request.item) ?? [] });
    case "unequip":
      return parseUnequip({ itemNames: asList(request.item), slots: asList(request.slot) });
  }
}

/** 认知按这条动作开始前的状态解析：与模型那边的计划同口径。 */
function planOf(state: GameStateSlice, actor: ActorState, request: PlayerTurnRequest): ActorPlan {
  const current = stageOfActor(state, actor.id);
  const identities = (request.identities ?? []).map((item) => {
    const target = findActorByRef(state, item.target);
    return { handle: handleOf(target.signature.seq), name: parseSignatureName(item.name) };
  });
  const routes: RouteQuery[] = [];
  const routeFailures: RouteFailure[] = [];
  for (const question of request.routes ?? []) {
    const resolution = resolveRouteQuestion(state, current, {
      ...(question.from === undefined ? {} : { fromStageRef: question.from }),
      toStageRef: question.to,
    });
    // 地名对不上也是一次回忆的结论：落成「无法寻路」的认知，而不是把整个回合判成失败。
    if (resolution.ok) {
      routes.push(resolution.query);
    } else {
      routeFailures.push(resolution.failure);
    }
  }
  return {
    actions: turnActions(request).map((action) => actionOf(action)),
    ...(identities.length === 0 ? {} : { identities }),
    ...(routes.length === 0 ? {} : { routes }),
    ...(routeFailures.length === 0 ? {} : { routeFailures }),
  };
}

/** 一个玩家回合：至多 1 个非对话动作 + 4 句对话，加一批认知，一次落账。 */
export async function playerTurn(
  db: Database,
  gameRef: string,
  actorRef: string,
  request: PlayerTurnRequest,
  options: PlayerActionOptions = {},
): Promise<ActorTurnResult> {
  const state = await getGameStateSlice(db, gameRef);
  const actor = findActorByRef(state, actorRef);
  const plan = planOf(state, actor, request);
  // 换装编辑不写记忆；认知跟上去会只剩地址表变了、记忆没变。
  const wear =
    plan.actions.length > 0 &&
    plan.actions.every((action) => (WEAR_ACTION_KINDS as readonly string[]).includes(action.kind));
  if (wear && (plan.identities !== undefined || plan.routes !== undefined)) {
    throw new GameError("invalid_action", WEAR_WITH_COGNITION);
  }
  return settlePlayerPlan(db, state, actor, plan, { ...options, countsAsTurn: !wear });
}

export async function playerSay(
  db: Database,
  gameRef: string,
  actorRef: string,
  input: PlayerTalkInput,
  options: PlayerActionOptions = {},
): Promise<ActorTurnResult> {
  return playerTurn(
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
  return playerTurn(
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
  return playerTurn(db, gameRef, actorRef, { actions: [{ kind: "announce", ...input }] }, options);
}

export async function playerCall(
  db: Database,
  gameRef: string,
  actorRef: string,
  input: PlayerCallInput,
  options: PlayerActionOptions = {},
): Promise<ActorTurnResult> {
  return playerTurn(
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
  return playerTurn(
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
  return playerTurn(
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
  return playerTurn(db, gameRef, actorRef, { actions: [{ kind: "wait" }] }, options);
}

/** 隐入暗处：不占旁人感知；移动、等待、换装、查看与远端传话不会暴露。 */
export async function playerHide(
  db: Database,
  gameRef: string,
  actorRef: string,
  options: PlayerActionOptions = {},
): Promise<ActorTurnResult> {
  return playerTurn(db, gameRef, actorRef, { actions: [{ kind: "hide" }] }, options);
}

/** 主动现身：解除隐匿并让同舞台旁人看见。 */
export async function playerReveal(
  db: Database,
  gameRef: string,
  actorRef: string,
  options: PlayerActionOptions = {},
): Promise<ActorTurnResult> {
  return playerTurn(db, gameRef, actorRef, { actions: [{ kind: "reveal" }] }, options);
}

export async function playerStrike(
  db: Database,
  gameRef: string,
  actorRef: string,
  input: PlayerStrikeInput,
  options: PlayerActionOptions = {},
): Promise<ActorTurnResult> {
  return playerTurn(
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
  return playerTurn(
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
  return playerTurn(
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
  return playerTurn(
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
  return playerTurn(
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
  return playerTurn(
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
  return playerTurn(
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
  return playerTurn(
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
  return playerTurn(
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
  return playerTurn(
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
  return playerTurn(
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
  return playerTurn(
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
  return playerTurn(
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
