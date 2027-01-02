import { describe, expect, it } from "vitest";
import { buildAffixPrompt } from "../src/game/agents/affixes/prompt";
import { buildCompactionInput } from "../src/game/agents/compact/prompt";
import { buildConditionInput } from "../src/game/agents/corpse/condition";
import type { DeathPlanContext } from "../src/game/agents/death-plan/context";
import { buildDeathPlanInput } from "../src/game/agents/death-plan/prompt";
import { buildRecapInput } from "../src/game/agents/recap/prompt";
import type { ActorState } from "../src/game/kernel/actor-state";
import type { GameState } from "../src/game/kernel/game-state";
import type { StageState } from "../src/game/kernel/stage-state";
import { FUNCTION_PROMPT_KEYS } from "../src/game/kernel/world-function";
import {
  buildActorSystemPrompt,
  buildStageSystemPrompt,
  buildWorldSystemPrompt,
} from "../src/game/memory/prompts";
import { TEST_WORLD } from "./test-world";

/**
 * 运行时 agent 的世界宪法注入。
 *
 * 约束一：凡是会产出世界面文本或改写长期记忆的运行时 agent，都必须拿到该局的
 * worldPremise 与 globalRules——带 memory 的实体由 system prompt 携带，世界职能
 * 由各自的宪法携带。
 * 约束二：世界职能的任务提示词只放本回合事实，内容一律不进任务层。
 */

const WORLD = {
  name: TEST_WORLD.name,
  worldPremise: TEST_WORLD.worldPremise,
  globalRules: TEST_WORLD.globalRules,
  functionPrompts: TEST_WORLD.functionPrompts,
};

const ACTOR = {
  name: "守烬人",
  appearance: { id: "appearance-1", text: "斗篷边缘被烧焦，脸上覆着一层洗不净的灰。" },
  conditions: {
    id: "condition-1",
    text: "侧卧在石阶上，脸上覆着一层灰。",
  },
  signature: { id: "signature-1", seq: 1, form: TEST_WORLD.actors[0]?.signature.form },
} as unknown as ActorState;

const STAGE = {
  name: "灰烬门廊",
  environment: "风从破窗灌入，灰烬像雪一样落在石阶上。",
} as unknown as StageState;

const GAME_STATE = {
  game: {
    name: "注入测试局",
    slug: "injection-test",
    status: "active",
    contentVersion: TEST_WORLD.contentVersion,
    version: 1,
  },
  world: WORLD,
} as unknown as GameState;

const STATS = { maxHp: 10, strength: 4, wisdom: 2, agility: 3, damage: 5, block: 1 };

describe("runtime agents carry the world premise", () => {
  it("世界职能 agent 的宪法携带世界前提、全局规则与自己的口径", () => {
    for (const key of FUNCTION_PROMPT_KEYS) {
      const prompt = WORLD.functionPrompts[key];
      expect(prompt).toContain(TEST_WORLD.worldPremise);
      expect(prompt).toContain(TEST_WORLD.globalRules);
    }
  });

  it("死亡计划与情景条件的任务提示词只放本回合事实，环境只经情景条件进入", () => {
    const death = buildDeathPlanInput(
      {
        current: { actor: ACTOR, stage: STAGE },
        allowed: ["drop_materials"],
      } as unknown as DeathPlanContext,
      3,
    );
    expect(death).not.toContain(TEST_WORLD.worldPremise);
    expect(death).not.toContain(STAGE.environment);

    const condition = buildConditionInput(ACTOR, "strike", STAGE);
    expect(condition).toContain(STAGE.environment);
    expect(condition).not.toContain(TEST_WORLD.worldPremise);
  });

  it("词缀结算", () => {
    const prompt = buildAffixPrompt({
      actorName: "守烬人",
      actorStats: STATS,
      itemName: "裂齿短刃",
      itemLook: "窄刃，刀口缺了两处。",
      itemDescription: "血槽里嵌着旧锈。",
      itemStats: STATS,
      trigger: "strike",
      affixes: [
        {
          key: "bloodthirst",
          name: "嗜血",
          content: "见到血时伤害提高。",
        },
      ],
      defaultFeedback: "裂齿短刃劈开了石阶上的灰。",
      terminalToolName: "submit_affix",
      stageName: "灰烬门廊",
    });
    expect(prompt).not.toContain(TEST_WORLD.worldPremise);
    expect(prompt).toContain("外观：窄刃，刀口缺了两处。");
    expect(prompt).toContain("描述：血槽里嵌着旧锈。");
  });

  it("本局回顾与记忆压缩的任务提示词只放本回合事实", () => {
    expect(
      buildRecapInput({
        game: {
          name: GAME_STATE.game.name,
          slug: GAME_STATE.game.slug,
          status: GAME_STATE.game.status,
          contentVersion: GAME_STATE.game.contentVersion,
          version: GAME_STATE.game.version,
        },
        memoryCount: 0,
      }),
    ).not.toContain(TEST_WORLD.worldPremise);
    expect(
      buildCompactionInput({
        owner: { ownerType: "actor", name: "守烬人" },
        entries: [{ speaker: "memory", content: "一条待压缩的记忆。" }],
      }),
    ).not.toContain(TEST_WORLD.worldPremise);
  });

  it("带 memory 的 actor / stage / world 由 system prompt 自带世界前提", () => {
    const actor = TEST_WORLD.actors[0];
    const stage = TEST_WORLD.stages[0];
    if (!actor || !stage) {
      throw new Error("TEST_WORLD 缺少 actor 或 stage");
    }
    const world = { id: "world-1", ...WORLD, globalRules: TEST_WORLD.globalRules };

    expect(buildActorSystemPrompt(world, { ...actor, form: actor.signature.form })).toContain(
      TEST_WORLD.worldPremise,
    );
    expect(buildStageSystemPrompt(world, stage)).toContain(TEST_WORLD.worldPremise);
    expect(
      buildWorldSystemPrompt({
        ...WORLD,
        name: TEST_WORLD.name,
        profile: TEST_WORLD.profile,
        globalRules: TEST_WORLD.globalRules,
      }),
    ).toContain(TEST_WORLD.worldPremise);
  });
});
