import { afterAll, beforeAll, describe, expect, it } from "vitest";
import "../src/db/env";
import { type DatabaseHandle, openDatabase } from "../src/db/connect";
import { resetDomainData, seedDevData } from "../src/db/maintenance";
import { runMigrations } from "../src/db/migrate";
import { createGame } from "../src/game/create-game";
import { getGameState } from "../src/game/game-state";
import { signatureSeqOf } from "../src/game/kernel/addressing/refs";
import type { ActorPlan } from "../src/game/kernel/types";
import { MEMORY_KINDS } from "../src/game/memory/kinds";
import { getGameMemories } from "../src/game/memory/store";
import { settleActorPlan } from "../src/game/settle-plan";
import { parseWorldContent } from "../src/game/world-definition";
import { DEVELOPER_USER } from "../src/identity";
import { DeterministicEmbeddingProvider } from "../src/rag/embeddings";
import { indexSpeechExamples, speechCollection } from "../src/rag/knowledge";
import { deleteCollection } from "../src/rag/store";
import { TEST_WORLD } from "./test-world";

const testDatabaseUrl = process.env.TEST_DATABASE_URL?.trim();

function actorIdOf(state: Awaited<ReturnType<typeof getGameState>>, key: string): string {
  const actor = state.world.stages
    .flatMap((stage) => stage.actors)
    .find((candidate) => candidate.key === key);
  if (!actor) {
    throw new Error(`测试世界里缺少 actor: ${key}`);
  }
  return actor.id;
}

function speechMessages(memories: Awaited<ReturnType<typeof getGameMemories>>, name: string) {
  const memory = memories.find((item) => item.name === name);
  return (memory?.messages ?? []).filter(
    (message) =>
      (message.metadata as { kind?: string } | undefined)?.kind === MEMORY_KINDS.speechExample,
  );
}

