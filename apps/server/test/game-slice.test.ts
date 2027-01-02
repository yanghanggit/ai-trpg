import { randomUUID } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { TURN_LIMITS } from "../src/game/actions/actor/turn-limits";
import { DEVELOPER_USER } from "../src/identity";
import { TEST_WORLD, worldWithDefaultPlayerActor } from "./test-world";
import "../src/db/env";
import { type DatabaseHandle, openDatabase } from "../src/db/connect";
import { resetDomainData, seedDevData } from "../src/db/maintenance";
import { runMigrations } from "../src/db/migrate";
import { applyActorPlan } from "../src/game/actor-plan";
import { runAgentTurn } from "../src/game/agents/actor-turn/turn";
import { formatForm } from "../src/game/agents/appearance/form";
import { createGame } from "../src/game/create-game";
import { getGameState } from "../src/game/game-state";
import type { ActorAction } from "../src/game/kernel/actor-action";
import { signatureSeqOf, stageSeqOf } from "../src/game/kernel/addressing/refs";
import type { ActorPlan } from "../src/game/kernel/plan/actor";
import { getGameMemories } from "../src/game/memory/store";
import { advanceAgentTurns } from "../src/game-ops/play";
import { snapshotGame } from "../src/game-ops/snapshot-game";
import type { ChatCompletionService } from "../src/llm/protocol";
import { ChatCompletionResult, type ToolCall } from "../src/llm/types";
import { loadSnapshot } from "../src/var-files/snapshot";
import { createGameWithoutActorControls } from "./engine-game";

const testDatabaseUrl = process.env.TEST_DATABASE_URL?.trim();

/** 挥击动作：十二个平级动作之一，由装备中的武器提供。 */
function strikeAction(targetSignatureSeq: ActorAction extends never ? never : number): ActorAction {
  return { kind: "strike", targetSignatureSeq: signatureSeqOf(targetSignatureSeq) };
}

const actorSeqOf = (state: Awaited<ReturnType<typeof getGameState>>, name: string) =>
  signatureSeqOf(
    state.world.stages.flatMap((stage) => stage.actors).find((actor) => actor.name === name)
      ?.signature.seq ?? 0,
  );

const stageSeqOfName = (state: Awaited<ReturnType<typeof getGameState>>, name: string) =>
  stageSeqOf(state.world.stages.find((stage) => stage.name === name)?.seq ?? 0);

/** 只记录本次请求暴露了哪些工具，然后提交一个 wait。 */
class ToolCaptureService implements ChatCompletionService {
  tools: string[] = [];
  input = "";

