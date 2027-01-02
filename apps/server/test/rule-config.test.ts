import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import "../src/db/env";
import { RulePluginError } from "@ai-trpg/engine/plugins/registry";
import { GAMEPLAY_RULES } from "@ai-trpg/engine/rule-slots";
import { type DatabaseHandle, openDatabase } from "../src/db/connect";
import { resetDomainData, seedDevData } from "../src/db/maintenance";
import { runMigrations } from "../src/db/migrate";
import { worlds } from "../src/db/schema";
import { getActorView } from "../src/game/client-view/actor";
import { createGame } from "../src/game/create-game";
import { GameError } from "../src/game/errors";
import { getGameState } from "../src/game/game-state";
import type { AffixOp } from "../src/game/kernel/affixes";
import { takeActorControl } from "../src/game/persistence/actor-controls";
import type { World } from "../src/game/world-definition/types";
import { grantStatusEffect } from "../src/game-ops/status-effects";
import { DEVELOPER_USER } from "../src/identity";
import { playerTurn } from "./player-turn";
import { TEST_WORLD } from "./test-world";

const testDatabaseUrl = process.env.TEST_DATABASE_URL?.trim();

describe.skipIf(!testDatabaseUrl)("gameplay rules snapshot", () => {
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

  async function rulesOf(gameId: string) {
    const [row] = await handle.db
      .select({ gameplayRules: worlds.gameplayRules })
      .from(worlds)
      .where(eq(worlds.gameId, gameId))
      .limit(1);
    return row?.gameplayRules;
  }

  it("缺省规则在建局时写成一整份默认快照", async () => {
    const created = await createGame(handle.db, {
      username: DEVELOPER_USER.username,
      name: "默认规则快照局",
      world: TEST_WORLD,
    });
    expect(await rulesOf(created.game.id)).toEqual(GAMEPLAY_RULES);
  });

  it("内容只给覆盖项，建局时补齐其余字段", async () => {
    const world: World = {
      ...TEST_WORLD,
      gameplayRules: {
        strengthDamage: { plugin: "strength-damage", version: 1, params: { enabled: false } },
        turnOrder: { plugin: "agility-order", version: 1, params: { enabled: false } },
      },
    };
    const created = await createGame(handle.db, {
      username: DEVELOPER_USER.username,
      name: "部分规则快照局",
      world,
    });
    expect(await rulesOf(created.game.id)).toEqual({
      ...GAMEPLAY_RULES,
      strengthDamage: { plugin: "strength-damage", version: 1, params: { enabled: false } },
      turnOrder: { plugin: "agility-order", version: 1, params: { enabled: false } },
    });
  });

  it("结算读世界快照，不读模块默认值", async () => {
    const world: World = {
      ...TEST_WORLD,
      gameplayRules: {
        strengthDamage: { plugin: "strength-damage", version: 1, params: { enabled: false } },
      },
    };
    const created = await createGame(handle.db, {
      username: DEVELOPER_USER.username,
      name: "规则快照生效局",
      world,
    });
    await takeActorControl(handle.db, created.game.slug, "守烬人");
    const swing = await playerTurn(handle.db, created.game.slug, "守烬人", {
      kind: "strike",
      target: "提灯修士",
    });
    expect(swing.ok).toBe(true);
    const state = await getGameState(handle.db, created.game.slug);
    const monk = state.world.stages
      .flatMap((stage) => stage.actors)
      .find((actor) => actor.name === "提灯修士");
    // 力量关闭后伤害只剩武器 3，目标格挡 3，实际伤害为 0。
    expect(monk?.hp).toBe(10);
  });

  it("装备 maxHp 进入生命上限与初始满血", async () => {
    const world: World = {
      ...TEST_WORLD,
      actors: TEST_WORLD.actors.map((actor) =>
        actor.name === "守烬人"
          ? {
              ...actor,
              hp: undefined,
              items: actor.items.map((item) =>
                item.name === "旧羊毛斗篷" ? { ...item, stats: { ...item.stats, maxHp: 5 } } : item,
              ),
            }
          : actor,
      ),
    };
    const created = await createGame(handle.db, {
      username: DEVELOPER_USER.username,
      name: "装备生命上限局",
      world,
    });
    const state = await getGameState(handle.db, created.game.slug);
    const keeper = state.world.stages
      .flatMap((stage) => stage.actors)
      .find((actor) => actor.name === "守烬人");
    expect(keeper?.hp).toBe(17);
    const view = await getActorView(handle.db, created.game.slug, "守烬人");
    expect(view.viewer.stats.find((stat) => stat.key === "maxHp")?.value).toBe(17);
  });

  it("statusEffectStats 白名单决定状态效果能调整哪些属性", async () => {
    const world: World = {
      ...TEST_WORLD,
      gameplayRules: {
        statusEffectStats: {
          plugin: "status-effect-stats",
          version: 1,
          params: { keys: ["strength", "agility", "maxHp"] },
        },
      },
      actors: TEST_WORLD.actors.map((actor) =>
        actor.name === "守烬人"
          ? {
              ...actor,
              hp: undefined,
              statusEffects: [
                {
                  key: "blessing",
                  name: "祝福",
                  content: "骨血被重新撑起。",
                  stats: { maxHp: 4 },
                },
              ],
            }
          : actor,
      ),
    };
    const created = await createGame(handle.db, {
      username: DEVELOPER_USER.username,
      name: "效果白名单局",
      world,
    });
    const state = await getGameState(handle.db, created.game.slug);
    const keeper = state.world.stages
      .flatMap((stage) => stage.actors)
      .find((actor) => actor.name === "守烬人");
    expect(keeper?.hp).toBe(16);
  });

  it("grantStatusEffect 也遵守本局 statusEffectStats 白名单", async () => {
    const created = await createGame(handle.db, {
      username: DEVELOPER_USER.username,
      name: "效果白名单拒绝局",
      world: TEST_WORLD,
    });
    await expect(
      grantStatusEffect(handle.db, created.game.slug, "守烬人", {
        key: "overreach",
        name: "越界",
        content: "不该生效的加成。",
        stats: { maxHp: 1 },
      }),
    ).rejects.toBeInstanceOf(GameError);
  });

  it("未知插件在配置进入时拒绝", async () => {
    const world: World = {
      ...TEST_WORLD,
      gameplayRules: {
        strengthDamage: { plugin: "missing", version: 1, params: {} },
      },
    };
    await expect(
      createGame(handle.db, {
        username: DEVELOPER_USER.username,
        name: "非法规则快照局",
        world,
      }),
    ).rejects.toBeInstanceOf(RulePluginError);
  });

  it("未知或非法词缀插件引用在建局时拒绝并指出位置", async () => {
    const withStrikeOps = (ops: readonly AffixOp[]): World => ({
      ...TEST_WORLD,
      actors: TEST_WORLD.actors.map((actor) =>
        actor.name === "守烬人"
          ? {
              ...actor,
              items: actor.items.map((item) =>
                item.key === "cracked-blade"
                  ? {
                      ...item,
                      affixes: {
                        ...item.affixes,
                        strike: [
                          {
                            key: "sawtooth",
                            name: "裂齿",
                            content: "崩口撕开皮肉，造成 {{actor.damage}} 点伤害",
                            ops,
                          },
                        ],
                      },
                    }
                  : item,
              ),
            }
          : actor,
      ),
    });
    const worldsToReject: [World, RegExp][] = [
      [
        withStrikeOps([{ kind: "damage", plugin: "missing", version: 1, params: {} }]),
        /affixes\.strike\[\d+\]\.ops\[0\]（词缀 sawtooth）: 未知词缀插件: missing@1/,
      ],
      [
        withStrikeOps([
          {
            kind: "damage",
            plugin: "affix-flat-damage",
            version: 1,
            params: { damageAmount: 1.5 },
          },
        ]),
        /affixes\.strike\[\d+\]\.ops\[0\]（词缀 sawtooth）: 规则插件参数无效: affix-flat-damage@1/,
      ],
    ];
    for (const [world, pattern] of worldsToReject) {
      await expect(
        createGame(handle.db, {
          username: DEVELOPER_USER.username,
          name: "非法词缀插件局",
          world,
        }),
      ).rejects.toThrow(pattern);
    }
  });
});
