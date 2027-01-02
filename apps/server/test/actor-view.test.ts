import { afterAll, beforeAll, describe, expect, it } from "vitest";
import "../src/db/env";
import { type DatabaseHandle, openDatabase } from "../src/db/connect";
import { resetDomainData, seedDevData } from "../src/db/maintenance";
import { runMigrations } from "../src/db/migrate";
import { findActorByName } from "../src/game/actor-state/locate";
import { getActorLog, getActorView } from "../src/game/client-view/actor";
import { createGame } from "../src/game/create-game";
import { getGameState } from "../src/game/game-state";
import { takeActorControl } from "../src/game/persistence/actor-controls";
import { DEVELOPER_USER } from "../src/identity";
import { buildActorTurnInput } from "./actor-turn-input";
import { playerTurn } from "./player-turn";
import { TEST_WORLD } from "./test-world";

const testDatabaseUrl = process.env.TEST_DATABASE_URL?.trim();

/**
 * 观看者投影：客户端要按角色视角展示时，读这个角色的记忆（本来就按观察者渲染过），
 * 而不是重新渲染公共事件流——后者的文本在写入时就已含名字。
 */
describe.skipIf(!testDatabaseUrl)("actor view", () => {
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

  it("projects the stage and log through the viewer's knowledge", async () => {
    const world = {
      ...TEST_WORLD,
      signatureNames: [
        { observer: "ember-keeper", subject: "silent-scribe", name: "缄默抄经人" },
        { observer: "lantern-monk", subject: "ember-keeper", name: "守烬人" },
        { observer: "silent-scribe", subject: "ember-keeper", name: "守烬人" },
      ],
    };
    const created = await createGame(handle.db, {
      username: DEVELOPER_USER.username,
      name: "观看者投影测试局",
      world,
    });
    await takeActorControl(handle.db, created.game.slug, "守烬人");
    await playerTurn(handle.db, created.game.slug, "守烬人", { kind: "wait" });

    // 守烬人认识不在场的抄经人，却不认识同舞台的修士。
    const view = await getActorView(handle.db, created.game.slug, "守烬人");
    expect(view.viewer.name).toBe("守烬人");
    expect(view.stage?.name).toBe("灰烬门廊");
    const here = view.knownWorld.places.find((place) => place.stageId === view.stage?.id);
    expect(here?.name).toBe("灰烬门廊");
    expect(here?.visited).toBe(true);
    expect(here?.headcount).toBe(view.stage?.actors.length);
    expect(view.stage?.exits.map((exit) => exit.name)).toEqual([null]);
    expect(view.stage?.exits.every((exit) => Number.isInteger(exit.stageSeq))).toBe(true);
    expect(view.stage?.exits.every((exit) => exit.displayLabel === "未探明地点")).toBe(true);
    expect(view.stage?.exits.every((exit) => exit.headcount === null)).toBe(true);
    const elsewhere = view.knownWorld.places.filter((place) => place.stageId !== view.stage?.id);
    expect(elsewhere.length).toBeGreaterThan(0);
    expect(elsewhere.every((place) => place.name === null)).toBe(true);
    expect(elsewhere.every((place) => place.displayLabel === "未探明地点")).toBe(true);
    expect(elsewhere.every((place) => place.headcount === null)).toBe(true);
    expect(view.stage?.gates.map((gate) => [gate.key, gate.name, gate.passages.length])).toEqual([
      ["latch", "门闩", 1],
    ]);
    expect(view.stage?.gates[0]?.passages[0]).toMatchObject({
      stageSeq: expect.any(Number),
      name: null,
      displayLabel: "未探明地点",
      passage: "open",
    });
    expect(view.messageCursor).toBeGreaterThan(0);

    const self = view.stage?.actors.find((actor) => actor.self);
    expect(self?.actorId).toBe(view.viewer.actorId);
    expect(self?.name).toBe("守烬人");
    expect(self?.signatureSeq).toEqual(expect.any(Number));
    const stranger = view.stage?.actors.find((actor) => !actor.self);
    expect(stranger?.signatureSeq).toEqual(expect.any(Number));
    expect(stranger?.name).toBe("未命名者");
    expect(stranger?.appearance.length).toBeGreaterThan(0);
    expect(JSON.stringify(view.stage?.actors)).not.toContain("提灯修士");

    expect(self?.sheet).toEqual({
      hp: view.viewer.hp,
      stats: view.viewer.stats,
      finals: view.viewer.finals,
      items: view.viewer.items,
      equipmentSlots: view.viewer.equipmentSlots,
      statusEffects: view.viewer.statusEffects,
      concealed: view.viewer.concealed,
    });
    expect(stranger?.sheet.stats.map((stat) => stat.key)).toEqual(
      view.viewer.stats.map((stat) => stat.key),
    );
    expect(stranger?.sheet.finals.map((read) => read.key)).toEqual(["damage", "block"]);
    expect(stranger?.sheet.equipmentSlots).toEqual(view.viewer.equipmentSlots);

    expect(view.viewer.hp).toBeGreaterThan(0);
    expect(view.viewer.stats.map((stat) => stat.key)).toEqual([
      "maxHp",
      "strength",
      "wisdom",
      "agility",
    ]);
    expect(view.viewer.stats.find((stat) => stat.key === "maxHp")?.label).toBe("最大生命");
    expect(view.viewer.items.length).toBeGreaterThan(0);
    expect(view.viewer.items[0]?.kindLabel.length).toBeGreaterThan(0);

    const perceived = await getActorLog(handle.db, created.game.slug, "守烬人");
    expect(perceived.owner.name).toBe("守烬人");
    const log = perceived.entries.map((entry) => entry.content).join("\n");
    expect(log).not.toContain("提灯修士");
    expect(log).not.toContain("舞台.");
    expect(view.names).toEqual(
      expect.arrayContaining([
        {
          name: "缄默抄经人",
          note: "",
          signatureSeq: expect.any(Number),
          form: expect.stringContaining("人类"),
          source: "content",
          learnedAt: null,
        },
      ]),
    );
    expect(view.names.some((entry) => entry.name === "提灯修士")).toBe(false);
  });

  it("moves by stageId or name and rejects unknown stages", async () => {
    const created = await createGame(handle.db, {
      username: DEVELOPER_USER.username,
      name: "观看者移动测试局",
      world: TEST_WORLD,
    });
    await takeActorControl(handle.db, created.game.slug, "守烬人");

    const before = await getActorView(handle.db, created.game.slug, "守烬人");
    const exit = before.stage?.exits[0];
    expect(exit?.stageId).toBeTruthy();

    const moved = await playerTurn(handle.db, created.game.slug, "守烬人", {
      kind: "move",
      to: exit?.stageId as string,
    });
    expect(moved.ok).toBe(true);

    const after = await getActorView(handle.db, created.game.slug, "守烬人");
    expect(after.stage?.name).toBe("断钟中殿");

    // 名字就是名字：`灰烬门廊` 可以直接当移动目标。
    expect(
      (await playerTurn(handle.db, created.game.slug, "守烬人", { kind: "move", to: "灰烬门廊" }))
        .ok,
    ).toBe(true);

    // 去过的地方才有名字：回到门廊，通往中殿的出口现在写着「断钟中殿」。
    const back = await getActorView(handle.db, created.game.slug, "守烬人");
    expect(back.stage?.exits.some((item) => item.name === "断钟中殿")).toBe(true);
    await expect(
      playerTurn(handle.db, created.game.slug, "守烬人", { kind: "move", to: "不存在的地方" }),
    ).rejects.toThrow(/舞台不存在/);
  });

  it("道具带穿戴读数：能穿的说槽位，穿着的说穿在哪", async () => {
    const spareCloak = {
      key: "spare-cloak",
      name: "备用斗篷",
      look: "另一件旧斗篷。",
      kind: "armor" as const,
      count: 1,
      stats: { block: 4 },
    };
    const visibleCharm = {
      key: "visible-charm",
      name: "可见护符",
      look: "挂在胸前的一枚骨符。",
      kind: "accessory" as const,
      participatesInAppearance: true,
      count: 1,
    };
    const hiddenCharm = {
      key: "hidden-charm",
      name: "隐藏护符",
      look: "贴在皮肤下的一枚小符。",
      kind: "accessory" as const,
      participatesInAppearance: false,
      count: 1,
    };
    const stageRelic = {
      key: "stage-relic",
      name: "台上遗物",
      look: "摆在门闩上的一件旧物。",
      kind: "special" as const,
      count: 1,
    };
    const world = {
      ...TEST_WORLD,
      actors: TEST_WORLD.actors.map((actor) =>
        actor.name === "守烬人"
          ? {
              ...actor,
              equipment: { ...actor.equipment, accessory: "visible-charm" },
              items: [...actor.items, spareCloak, visibleCharm, hiddenCharm],
            }
          : actor,
      ),
      stages: TEST_WORLD.stages.map((stage) =>
        stage.key === "gate"
          ? {
              ...stage,
              zones: (stage.zones ?? []).map((zone) => ({
                ...zone,
                items: [...(zone.items ?? []), stageRelic],
              })),
            }
          : stage,
      ),
    };
    const created = await createGame(handle.db, {
      username: DEVELOPER_USER.username,
      name: "穿戴读数测试局",
      world,
    });

    const view = await getActorView(handle.db, created.game.slug, "守烬人");
    const byName = new Map(view.viewer.items.map((item) => [item.name, item]));

    // 槽位表是固定的三行，顺序即展示顺序；空槽也在这里，不靠道具反推。
    expect(view.viewer.equipmentSlots).toEqual([
      { key: "weapon", label: "武器" },
      { key: "armor", label: "护甲" },
      { key: "accessory", label: "饰品" },
    ]);

    // 穿着的道具仍留在随身道具里，所以它仍在清单里。
    expect(byName.get("旧羊毛斗篷")?.wornSlot).toEqual({ key: "armor", label: "护甲" });
    expect(byName.get("备用斗篷")).toMatchObject({
      wearableSlot: { key: "armor", label: "护甲" },
    });
    expect(byName.get("备用斗篷")?.wornSlot).toBeUndefined();
    expect(byName.get("可见护符")?.wornSlot).toEqual({ key: "accessory", label: "饰品" });
    expect(byName.get("隐藏护符")?.wearableSlot).toEqual({ key: "accessory", label: "饰品" });
    expect(byName.get("隐藏护符")?.wornSlot).toBeUndefined();

    // 读数按值发言：护甲读出格挡，没有数值的饰品读出空列表。
    expect(byName.get("旧羊毛斗篷")?.reads).toEqual([{ label: "格挡", value: 2 }]);
    expect(byName.get("备用斗篷")?.reads).toEqual([{ label: "格挡", value: 4 }]);
    expect(byName.get("可见护符")?.reads).toEqual([]);
    expect(byName.get("隐藏护符")?.reads).toEqual([]);

    // 舞台与区域上的道具没有穿戴这回事。
    const stageItems = view.stage?.zones.flatMap((zone) => zone.items) ?? [];
    expect(stageItems.some((item) => item.name === "台上遗物")).toBe(true);
    expect(stageItems.every((item) => item.wornSlot === undefined)).toBe(true);
  });

  it("状态效果带时长与它改了什么：看不看得见只看有没有可见文本", async () => {
    const world = {
      ...TEST_WORLD,
      actors: TEST_WORLD.actors.map((actor) => {
        if (actor.name === "守烬人") {
          return {
            ...actor,
            statusEffects: [
              {
                key: "drenched",
                name: "淋湿",
                content: "雨还没干。",
                appearance: "靴口一圈深色。",
                duration: 3,
              },
            ],
          };
        }
        if (actor.name === "提灯修士") {
          return {
            ...actor,
            statusEffects: [
              {
                key: "grave-rot",
                name: "尸毒",
                content: "旧疤边缘发痒。",
                duration: 3,
                ops: [{ kind: "damage" as const, damageAmount: 2 }],
              },
            ],
          };
        }
        return actor;
      }),
    };
    const created = await createGame(handle.db, {
      username: DEVELOPER_USER.username,
      name: "状态效果投影测试局",
      world,
    });

    const view = await getActorView(handle.db, created.game.slug, "守烬人");
    expect(view.viewer.statusEffects).toEqual([
      {
        key: "drenched",
        name: "淋湿",
        content: "雨还没干。",
        duration: 3,
        appearance: "靴口一圈深色。",
        mode: "static",
        participatesInAppearance: true,
        stats: [],
        turnReads: [],
      },
    ]);

    const stranger = view.stage?.actors.find((actor) => !actor.self);
    expect(stranger?.sheet.statusEffects).toEqual([
      {
        key: "grave-rot",
        name: "尸毒",
        content: "旧疤边缘发痒。",
        duration: 3,
        mode: "static",
        participatesInAppearance: false,
        stats: [],
        turnReads: [{ label: "每回合伤害", value: 2 }],
      },
    ]);
  });

  it("keeps stage items free of type prefixes", async () => {
    const torch = {
      key: "stage-torch",
      name: "台上火把",
      look: "一支插在墙边的测试火把。",
      kind: "weapon" as const,
      count: 1,
      stats: { damage: 1, block: 0 },
      actions: ["strike"] as const,
      affixes: {
        strike: [
          {
            key: "stage-torch-hit",
            name: "台上火击",
            content: "造成 {{actor.damage}} 点伤害",
            ops: [
              { kind: "damage" as const, plugin: "affix-actor-damage", version: 1, params: {} },
            ],
          },
        ],
      },
    };
    const relic = {
      key: "stage-relic-2",
      name: "台上遗物",
      look: "一件放在台上的测试遗物。",
      kind: "special" as const,
      count: 1,
    };
    const world = {
      ...TEST_WORLD,
      stages: TEST_WORLD.stages.map((stage) =>
        stage.key === "gate"
          ? {
              ...stage,
              zones: (stage.zones ?? []).map((zone) => ({
                ...zone,
                items: [...(zone.items ?? []), torch, relic],
              })),
            }
          : stage,
      ),
    };
    const created = await createGame(handle.db, {
      username: DEVELOPER_USER.username,
      name: "观看者道具测试局",
      world,
    });

    const view = await getActorView(handle.db, created.game.slug, "守烬人");
    const items = view.stage?.zones.flatMap((zone) => zone.items) ?? [];
    expect(items.map((item) => item.name)).toEqual(["台上火把", "台上遗物"]);
    expect(items.map((item) => item.kind)).toEqual(["weapon", "special"]);
  });

  it("让去过封着出口的舞台的角色认得那道门，别人看不见", async () => {
    const world = {
      ...TEST_WORLD,
      visitedStages: [{ actor: "lantern-monk", stage: "nave" }],
      stages: TEST_WORLD.stages.map((stage) =>
        stage.key === "gate"
          ? { ...stage, actions: [...stage.actions, "open_passage" as const] }
          : stage,
      ),
      passages: TEST_WORLD.passages.map((passage) =>
        passage.from === "gate" && passage.to === "nave"
          ? { ...passage, forward: "sealed" as const }
          : passage,
      ),
    };
    const created = await createGame(handle.db, {
      username: DEVELOPER_USER.username,
      name: "封着出口的记性测试局",
      world,
    });
    const slug = created.game.slug;

    const monk = await getActorView(handle.db, slug, "提灯修士");
    expect(monk.stage?.sealedExits.map((exit) => exit.name)).toEqual(["断钟中殿"]);
    expect(monk.stage?.exits.map((exit) => exit.name)).not.toContain("断钟中殿");

    const keeper = await getActorView(handle.db, slug, "守烬人");
    expect(keeper.stage?.sealedExits).toEqual([]);

    const state = await getGameState(handle.db, slug);
    const monkPrompt = buildActorTurnInput(state, findActorByName(state, "提灯修士"));
    expect(monkPrompt).toContain("记得封着的出口");
    expect(monkPrompt).toContain("断钟中殿");
    const keeperPrompt = buildActorTurnInput(state, findActorByName(state, "守烬人"));
    expect(keeperPrompt).not.toContain("记得封着的出口");
    expect(keeperPrompt).not.toContain("断钟中殿");
  });
});
