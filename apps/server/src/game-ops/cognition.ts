/** 玩家称呼与问路的直接写入：只改 actor 自己的认知，不占回合。 */

import { and, eq } from "drizzle-orm";
import type { Database } from "../db/pool";
import { actors, games, stages, worlds } from "../db/schema";
import { TURN_LIMITS } from "../game/actions/actor/turn-limits";
import { findActorByRef, findActorBySignatureSeq, stageOfActor } from "../game/actor-state/locate";
import { GameError } from "../game/errors";
import { getGameStateSlice } from "../game/game-state";
import {
  parseSignatureName,
  parseSignatureNote,
  type SignatureSeq,
  signatureSeqOf,
} from "../game/kernel/addressing/refs";
import type { RouteFailure, RouteQuery } from "../game/kernel/plan/actor";
import { identityCognitionText } from "../game/kernel/signature-name";
import { isAlive, resolveSignatureBySeqInWorld } from "../game/lookup";
import { MEMORY_KINDS } from "../game/memory/kinds";
import { appendMemoryMessages, loadAgentMemory } from "../game/memory/store";
import { isPlayerControlled } from "../game/persistence/actor-controls";
import { bumpGameVersion, readGameVersion } from "../game/persistence/games";
import type { ActorWithStageRow, Executor } from "../game/persistence/rows";
import { upsertSignatureName } from "../game/persistence/signature-names";
import type {
  PlayerIdentityCognitionRequest,
  PlayerRouteCognitionRequest,
} from "../game/player/request";
import { resolveRouteQuestion } from "../game/route-recall/build";
import { describeRoute, describeRouteFailure } from "../game/route-recall/describe";
import { loadRouteWorld } from "../game/route-recall/load";

export type IdentityCognitionResult = {
  identities: { targetSignatureSeq: SignatureSeq; name: string; text: string }[];
  version: number;
};

export type RouteCognitionResult = {
  routes: {
    ok: boolean;
    text: string;
    fromStageId?: string;
    toStageId?: string;
  }[];
};

type CognitionContext = {
  tx: Executor;
  gameId: string;
  worldId: string;
  actorRow: ActorWithStageRow;
  memoryId: string;
  now: Date;
};

async function resolveCognitionActor(
  db: Database,
  gameRef: string,
  actorRef: string,
): Promise<{
  state: Awaited<ReturnType<typeof getGameStateSlice>>;
  actorId: string;
  gameId: string;
}> {
  const state = await getGameStateSlice(db, gameRef);
  const actor = findActorByRef(state, actorRef);
  if (!(await isPlayerControlled(db, state.game.id, actor.id))) {
    throw new GameError("invalid_action", `actor 没有玩家端绑定: ${actor.name}`);
  }
  return { state, actorId: actor.id, gameId: state.game.id };
}

async function inCognitionTransaction<T>(
  db: Database,
  input: { gameId: string; actorId: string },
  run: (context: CognitionContext) => Promise<T>,
): Promise<T> {
  return db.transaction(async (tx) => {
    const [game] = await tx
      .select()
      .from(games)
      .where(eq(games.id, input.gameId))
      .limit(1)
      .for("update");
    if (!game) {
      throw new GameError("not_found", `游戏不存在: ${input.gameId}`);
    }
    if (game.status !== "active") {
      throw new GameError("invalid_state", `游戏已结束，不能继续行动: ${game.status}`);
    }
    const [world] = await tx.select().from(worlds).where(eq(worlds.gameId, input.gameId)).limit(1);
    if (!world) {
      throw new GameError("invalid_state", `游戏缺少 world: ${input.gameId}`);
    }
    const [actorRow] = await tx
      .select({ actor: actors, stage: stages })
      .from(actors)
      .innerJoin(stages, eq(actors.stageId, stages.id))
      .where(and(eq(actors.id, input.actorId), eq(stages.worldId, world.id)))
      .limit(1);
    if (!actorRow) {
      throw new GameError("not_found", `actor 不存在: ${input.actorId}`);
    }
    if (!isAlive(actorRow.actor)) {
      throw new GameError("invalid_action", `actor 已死亡: ${actorRow.actor.name}`);
    }
    if (!(await isPlayerControlled(tx, input.gameId, actorRow.actor.id))) {
      throw new GameError("invalid_action", `actor 没有玩家端绑定: ${actorRow.actor.name}`);
    }
    const memory = await loadAgentMemory(tx, input.gameId, "actor", actorRow.actor.id);
    if (!memory) {
      throw new GameError("invalid_state", `actor 缺少 memory: ${actorRow.actor.id}`);
    }
    return run({
      tx,
      gameId: input.gameId,
      worldId: world.id,
      actorRow,
      memoryId: memory.row.id,
      now: new Date(),
    });
  });
}

function checkCognitionLimit(count: number): void {
  if (count > TURN_LIMITS.cognition) {
    throw new GameError(
      "invalid_action",
      `一次最多 ${TURN_LIMITS.cognition} 条认知，实际提交 ${count} 条`,
    );
  }
}

