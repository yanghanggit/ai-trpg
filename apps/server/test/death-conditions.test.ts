import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import "../src/db/env";
import { eq } from "drizzle-orm";
import { type DatabaseHandle, openDatabase } from "../src/db/connect";
import { resetDomainData, seedDemoData } from "../src/db/maintenance";
import { runMigrations } from "../src/db/migrate";
import { actorConditions, actors } from "../src/db/schema";
import { createGame, getGameState, parseCondition, refreshDeathConditions } from "../src/game";
import { DEMO_USER } from "../src/identity";
import { ChatCompletionResult, type ChatCompletionService, type ToolCall } from "../src/llm";
import { TEST_WORLD } from "./test-world";

const testDatabaseUrl = process.env.TEST_DATABASE_URL?.trim();

const CONDITION = "仰面倒在石阶上，一条腿蜷着，斗篷边缘烧焦，肋侧的轮廓塌下去一块。";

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
        function: {
          name: "submit_conditions",
          arguments: JSON.stringify({ condition: CONDITION }),
        },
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

describe("condition parser", () => {
  it("接受一段事实并去掉首尾空白", () => {
    expect(parseCondition({ condition: ` ${CONDITION} ` })).toBe(CONDITION);
  });

  it("拒绝空值、换行与超长", () => {
    expect(() => parseCondition({ condition: "  " })).toThrow(/不能为空/);
    expect(() => parseCondition({ condition: "仰面\n侧卧" })).toThrow(/单行/);
    expect(() => parseCondition({ condition: "塌".repeat(241) })).toThrow(/不能超过/);
    expect(() => parseCondition({ condition: 1 })).toThrow(/不能为空/);
  });

  it("是世界面文本：不写编号与角色名", () => {
    expect(() => parseCondition({ condition: "#12 仰面倒下。" })).toThrow(/不能包含/);
    expect(() => parseCondition({ condition: "守烬人的灰覆在脸上。" }, ["守烬人"])).toThrow(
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

  async function corpseOf(slug: string, actorId: string) {
    const state = await getGameState(handle.db, slug);
    return state.world.stages.flatMap((stage) => stage.actors).find((a) => a.id === actorId);
  }

  it("writes one row for one piece of text and keeps it while the text is unchanged", async () => {
    const { created, monk } = await deadMonk("死亡条件测试局");
    const service = new ConditionService();

    const first = await refreshDeathConditions(handle.db, created.game.slug, monk.name, "strike", {
      service,
    });
    expect(first.ok).toBe(true);
    expect(first.conditionId).toBeTruthy();
    expect(service.calls).toBe(1);
    expect((await corpseOf(created.game.slug, monk.id))?.conditions?.text).toBe(CONDITION);

    // 再跑一次是再推理一次，但文本没变就是同一行：不追加历史。
    const second = await refreshDeathConditions(handle.db, created.game.slug, monk.name, "strike", {
      service,
    });
    expect(second.ok).toBe(true);
    expect(second.conditionId).toBe(first.conditionId);
    expect(service.calls).toBe(2);

    const rows = await handle.db
      .select()
      .from(actorConditions)
      .where(eq(actorConditions.actorId, monk.id));
    expect(rows).toHaveLength(1);
    expect(rows[0]?.source).toBe("runtime");
  });

  it("leaves no row when the model refuses, and a later pass can still write one", async () => {
    const { created, monk } = await deadMonk("死亡条件无兜底测试局");

    const failed = await refreshDeathConditions(handle.db, created.game.slug, monk.name, "cleave", {
      service: new ConditionService(false),
    });
    expect(failed.ok).toBe(false);
    expect(failed.reason).toBeTruthy();
    expect(failed.conditionId).toBeNull();

    // 没写就是没写：不留「只有 dead」的兜底行，死亡由 hp 表达。
    expect((await corpseOf(created.game.slug, monk.id))?.conditions).toBeNull();

    const recovered = await refreshDeathConditions(
      handle.db,
      created.game.slug,
      monk.name,
      "cleave",
      { service: new ConditionService() },
    );
    expect(recovered.ok).toBe(true);
    expect(recovered.conditionId).toBeTruthy();
    expect((await corpseOf(created.game.slug, monk.id))?.conditions?.text).toBe(CONDITION);

    const rows = await handle.db
      .select()
      .from(actorConditions)
      .where(eq(actorConditions.actorId, monk.id));
    expect(rows).toHaveLength(1);
  });
});
