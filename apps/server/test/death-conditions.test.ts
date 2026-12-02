import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import "../src/db/env";
import { eq } from "drizzle-orm";
import { type DatabaseHandle, openDatabase } from "../src/db/connect";
import { resetDomainData, seedDemoData } from "../src/db/maintenance";
import { runMigrations } from "../src/db/migrate";
import { actorConditions, actors } from "../src/db/schema";
import { createGame, getGameState, parseConditions, refreshDeathConditions } from "../src/game";
import { DEMO_USER } from "../src/identity";
import { ChatCompletionResult, type ChatCompletionService, type ToolCall } from "../src/llm";
import { TEST_WORLD } from "./test-world";

const testDatabaseUrl = process.env.TEST_DATABASE_URL?.trim();

const FACTS = {
  posture: "仰面倒在石阶上，一条腿蜷着。",
  surface: "斗篷边缘烧焦，脸上覆着灰。",
  structure: "肋侧的轮廓塌下去一块。",
};

/** 只处理情景条件提交的假服务；`submit` 为 false 时模拟模型不肯交。 */
class ConditionService implements ChatCompletionService {
  calls = 0;

  constructor(private readonly submit = true) {}

  async complete(request: Parameters<ChatCompletionService["complete"]>[0]) {
    this.calls += 1;
    if (!this.submit) {
      return new ChatCompletionResult({
        request,
        aiMessage: { type: "ai", content: "他倒在那里。" },
        finishReason: "stop",
      });
    }
    const toolCalls: ToolCall[] = [
      {
        id: randomUUID(),
        type: "function",
        function: { name: "submit_conditions", arguments: JSON.stringify(FACTS) },
      },
    ];
    return new ChatCompletionResult({
      request,
      aiMessage: { type: "ai", content: "", toolCalls },
      finishReason: "tool_calls",
      toolCalls,
    });
  }
}

describe("condition facts parser", () => {
  it("接受三句短事实", () => {
    expect(parseConditions(FACTS)).toEqual(FACTS);
    expect(parseConditions({ ...FACTS, posture: ` ${FACTS.posture} ` }).posture).toBe(
      FACTS.posture,
    );
  });

  it("拒绝空值、换行与超长", () => {
    expect(() => parseConditions({ ...FACTS, surface: "  " })).toThrow(/表面不能为空/);
    expect(() => parseConditions({ ...FACTS, posture: "仰面\n侧卧" })).toThrow(/单行/);
    expect(() => parseConditions({ ...FACTS, structure: "塌".repeat(81) })).toThrow(/不能超过/);
    expect(() => parseConditions({ posture: 1, surface: "有灰。", structure: "塌陷。" })).toThrow(
      /姿态不能为空/,
    );
  });

  it("三条事实都是世界面文本：不写编号与角色名", () => {
    expect(() => parseConditions({ ...FACTS, posture: "#12 仰面倒下。" })).toThrow(/不能包含/);
    expect(() => parseConditions({ ...FACTS, surface: "守烬人的灰。" }, ["守烬人"])).toThrow(
      /角色名/,
    );
  });
});

describe.skipIf(!testDatabaseUrl)("death conditions", () => {
  let handle: DatabaseHandle;

  beforeAll(async () => {
    handle = openDatabase("TEST_DATABASE_URL");
    await runMigrations(handle.db);
    await resetDomainData(handle.db);
    await seedDemoData(handle.db);
  });

  afterAll(async () => {
    await handle.pool.end();
  });

  /** 建局并把修士按成尸体；外观链路不参与，条件单独验。 */
  async function deadMonk(name: string) {
    const created = await createGame(handle.db, {
      username: DEMO_USER.username,
      name,
      world: TEST_WORLD,
    });
    const state = await getGameState(handle.db, created.game.slug);
    const monk = state.world.stages
      .flatMap((stage) => stage.actors)
      .find((actor) => actor.name === "提灯修士");
    if (!monk) {
      throw new Error("缺少提灯修士");
    }
    await handle.db.update(actors).set({ hp: 0 }).where(eq(actors.id, monk.id));
    return { created, monk };
  }

  it("writes the three facts once and reuses the row while memory is unchanged", async () => {
    const { created, monk } = await deadMonk("死亡条件测试局");
    const service = new ConditionService();

    const first = await refreshDeathConditions(handle.db, created.game.slug, monk.name, "strike", {
      service,
    });
    expect(first.ok).toBe(true);
    expect(first.reused).toBe(false);
    expect(service.calls).toBe(1);

    const state = await getGameState(handle.db, created.game.slug);
    const corpse = state.world.stages
      .flatMap((stage) => stage.actors)
      .find((actor) => actor.id === monk.id);
    expect(corpse?.conditions.life).toBe("dead");
    expect(corpse?.conditions.cause).toBe("strike");
    expect(corpse?.conditions.posture).toBe(FACTS.posture);
    expect(corpse?.conditions.surface).toBe(FACTS.surface);
    expect(corpse?.conditions.structure).toBe(FACTS.structure);

    // 记忆没变就是同一行：第二次不再调模型，也不追加历史。
    const second = await refreshDeathConditions(handle.db, created.game.slug, monk.name, "strike", {
      service,
    });
    expect(second.ok).toBe(true);
    expect(second.reused).toBe(true);
    expect(second.conditionId).toBe(first.conditionId);
    expect(service.calls).toBe(1);

    const rows = await handle.db
      .select()
      .from(actorConditions)
      .where(eq(actorConditions.actorId, monk.id));
    expect(rows).toHaveLength(2);
    expect(rows.filter((row) => row.supersededAt === null)).toHaveLength(1);
    const current = rows.find((row) => row.supersededAt === null);
    expect(current?.cause).toBe("strike");
    expect(current?.source).toBe("runtime");
    expect(current?.input.task).toBe("death");
    expect(current?.input.cause).toBe("strike");
  });

  it("falls back to a dead row without facts, then lets a later pass replace it", async () => {
    const { created, monk } = await deadMonk("死亡条件兜底测试局");

    const failed = await refreshDeathConditions(handle.db, created.game.slug, monk.name, "cleave", {
      service: new ConditionService(false),
    });
    expect(failed.ok).toBe(false);
    expect(failed.reason).toBeTruthy();

    const afterFallback = await getGameState(handle.db, created.game.slug);
    const corpse = afterFallback.world.stages
      .flatMap((stage) => stage.actors)
      .find((actor) => actor.id === monk.id);
    // 兜底不是「没写」：死了这件事必须在条件里，否则后两段会读成活人的空条件。
    expect(corpse?.conditions.life).toBe("dead");
    expect(corpse?.conditions.cause).toBe("cleave");
    expect(corpse?.conditions.posture).toBeNull();

    const recovered = await refreshDeathConditions(
      handle.db,
      created.game.slug,
      monk.name,
      "cleave",
      { service: new ConditionService() },
    );
    expect(recovered.ok).toBe(true);
    expect(recovered.conditionId).not.toBe(failed.conditionId);

    const rows = await handle.db
      .select()
      .from(actorConditions)
      .where(eq(actorConditions.actorId, monk.id));
    expect(rows).toHaveLength(3);
    expect(rows.filter((row) => row.supersededAt === null)).toHaveLength(1);
  });
});
