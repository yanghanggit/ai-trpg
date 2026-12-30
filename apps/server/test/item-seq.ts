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

export async function zoneItemSeq(
  db: Database,
  gameRef: string,
  stageName: string,
  zoneName: string,
  itemName: string,
): Promise<number> {
  const state = await getGameState(db, gameRef);
  const stage = state.world.stages.find((candidate) => candidate.name === stageName);
  const zone = stage?.zones.find((candidate) => candidate.name === zoneName);
  const item = zone?.items.find((candidate) => candidate.name === itemName);
  if (!item) {
    throw new Error(`${stageName} / ${zoneName} 没有道具 ${itemName}`);
  }
  return item.seq;
}

export async function gateItemSeq(
  db: Database,
  gameRef: string,
  stageName: string,
  gateName: string,
  itemName: string,
): Promise<number> {
  const state = await getGameState(db, gameRef);
  const stage = state.world.stages.find((candidate) => candidate.name === stageName);
  const gate = stage?.gates.find((candidate) => candidate.name === gateName);
  const item = gate?.items.find((candidate) => candidate.name === itemName);
  if (!item) {
    throw new Error(`${stageName} / ${gateName} 没有道具 ${itemName}`);
  }
  return item.seq;
}
