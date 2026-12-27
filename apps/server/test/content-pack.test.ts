import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { parseContentPack, readContentPackFile } from "../src/content-pack";
import "../src/db/env";
import { type DatabaseHandle, openDatabase } from "../src/db/connect";
import { resetDomainData } from "../src/db/maintenance";
import { runMigrations } from "../src/db/migrate";
import { DeterministicEmbeddingProvider } from "../src/rag/embeddings";
import { indexKnowledgeBase, worldCollection } from "../src/rag/knowledge";
import { searchDocuments } from "../src/rag/store";
import { TEST_WORLD } from "./test-world";

const testDatabaseUrl = process.env.TEST_DATABASE_URL?.trim();

describe("content pack", () => {
  const pack = {
    world: TEST_WORLD,
    knowledge: { 地理: ["门廊在修道院南边。", "中殿有一口断钟。"] },
  };

  it("parses a world + knowledge pack and keeps collection naming stable", () => {
    const parsed = parseContentPack(pack);
    expect(parsed.world.name).toBe(TEST_WORLD.name);
    // 世界内容不携带开场文本字段，开场信息只在 stage / actor 内容里。
    expect("initialNarration" in parsed.world).toBe(false);
    expect(parsed.knowledge.地理).toHaveLength(2);
    expect(worldCollection(parsed.world.key, parsed.world.contentVersion)).toBe(
      "world:test-world:test-world.v1",
    );
  });

  it("trims duplicate entries and rejects empty or malformed knowledge", () => {
    const parsed = parseContentPack({
      world: TEST_WORLD,
      knowledge: { "  地理  ": ["  门廊在南边  ", "  门廊在南边  "] },
    });
    expect(parsed.knowledge).toEqual({ 地理: ["门廊在南边"] });

    expect(() => parseContentPack({ world: TEST_WORLD, knowledge: {} })).toThrow(/不能为空/);
    expect(() => parseContentPack({ world: TEST_WORLD, knowledge: { " ": ["事实"] } })).toThrow(
      /分类名/,
    );
    expect(() => parseContentPack({ world: TEST_WORLD, knowledge: { 地理: ["  "] } })).toThrow(
      /条目/,
    );
  });

  it("rejects a pack whose world fails content validation", () => {
    const { actions: _actions, ...withoutActions } = TEST_WORLD;
    expect(() => parseContentPack({ world: withoutActions, knowledge: pack.knowledge })).toThrow();
  });

  it("parses gated knowledge and rejects unreachable or conflicting access", () => {
    const world = {
      ...TEST_WORLD,
      actors: TEST_WORLD.actors.map((actor, index) =>
        index === 0 ? { ...actor, knowledgeAccess: ["识字"] } : actor,
      ),
    };
    const parsed = parseContentPack({
      world,
      knowledge: { 地理: [{ content: "旧钟铭文只给识字的人看。", access: ["识字"] }] },
    });
    expect(parsed.knowledge.地理).toEqual([
      { content: "旧钟铭文只给识字的人看。", access: ["识字"] },
    ]);

    expect(() =>
      parseContentPack({
        world: TEST_WORLD,
        knowledge: { 地理: [{ content: "没有人能读到。", access: ["无人"] }] },
      }),
    ).toThrow(/没有任何 actor/);

    expect(() =>
      parseContentPack({
        world,
        knowledge: {
          地理: [
            { content: "同一事实。", access: ["识字"] },
            { content: "同一事实。", access: [] },
          ],
        },
      }),
    ).toThrow(/不同访问门槛/);
  });

  it("parses personal knowledge bound to an actor", () => {
    const world = TEST_WORLD;
    const parsed = parseContentPack({
      world,
      knowledge: { 地理: ["门廊在修道院南边。"] },
      personalKnowledge: {
        " ember-keeper ": { 旧事: [" 我曾在门廊下埋过一枚旧蜡封。 "] },
      },
    });
    expect(parsed.personalKnowledge?.["ember-keeper"]).toEqual({
      旧事: ["我曾在门廊下埋过一枚旧蜡封。"],
    });

    expect(() =>
      parseContentPack({
        world,
        knowledge: { 地理: ["门廊在修道院南边。"] },
        personalKnowledge: { 无名角色: { 旧事: ["没有人。"] } },
      }),
    ).toThrow(/actor 不存在/);
    expect(() =>
      parseContentPack({
        world,
        knowledge: { 地理: ["门廊在修道院南边。"] },
        personalKnowledge: {
          "ember-keeper": { 旧事: [{ content: "个人旧事。", access: ["识字"] }] },
        },
      }),
    ).toThrow(/不需要访问门槛/);
    expect(() =>
      parseContentPack({
        world,
        knowledge: { 地理: ["门廊在修道院南边。"] },
        personalKnowledge: { "ember-keeper": {} },
      }),
    ).toThrow(/不能为空/);
  });

  it("parses speech examples bound to an actor", () => {
    const parsed = parseContentPack({
      world: TEST_WORLD,
      knowledge: { 地理: ["门廊在修道院南边。"] },
      speechExamples: {
        " ember-keeper ": [
          { text: " 先把斗篷上的灰拍掉。 ", actions: ["say", "say"], tags: [" 习惯 ", "习惯"] },
          { text: "天冷了。" },
        ],
      },
    });
    expect(parsed.speechExamples?.["ember-keeper"]).toEqual([
      { text: "先把斗篷上的灰拍掉。", actions: ["say"], tags: ["习惯"] },
      { text: "天冷了。" },
    ]);

    expect(() =>
      parseContentPack({
        world: TEST_WORLD,
        knowledge: { 地理: ["门廊在修道院南边。"] },
        speechExamples: { 无名角色: [{ text: "没有人。" }] },
      }),
    ).toThrow(/actor 不存在/);
    expect(() =>
      parseContentPack({
        world: TEST_WORLD,
        knowledge: { 地理: ["门廊在修道院南边。"] },
        speechExamples: { "ember-keeper": [{ text: "  " }] },
      }),
    ).toThrow(/正文不能为空/);
    expect(() =>
      parseContentPack({
        world: TEST_WORLD,
        knowledge: { 地理: ["门廊在修道院南边。"] },
        speechExamples: { "ember-keeper": [{ text: "一句话。", actions: ["move"] }] },
      }),
    ).toThrow(/action 不合法/);
    expect(() =>
      parseContentPack({
        world: TEST_WORLD,
        knowledge: { 地理: ["门廊在修道院南边。"] },
        speechExamples: { "ember-keeper": [{ text: "一句话。", actions: [] }] },
      }),
    ).toThrow(/非空数组/);
    expect(() =>
      parseContentPack({
        world: TEST_WORLD,
        knowledge: { 地理: ["门廊在修道院南边。"] },
        speechExamples: {
          "ember-keeper": [{ text: "重复。" }, { text: " 重复。 " }],
        },
      }),
    ).toThrow(/例句重复/);
    expect(() =>
      parseContentPack({
        world: TEST_WORLD,
        knowledge: { 地理: ["门廊在修道院南边。"] },
        speechExamples: { "ember-keeper": [{ text: "一句话。", tag: "冷淡" }] },
      }),
    ).toThrow(/未知字段/);
    expect(() =>
      parseContentPack({
        world: TEST_WORLD,
        knowledge: { 地理: ["门廊在修道院南边。"] },
        speechExamples: { "ember-keeper": [{ text: "一句话。", tags: [] }] },
      }),
    ).toThrow(/tags 必须是非空数组/);
  });

  it("reads the same pack from a JSON file", async () => {
    const dir = await mkdtemp(join(tmpdir(), "ai-trpg-pack-"));
    try {
      const path = join(dir, "pack.json");
      await writeFile(path, JSON.stringify(pack), "utf8");
      const parsed = await readContentPackFile(path);
      expect(parsed.world.name).toBe(TEST_WORLD.name);
      expect(parsed.knowledge.地理).toEqual(pack.knowledge.地理);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});

describe.skipIf(!testDatabaseUrl)("content pack knowledge ingestion", () => {
  let handle: DatabaseHandle;

  beforeAll(async () => {
    handle = openDatabase("TEST_DATABASE_URL");
    await runMigrations(handle.db);
    await resetDomainData(handle.db);
  });

  afterAll(async () => {
    await handle.pool.end();
  });

  it("indexes a pack's knowledge into its own collection and retrieves it", async () => {
    const pack = parseContentPack({
      world: TEST_WORLD,
      knowledge: { 地理: ["灰烬门廊位于中殿南侧。"] },
    });
    const collection = worldCollection(pack.world.key, pack.world.contentVersion);
    const provider = new DeterministicEmbeddingProvider();

    await indexKnowledgeBase(handle.db, provider, collection, pack.knowledge, {
      source: "test:pack",
      docType: "knowledge",
    });
    const results = await searchDocuments(
      handle.db,
      provider,
      collection,
      "灰烬门廊位于中殿南侧。",
      { topK: 1 },
    );
    expect(results[0]?.content).toBe("灰烬门廊位于中殿南侧。");
    expect(results[0]?.metadata.category).toBe("地理");
  });
});
