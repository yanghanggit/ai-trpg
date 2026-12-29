import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { DEVELOPER_USER } from "../src/identity";
import "../src/db/env";
import { type DatabaseHandle, openDatabase } from "../src/db/connect";
import { resetDomainData, seedDevData } from "../src/db/maintenance";
import { runMigrations } from "../src/db/migrate";
import { runProbe } from "../src/game/agents/probe/turn";
import { createGame } from "../src/game/create-game";
import { getGameState } from "../src/game/game-state";
import { getGameMemories } from "../src/game/memory/store";
import { takeActorControl } from "../src/game/persistence/actor-controls";
import type { ChatCompletionService } from "../src/llm/protocol";
import { ChatCompletionResult } from "../src/llm/types";
import { anchorItemSeq } from "./item-seq";
import { playerTurn } from "./player-turn";
import { TEST_WORLD } from "./test-world";

const testDatabaseUrl = process.env.TEST_DATABASE_URL?.trim();

class CapturingProbeService implements ChatCompletionService {
  request: Parameters<ChatCompletionService["complete"]>[0] | undefined;

  async complete(request: Parameters<ChatCompletionService["complete"]>[0]) {
    this.request = request;
    return new ChatCompletionResult({
      request,
      aiMessage: { type: "ai", content: "探针回答" },
      finishReason: "stop",
    });
  }
}

const worldWithPickup = {
  ...TEST_WORLD,
  // 这一组只验道具流转：没有通道，门闩就是普通锚点，道具挂在它上面才是合法的。
  passages: [],
  stages: TEST_WORLD.stages.map((stage) => ({
    ...stage,
    gates: [],
    ...(stage.key === "gate"
      ? {
          anchors: (stage.anchors ?? []).map((anchor) => ({
            ...anchor,
            items: [
              {
                key: "probe-lantern",
                name: "测试提灯",
                look: "一盏用于探针测试的提灯。",
                kind: "special" as const,
                count: 1,
              },
            ],
          })),
        }
      : {}),
  })),
  actors: TEST_WORLD.actors,
};

describe.skipIf(!testDatabaseUrl)("agent probe", () => {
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

  it("answers from actor memory only, without injecting current observation", async () => {
    const created = await createGame(handle.db, {
      username: DEVELOPER_USER.username,
      name: "actor 探针测试局",
      world: worldWithPickup,
    });
    const slug = created.game.slug;
    await takeActorControl(handle.db, slug, "守烬人");
    await playerTurn(handle.db, slug, "守烬人", {
      kind: "pickup",
      anchor: "门闩",
      item: await anchorItemSeq(handle.db, slug, "灰烬门廊", "门闩", "测试提灯"),
    });

    const beforeState = await getGameState(handle.db, slug);
    const beforeMemories = await getGameMemories(handle.db, created.game.id);
    const service = new CapturingProbeService();

    const result = await runProbe(
      handle.db,
      slug,
      { owner: { owner: "actor", name: "守烬人" }, message: "你现在记得自己刚刚做了什么吗？" },
      service,
    );

    expect(result.answer).toBe("探针回答");
    expect(result.targetName).toBe("守烬人");
    expect(service.request?.inputMessage).toContain("你现在记得自己刚刚做了什么吗？");
    expect(service.request?.inputMessage).not.toContain("## 舞台道具");
    expect(
      service.request?.messages.some((message) =>
        message.content.includes("你从门闩上拾取了测试提灯。"),
      ),
    ).toBe(true);

    const afterState = await getGameState(handle.db, slug);
    const afterMemories = await getGameMemories(handle.db, created.game.id);
    expect(afterState.game.version).toBe(beforeState.game.version);
    expect(afterState.messages).toHaveLength(beforeState.messages.length);
    expect(afterMemories.map((memory) => [memory.name, memory.messages.length])).toEqual(
      beforeMemories.map((memory) => [memory.name, memory.messages.length]),
    );
  });

  it("answers from stage memory only, including the pickup event", async () => {
    const created = await createGame(handle.db, {
      username: DEVELOPER_USER.username,
      name: "stage 探针测试局",
      world: worldWithPickup,
    });
    const slug = created.game.slug;
    await takeActorControl(handle.db, slug, "守烬人");
    await playerTurn(handle.db, slug, "守烬人", {
      kind: "pickup",
      anchor: "门闩",
      item: await anchorItemSeq(handle.db, slug, "灰烬门廊", "门闩", "测试提灯"),
    });

    const beforeState = await getGameState(handle.db, slug);
    const beforeMemories = await getGameMemories(handle.db, created.game.id);
    const service = new CapturingProbeService();

    const result = await runProbe(
      handle.db,
      slug,
      { owner: { owner: "stage", name: "灰烬门廊" }, message: "你记得这个舞台刚刚发生了什么吗？" },
      service,
    );

    expect(result.targetName).toBe("灰烬门廊");
    expect(service.request?.inputMessage).toContain("你记得这个舞台刚刚发生了什么吗？");
    expect(service.request?.inputMessage).not.toContain("## 舞台道具");
    expect(
      service.request?.messages.some((message) =>
        message.content.includes("守烬人从门闩上拾取了测试提灯。"),
      ),
    ).toBe(true);

    const afterState = await getGameState(handle.db, slug);
    const afterMemories = await getGameMemories(handle.db, created.game.id);
    expect(afterState.game.version).toBe(beforeState.game.version);
    expect(afterState.messages).toHaveLength(beforeState.messages.length);
    expect(afterMemories.map((memory) => [memory.name, memory.messages.length])).toEqual(
      beforeMemories.map((memory) => [memory.name, memory.messages.length]),
    );
  });

  it("answers from world memory only, without injecting any stage", async () => {
    const created = await createGame(handle.db, {
      username: DEVELOPER_USER.username,
      name: "world 探针测试局",
      world: worldWithPickup,
    });
    const slug = created.game.slug;
    await takeActorControl(handle.db, slug, "守烬人");
    await playerTurn(handle.db, slug, "守烬人", {
      kind: "pickup",
      anchor: "门闩",
      item: await anchorItemSeq(handle.db, slug, "灰烬门廊", "门闩", "测试提灯"),
    });

    const beforeState = await getGameState(handle.db, slug);
    const beforeMemories = await getGameMemories(handle.db, created.game.id);
    const service = new CapturingProbeService();

    const result = await runProbe(
      handle.db,
      slug,
      { owner: { owner: "world" }, message: "这局现在有几处舞台？" },
      service,
    );

    expect(result.targetType).toBe("world");
    // world 的记忆名是剧本名，不是局名。
    expect(result.targetName).toBe(TEST_WORLD.name);
    expect(service.request?.label).toContain("probe:world:");
    expect(service.request?.inputMessage).toContain("这局现在有几处舞台？");
    // 世界只带自己的宪法与记忆：舞台的在场、道具与观察都不注入。
    expect(service.request?.inputMessage).not.toContain("## 舞台道具");
    expect(
      service.request?.messages.some((message) =>
        message.content.includes("守烬人从门闩上拾取了测试提灯。"),
      ),
    ).toBe(false);

    const afterState = await getGameState(handle.db, slug);
    const afterMemories = await getGameMemories(handle.db, created.game.id);
    expect(afterState.game.version).toBe(beforeState.game.version);
    expect(afterState.messages).toHaveLength(beforeState.messages.length);
    expect(afterMemories.map((memory) => [memory.name, memory.messages.length])).toEqual(
      beforeMemories.map((memory) => [memory.name, memory.messages.length]),
    );
  });
});