  async complete(request: Parameters<ChatCompletionService["complete"]>[0]) {
    this.tools = request.tools?.map((tool) => tool.function.name) ?? [];
    this.input = request.inputMessage;
    const toolCalls: ToolCall[] = [
      {
        id: randomUUID(),
        type: "function",
        function: { name: "wait", arguments: "{}" },
      },
      {
        id: randomUUID(),
        type: "function",
        function: { name: "finish_actor_turn", arguments: "{}" },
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

class SegmentLockService implements ChatCompletionService {
  readonly toolSets: string[][] = [];
  readonly toolOutputs: string[] = [];
  private step = 0;

  async complete(request: Parameters<ChatCompletionService["complete"]>[0]) {
    this.toolSets.push(request.tools?.map((tool) => tool.function.name) ?? []);
    const last = request.messages.at(-1);
    if (last?.type === "tool") {
      this.toolOutputs.push(last.content);
    }
    const name = this.step === 0 ? "wait" : "finish_actor_turn";
    const toolCalls: ToolCall[] = [
      { id: randomUUID(), type: "function", function: { name, arguments: "{}" } },
    ];
    this.step += 1;
    return new ChatCompletionResult({
      request,
      aiMessage: { type: "ai", content: "", toolCalls },
      finishReason: "tool_calls",
      toolCalls,
    });
  }
}

class ScriptedAgentService implements ChatCompletionService {
  private readonly plans: ActorPlan[];

  constructor(plans: ActorPlan[]) {
    this.plans = [...plans];
  }

  async complete(request: Parameters<ChatCompletionService["complete"]>[0]) {
    const plan = this.plans.shift();
    if (!plan) {
      throw new Error("脚本化 NPC 计划已耗尽");
    }
    // 动作形状与工具参数一致：把 kind 当工具名，其余字段直接作为参数。
    const toolCalls: ToolCall[] = plan.actions.map((action) => {
      const { kind, ...args } = action;
      return {
        id: randomUUID(),
        type: "function",
        function: { name: kind, arguments: JSON.stringify(args) },
      };
    });
    toolCalls.push({
      id: randomUUID(),
      type: "function",
      function: { name: "finish_actor_turn", arguments: "{}" },
    });
    return new ChatCompletionResult({
      request,
      aiMessage: { type: "ai", content: "", toolCalls },
      finishReason: "tool_calls",
      toolCalls,
    });
  }
}

describe.skipIf(!testDatabaseUrl)("memory-driven NPC slice", () => {
  let handle: DatabaseHandle;
  let snapshotRoot: string;

  beforeAll(async () => {
    handle = openDatabase("TEST_DATABASE_URL");
    await runMigrations(handle.db);
    await resetDomainData(handle.db);
    await seedDevData(handle.db);
    snapshotRoot = await mkdtemp(join(tmpdir(), "ai-trpg-agent-slice-"));
  });

  afterAll(async () => {
    await handle.pool.end();
    await rm(snapshotRoot, { recursive: true, force: true });
  });

  it("runs two NPCs from isolated memory, lets them speak and move", async () => {
    const created = await createGameWithoutActorControls(handle.db, {
      username: DEVELOPER_USER.username,
      name: "灰烬测试局",
      world: TEST_WORLD,
    });

    expect(created.world.stages).toHaveLength(2);
    expect(created.world.connections).toHaveLength(2);
    expect(created.world.stages.flatMap((stage) => stage.actors)).toHaveLength(3);
    expect(created.world.stages[0]?.actors.map((actor) => actor.name)).toEqual([
      "守烬人",
      "提灯修士",
    ]);
    expect(created.world.stages[1]?.actors.map((actor) => actor.name)).toEqual(["缄默抄经人"]);

    const service = new ScriptedAgentService([
      {
        actions: [
          {
            kind: "say",
            targetSignatureSeq: actorSeqOf(created, "提灯修士"),
            message: "你听见钟声了吗？",
          },
        ],
      },
      {
        actions: [
          {
            kind: "whisper",
            targetSignatureSeq: actorSeqOf(created, "守烬人"),
            message: "别回应它。",
          },
        ],
      },
      { actions: [{ kind: "move", targetStageSeq: stageSeqOfName(created, "断钟中殿") }] },
      { actions: [{ kind: "move", targetStageSeq: stageSeqOfName(created, "断钟中殿") }] },
    ]);

    const first = await runAgentTurn(handle.db, created.game.slug, "守烬人", service);
    expect(first.ok).toBe(true);
    expect(first.plan?.actions[0]).toMatchObject({ kind: "say" });

    const second = await runAgentTurn(handle.db, created.game.slug, "提灯修士", service);
    expect(second.ok).toBe(true);

    const third = await runAgentTurn(handle.db, created.game.slug, "守烬人", service);
    expect(third.ok).toBe(true);

    const fourth = await runAgentTurn(handle.db, created.game.slug, "提灯修士", service);
    expect(fourth.ok).toBe(true);

    const state = await getGameState(handle.db, created.game.slug);
    expect(state.game.version).toBe(4);
    expect(state.messages.map((message) => message.kind)).toEqual([
      "say",
      "whisper",
      "move",
      "move",
    ]);
    expect(state.messages[0]?.targetActorId).toBeTruthy();
    expect(state.messages[0]?.sourceActorId).toBeTruthy();
    expect(state.messages[1]?.targetActorId).toBeTruthy();
    expect(state.messages[2]?.targetActorId).toBeNull();
    const actorStages = state.world.stages.flatMap((stage) =>
      stage.actors.map((actor) => [actor.name, stage.name] as const),
    );
    expect(actorStages).toHaveLength(3);
    expect(actorStages).toEqual(
      expect.arrayContaining([
        ["缄默抄经人", "断钟中殿"],
        ["守烬人", "断钟中殿"],
        ["提灯修士", "断钟中殿"],
      ]),
    );

    const memories = await getGameMemories(handle.db, created.game.id);
    expect(memories).toHaveLength(6);
    expect(memories.some((memory) => memory.ownerType === "world")).toBe(true);
    const keeper = memories.find((memory) => memory.name === "守烬人");
    const monk = memories.find((memory) => memory.name === "提灯修士");
    const scribe = memories.find((memory) => memory.name === "缄默抄经人");
    expect(scribe?.messages[0]?.type).toBe("system");
    expect(keeper?.messages[0]?.type).toBe("system");
    expect(monk?.messages[0]?.type).toBe("system");
    expect(
      keeper?.messages.some((message) =>
        message.content.includes("提灯修士对你耳语（舞台：灰烬门廊）：别回应它。"),
      ),
    ).toBe(true);
    expect(
      monk?.messages.some((message) =>
        message.content.includes("守烬人对你说（舞台：灰烬门廊）：你听见钟声了吗？"),
      ),
    ).toBe(true);
    // 过程轨迹不进长期记忆：loop 的 tool 调用与任务提示词只留在轨迹里。
    expect(keeper?.messages.some((message) => message.type === "tool")).toBe(false);
    expect(
      keeper?.messages.some((message) =>
        message.content.includes("提灯修士从「拱门」进入了断钟中殿"),
      ),
    ).toBe(true);

    const result = await snapshotGame(handle.db, created.game.slug, {
      root: snapshotRoot,
      action: "agent",
    });
    expect(result.snapshot.manifest).toMatchObject({
      source: "db",
      dbVersion: 4,
      contentVersion: TEST_WORLD.contentVersion,
    });
    expect(result.snapshot.manifest.parts).toEqual(
      expect.arrayContaining([
        "game.json",
        "messages.json",
        "memories/守烬人.json",
        "memories/守烬人.meta.json",
        "memories/提灯修士.json",
        "memories/提灯修士.meta.json",
        "memories/缄默抄经人.json",
        "memories/缄默抄经人.meta.json",
      ]),
    );

    const loaded = await loadSnapshot(result.snapshot.path);
    expect(loaded.parts["memories/守烬人.json"]).toBeDefined();
    // 四个动作对应四条消息；建局不再写开场旁白。
    expect(loaded.session).toHaveLength(4);
  });
  it("injects openingBriefing as the actor's first human memory message", async () => {
    const world = {
      ...TEST_WORLD,
      actors: TEST_WORLD.actors.map((actor) =>
        actor.name === "守烬人"
          ? {
              ...actor,
              openingBriefing: "守住灰烬门廊，不要让陌生人靠近断钟。",
            }
          : actor,
      ),
    };
    const created = await createGameWithoutActorControls(handle.db, {
      username: DEVELOPER_USER.username,
      name: "开局简报测试局",
      world,
    });

    const memories = await getGameMemories(handle.db, created.game.id);
    const keeper = memories.find((memory) => memory.name === "守烬人");
    const monk = memories.find((memory) => memory.name === "提灯修士");
    // 简报之后还有一条引擎写的开局观察：你在哪、同舞台有谁。
    expect(keeper?.messages.map((message) => message.type)).toEqual(["system", "human", "human"]);
    expect(keeper?.messages[1]?.content).toContain("# 本局开局简报");
    expect(keeper?.messages[1]?.content).toContain("守住灰烬门廊，不要让陌生人靠近断钟。");
    expect(keeper?.messages[1]?.metadata).toMatchObject({ kind: "actor_opening_briefing" });
    expect(keeper?.messages[2]?.content).toContain("# 本局开局处境");
    expect(keeper?.messages[2]?.metadata).toMatchObject({ kind: "actor_opening_observation" });
    expect(monk?.messages.map((message) => message.type)).toEqual(["system", "human"]);
    expect(monk?.messages[1]?.content).toContain("# 本局开局处境");
  });

  it("materializes skill actions into the actor at creation", async () => {
    const created = await createGameWithoutActorControls(handle.db, {
      username: DEVELOPER_USER.username,
      name: "技艺物化测试局",
      world: TEST_WORLD,
    });
    const keeper = created.world.stages
      .flatMap((stage) => stage.actors)
      .find((actor) => actor.name === "守烬人");
    // 技艺是内容层的写法：物化后角色自己就带着这两个动作。
    expect(keeper?.actions).toEqual(expect.arrayContaining(["examine", "steal"]));
    // 内容侧没有重复声明：actions 里没有它们，来源只有技艺。
    const contentKeeper = TEST_WORLD.actors.find((actor) => actor.name === "守烬人");
    expect([...(contentKeeper?.actions ?? [])] as string[]).not.toContain("steal");
    expect(contentKeeper?.proficiencies?.[0]?.actions).toEqual(["examine", "steal"]);
  });

  it("暂存动作后下一次迭代只保留同类动作工具，回执写明动作段已锁定", async () => {
    const created = await createGameWithoutActorControls(handle.db, {
      username: DEVELOPER_USER.username,
      name: "动作段锁定测试局",
      world: TEST_WORLD,
    });
    const service = new SegmentLockService();
    const turn = await runAgentTurn(handle.db, created.game.slug, "守烬人", service);

    expect(turn.ok).toBe(true);
    expect(service.toolSets[0]).toEqual(
      expect.arrayContaining([
        "wait",
        "move",
        "equip",
        "strike",
        "say",
        "look_stage",
        "finish_actor_turn",
      ]),
    );
    // wait 属于位置类：第二次推理只留位置类动作（wait、move）、对话、查询与终结。
    expect(service.toolSets[1]).toEqual(
      expect.arrayContaining([
        "wait",
        "move",
        "say",
        "look_stage",
        "get_self",
        "finish_actor_turn",
      ]),
    );
    expect(service.toolSets[1]).not.toContain("strike");
    expect(service.toolSets[1]).not.toContain("equip");
    expect(service.toolSets[1]).not.toContain("loot");
    expect(service.toolOutputs.join("\n")).toContain("动作段已锁定为位置类");
  });

  it("only exposes actions the actor is allowed to use", async () => {
    const world = {
      ...TEST_WORLD,
      actors: TEST_WORLD.actors.map((actor) => {
        if (actor.name === "提灯修士") {
          return { ...actor, actions: [...actor.actions, "loot" as const] };
        }
        if (actor.name === "缄默抄经人") {
          return {
            ...actor,
            actions: ["say", "whisper", "announce", "move", "wait"] as const,
            items: [],
            equipment: {},
          };
        }
        return actor;
      }),
    };
    const created = await createGameWithoutActorControls(handle.db, {
      username: DEVELOPER_USER.username,
      name: "能力过滤测试局",
      world,
    });

    const keeperService = new ToolCaptureService();
    await runAgentTurn(handle.db, created.game.slug, "守烬人", keeperService);
    expect(keeperService.tools).toContain("say");
    expect(keeperService.tools).toContain("strike");
    // 肉搏是固有动作，与武器装备无关。
    expect(keeperService.tools).toContain("brawl");
    // 探囊把查看随身道具与偷窃成对给出。
    expect(keeperService.tools).toContain("steal");
    expect(keeperService.tools).toContain("examine");
    expect(keeperService.tools).toContain("loot");
    expect(keeperService.input).toContain("loot");
    expect(keeperService.input).toContain("examine");
    expect(keeperService.input).toContain("查看同舞台目标随身携带的全部道具");
    // 察觉与代价写在任务提示词里：工具描述不再替别的工具或编排说话。
    expect(keeperService.input).toContain("查看会惊动目标");
    expect(keeperService.input).not.toContain("在场的人都看得见");
    expect(keeperService.tools).toContain("get_self");
    expect(keeperService.tools).toContain("get_self_detail");
    expect(keeperService.tools).not.toContain("get_actor");
    expect(keeperService.tools).not.toContain("get_stats");
    expect(keeperService.tools).not.toContain("get_items");
    expect(keeperService.tools).toContain("query");
    // 会操作道具的人类能自己穿脱装备。
    expect(keeperService.tools).toContain("equip");
    expect(keeperService.tools).toContain("unequip");
    // 玩家专属的目标态换装不进模型工具表：模型只有兜底的命令式两条。
    expect(keeperService.tools).not.toContain("wear");
    // 读写提交是一个协议：四类额度先写清、只读可并发、提交与动作同回复。
    expect(keeperService.input).toContain("约束：最多 4 句对话、8 条认知、5 次推理；");
    expect(keeperService.input).toContain("可以放在同一次回复里");
    expect(keeperService.input).toContain("finish_actor_turn 与动作工具在同一回复里调用");
    expect(keeperService.input).not.toContain("可以分多次调用");

    // 只会搜尸体、没有探囊的角色：有 loot 与装备动作，但没有查看与偷窃。
    const corpseService = new ToolCaptureService();
    await runAgentTurn(handle.db, created.game.slug, "提灯修士", corpseService);
    expect(corpseService.tools).toContain("say");
    expect(corpseService.tools).toContain("brawl");
    expect(corpseService.tools).toContain("loot");
    expect(corpseService.tools).not.toContain("steal");
    expect(corpseService.tools).not.toContain("examine");
    expect(corpseService.input).toContain("loot");
    expect(corpseService.input).not.toContain("查看同舞台目标随身携带的全部道具");
    expect(corpseService.tools).toContain("equip");
    expect(corpseService.tools).toContain("unequip");
    // 没有武器，武器动作借不出来。
    expect(corpseService.tools).not.toContain("strike");
    expect(corpseService.tools).toContain("query");

    // 既没有武器也没有肉搏、只剩对话与移动的角色：工具表如实收走攻击与操作。
    const muteService = new ToolCaptureService();
    await runAgentTurn(handle.db, created.game.slug, "缄默抄经人", muteService);
    expect(muteService.tools).toContain("say");
    expect(muteService.tools).toContain("query");
    expect(muteService.tools).not.toContain("examine");
    expect(muteService.input).not.toContain("examine");
    expect(muteService.tools).not.toContain("equip");
    expect(muteService.tools).not.toContain("unequip");
    expect(muteService.tools).not.toContain("wear");
    expect(muteService.tools).not.toContain("strike");
    expect(muteService.tools).not.toContain("brawl");
    expect(muteService.tools).not.toContain("pickup");
    expect(muteService.tools).not.toContain("give");
    expect(muteService.tools).not.toContain("use");
    expect(muteService.tools).not.toContain("steal");
  });

  it("rejects a plan with more actions than the per-turn cap", async () => {
    const created = await createGameWithoutActorControls(handle.db, {
      username: DEVELOPER_USER.username,
      name: "行动条数上限测试局",
      world: TEST_WORLD,
    });
    const keeper = created.world.stages
      .flatMap((stage) => stage.actors)
      .find((actor) => actor.name === "守烬人");
    expect(keeper).toBeDefined();

    const result = await applyActorPlan(
      handle.db,
      created.game.id,
      keeper?.id as string,
      {
        actions: [{ kind: "wait" }, { kind: "wait" }],
      },
      true,
    );
    expect(result.ok).toBe(false);
    expect(result.rejection).toContain(`本回合位置类最多 ${TURN_LIMITS.position} 个动作`);
    expect(result.plan).toEqual({ actions: [{ kind: "wait" }, { kind: "wait" }] });

    const state = await getGameState(handle.db, created.game.slug);
    expect(state.game.version).toBe(0);
    // 建局不写任何开场消息，被拒绝的计划也不落地。
    expect(state.messages).toEqual([]);

    const memories = await getGameMemories(handle.db, created.game.id);
    const keeperMemory = memories.find((memory) => memory.name === "守烬人");
    expect(
      keeperMemory?.messages.some((message) =>
        message.content.includes(`本回合位置类最多 ${TURN_LIMITS.position} 个动作`),
      ),
    ).toBe(true);
  });

  it("对话动作不占非对话名额：一个回合可以连说几句", async () => {
    const created = await createGameWithoutActorControls(handle.db, {
      username: DEVELOPER_USER.username,
      name: "对话连说测试局",
      world: TEST_WORLD,
    });
    const keeper = created.world.stages
      .flatMap((stage) => stage.actors)
      .find((actor) => actor.name === "守烬人");
    expect(keeper).toBeDefined();

    const result = await applyActorPlan(
      handle.db,
      created.game.id,
      keeper?.id as string,
      {
        actions: [
          { kind: "wait" },
          { kind: "announce", message: "第一句。" },
          { kind: "announce", message: "第二句。" },
        ],
      },
      true,
    );
    expect(result.ok).toBe(true);

    const state = await getGameState(handle.db, created.game.slug);
    // 三件事仍是一个回合：时钟只走一格。
    expect(state.game.turnClock).toBe(1);
    const said = state.messages.map((message) => message.content).join("\n");
    expect(said).toContain("第一句。");
    expect(said).toContain("第二句。");
  });

  it("位移恒排最后：其余动作按出发舞台落账，落点指向目的地", async () => {
    const created = await createGameWithoutActorControls(handle.db, {
      username: DEVELOPER_USER.username,
      name: "多动作顺序测试局",
      world: TEST_WORLD,
    });
    const gate = created.world.stages.find((stage) => stage.name === "灰烬门廊");
    const hall = created.world.stages.find((stage) => stage.name === "断钟中殿");
    const keeper = created.world.stages
      .flatMap((stage) => stage.actors)
      .find((actor) => actor.name === "守烬人");
    expect(gate && hall && keeper).toBeDefined();

    const result = await applyActorPlan(
      handle.db,
      created.game.id,
      keeper?.id as string,
      {
        actions: [
          {
            kind: "say",
            targetSignatureSeq: actorSeqOf(created, "提灯修士"),
            message: "我去断钟那边。",
          },
          { kind: "move", targetStageSeq: stageSeqOfName(created, "断钟中殿") },
          { kind: "announce", message: "这口钟空了。" },
        ],
      },
      true,
    );
    expect(result.rejection).toBeUndefined();
    expect(result.ok).toBe(true);
    expect(result.stage?.id).toBe(hall?.id);

    const state = await getGameState(handle.db, created.game.slug);
    expect(state.game.turnClock).toBe(1);
    expect(state.messages.map((message) => message.kind)).toEqual(["say", "announce", "move"]);
    expect(
      state.messages.find((message) => message.content.includes("我去断钟那边"))?.stageId,
    ).toBe(gate?.id);
    expect(state.messages.find((message) => message.content.includes("这口钟空了"))?.stageId).toBe(
      gate?.id,
    );
    expect(state.messages.find((message) => message.kind === "move")?.stageId).toBe(hall?.id);
  });

  it("位移后不能对目的地目标行动：规范化后按出发舞台解析", async () => {
    const created = await createGameWithoutActorControls(handle.db, {
      username: DEVELOPER_USER.username,
      name: "位移后目标解析测试局",
      world: TEST_WORLD,
    });
    const keeper = created.world.stages
      .flatMap((stage) => stage.actors)
      .find((actor) => actor.name === "守烬人");

    const result = await applyActorPlan(
      handle.db,
      created.game.id,
      keeper?.id as string,
      {
        actions: [
          { kind: "move", targetStageSeq: stageSeqOfName(created, "断钟中殿") },
          {
            kind: "say",
            targetSignatureSeq: actorSeqOf(created, "缄默抄经人"),
            message: "你看见钟摆了吗？",
          },
        ],
      },
      true,
    );
    expect(result.ok).toBe(false);
    expect(result.rejection).toContain("当前舞台内找不到这个目标序号");
  });

  it("对话超过额度时整份拒绝，不落任何一句", async () => {
    const created = await createGameWithoutActorControls(handle.db, {
      username: DEVELOPER_USER.username,
      name: "对话条数上限测试局",
      world: TEST_WORLD,
    });
    const keeper = created.world.stages
      .flatMap((stage) => stage.actors)
      .find((actor) => actor.name === "守烬人");
    expect(keeper).toBeDefined();

    const plan = {
      actions: Array.from({ length: TURN_LIMITS.dialogue + 1 }, (_, index) => ({
        kind: "announce" as const,
        message: `第 ${index + 1} 句。`,
      })),
    };
    const result = await applyActorPlan(
      handle.db,
      created.game.id,
      keeper?.id as string,
      plan,
      true,
    );
    expect(result.ok).toBe(false);
    expect(result.rejection).toContain(`本回合最多 ${TURN_LIMITS.dialogue} 句对话`);

    const state = await getGameState(handle.db, created.game.slug);
    expect(state.game.turnClock).toBe(0);
    expect(state.messages).toEqual([]);
  });

  it("落账被拒的 actor 回合仍带着提交的计划", async () => {
    const created = await createGameWithoutActorControls(handle.db, {
      username: DEVELOPER_USER.username,
      name: "落账被拒计划测试局",
      world: TEST_WORLD,
    });
    const plan: ActorPlan = {
      actions: [{ kind: "say", targetSignatureSeq: signatureSeqOf(9999), message: "有人吗。" }],
    };
    const result = await runAgentTurn(
      handle.db,
      created.game.slug,
      "守烬人",
      new ScriptedAgentService([plan]),
    );
    expect(result.ok).toBe(false);
    expect(result.loopSuccess).toBe(true);
    expect(result.plan).toEqual(plan);
  });

  it("未调用 finish_actor_turn 时暂存动作作废，按 wait 兜底并写入记忆提醒", async () => {
    const created = await createGameWithoutActorControls(handle.db, {
      username: DEVELOPER_USER.username,
      name: "迭代耗尽测试局",
      world: TEST_WORLD,
    });
    const gateId = created.world.stages.find((stage) => stage.name === "灰烬门廊")?.id;
    const hallSeq = stageSeqOfName(created, "断钟中殿");

    // 暂存一个 move 后从不调 finish_actor_turn：迭代耗尽时该动作作废，不能真的移动。
    class NoSubmitService implements ChatCompletionService {
      async complete(request: Parameters<ChatCompletionService["complete"]>[0]) {
        const toolCalls: ToolCall[] = [
          {
            id: randomUUID(),
            type: "function",
            function: { name: "move", arguments: JSON.stringify({ targetStageSeq: hallSeq }) },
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

    const result = await runAgentTurn(
      handle.db,
      created.game.slug,
      "守烬人",
      new NoSubmitService(),
      { maxIterations: 1 },
    );
    expect(result.loopSuccess).toBe(false);
    expect(result.ok).toBe(true);
    expect(result.plan?.actions.map((action) => action.kind)).toEqual(["wait"]);

    const state = await getGameState(handle.db, created.game.slug);
    expect(state.game.version).toBe(1);
    expect(state.messages.map((message) => message.kind)).toEqual(["wait"]);
    const keeperStage = state.world.stages.find((stage) =>
      stage.actors.some((actor) => actor.name === "守烬人"),
    );
    expect(keeperStage?.id).toBe(gateId);

    const memories = await getGameMemories(handle.db, created.game.id);
    const keeperMemory = memories.find((memory) => memory.name === "守烬人");
    expect(keeperMemory?.messages.at(-1)?.content).toContain(
      "没有调用 finish_actor_turn，暂存的行动与认知已作废",
    );
  });

  it("空计划终结按 wait 兜底并提醒显式提交 wait", async () => {
    const created = await createGameWithoutActorControls(handle.db, {
      username: DEVELOPER_USER.username,
      name: "空计划兜底测试局",
      world: TEST_WORLD,
    });

    class EmptyFinishService implements ChatCompletionService {
      async complete(request: Parameters<ChatCompletionService["complete"]>[0]) {
        const toolCalls: ToolCall[] = [
          {
            id: randomUUID(),
            type: "function",
            function: { name: "finish_actor_turn", arguments: "{}" },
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

    const result = await runAgentTurn(
      handle.db,
      created.game.slug,
      "守烬人",
      new EmptyFinishService(),
      { maxIterations: 1 },
    );
    expect(result.ok).toBe(true);
    expect(result.plan?.actions.map((action) => action.kind)).toEqual(["wait"]);

    const state = await getGameState(handle.db, created.game.slug);
    expect(state.game.version).toBe(1);
    expect(state.messages.map((message) => message.kind)).toEqual(["wait"]);
    const memories = await getGameMemories(handle.db, created.game.id);
    const keeperMemory = memories.find((memory) => memory.name === "守烬人");
    expect(keeperMemory?.messages.at(-1)?.content).toContain("原地观望请显式提交 wait");
  });

  it("emits a public event for wait", async () => {
    const created = await createGameWithoutActorControls(handle.db, {
      username: DEVELOPER_USER.username,
      name: "等待事件测试局",
      world: TEST_WORLD,
    });
    const service = new ScriptedAgentService([{ actions: [{ kind: "wait" }] }]);

    // 击杀之后的登记与宣布归编排层，所以这里走服务层的回合入口。
    const { results } = await advanceAgentTurns(
      handle.db,
      created.game.slug,
      { actors: ["守烬人"] },
      { service, inferenceService: service },
    );
    expect(results[0]?.ok).toBe(true);

    const state = await getGameState(handle.db, created.game.slug);
    expect(state.game.version).toBe(1);
    expect(state.messages.map((message) => message.kind)).toEqual(["wait"]);
    expect(state.messages[0]?.content).toContain("守烬人留在原地");

    const memories = await getGameMemories(handle.db, created.game.id);
    const monk = memories.find((memory) => memory.name === "提灯修士");
    expect(
      monk?.messages.some((message) => message.content.includes("守烬人留在原地，继续观察四周。")),
    ).toBe(true);
  });

  it("keeps a temporary hint in this turn's input only, never in memory", async () => {
    const created = await createGameWithoutActorControls(handle.db, {
      username: DEVELOPER_USER.username,
      name: "临时指示测试局",
      world: TEST_WORLD,
    });
    const hint = "这一回合只观察北侧门洞，不说话。";
    const first = new ToolCaptureService();
    const { results } = await advanceAgentTurns(
      handle.db,
      created.game.slug,
      { actors: ["守烬人"], hint },
      { service: first, inferenceService: first },
    );
    expect(results[0]?.ok).toBe(true);
    expect(first.input).toContain(`## 本回合临时指示\n${hint}`);

    const memories = await getGameMemories(handle.db, created.game.id);
    expect(
      memories.some((memory) => memory.messages.some((message) => message.content.includes(hint))),
    ).toBe(false);

    const second = new ToolCaptureService();
    await advanceAgentTurns(
      handle.db,
      created.game.slug,
      { actors: ["守烬人"] },
      { service: second, inferenceService: second },
    );
    expect(second.input).not.toContain("本回合临时指示");
    expect(second.input).not.toContain(hint);
  });

  it("applies strike using damage and block, and writes combat feedback", async () => {
    const created = await createGameWithoutActorControls(handle.db, {
      username: DEVELOPER_USER.username,
      name: "攻击测试局",
      world: TEST_WORLD,
    });
    const service = new ScriptedAgentService([
      { actions: [strikeAction(actorSeqOf(created, "提灯修士"))] },
    ]);

    // 击杀之后的登记与宣布归编排层，所以这里走服务层的回合入口。
    const { results } = await advanceAgentTurns(
      handle.db,
      created.game.slug,
      { actors: ["守烬人"] },
      { service, inferenceService: service },
    );
    expect(results[0]?.ok).toBe(true);

    const state = await getGameState(handle.db, created.game.slug);
    expect(state.game.version).toBe(1);
    expect(state.messages.map((message) => message.kind)).toEqual(["strike"]);
    // 守烬人装备了裂齿短刃：6（力量现算的伤害）+ 3（武器终值）- 3（修士装备格挡）= 6 点伤害。
    expect(state.messages[0]?.content).toContain(
      "守烬人对提灯修士挥击（使用裂齿短刃），造成6点伤害",
    );
    expect(state.messages[0]?.targetActorId).toBeTruthy();
    expect(state.messages[0]?.sourceActorId).toBeTruthy();

    const monkState = state.world.stages
      .flatMap((stage) => stage.actors)
      .find((actor) => actor.name === "提灯修士");
    expect(monkState?.hp).toBe(4);

    const memories = await getGameMemories(handle.db, created.game.id);
    const keeper = memories.find((memory) => memory.name === "守烬人");
    const monk = memories.find((memory) => memory.name === "提灯修士");
    expect(
      keeper?.messages.some((message) =>
        message.content.includes("提灯修士挥击（使用裂齿短刃），造成6点伤害"),
      ),
    ).toBe(true);
    expect(
      monk?.messages.some((message) =>
        message.content.includes("守烬人对你挥击（使用裂齿短刃），造成6点伤害；你剩余 HP 4/10。"),
      ),
    ).toBe(true);
  });

  it("materializes stage items and keeps the default player actor in its opening stage", async () => {
    const relic = {
      key: "test-relic",
      name: "测试遗物",
      look: "一件用来验证物化的遗物。",
      kind: "special" as const,
      count: 1,
    };
    const world = {
      ...TEST_WORLD,
      stages: TEST_WORLD.stages.map((stage) =>
        stage.key === "gate"
          ? {
              ...stage,
              zones: (stage.zones ?? []).map((zone, zoneIndex) =>
                zoneIndex === 0 ? { ...zone, items: [...(zone.items ?? []), relic] } : zone,
              ),
            }
          : stage,
      ),
    };
    const created = await createGameWithoutActorControls(handle.db, {
      username: DEVELOPER_USER.username,
      name: "舞台道具物化测试局",
      world,
    });
    const gate = created.world.stages.find((stage) => stage.key === "gate");
    const keeper = created.world.stages
      .flatMap((stage) => stage.actors)
      .find((actor) => actor.name === "守烬人");
    expect(gate?.zones.flatMap((zone) => zone.items).map((item) => [item.name, item.kind])).toEqual(
      [["测试遗物", "special"]],
    );
    expect(gate?.actors.map((actor) => actor.name)).toContain("守烬人");
    expect(keeper?.isDefaultPlayerActor).toBe(true);
    // 建局不写开场消息：玩家从舞台 environment 与角色自己的记忆里拼出开场。
    expect(created.messages).toEqual([]);
  });

  it("marks a killed actor as dead and refuses to run its NPC loop", async () => {
    const world = {
      ...TEST_WORLD,
      actors: TEST_WORLD.actors.map((actor) =>
        actor.name === "提灯修士"
          ? { ...actor, hp: 1, stats: { ...actor.stats, maxHp: 1, block: 0 } }
          : actor,
      ),
    };
    const created = await createGameWithoutActorControls(handle.db, {
      username: DEVELOPER_USER.username,
      name: "死亡测试局",
      world,
    });
    const service = new ScriptedAgentService([
      { actions: [strikeAction(actorSeqOf(created, "提灯修士"))] },
    ]);

    // 击杀之后的登记与宣布归编排层，所以这里走服务层的回合入口。
    const { results } = await advanceAgentTurns(
      handle.db,
      created.game.slug,
      { actors: ["守烬人"] },
      { service, inferenceService: service },
    );
    expect(results[0]?.ok).toBe(true);

    const state = await getGameState(handle.db, created.game.slug);
    expect(state.messages[1]?.content).toContain("提灯修士倒下了");
    const monk = state.world.stages
      .flatMap((stage) => stage.actors)
      .find((actor) => actor.name === "提灯修士");
    expect(monk?.hp).toBe(0);

    await expect(
      runAgentTurn(handle.db, created.game.slug, "提灯修士", new ScriptedAgentService([])),
    ).rejects.toThrow("已死亡");
  });

  it("notifies the world when the player-controlled actor dies", async () => {
    const world = worldWithDefaultPlayerActor(TEST_WORLD, "提灯修士", (actor) => ({
      ...actor,
      hp: 1,
      stats: { ...actor.stats, maxHp: 1, block: 0 },
    }));
    const created = await createGame(handle.db, {
      username: DEVELOPER_USER.username,
      name: "玩家控制角色死亡测试局",
      world,
    });
    const defaultPlayer = created.world.stages
      .flatMap((stage) => stage.actors)
      .find((actor) => actor.name === "提灯修士");
    expect(defaultPlayer?.isDefaultPlayerActor).toBe(true);

    const service = new ScriptedAgentService([
      { actions: [strikeAction(actorSeqOf(created, "提灯修士"))] },
    ]);
    // 击杀之后的登记与宣布归编排层，所以这里走服务层的回合入口。
    const { results } = await advanceAgentTurns(
      handle.db,
      created.game.slug,
      { actors: ["守烬人"] },
      { service, inferenceService: service },
    );
    expect(results[0]?.ok).toBe(true);

    const state = await getGameState(handle.db, created.game.slug);
    expect(state.game.status).toBe("active");
    const worldMemory = (await getGameMemories(handle.db, created.game.id)).find(
      (memory) => memory.ownerType === "world",
    );
    expect(
      worldMemory?.messages.some((message) => message.content.includes("# 玩家控制的角色死亡")),
    ).toBe(true);
  });

  it("runs one action per turn, so move then talk takes two turns", async () => {
    const created = await createGameWithoutActorControls(handle.db, {
      username: DEVELOPER_USER.username,
      name: "单动作回合测试局",
      world: TEST_WORLD,
    });

    const service = new ScriptedAgentService([
      { actions: [{ kind: "move", targetStageSeq: stageSeqOfName(created, "断钟中殿") }] },
      {
        actions: [
          {
            kind: "say",
            targetSignatureSeq: actorSeqOf(created, "缄默抄经人"),
            message: "你看见钟摆了吗？",
          },
        ],
      },
    ]);

    const moved = await runAgentTurn(handle.db, created.game.slug, "守烬人", service);
    expect(moved.ok).toBe(true);
    expect(moved.plan?.actions).toHaveLength(1);

    const talked = await runAgentTurn(handle.db, created.game.slug, "守烬人", service);
    expect(talked.ok).toBe(true);
    expect(talked.plan?.actions).toHaveLength(1);

    const state = await getGameState(handle.db, created.game.slug);
    expect(state.game.version).toBe(2);
    expect(state.messages.map((message) => message.kind)).toEqual(["move", "say"]);
    expect(state.messages[0]?.stageId).toBe(
      state.world.stages.find((stage) => stage.name === "断钟中殿")?.id,
    );
    expect(state.messages[1]?.targetActorId).toBeTruthy();
    expect(state.messages[1]?.stageId).toBe(
      state.world.stages.find((stage) => stage.name === "断钟中殿")?.id,
    );

    const keeperLocation = state.world.stages
      .flatMap((stage) => stage.actors.map((actor) => [actor.name, stage.name] as const))
      .find(([name]) => name === "守烬人");
    expect(keeperLocation?.[1]).toBe("断钟中殿");
  });

  it("drops the second action when a plan carries more than the cap", async () => {
    const created = await createGameWithoutActorControls(handle.db, {
      username: DEVELOPER_USER.username,
      name: "多余行动丢弃测试局",
      world: TEST_WORLD,
    });

    const service = new ScriptedAgentService([
      {
        actions: [
          { kind: "move", targetStageSeq: stageSeqOfName(created, "断钟中殿") },
          { kind: "wait" },
        ],
      },
    ]);

    const { results } = await advanceAgentTurns(
      handle.db,
      created.game.slug,
      { actors: ["守烬人"] },
      { service, inferenceService: service },
    );
    expect(results[0]?.ok).toBe(true);
    // 第二个动作在加入计划时就报错，计划里只留下第一个。
    expect(results[0]?.plan?.actions.map((action) => action.kind)).toEqual(["move"]);

    const state = await getGameState(handle.db, created.game.slug);
    expect(state.game.version).toBe(1);
    expect(state.messages.map((message) => message.kind)).toEqual(["move"]);
  });

  it("writes observer-specific communication and strike memory for a third actor", async () => {
    const world = {
      ...TEST_WORLD,
      actors: [
        ...TEST_WORLD.actors,
        {
          key: "bystander-b",
          stageKey: "gate",
          name: "旁听者",
          profile: "一个缩在门廊阴影里的无关者。",
          signature: {
            form: formatForm("人类", "瘦小，总把自己藏在阴影里。"),
            appearance: "只看得见一双贴在石墙后的眼睛。",
          },
          hp: 8,
          stats: { maxHp: 8, strength: 2, wisdom: 1, agility: 2, damage: 0, block: 0 },
          items: [],
          actions: ["say", "whisper", "move", "wait"] as const,
        },
      ],
      signatureNames: [
        ...(TEST_WORLD.signatureNames ?? []),
        { observer: "bystander-b", subject: "lantern-monk", name: "提灯修士" },
        { observer: "bystander-b", subject: "ember-keeper", name: "守烬人" },
        { observer: "ember-keeper", subject: "bystander-b", name: "旁听者" },
        { observer: "lantern-monk", subject: "bystander-b", name: "旁听者" },
        { observer: "silent-scribe", subject: "bystander-b", name: "旁听者" },
      ],
    };
    const game = await createGameWithoutActorControls(handle.db, {
      username: DEVELOPER_USER.username,
      name: "旁听测试局",
      world,
    });
    const service = new ScriptedAgentService([
      {
        actions: [
          {
            kind: "announce",
            message: "灰里有人。",
          },
        ],
      },
      {
        actions: [
          {
            kind: "say",
            targetSignatureSeq: actorSeqOf(game, "提灯修士"),
            message: "只对你说。",
          },
        ],
      },
      {
        actions: [
          {
            kind: "whisper",
            targetSignatureSeq: actorSeqOf(game, "提灯修士"),
            message: "别回头。",
          },
        ],
      },
      {
        actions: [strikeAction(actorSeqOf(game, "提灯修士"))],
      },
    ]);
    const announced = await runAgentTurn(handle.db, game.game.slug, "守烬人", service);
    expect(announced.ok).toBe(true);
    const targeted = await runAgentTurn(handle.db, game.game.slug, "守烬人", service);
    expect(targeted.ok).toBe(true);
    const whispered = await runAgentTurn(handle.db, game.game.slug, "守烬人", service);
    expect(whispered.ok).toBe(true);
    const strikeResult = await runAgentTurn(handle.db, game.game.slug, "守烬人", service);
    expect(strikeResult.ok).toBe(true);

    const memories = await getGameMemories(handle.db, game.game.id);
    const observer = memories.find((memory) => memory.name === "旁听者");
    const monk = memories.find((memory) => memory.name === "提灯修士");
    const scribe = memories.find((memory) => memory.name === "缄默抄经人");
    expect(
      observer?.messages.some((message) =>
        message.content.includes("守烬人公开说（舞台：灰烬门廊）：灰里有人。"),
      ),
    ).toBe(true);
    expect(
      observer?.messages.some((message) =>
        message.content.includes("守烬人对提灯修士说（舞台：灰烬门廊）：只对你说。"),
      ),
    ).toBe(true);
    expect(observer?.messages.some((message) => message.content.includes("别回头"))).toBe(false);
    expect(
      monk?.messages.some((message) =>
        message.content.includes("守烬人对你说（舞台：灰烬门廊）：只对你说。"),
      ),
    ).toBe(true);
    expect(
      monk?.messages.some((message) =>
        message.content.includes("守烬人对你耳语（舞台：灰烬门廊）：别回头。"),
      ),
    ).toBe(true);
    expect(
      observer?.messages.some((message) => message.content.includes("守烬人对提灯修士挥击")),
    ).toBe(true);
    expect(
      scribe?.messages.some((message) => message.content.includes("守烬人对提灯修士挥击")),
    ).toBe(false);
  });
});
