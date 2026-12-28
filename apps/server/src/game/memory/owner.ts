import { allActors, findActorByName } from "../actor-state/locate";
import { GameError } from "../errors";
import type { GameStateSlice } from "../kernel/game-state";
import { findStage } from "../stage-state/locate";
import { MEMORY_OWNER_TYPES, type MemoryOwnerType } from "./types";

/**
 * 记忆主体的解析：调试入口的「类型 + 名字」、以及批量维护的「全部」。
 *
 * 解析只此一处：新增携带记忆的实体时，登记 `MEMORY_OWNER_TYPES` 并在这里补一个分支，
 * 各调试入口（记忆导出、compact）就不必各自维护一份清单。
 * actor 与 stage 走引擎自己的查找，名字不唯一直接报错，不做模糊匹配；world 一局唯一，不需要名字。
 */
export type MemoryOwnerRef = {
  ownerType: MemoryOwnerType;
  ownerId: string;
  name: string;
};

/**
 * 旁路读的门牌：world 一局一个、不需要名字，actor 与 stage 靠名字定位。
 *
 * 记忆读取与探针都用这一种写法，于是「问谁」和「读谁」是同一件事。
 */
export type MemoryOwnerQuery = { owner: "actor" | "stage"; name: string } | { owner: "world" };

export function resolveMemoryOwner(
  state: GameStateSlice,
  ownerType: MemoryOwnerType,
  ref?: string,
): MemoryOwnerRef {
  const name = ref?.trim() ?? "";
  switch (ownerType) {
    case "actor": {
      if (name.length === 0) {
        throw new GameError("invalid_action", "memory --owner actor 需要 --name <actorName>");
      }
      const { actor } = findActorByName(state, name);
      return { ownerType, ownerId: actor.id, name: actor.name };
    }
    case "stage": {
      if (name.length === 0) {
        throw new GameError(
          "invalid_action",
          "memory --owner stage 需要 --name <stageId|stageName>",
        );
      }
      const stage = findStage(state, name);
      return { ownerType, ownerId: stage.id, name: stage.name };
    }
    case "world":
      return { ownerType, ownerId: state.world.id, name: state.world.name };
    default:
      throw new GameError(
        "invalid_action",
        `未知的记忆主体类型: ${ownerType}；可用: ${MEMORY_OWNER_TYPES.join(" / ")}`,
      );
  }
}

/**
 * 一局全部记忆主体，顺序固定：world → 各舞台 → 各 actor。
 *
 * 批量维护（压缩、导出）按这个顺序逐条跑，复盘时同一局的输出顺序可复现。
 */
export function listMemoryOwners(state: GameStateSlice): MemoryOwnerRef[] {
  return [
    { ownerType: "world", ownerId: state.world.id, name: state.world.name },
    ...state.world.stages.map((stage) => ({
      ownerType: "stage" as const,
      ownerId: stage.id,
      name: stage.name,
    })),
    ...allActors(state).map(({ actor }) => ({
      ownerType: "actor" as const,
      ownerId: actor.id,
      name: actor.name,
    })),
  ];
}
