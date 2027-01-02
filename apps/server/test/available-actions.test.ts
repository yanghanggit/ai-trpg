import { afterAll, beforeAll, describe, expect, it } from "vitest";
import "../src/db/env";
import { type DatabaseHandle, openDatabase } from "../src/db/connect";
import { resetDomainData, seedDevData } from "../src/db/maintenance";
import { runMigrations } from "../src/db/migrate";
import { createGame } from "../src/game/create-game";
import { readActorActions, readActorView } from "../src/game-ops/view";
import { DEVELOPER_USER } from "../src/identity";
import { TEST_WORLD } from "./test-world";

const testDatabaseUrl = process.env.TEST_DATABASE_URL?.trim();

/**
 * 可用动作清单：四处来源合并后的样子。
 *
 * 这份清单同时喂着提示词、工具表与结算授权，所以用例盯的是**来源边界**：
 * 引擎授予的、固有声明的、穿戴借出的、持有借出的，各自进得来、且只在该来的时候进来。
 */
describe.skipIf(!testDatabaseUrl)("可用动作", () => {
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

  async function newGame(name: string, world: unknown) {
    const created = await createGame(handle.db, {
      username: DEVELOPER_USER.username,
      name,
      world: world as never,
    });
    return created.game.slug;
  }

  async function itemSeqOf(slug: string, actorName: string, itemName: string): Promise<number> {
    const { view } = await readActorView(handle.db, slug, actorName);
    const item = view.viewer.items.find((entry) => entry.name === itemName);
    if (item === undefined) {
      throw new Error(`${actorName} 身上没有 ${itemName}`);
    }
    return item.itemSeq;
  }

  it("固有动作来自内容声明：没有武器就没有挥击", async () => {
    const world = {
      ...TEST_WORLD,
      actors: TEST_WORLD.actors.map((actor) =>
        actor.name === "守烬人"
          ? {
              ...actor,
              equipment: {},
              proficiencies: [],
              actions: [
                "say",
                "whisper",
                "announce",
                "move",
                "wait",
                "brawl",
                "pickup",
                "equip",
                "unequip",
              ] as const,
              items: actor.items.filter((item) => item.kind === "armor"),
            }
          : actor,
      ),
    };
    const slug = await newGame("动作清单·固有", world);
    const { actions } = await readActorActions(handle.db, slug);

    expect(actions.map((action) => action.kind)).toEqual([
      "say",
      "whisper",
      "announce",
      "move",
      "wait",
      "brawl",
      "pickup",
      "equip",
      "unequip",
    ]);
    // 槽位与持有都没借出任何东西：这两个动作此时不该出现。
    expect(actions.some((action) => action.kind === "strike")).toBe(false);
    expect(actions.some((action) => action.kind === "use")).toBe(false);

    const equip = actions.find((action) => action.kind === "equip");
    expect(equip).toEqual({
      kind: "equip",
      name: "穿上",
      summary: "穿上一件随身道具，同槽那件被换下",
      sources: [{ kind: "innate" }],
      maxTargets: 1,
    });
    const unequip = actions.find((action) => action.kind === "unequip");
    expect(unequip).toEqual({
      kind: "unequip",
      name: "脱下",
      summary: "脱下身上穿着的一件道具",
      sources: [{ kind: "innate" }],
      maxTargets: 1,
    });
  });

  it("目标是观察者称呼，不是真名", async () => {
    const world = {
      ...TEST_WORLD,
      // 默认可控角色不认识同舞台的修士；换一个观察者就能叫出名字。
      signatureNames: (TEST_WORLD.signatureNames ?? []).filter(
        (row) => row.observer !== "ember-keeper",
      ),
    };
    const slug = await newGame("动作清单·称呼", world);

    const asKeeper = await readActorActions(handle.db, slug);
    const say = asKeeper.actions.find((action) => action.kind === "say");
    expect(say?.targets).toHaveLength(1);
    for (const target of say?.targets ?? []) {
      expect(Number.isInteger(target.signatureSeq)).toBe(true);
      expect(target.label).toBe("未命名者");
    }
    expect(JSON.stringify(asKeeper.actions)).not.toContain("提灯修士");

    // 换一个观察者：同一个目标，签名序号不变，展示称呼按观察者认知渲染。
    const asMonk = await readActorActions(handle.db, slug, "提灯修士");
    const herSay = asMonk.actions.find((action) => action.kind === "say");
    expect(herSay?.targets?.map((target) => target.label)).toEqual(["守烬人"]);
    expect(herSay?.targets?.every((target) => Number.isInteger(target.signatureSeq))).toBe(true);
  });

  it("槽位携带：武器穿在身上，动作才借出来", async () => {
    const hammer = {
      key: "test-hammer",
      name: "测试重锤",
      look: "一把沉甸甸的测试重锤。",
      kind: "weapon" as const,
      count: 1,
      stats: { damage: 4, block: 0 },
      actions: ["strike", "cleave"] as const,
      maxTargets: 2,
      affixes: {
        strike: [
          {
            key: "test-hammer-hit",
            name: "测试锤击",
            content: "造成 {{actor.damage}} 点伤害",
            ops: [
              { kind: "damage" as const, plugin: "affix-actor-damage", version: 1, params: {} },
            ],
          },
        ],
        cleave: [
          {
            key: "test-hammer-sweep",
            name: "测试横扫",
            content: "造成 {{actor.damage}} 点伤害",
            ops: [
              { kind: "damage" as const, plugin: "affix-actor-damage", version: 1, params: {} },
            ],
          },
        ],
      },
    };
    const world = {
      ...TEST_WORLD,
      actors: TEST_WORLD.actors.map((actor) =>
        actor.name === "提灯修士"
          ? {
              ...actor,
              equipment: { ...actor.equipment, weapon: "test-hammer" },
              items: [...actor.items, hammer],
            }
          : actor,
      ),
    };
    const slug = await newGame("动作清单·武器", world);

    const { actions } = await readActorActions(handle.db, slug, "提灯修士");
    const strike = actions.find((action) => action.kind === "strike");
    expect(strike?.sources).toEqual([
      {
        kind: "slot",
        slot: "weapon",
        slotLabel: "武器",
        itemSeq: await itemSeqOf(slug, "提灯修士", "测试重锤"),
        item: "测试重锤",
        maxTargets: 2,
      },
    ]);
    const cleave = actions.find((action) => action.kind === "cleave");
    expect(cleave?.maxTargets).toBe(2);

    // 默认可控角色手里是单目标短刃：只有挥击，没有横扫——上限仍是默认的 1。
    const asPlayer = await readActorActions(handle.db, slug);
    expect(asPlayer.actions.find((action) => action.kind === "strike")?.sources).toEqual([
      {
        kind: "slot",
        slot: "weapon",
        slotLabel: "武器",
        itemSeq: await itemSeqOf(slug, "守烬人", "裂齿短刃"),
        item: "裂齿短刃",
        maxTargets: 1,
      },
    ]);
    expect(asPlayer.actions.some((action) => action.kind === "cleave")).toBe(false);
  });

  it("持有携带：带使用词缀的道具不看是否穿戴", async () => {
    const whistle = {
      key: "test-whistle",
      name: "测试骨哨",
      look: "一枚用来验证持有动作的骨哨。",
      kind: "special" as const,
      count: 1,
      affixes: {
        use: [
          {
            key: "test-blow",
            name: "测试吹响",
            mode: "static" as const,
            content: "吹响骨哨",
            ops: [
              {
                kind: "observe" as const,
                visibility: "stage" as const,
                template: [{ text: "哨声响了。" }],
              },
            ],
          },
        ],
      },
    };
    const world = {
      ...TEST_WORLD,
      actors: TEST_WORLD.actors.map((actor) =>
        actor.name === "守烬人"
          ? {
              ...actor,
              items: [
                ...actor.items.map((item) =>
                  item.key === "cracked-blade"
                    ? { ...item, affixes: { strike: item.affixes?.strike } }
                    : item,
                ),
                whistle,
              ],
            }
          : actor,
      ),
    };
    const slug = await newGame("动作清单·持有", world);

    const { actions } = await readActorActions(handle.db, slug);
    const use = actions.find((action) => action.kind === "use");
    expect(use?.sources).toEqual([
      {
        kind: "held",
        itemSeq: await itemSeqOf(slug, "守烬人", "测试骨哨"),
        item: "测试骨哨",
        maxTargets: 1,
      },
    ]);
    // 用哪件道具写在来源里，候选只剩「指向谁」——不再重复一遍道具名。
    expect(use).not.toHaveProperty("items");
    // 短刃只提供挥击，没有横扫。
    expect(actions.find((action) => action.kind === "strike")?.sources).toEqual([
      {
        kind: "slot",
        slot: "weapon",
        slotLabel: "武器",
        itemSeq: await itemSeqOf(slug, "守烬人", "裂齿短刃"),
        item: "裂齿短刃",
        maxTargets: 1,
      },
    ]);
    expect(actions.some((action) => action.kind === "cleave")).toBe(false);
  });

  it("持有携带：带 fit 词缀的道具借出对上", async () => {
    const key = {
      key: "test-fit-key",
      name: "测试钥匙",
      look: "一把用来验证对上动作的钥匙。",
      kind: "special" as const,
      count: 1,
      affixes: {
        fit: [
          {
            key: "test-fit",
            name: "测试开锁",
            mode: "static" as const,
            content: "钥匙插进锁孔",
            ops: [
              {
                kind: "observe" as const,
                visibility: "stage" as const,
                template: [{ ref: "source" }, { text: "把" }, { ref: "item" }, { text: "对上" }],
              },
            ],
          },
        ],
      },
    };
    const world = {
      ...TEST_WORLD,
      actors: TEST_WORLD.actors.map((actor) =>
        actor.name === "守烬人" ? { ...actor, items: [...actor.items, key] } : actor,
      ),
    };
    const slug = await newGame("动作清单·对上", world);

    const { actions } = await readActorActions(handle.db, slug);
    expect(actions.find((action) => action.kind === "fit")?.sources).toEqual([
      {
        kind: "held",
        itemSeq: await itemSeqOf(slug, "守烬人", "测试钥匙"),
        item: "测试钥匙",
        maxTargets: 1,
      },
    ]);

    // 没有带 fit 道具的角色不会获得这个动作。
    const asMonk = await readActorActions(handle.db, slug, "提灯修士");
    expect(asMonk.actions.some((action) => action.kind === "fit")).toBe(false);
  });

  it("lists every source when weapon and accessory both grant the same action", async () => {
    const damageAffix = (key: string, name: string) => [
      {
        key,
        name,
        mode: "static" as const,
        content: `${name}造成伤害`,
        ops: [
          {
            kind: "damage" as const,
            plugin: "affix-flat-damage",
            version: 1,
            params: { damageAmount: 1 },
          },
        ],
      },
    ];
    const ring = {
      key: "bone-ring",
      name: "骨戒",
      look: "一枚磨白的骨戒。",
      kind: "accessory" as const,
      participatesInAppearance: true,
      count: 1,
      stats: { damage: 1, block: 0 },
      actions: ["strike", "cleave"] as const,
      maxTargets: 3,
      affixes: {
        strike: damageAffix("ring-stab", "骨刺"),
        cleave: damageAffix("ring-sweep", "骨扫"),
      },
    };
    const world = {
      ...TEST_WORLD,
      actors: TEST_WORLD.actors.map((actor) =>
        actor.name === "守烬人"
          ? {
              ...actor,
              equipment: { ...actor.equipment, accessory: "bone-ring" },
              items: [
                ...actor.items.map((item) =>
                  item.key === "cracked-blade"
                    ? {
                        ...item,
                        actions: ["strike", "cleave"] as const,
                        maxTargets: 2,
                        affixes: {
                          ...item.affixes,
                          cleave: damageAffix("blade-sweep", "刃扫"),
                        },
                      }
                    : item,
                ),
                ring,
              ],
            }
          : actor,
      ),
    };
    const slug = await newGame("动作清单·多来源", world);
    const { actions } = await readActorActions(handle.db, slug);
    const bladeSeq = await itemSeqOf(slug, "守烬人", "裂齿短刃");
    const ringSeq = await itemSeqOf(slug, "守烬人", "骨戒");
    const strike = actions.find((action) => action.kind === "strike");
    expect(strike?.sources).toEqual([
      {
        kind: "slot",
        slot: "weapon",
        slotLabel: "武器",
        itemSeq: bladeSeq,
        item: "裂齿短刃",
        maxTargets: 2,
      },
      {
        kind: "slot",
        slot: "accessory",
        slotLabel: "饰品",
        itemSeq: ringSeq,
        item: "骨戒",
        maxTargets: 3,
      },
    ]);
    const cleave = actions.find((action) => action.kind === "cleave");
    expect(cleave?.sources).toEqual([
      {
        kind: "slot",
        slot: "weapon",
        slotLabel: "武器",
        itemSeq: bladeSeq,
        item: "裂齿短刃",
        maxTargets: 2,
      },
      {
        kind: "slot",
        slot: "accessory",
        slotLabel: "饰品",
        itemSeq: ringSeq,
        item: "骨戒",
        maxTargets: 3,
      },
    ]);
    expect(cleave?.maxTargets).toBe(3);
  });
});
