/**
 * 排查与维护：`probe` / `memory` / `name-leaks` / `compact`。
 *
 * 前三个是只读旁路，`compact` 是唯一会改记忆的入口。文件导出不在这里——
 * 记忆导出由调用方拿 `memory` 原文自己落盘，服务端只回答「记忆是什么」。
 */

import type { Database } from "../db/pool";
import { compactAllMemories, compactMemory } from "../game/agents/compact";
import type { CompactMemoryResult } from "../game/agents/compact/types";
import { runProbe } from "../game/agents/probe/turn";
import type { ProbeResult } from "../game/agents/probe/types";
import { getGameStateSlice } from "../game/game-state";
import type { GameState } from "../game/kernel/game-state";
import type { MemoryOwnerQuery } from "../game/memory/owner";
import { resolveMemoryOwner } from "../game/memory/owner";
import { getMemoryState } from "../game/memory/store";
import type { AgentMemoryState } from "../game/memory/types";
import { auditGameNameLeaks } from "../game/name-audit/report";
import type { NameLeakReport } from "../game/name-audit/types";
import type { LlmServices } from "./services";

/** 探针与记忆读同一套门牌：问谁就是读谁。 */
export async function probeOp(
  db: Database,
  gameRef: string,
  input: { message: string; owner: MemoryOwnerQuery },
  services: LlmServices,
): Promise<ProbeResult> {
  return runProbe(db, gameRef, { message: input.message, owner: input.owner }, services.service);
}

export type MemoryQuery = MemoryOwnerQuery;

/** 一份记忆的读回：记忆主体是谁、局是什么、消息有哪些。 */
export type MemoryOpResult = {
  owner: ReturnType<typeof resolveMemoryOwner>;
  user: string;
  game: GameState["game"];
  memory: AgentMemoryState;
  messages: number;
};

/** 记忆原文：记忆主体解析只有一处，导出物由调用方决定写到哪。 */
export async function memoryOp(
  db: Database,
  gameRef: string,
  query: MemoryQuery,
): Promise<MemoryOpResult> {
  const state = await getGameStateSlice(db, gameRef);
  const owner = resolveMemoryOwner(
    state,
    query.owner,
    query.owner === "world" ? undefined : query.name,
  );
  const memory = await getMemoryState(db, state.game.id, owner.ownerType, owner.ownerId);
  if (!memory) {
    throw new Error(`缺少 memory: ${owner.ownerType} ${owner.name}`);
  }
  return {
    owner,
    user: state.game.ownerUsername,
    game: state.game,
    memory,
    messages: memory.messages.length,
  };
}

export type NameLeakQuery = {
  scope?: "ever" | "current";
  allow?: string[];
  includeSystem?: boolean;
  since?: Date;
};

export async function nameLeaksOp(
  db: Database,
  gameRef: string,
  query: NameLeakQuery = {},
): Promise<{ report: NameLeakReport }> {
  const report = await auditGameNameLeaks(db, gameRef, {
    nameScope: query.scope === "current" ? "currentSignature" : "ever",
    ...(query.includeSystem ? { skipKinds: [] } : {}),
    ...(query.allow && query.allow.length > 0 ? { allowNames: query.allow } : {}),
    ...(query.since === undefined ? {} : { since: query.since }),
  });
  return { report };
}

export type CompactQuery =
  | { owner: "actor" | "stage"; name: string; minRatio?: number }
  | { owner: "world" | "all"; minRatio?: number };

export async function compactOp(
  db: Database,
  gameRef: string,
  query: CompactQuery,
  services: LlmServices,
): Promise<{ results: CompactMemoryResult[] }> {
  const options = query.minRatio === undefined ? {} : { minRatio: query.minRatio };
  if (query.owner === "all") {
    return { results: await compactAllMemories(db, gameRef, services.service, options) };
  }
  if (query.owner === "world") {
    return {
      results: [
        await compactMemory(db, gameRef, { ownerType: "world" }, services.service, options),
      ],
    };
  }
  if (query.owner === "actor" || query.owner === "stage") {
    return {
      results: [
        await compactMemory(
          db,
          gameRef,
          { ownerType: query.owner, ref: query.name },
          services.service,
          options,
        ),
      ],
    };
  }
  throw new Error(`未知的压缩目标: ${String(query)}`);
}
