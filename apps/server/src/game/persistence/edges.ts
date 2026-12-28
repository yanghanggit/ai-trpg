import { and, asc, eq, inArray, or } from "drizzle-orm";
import { stagePassages, stages } from "../../db/schema";
import { connectionsFromPassages } from "../kernel/passages";
import type { TraversalState } from "../kernel/stage-anchor";
import type { StagePassageState } from "../kernel/world-state";
import type { Executor } from "./rows";

type PassageRow = typeof stagePassages.$inferSelect;

function toState(row: PassageRow): StagePassageState {
  return {
    id: row.id,
    fromStageId: row.fromStageId,
    toStageId: row.toStageId,
    fromAnchorKey: row.fromAnchorKey,
    toAnchorKey: row.toAnchorKey,
    forward: row.forward,
    backward: row.backward,
  };
}

export type DirectedPassage = {
  id: string;
  fromStageId: string;
  toStageId: string;
  fromAnchorKey: string;
  toAnchorKey: string;
  state: Exclude<TraversalState, "none">;
};

/** 定向解析的结果：区分「没有」「唯一」与「需要指定出口」。 */
export type DirectedPassageResolution =
  | { readonly kind: "found"; readonly passage: DirectedPassage }
  | { readonly kind: "ambiguous"; readonly passages: readonly DirectedPassage[] }
  | { readonly kind: "none" };

/** 两端之间的全部通道行。 */
async function listPassagesBetween(
  executor: Executor,
  worldId: string,
  fromStageId: string,
  toStageId: string,
): Promise<PassageRow[]> {
  return executor
    .select()
    .from(stagePassages)
    .where(
      and(
        eq(stagePassages.worldId, worldId),
        or(
          and(eq(stagePassages.fromStageId, fromStageId), eq(stagePassages.toStageId, toStageId)),
          and(eq(stagePassages.fromStageId, toStageId), eq(stagePassages.toStageId, fromStageId)),
        ),
      ),
    )
    .orderBy(asc(stagePassages.createdAt));
}

/** 把一条通道行折成「从 fromStageId 出发」的视角；方向不存在时返回 undefined。 */
function directedFrom(row: PassageRow, fromStageId: string): DirectedPassage | undefined {
  const forward = row.fromStageId === fromStageId;
  if (!forward && row.toStageId !== fromStageId) {
    return undefined;
  }
  const state = forward ? row.forward : row.backward;
  if (state === "none") {
    return undefined;
  }
  return {
    id: row.id,
    fromStageId,
    toStageId: forward ? row.toStageId : row.fromStageId,
    fromAnchorKey: forward ? row.fromAnchorKey : row.toAnchorKey,
    toAnchorKey: forward ? row.toAnchorKey : row.fromAnchorKey,
    state,
  };
}

/** 从 fromStageId 到 toStageId 的全部可表达方向；`none` 不出现。 */
export async function listDirectedPassages(
  executor: Executor,
  worldId: string,
  fromStageId: string,
  toStageId: string,
): Promise<DirectedPassage[]> {
  const rows = await listPassagesBetween(executor, worldId, fromStageId, toStageId);
  return rows.flatMap((row) => {
    const directed = directedFrom(row, fromStageId);
    return directed === undefined ? [] : [directed];
  });
}

/** 按出口 key 解析；未给 key 时只接受唯一一条，多条返回 ambiguous。 */
export async function resolveDirectedPassage(
  executor: Executor,
  worldId: string,
  fromStageId: string,
  toStageId: string,
  fromAnchorKey?: string,
): Promise<DirectedPassageResolution> {
  const passages = await listDirectedPassages(executor, worldId, fromStageId, toStageId);
  const matches =
    fromAnchorKey === undefined
      ? passages
      : passages.filter((passage) => passage.fromAnchorKey === fromAnchorKey);
  if (matches.length === 0) {
    return { kind: "none" };
  }
  if (matches.length > 1) {
    return { kind: "ambiguous", passages: matches };
  }
  const [passage] = matches;
  if (!passage) {
    return { kind: "none" };
  }
  return { kind: "found", passage };
}

