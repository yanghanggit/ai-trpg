import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import "../src/db/env";
import { type DatabaseHandle, openDatabase } from "../src/db/connect";
import { resetDomainData, seedDevData } from "../src/db/maintenance";
import { runMigrations } from "../src/db/migrate";
import { applyStagePlan } from "../src/game/agents/stage-turn/arbitrate";
import { runStageTurn } from "../src/game/agents/stage-turn/turn";
import { createGame } from "../src/game/create-game";
import { getGameState } from "../src/game/game-state";
import type { DeclaredActionKind } from "../src/game/kernel/actor-action";
import type { GameState } from "../src/game/kernel/game-state";
import type { StageAction, StageActionKind } from "../src/game/kernel/stage-action";
import { getGameMemories } from "../src/game/memory/store";
import { damageActor } from "../src/game/persistence/actors";
import { runStatusEffectPhase } from "../src/game/status-effects/tick";
import type { World } from "../src/game/world-definition/types";
import { DEVELOPER_USER } from "../src/identity";
import type { ChatCompletionService } from "../src/llm/protocol";
import { ChatCompletionResult, type ToolCall } from "../src/llm/types";
import { TEST_WORLD } from "./test-world";

const testDatabaseUrl = process.env.TEST_DATABASE_URL?.trim();

/** 门廊能施予一条看得见的「灰烬覆身」，另有一条看不见的「耳中余响」。 */
const ASH_COVER: {
  key: string;
  name: string;
  content: string;
  duration: number;
  appearance: string;
} = {
  key: "ash-cover",
  name: "灰烬覆身",
  content: "灰落在皮肤与衣料上，抖不掉，也擦不净。",
  duration: 4,
  appearance: "肩头与发间覆着一层灰白，动作带起细灰。",
};

const SILENT_ECHO = {
  key: "silent-echo",
  name: "耳中余响",
  content: "断钟的余响留在耳中，别的声响都退远了。",
  duration: 2,
};

const ENABLED_WORLD: World = {
  ...TEST_WORLD,
  stages: TEST_WORLD.stages.map((stage) =>
    stage.key === "gate"
      ? {
          ...stage,
          actions: [...stage.actions, "add_status_effect"] satisfies StageActionKind[],
          // 效果定义随开场简报进记忆：舞台没有单独的效果目录。
          openingBriefing: [
            {
              key: "task",
              label: "这一回合要做的",
              value: `灰落满门廊：给在场的人施予「${ASH_COVER.name}」与「${SILENT_ECHO.name}」。施予时照抄 key、名字、规则文本、时长与可见外观。`,
            },
          ],
        }
      : stage,
  ),
};

/** 既没声明能力也没声明目录的舞台。 */
const NO_CATALOG_WORLD: World = TEST_WORLD;

function call(name: string, args: Record<string, unknown> = {}): ToolCall {
  return {
    id: randomUUID(),
    type: "function",
    function: { name, arguments: JSON.stringify(args) },
  };
}

/** 一个回合里返回给定调用；同时记录本回合暴露的工具与输入。 */
class ScriptedService implements ChatCompletionService {
  tools: string[] = [];
  toolsJson = "";
  input = "";

  constructor(private readonly calls: ToolCall[]) {}

  async complete(request: Parameters<ChatCompletionService["complete"]>[0]) {
    this.tools = request.tools?.map((tool) => tool.function.name) ?? [];
    this.toolsJson = JSON.stringify(request.tools ?? []);
    this.input = request.inputMessage;
    return new ChatCompletionResult({
      request,
      aiMessage: { type: "ai", content: "", toolCalls: this.calls },
      finishReason: "tool_calls",
      toolCalls: this.calls,
    });
  }
}

const apply = (
  targetActorKey: string,
  statusEffect: {
    key: string;
    name: string;
    content: string;
    duration: number;
    appearance?: string;
  } = ASH_COVER,
): StageAction => ({
  kind: "add_status_effect",
  targetActorKey,
  statusEffect: {
    key: statusEffect.key,
    name: statusEffect.name,
    content: statusEffect.content,
    duration: statusEffect.duration,
    ...(statusEffect.appearance === undefined ? {} : { appearance: statusEffect.appearance }),
  },
});
const APPLY_ASH = (targetActorKey: string) => apply(targetActorKey);

