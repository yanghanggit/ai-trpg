import type { Database } from "../src/db/pool";
import { getGameState } from "../src/game/game-state";

export async function actorItemSeq(
  db: Database,
  gameRef: string,
  actorName: string,
  itemName: string,
): Promise<number> {
  const state = await getGameState(db, gameRef);
  const actor = state.world.stages
    .flatMap((stage) => stage.actors)
    .find((candidate) => candidate.name === actorName);
  const item = actor?.items.find((candidate) => candidate.name === itemName);
  if (!item) {
    throw new Error(`${actorName} 没有道具 ${itemName}`);
  }
  return item.seq;
}

export async function dropBagItemSeq(
  db: Database,
  gameRef: string,
  actorName: string,
  itemName: string,
): Promise<number> {
  const state = await getGameState(db, gameRef);
  const actor = state.world.stages
    .flatMap((stage) => stage.actors)
    .find((candidate) => candidate.name === actorName);
  const item = actor?.dropBagItems.find((candidate) => candidate.name === itemName);
  if (!item) {
    throw new Error(`${actorName} 的掉落背包没有道具 ${itemName}`);
  }
  return item.seq;
}

export async function anchorItemSeq(
  db: Database,
  gameRef: string,
  stageName: string,
  anchorName: string,
  itemName: string,
): Promise<number> {
  const state = await getGameState(db, gameRef);
  const stage = state.world.stages.find((candidate) => candidate.name === stageName);
  const anchor = stage?.anchors.find((candidate) => candidate.name === anchorName);
  const item = anchor?.items.find((candidate) => candidate.name === itemName);
  if (!item) {
    throw new Error(`${stageName} / ${anchorName} 没有道具 ${itemName}`);
  }
  return item.seq;
}