/** 打开 fromStageId → toStageId 方向；只改这一侧，返回本侧通道口。 */
export async function openPassage(
  executor: Executor,
  worldId: string,
  fromStageId: string,
  toStageId: string,
  fromAnchorKey?: string,
): Promise<{ anchorKey: string } | undefined> {
  const resolved = await resolveDirectedPassage(
    executor,
    worldId,
    fromStageId,
    toStageId,
    fromAnchorKey,
  );
  if (resolved.kind !== "found" || resolved.passage.state !== "sealed") {
    return undefined;
  }
  const [row] = await executor
    .select()
    .from(stagePassages)
    .where(eq(stagePassages.id, resolved.passage.id))
    .limit(1);
  if (!row) {
    return undefined;
  }
  const forward = row.fromStageId === fromStageId;
  await executor
    .update(stagePassages)
    .set(forward ? { forward: "open" } : { backward: "open" })
    .where(eq(stagePassages.id, row.id));
  return { anchorKey: resolved.passage.fromAnchorKey };
}

/** 判断是否所有可表达方向都封着；没有方向时返回 false。 */
export async function isPassageSealed(
  executor: Executor,
  worldId: string,
  fromStageId: string,
  toStageId: string,
): Promise<boolean> {
  const passages = await listDirectedPassages(executor, worldId, fromStageId, toStageId);
  return passages.length > 0 && passages.every((passage) => passage.state === "sealed");
}

/** 判断是否至少有一个方向可通行；通道或方向不存在时返回 false。 */
export async function isPassageOpen(
  executor: Executor,
  worldId: string,
  fromStageId: string,
  toStageId: string,
): Promise<boolean> {
  const passages = await listDirectedPassages(executor, worldId, fromStageId, toStageId);
  return passages.some((passage) => passage.state === "open");
}

/** 从舞台可见的相邻舞台名：通道任一方向开放即可见；可见不等于可走。 */
export async function listOpenNeighborStageNames(
  executor: Executor,
  worldId: string,
  stageId: string,
): Promise<string[]> {
  const rows = await executor
    .select({
      fromStageId: stagePassages.fromStageId,
      toStageId: stagePassages.toStageId,
      forward: stagePassages.forward,
      backward: stagePassages.backward,
    })
    .from(stagePassages)
    .where(
      and(
        eq(stagePassages.worldId, worldId),
        or(eq(stagePassages.fromStageId, stageId), eq(stagePassages.toStageId, stageId)),
      ),
    );
  const neighborIds = [
    ...new Set(
      rows.flatMap((row) => {
        if (row.forward !== "open" && row.backward !== "open") {
          return [];
        }
        return [row.fromStageId === stageId ? row.toStageId : row.fromStageId];
      }),
    ),
  ];
  if (neighborIds.length === 0) {
    return [];
  }
  const neighbors = await executor
    .select({ name: stages.name })
    .from(stages)
    .where(inArray(stages.id, neighborIds));
  return neighbors.map((neighbor) => neighbor.name);
}

/** 本舞台参与的通道口 key；这些锚点不能被移除。 */
export async function listIncidentPassageAnchorKeys(
  executor: Executor,
  worldId: string,
  stageId: string,
): Promise<Set<string>> {
  const rows = await executor
    .select({
      fromStageId: stagePassages.fromStageId,
      toStageId: stagePassages.toStageId,
      fromAnchorKey: stagePassages.fromAnchorKey,
      toAnchorKey: stagePassages.toAnchorKey,
    })
    .from(stagePassages)
    .where(
      and(
        eq(stagePassages.worldId, worldId),
        or(eq(stagePassages.fromStageId, stageId), eq(stagePassages.toStageId, stageId)),
      ),
    );
  return new Set(
    rows.flatMap((row) => [
      ...(row.fromStageId === stageId ? [row.fromAnchorKey] : []),
      ...(row.toStageId === stageId ? [row.toAnchorKey] : []),
    ]),
  );
}

/** 本 world 的全部通道。 */
export async function listPassagesOfWorld(
  executor: Executor,
  worldId: string,
): Promise<StagePassageState[]> {
  const rows = await executor
    .select()
    .from(stagePassages)
    .where(eq(stagePassages.worldId, worldId))
    .orderBy(stagePassages.createdAt);
  return rows.map(toState);
}

/** 本 world 的有向边，供路线回忆。 */
export async function listConnectionsOfWorld(
  executor: Executor,
  worldId: string,
): Promise<{ fromStageId: string; toStageId: string; passage: "open" | "sealed" }[]> {
  const passages = await listPassagesOfWorld(executor, worldId);
  return connectionsFromPassages(passages).map((connection) => ({
    fromStageId: connection.fromStageId,
    toStageId: connection.toStageId,
    passage: connection.passage,
  }));
}