export async function submitIdentityCognition(
  db: Database,
  gameRef: string,
  actorRef: string,
  request: PlayerIdentityCognitionRequest,
): Promise<IdentityCognitionResult> {
  checkCognitionLimit(request.identities.length);
  const { state, actorId, gameId } = await resolveCognitionActor(db, gameRef, actorRef);
  const actor = findActorByRef(state, actorRef);
  const bindings = new Map<
    SignatureSeq,
    { targetSignatureSeq: SignatureSeq; name: string; note: string }
  >();
  for (const item of request.identities) {
    const targetSignatureSeq =
      item.targetSignatureSeq !== undefined
        ? signatureSeqOf(item.targetSignatureSeq)
        : signatureSeqOf(findActorByRef(state, item.target ?? "").signature.seq);
    const target = findActorBySignatureSeq(state, targetSignatureSeq).actor;
    const name = parseSignatureName(item.name);
    const note = parseSignatureNote(item.note);
    if (target.id === actor.id) {
      throw new GameError("invalid_action", "不能给自己起名");
    }
    bindings.set(targetSignatureSeq, {
      targetSignatureSeq,
      name,
      note,
    });
  }

  return inCognitionTransaction(db, { gameId, actorId }, async (context) => {
    const pending: {
      type: "human";
      content: string;
      metadata: Record<string, unknown>;
    }[] = [];
    const identities: IdentityCognitionResult["identities"] = [];
    for (const binding of bindings.values()) {
      const view = await resolveSignatureBySeqInWorld(
        context.tx,
        context.worldId,
        binding.targetSignatureSeq,
      );
      if (!view) {
        throw new GameError("not_found", `世界内没有这个目标序号: ${binding.targetSignatureSeq}`);
      }
      if (view.actor.id === context.actorRow.actor.id) {
        throw new GameError("invalid_action", "不能给自己起名");
      }
      await upsertSignatureName(
        context.tx,
        {
          gameId: context.gameId,
          observerActorId: context.actorRow.actor.id,
          signatureId: view.signature.id,
          name: binding.name,
          note: binding.note,
          source: "self",
          learnedStageId: context.actorRow.stage.id,
        },
        context.now,
      );
      const text = identityCognitionText(binding);
      pending.push({
        type: "human",
        content: `# 认知\n${text}`,
        metadata: { kind: MEMORY_KINDS.identityUpdate },
      });
      identities.push({
        targetSignatureSeq: binding.targetSignatureSeq,
        name: binding.name,
        text,
      });
    }
    await bumpGameVersion(context.tx, context.gameId, context.now);
    await appendMemoryMessages(context.tx, context.memoryId, pending);
    const version = await readGameVersion(context.tx, context.gameId);
    return { identities, version };
  });
}

export async function submitRouteCognition(
  db: Database,
  gameRef: string,
  actorRef: string,
  request: PlayerRouteCognitionRequest,
): Promise<RouteCognitionResult> {
  checkCognitionLimit(request.routes.length);
  const { state, actorId, gameId } = await resolveCognitionActor(db, gameRef, actorRef);
  const actor = findActorByRef(state, actorRef);
  const current = stageOfActor(state, actor.id);
  const questions: ({ ok: true; query: RouteQuery } | { ok: false; failure: RouteFailure })[] =
    request.routes.map((question) => {
      const resolution = resolveRouteQuestion(state, current, {
        ...(question.from === undefined ? {} : { fromStageRef: question.from }),
        toStageRef: question.to,
      });
      return resolution.ok
        ? { ok: true as const, query: resolution.query }
        : { ok: false as const, failure: resolution.failure };
    });

  return inCognitionTransaction(db, { gameId, actorId }, async (context) => {
    const knowledge = await loadRouteWorld(context.tx, {
      gameId: context.gameId,
      worldId: context.worldId,
      actorId: context.actorRow.actor.id,
      currentStageId: context.actorRow.stage.id,
    });
    const pending: {
      type: "human";
      content: string;
      metadata: Record<string, unknown>;
    }[] = [];
    const routes: RouteCognitionResult["routes"] = [];
    for (const entry of questions) {
      if (entry.ok) {
        const text = describeRoute(knowledge, entry.query);
        pending.push({
          type: "human",
          content: `# 认知\n${text}`,
          metadata: {
            kind: MEMORY_KINDS.routeRecall,
            routeFrom: entry.query.fromStageId,
            routeTo: entry.query.toStageId,
          },
        });
        routes.push({
          ok: true,
          text,
          fromStageId: entry.query.fromStageId,
          toStageId: entry.query.toStageId,
        });
      } else {
        const text = describeRouteFailure(knowledge, entry.failure);
        pending.push({
          type: "human",
          content: `# 认知\n${text}`,
          metadata: {
            kind: MEMORY_KINDS.routeFailed,
            ...(entry.failure.fromStageId === undefined
              ? {}
              : { routeFrom: entry.failure.fromStageId }),
            routeToRef: entry.failure.toStageRef,
          },
        });
        routes.push({ ok: false, text });
      }
    }
    await appendMemoryMessages(context.tx, context.memoryId, pending);
    return { routes };
  });
}