describe.skipIf(!testDatabaseUrl)("口语例句注入", () => {
  let handle: DatabaseHandle;

  beforeAll(async () => {
    handle = openDatabase("TEST_DATABASE_URL");
    await runMigrations(handle.db);
    await resetDomainData(handle.db);
    await seedDevData(handle.db);
  });

  afterAll(async () => {
    await handle.pool.end();
  });

  const createWorld = (key: string) =>
    parseWorldContent({
      ...TEST_WORLD,
      key,
      contentVersion: `${key}.v1`,
    });

  it("对话动作按动作过滤轮转注入，所有 actor 同形且不写控制来源", async () => {
    const key = `speech-${Date.now()}`;
    const created = await createGame(handle.db, {
      username: DEVELOPER_USER.username,
      name: "口语例句注入测试局",
      world: createWorld(key),
    });
    const state = await getGameState(handle.db, created.game.slug);
    const keeperId = actorIdOf(state, "ember-keeper");
    const seqOf = (name: string) =>
      signatureSeqOf(
        state.world.stages.flatMap((stage) => stage.actors).find((actor) => actor.name === name)
          ?.signature.seq ?? 0,
      );
    const monkId = actorIdOf(state, "lantern-monk");
    const provider = new DeterministicEmbeddingProvider();
    const keeperCollection = speechCollection(key, created.game.contentVersion, "ember-keeper");
    const monkCollection = speechCollection(key, created.game.contentVersion, "lantern-monk");
    await indexSpeechExamples(handle.db, provider, keeperCollection, [
      { text: "只用于宣告的例句。", actions: ["announce"], tags: ["宣告", "正式"] },
      { text: "用于说话的例句。", actions: ["say"], tags: ["寒暄"] },
      { text: "通用例句。" },
    ]);
    await indexSpeechExamples(handle.db, provider, monkCollection, [
      { text: "修士的通用例句。", tags: ["通用", "平稳"] },
      { text: "修士的说话例句。", actions: ["say"], tags: ["问候"] },
    ]);

    const announce = (message: string): ActorPlan => ({
      actions: [{ kind: "announce", message }],
    });

    const first = await settleActorPlan(
      handle.db,
      created.game.id,
      keeperId,
      announce("喂。"),
      true,
    );
    expect(first.ok).toBe(true);
    let messages = speechMessages(await getGameMemories(handle.db, created.game.id), "守烬人");
    expect(messages).toHaveLength(1);
    expect(messages[0]?.content).toContain("# 语感参考（不是本局事实，不要照抄）");
    expect(messages[0]?.content).toContain("只用于宣告的例句。");
    expect(messages[0]?.content).not.toContain("# 当时");
    expect(messages[0]?.metadata).toMatchObject({
      kind: MEMORY_KINDS.speechExample,
      actionKind: "announce",
      tags: ["宣告", "正式"],
    });
    expect(messages[0]?.content).toContain("（宣告、正式）");

    await settleActorPlan(handle.db, created.game.id, keeperId, announce("再说一句。"), true);
    messages = speechMessages(await getGameMemories(handle.db, created.game.id), "守烬人");
    expect(messages).toHaveLength(2);
    expect(messages[1]?.content).toContain("通用例句。");

    // 第三个宣告：全部用过时回到最久未用的一条。
    await settleActorPlan(handle.db, created.game.id, keeperId, announce("第三句。"), true);
    messages = speechMessages(await getGameMemories(handle.db, created.game.id), "守烬人");
    expect(messages).toHaveLength(3);
    expect(messages[2]?.content).toContain("只用于宣告的例句。");

    // say 只取 say 与通用例句；通用已出现过，本轮应选未用过的 say 例句。
    await settleActorPlan(
      handle.db,
      created.game.id,
      keeperId,
      {
        actions: [{ kind: "say", targetSignatureSeq: seqOf("提灯修士"), message: "你听见了吗？" }],
      },
      true,
    );
    messages = speechMessages(await getGameMemories(handle.db, created.game.id), "守烬人");
    expect(messages).toHaveLength(4);
    expect(messages[3]?.content).toContain("用于说话的例句。");

    // 同一回合两句对话只写一条；玩家控制的守烬人与 agent 控制的提灯修士走同一条路径。
    const beforeMonk = speechMessages(
      await getGameMemories(handle.db, created.game.id),
      "提灯修士",
    ).length;
    await settleActorPlan(
      handle.db,
      created.game.id,
      monkId,
      {
        actions: [
          { kind: "announce", message: "第一句。" },
          { kind: "say", targetSignatureSeq: seqOf("守烬人"), message: "第二句。" },
        ],
      },
      true,
    );
    const monkMessages = speechMessages(
      await getGameMemories(handle.db, created.game.id),
      "提灯修士",
    );
    expect(monkMessages).toHaveLength(beforeMonk + 1);
    expect(monkMessages.at(-1)?.content).toContain("修士的通用例句。");

    // 玩家控制与 agent 控制的 actor 例句记忆 metadata 同形，没有控制来源标记。
    const keeperSpeech = speechMessages(
      await getGameMemories(handle.db, created.game.id),
      "守烬人",
    )[0];
    const monkSpeech = monkMessages.at(-1);
    expect(Object.keys(keeperSpeech?.metadata as Record<string, unknown>).sort()).toEqual(
      Object.keys(monkSpeech?.metadata as Record<string, unknown>).sort(),
    );
    for (const metadata of [keeperSpeech?.metadata, monkSpeech?.metadata]) {
      const keys = Object.keys(metadata as Record<string, unknown>);
      expect(keys.some((key) => /player|control|turnKind|source/i.test(key))).toBe(false);
      expect(JSON.stringify(metadata)).not.toMatch(/player|actor_controls|take-control/i);
    }

    // 没有对话动作或计划失败时不注入。
    const beforeWait = speechMessages(
      await getGameMemories(handle.db, created.game.id),
      "守烬人",
    ).length;
    await settleActorPlan(
      handle.db,
      created.game.id,
      keeperId,
      { actions: [{ kind: "wait" }] },
      true,
    );
    await settleActorPlan(handle.db, created.game.id, keeperId, null, false);
    expect(
      speechMessages(await getGameMemories(handle.db, created.game.id), "守烬人"),
    ).toHaveLength(beforeWait);

    await deleteCollection(handle.db, keeperCollection);
    await deleteCollection(handle.db, monkCollection);
  });

  it("动作标签按归一化精确交集选句，未命中与空标签回落轮转", async () => {
    const key = `speech-tags-${Date.now()}`;
    const created = await createGame(handle.db, {
      username: DEVELOPER_USER.username,
      name: "动作标签选句测试局",
      world: createWorld(key),
    });
    const state = await getGameState(handle.db, created.game.slug);
    const keeperId = actorIdOf(state, "ember-keeper");
    const provider = new DeterministicEmbeddingProvider();
    const collection = speechCollection(key, created.game.contentVersion, "ember-keeper");
    await indexSpeechExamples(handle.db, provider, collection, [
      { text: "盘问甲。", actions: ["announce"], tags: ["盘问"] },
      { text: "盘问乙。", actions: ["announce"], tags: ["盘问", "戒备"] },
      { text: "寒暄。", actions: ["announce"], tags: ["寒暄"] },
    ]);

    const announce = (message: string, tags?: string[]): ActorPlan => ({
      actions: [{ kind: "announce", message, ...(tags === undefined ? {} : { tags }) }],
    });
    const lastSpeech = async () => {
      const messages = speechMessages(await getGameMemories(handle.db, created.game.id), "守烬人");
      return messages.at(-1)?.content ?? "";
    };

    await settleActorPlan(
      handle.db,
      created.game.id,
      keeperId,
      announce("第一句。", [" 盘问 "]),
      true,
    );
    expect(await lastSpeech()).toContain("盘问甲。");

    await settleActorPlan(
      handle.db,
      created.game.id,
      keeperId,
      announce("第二句。", ["盘问"]),
      true,
    );
    expect(await lastSpeech()).toContain("盘问乙。");

    await settleActorPlan(
      handle.db,
      created.game.id,
      keeperId,
      announce("第三句。", ["没有的标签"]),
      true,
    );
    expect(await lastSpeech()).toContain("寒暄。");

    await settleActorPlan(
      handle.db,
      created.game.id,
      keeperId,
      announce("第四句。", ["盘问"]),
      true,
    );
    expect(await lastSpeech()).toContain("盘问甲。");

    await settleActorPlan(handle.db, created.game.id, keeperId, announce("第五句。", []), true);
    expect(await lastSpeech()).toContain("盘问乙。");

    await deleteCollection(handle.db, collection);
  });

  it("例句库独立于个人知识库，空库不报错也不写记忆", async () => {
    const key = `speech-empty-${Date.now()}`;
    const created = await createGame(handle.db, {
      username: DEVELOPER_USER.username,
      name: "空例句库测试局",
      world: createWorld(key),
    });
    const state = await getGameState(handle.db, created.game.slug);
    const keeperId = actorIdOf(state, "ember-keeper");
    const result = await settleActorPlan(
      handle.db,
      created.game.id,
      keeperId,
      { actions: [{ kind: "announce", message: "空库也能说话。" }] },
      true,
    );
    expect(result.ok).toBe(true);
    expect(speechMessages(await getGameMemories(handle.db, created.game.id), "守烬人")).toEqual([]);
  });
});