describe.skipIf(!testDatabaseUrl)("舞台施予状态效果", () => {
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

  const newGame = async (world: World, name: string) => {
    const created = await createGame(handle.db, {
      username: DEVELOPER_USER.username,
      name,
      world,
    });
    return created.game.slug;
  };

  const gateOf = async (slug: string) => {
    const state = await getGameState(handle.db, slug);
    const stage = state.world.stages.find((candidate) => candidate.name === "灰烬门廊");
    if (!stage) {
      throw new Error("缺少舞台: 灰烬门廊");
    }
    return { state, stage };
  };

  const actorOf = async (slug: string, name: string) => {
    const { state } = await gateOf(slug);
    const actor = state.world.stages.flatMap((stage) => stage.actors).find((a) => a.name === name);
    if (!actor) {
      throw new Error(`缺少角色: ${name}`);
    }
    return { state, actor };
  };

  const applyGate = (state: GameState, action: StageAction) => {
    const stage = state.world.stages.find((candidate) => candidate.name === "灰烬门廊");
    if (!stage) {
      throw new Error("缺少舞台: 灰烬门廊");
    }
    return applyStagePlan(handle.db, state.game.id, stage.id, { actions: [action] }, true);
  };

  it("有能力、台上有人就露出工具；效果定义靠开场简报，不靠目录", async () => {
    const slug = await newGame(ENABLED_WORLD, "施予·工具");
    const enabled = new ScriptedService([call("finish_stage_turn")]);
    await runStageTurn(handle.db, slug, "灰烬门廊", enabled);
    expect(enabled.tools).toContain("add_status_effect");
    // 提示词给名字与 key 对照，工具只收 key。
    expect(enabled.input).toContain("提灯修士（角色 key：lantern-monk）");
    expect(enabled.input).toContain("守烬人（角色 key：ember-keeper）");
    expect(enabled.toolsJson).toContain('"targetActorKey"');
    expect(enabled.toolsJson).toContain('"lantern-monk"');
    expect(enabled.toolsJson).not.toContain('"targetActorName"');
    // 提示词里不再有目录：定义只从记忆里的开场简报来。
    expect(enabled.input).not.toContain("## 可施予的状态效果");
    expect(enabled.input).toContain("照记忆里开场简报给出的抄");

    const bare = await newGame(NO_CATALOG_WORLD, "施予·没有能力");
    const disabled = new ScriptedService([call("finish_stage_turn")]);
    await runStageTurn(handle.db, bare, "灰烬门廊", disabled);
    expect(disabled.tools).not.toContain("add_status_effect");
  });

  it("把效果落到目标身上，写舞台事件与当事人自述", async () => {
    const slug = await newGame(ENABLED_WORLD, "施予·新增");
    const { state } = await gateOf(slug);

    const result = await applyGate(state, APPLY_ASH("lantern-monk"));
    expect(result.ok).toBe(true);
    expect(result.statusEffects).toEqual([
      {
        actorId: expect.any(String),
        actorName: "提灯修士",
        statusEffectName: ASH_COVER.name,
        change: "added",
        appearanceChanged: true,
      },
    ]);

    const { actor } = await actorOf(slug, "提灯修士");
    expect(actor.statusEffects.map((statusEffect) => statusEffect.key)).toEqual([ASH_COVER.key]);
    expect(actor.statusEffects[0]?.duration).toBe(ASH_COVER.duration);

    const after = await getGameState(handle.db, slug);
    expect(after.messages.at(-1)).toMatchObject({ kind: "status_effect_change" });
    expect(after.messages.at(-1)?.content).toContain(`提灯修士身上的「${ASH_COVER.name}」多了一条`);

    const memories = await getGameMemories(handle.db, after.game.id);
    const stageMemory = memories.find((item) => item.name === "灰烬门廊");
    expect(stageMemory?.messages.some((message) => message.content.includes("多了一条"))).toBe(
      true,
    );
    const actorMemory = memories.find((item) => item.name === "提灯修士");
    expect(actorMemory?.messages.some((message) => message.content.includes("# 状态变化"))).toBe(
      true,
    );
  });

  it("同一条效果再施予只刷新时长，不写第二条、也不重算外观", async () => {
    const slug = await newGame(ENABLED_WORLD, "施予·刷新时长");
    const { state } = await gateOf(slug);
    await applyGate(state, APPLY_ASH("lantern-monk"));

    // 走一个 actor 回合，让时长真的减一。
    const { actor, state: beforeTick } = await actorOf(slug, "提灯修士");
    await runStatusEffectPhase(handle.db, beforeTick.game.id, actor.id);
    const first = await actorOf(slug, "提灯修士");
    expect(first.actor.statusEffects[0]?.duration).toBe(ASH_COVER.duration - 1);

    const refreshed = await applyGate(first.state, APPLY_ASH("lantern-monk"));
    expect(refreshed.ok).toBe(true);
    expect(refreshed.statusEffects).toMatchObject([
      { change: "refreshed", appearanceChanged: false },
    ]);

    const after = await actorOf(slug, "提灯修士");
    expect(after.actor.statusEffects).toHaveLength(1);
    expect(after.actor.statusEffects[0]?.duration).toBe(ASH_COVER.duration);
    const memories = await getGameMemories(handle.db, after.state.game.id);
    const actorMemory = memories.find((item) => item.name === "提灯修士");
    const selfNotes = (actorMemory?.messages ?? []).filter((message) =>
      message.content.includes("# 状态变化"),
    );
    // 刷新也写给当事人：时长重置了，只有他知道自己又湿了一回。
    expect(selfNotes).toHaveLength(2);
    expect(selfNotes.at(-1)?.content).toContain(`你身上的「${ASH_COVER.name}」又续上了`);
  });

  it("刷新时以已挂着的那条为准：模型改写的名字与文本不生效", async () => {
    const slug = await newGame(ENABLED_WORLD, "施予·刷新不改定义");
    const { state } = await gateOf(slug);
    await applyGate(state, APPLY_ASH("lantern-monk"));

    // 走一个 actor 回合，让时长真的减一。
    const { actor, state: beforeTick } = await actorOf(slug, "提灯修士");
    await runStatusEffectPhase(handle.db, beforeTick.game.id, actor.id);

    // 同一个 key，但名字、规则文本与外观都换掉：只有时长该生效。
    const rewritten = await applyGate(
      (await actorOf(slug, "提灯修士")).state,
      apply("lantern-monk", {
        key: ASH_COVER.key,
        name: "灰烬覆体",
        content: "换了一段不该写进去的文本。",
        duration: ASH_COVER.duration,
        appearance: "不该重算的样子。",
      }),
    );
    expect(rewritten.ok).toBe(true);
    expect(rewritten.statusEffects).toMatchObject([
      { statusEffectName: ASH_COVER.name, change: "refreshed", appearanceChanged: false },
    ]);

    const after = await actorOf(slug, "提灯修士");
    expect(after.actor.statusEffects).toMatchObject([
      {
        key: ASH_COVER.key,
        name: ASH_COVER.name,
        content: ASH_COVER.content,
        duration: ASH_COVER.duration,
        appearance: ASH_COVER.appearance,
      },
    ]);
    const memories = await getGameMemories(handle.db, after.state.game.id);
    const selfNotes = (memories.find((item) => item.name === "提灯修士")?.messages ?? []).filter(
      (message) => message.content.includes("# 状态变化"),
    );
    expect(selfNotes.at(-1)?.content).toContain(`你身上的「${ASH_COVER.name}」又续上了`);
    expect(selfNotes.at(-1)?.content).toContain(ASH_COVER.content);
    expect(selfNotes.at(-1)?.content).not.toContain("不该写进去");
  });

  it("刷新不校验不会被使用的新文本", async () => {
    const slug = await newGame(ENABLED_WORLD, "施予·刷新跳过文本守卫");
    const { state } = await gateOf(slug);
    await applyGate(state, APPLY_ASH("lantern-monk"));

    const { actor, state: beforeTick } = await actorOf(slug, "提灯修士");
    await runStatusEffectPhase(handle.db, beforeTick.game.id, actor.id);

    // 刷新只改时长；这段点名角色的文本不会落库，也不该拒绝整回合。
    const refreshed = await applyGate(
      (await actorOf(slug, "提灯修士")).state,
      apply("lantern-monk", {
        key: ASH_COVER.key,
        name: ASH_COVER.name,
        content: "灰落在提灯修士肩上。",
        duration: ASH_COVER.duration,
      }),
    );
    expect(refreshed.ok).toBe(true);
    expect((await actorOf(slug, "提灯修士")).actor.statusEffects[0]?.content).toBe(
      ASH_COVER.content,
    );
  });

  it("施予只写给当事人：旁人既没有广播，也拿不到这条事实", async () => {
    const slug = await newGame(ENABLED_WORLD, "施予·只有当事人知道");
    const { state } = await gateOf(slug);
    await applyGate(state, APPLY_ASH("lantern-monk"));

    const memories = await getGameMemories(handle.db, state.game.id);
    const bystander = memories.find((item) => item.name === "缄默抄经人");
    expect(bystander?.messages.some((message) => message.content.includes("灰烬覆身"))).toBe(false);
    expect(bystander?.messages.some((message) => message.content.includes("灰烬落在"))).toBe(false);
    // 上帝视角的事件流照常有：它是审计用的，不进任何 agent 的记忆。
    const after = await getGameState(handle.db, slug);
    expect(after.messages.at(-1)).toMatchObject({ kind: "status_effect_change" });
  });

  it("时长已经是满的，再施予什么都没变", async () => {
    const slug = await newGame(ENABLED_WORLD, "施予·无变化");
    const { state } = await gateOf(slug);
    await applyGate(state, APPLY_ASH("lantern-monk"));
    const before = await getGameState(handle.db, slug);

    const again = await applyGate(before, APPLY_ASH("lantern-monk"));
    expect(again.statusEffects).toMatchObject([{ change: "unchanged", appearanceChanged: false }]);
    const after = await getGameState(handle.db, slug);
    expect(after.messages).toHaveLength(before.messages.length);
  });

  it("同一回合给同一个角色两条不同的效果，两条都落上", async () => {
    const slug = await newGame(ENABLED_WORLD, "施予·同一人两条");
    const { state, stage } = await gateOf(slug);
    const result = await applyStagePlan(
      handle.db,
      state.game.id,
      stage.id,
      {
        actions: [ASH_COVER, SILENT_ECHO].map((statusEffect) =>
          apply("lantern-monk", statusEffect),
        ),
      },
      true,
    );
    expect(result.ok).toBe(true);
    expect(result.statusEffects.map((statusEffect) => statusEffect.change)).toEqual([
      "added",
      "added",
    ]);
    // 效果是整份覆盖写：后一条必须带着前一条一起写，否则先落的那条会被旧快照盖掉。
    const { actor } = await actorOf(slug, "提灯修士");
    expect(actor.statusEffects.map((statusEffect) => statusEffect.key)).toEqual([
      ASH_COVER.key,
      SILENT_ECHO.key,
    ]);
  });

  it("同一回合给不同角色同一条效果，第二个仍校验新文本", async () => {
    const slug = await newGame(ENABLED_WORLD, "施予·多人同 key");
    const { state, stage } = await gateOf(slug);
    const result = await applyStagePlan(
      handle.db,
      state.game.id,
      stage.id,
      {
        actions: [
          apply("lantern-monk", ASH_COVER),
          apply("ember-keeper", { ...ASH_COVER, content: "灰落在提灯修士肩上。" }),
        ],
      },
      true,
    );
    expect(result.ok).toBe(false);
  });

  it("同一回合重复施予同一条，只落一条，也不重复写事件", async () => {
    const slug = await newGame(ENABLED_WORLD, "施予·同一人重复");
    const { state, stage } = await gateOf(slug);
    const before = (await getGameState(handle.db, slug)).messages.length;
    const result = await applyStagePlan(
      handle.db,
      state.game.id,
      stage.id,
      {
        actions: [ASH_COVER, ASH_COVER].map((statusEffect) => apply("lantern-monk", statusEffect)),
      },
      true,
    );
    expect(result.statusEffects.map((statusEffect) => statusEffect.change)).toEqual([
      "added",
      "unchanged",
    ]);
    const { actor } = await actorOf(slug, "提灯修士");
    expect(actor.statusEffects).toHaveLength(1);
    // 只有第一次落库：事件一条，第二次什么都没写。
    const after = await getGameState(handle.db, slug);
    expect(after.messages.length).toBe(before + 1);
  });

  it("拒绝: 目标不在本舞台、效果不在目录、目标已死", async () => {
    const slug = await newGame(ENABLED_WORLD, "施予·拒绝");
    const { state } = await gateOf(slug);

    const missing = await applyGate(state, APPLY_ASH("silent-scribe"));
    expect(missing.ok).toBe(false);

    // 定义随调用一起给，但文本要过舞台面守卫：不许点名角色。
    const namedEffect = await applyGate(state, {
      kind: "add_status_effect",
      targetActorKey: "lantern-monk",
      statusEffect: {
        key: "named",
        name: "点名",
        content: "灰落在提灯修士肩上。",
        duration: 2,
      },
    });
    expect(namedEffect.ok).toBe(false);

    const { actor } = await actorOf(slug, "提灯修士");
    const killed = await damageActor(handle.db, actor.id, 99, new Date());
    expect(killed.status).toBe("applied");
    const dead = await applyGate(state, APPLY_ASH("lantern-monk"));
    expect(dead.ok).toBe(false);
  });

  it("按角色 key 施予，显示名不能充当目标", async () => {
    const slug = await newGame(ENABLED_WORLD, "施予·角色 key");
    const { state } = await gateOf(slug);

    const service = new ScriptedService([
      call("add_status_effect", {
        targetActorKey: "lantern-monk",
        statusEffectKey: ASH_COVER.key,
        statusEffectName: ASH_COVER.name,
        statusEffectContent: ASH_COVER.content,
        statusEffectDuration: ASH_COVER.duration,
        statusEffectAppearance: ASH_COVER.appearance,
      }),
      call("finish_stage_turn"),
    ]);
    const result = await runStageTurn(handle.db, slug, "灰烬门廊", service);
    expect(result.ok).toBe(true);
    expect(result.plan?.actions).toMatchObject([
      { kind: "add_status_effect", targetActorKey: "lantern-monk" },
    ]);
    expect(
      (await actorOf(slug, "提灯修士")).actor.statusEffects.map((statusEffect) => statusEffect.key),
    ).toEqual([ASH_COVER.key]);

    const byName = await applyGate(state, APPLY_ASH("提灯修士"));
    expect(byName.ok).toBe(false);
    const memories = await getGameMemories(handle.db, state.game.id);
    const stageMemory = memories.find((item) => item.name === "灰烬门廊");
    expect(
      stageMemory?.messages.some((message) => message.content.includes("本舞台没有角色 key")),
    ).toBe(true);
  });

  it("隐匿中的角色照样可以被施予，等他显现时效果已经在身上", async () => {
    const hiddenWorld: World = {
      ...ENABLED_WORLD,
      actors: ENABLED_WORLD.actors.map((actor) =>
        actor.key === "lantern-monk"
          ? {
              ...actor,
              concealed: true,
              // 声明隐匿就必须同时声明主动现身，引擎不补动作。
              actions: [...actor.actions, "reveal"] as DeclaredActionKind[],
            }
          : actor,
      ),
    };
    const slug = await newGame(hiddenWorld, "施予·隐匿目标");
    const { state } = await gateOf(slug);

    const result = await applyGate(state, APPLY_ASH("lantern-monk"));
    expect(result.ok).toBe(true);
    expect(result.statusEffects).toMatchObject([{ change: "added", appearanceChanged: true }]);
    const { actor } = await actorOf(slug, "提灯修士");
    expect(actor.statusEffects.map((statusEffect) => statusEffect.key)).toEqual([ASH_COVER.key]);
  });

  it("看不见的效果不触发外观重算", async () => {
    const slug = await newGame(ENABLED_WORLD, "施予·隐形效果");
    const { state } = await gateOf(slug);

    const result = await applyGate(state, apply("lantern-monk", SILENT_ECHO));
    expect(result.statusEffects).toMatchObject([{ change: "added", appearanceChanged: false }]);
  });

  it("没有能力的舞台在落账时被拒绝", async () => {
    const slug = await newGame(NO_CATALOG_WORLD, "施予·没有能力");
    const { state } = await gateOf(slug);

    const result = await applyGate(state, APPLY_ASH("lantern-monk"));
    expect(result.ok).toBe(false);
    const { actor } = await actorOf(slug, "提灯修士");
    expect(actor.statusEffects).toEqual([]);
  });
});
