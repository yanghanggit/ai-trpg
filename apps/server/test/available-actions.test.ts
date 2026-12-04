import { afterAll, beforeAll, describe, expect, it } from "vitest";
import "../src/db/env";
import { BROKEN_BRIDGE_INN_WORLD, CROW_GRAVE_WORLD } from "../seeds/dark-fantasy";
import { type DatabaseHandle, openDatabase } from "../src/db/connect";
import { resetDomainData, seedDemoData } from "../src/db/maintenance";
import { runMigrations } from "../src/db/migrate";
import { createGame } from "../src/game";
import { readActorActions } from "../src/game-ops";
import { DEMO_USER } from "../src/identity";

const testDatabaseUrl = process.env.TEST_DATABASE_URL?.trim();

/**
 * 可用动作清单：三处来源合并后的样子。
 *
 * 这份清单同时喂着提示词、工具表与结算授权，所以用例盯的是**来源边界**：
 * 固有声明的、穿戴借出的、持有借出的，各自进得来、且只在该来的时候进来。
 */
describe.skipIf(!testDatabaseUrl)("可用动作", () => {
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

  async function newGame(name: string, world: unknown) {
    const created = await createGame(handle.db, {
      username: DEMO_USER.username,
      name,
      world: world as never,
    });
    return created.game.slug;
  }

  it("固有动作来自内容声明：没有武器就没有挥击", async () => {
    // 断桥客栈的三个人都没有武器，旅人只有可换的衣物。
    const slug = await newGame("动作清单·客栈", BROKEN_BRIDGE_INN_WORLD);
    const { actions } = await readActorActions(handle.db, slug);

    expect(actions.map((action) => action.kind)).toEqual([
      "say",
      "whisper",
      "announce",
      "wait",
      "brawl",
      "equip",
      "unequip",
      // 主角在建局那一刻就被绑给玩家，所以玩家专属的目标态换装也在清单里。
      "wear",
    ]);
    // 槽位与持有都没借出任何东西：这两个动作此时不该出现。
    expect(actions.some((action) => action.kind === "strike")).toBe(false);
    expect(actions.some((action) => action.kind === "use")).toBe(false);

    const equip = actions.find((action) => action.kind === "equip");
    expect(equip).toEqual({
      kind: "equip",
      summary: "穿上背包里的一件道具，同槽那件被换下",
      source: { kind: "innate" },
      maxTargets: 1,
    });
    const unequip = actions.find((action) => action.kind === "unequip");
    expect(unequip).toEqual({
      kind: "unequip",
      summary: "脱下身上穿着的一件道具",
      source: { kind: "innate" },
      maxTargets: 1,
    });
    // 换装的三条都是人的固有动作：能不能换与此刻有没有东西可换是两件事，
    // 所以清单上只写动作本身，不挂道具名、也不挂槽位。
    const wear = actions.find((action) => action.kind === "wear");
    expect(wear).toEqual({
      kind: "wear",
      summary: "换一身装备：把要改的那几格写成目标状态，穿与脱同在一个行动里",
      source: { kind: "innate" },
      maxTargets: 1,
    });

    // 同一个内容里的 NPC 没被接管：只有兜底的命令式两条，没有玩家专属的目标态。
    const npc = await readActorActions(handle.db, slug, "温娜");
    expect(npc.actions.map((action) => action.kind)).toEqual([
      "say",
      "whisper",
      "announce",
      "wait",
      "brawl",
    ]);
    expect(npc.actions.some((action) => action.kind === "wear")).toBe(false);
  });

  it("目标是观察者称呼，不是真名", async () => {
    const slug = await newGame("动作清单·称呼", BROKEN_BRIDGE_INN_WORLD);

    // 旅人只认得「掌柜的 / 盐贩子」；真名在控制面，不该出现在这里。
    const asTraveler = await readActorActions(handle.db, slug);
    const say = asTraveler.actions.find((action) => action.kind === "say");
    expect(say?.targets).toEqual(["掌柜的", "盐贩子"]);

    // 换一个观察者：同一个动作，看的仍是这两个人，但称呼跟着换。
    const asWenna = await readActorActions(handle.db, slug, "温娜");
    const herSay = asWenna.actions.find((action) => action.kind === "say");
    expect(herSay?.targets).toEqual(["戈特", "披斗篷的"]);
    expect(JSON.stringify(asWenna.actions)).not.toContain("无名旅人");
  });

  it("槽位携带：武器穿在身上，动作才借出来", async () => {
    const slug = await newGame("动作清单·武器", CROW_GRAVE_WORLD);

    // 收尸人卡尔扛着封尸锤：单手砸 + 半圈抡开，目标上限写在锤子上。
    const { actions } = await readActorActions(handle.db, slug, "收尸人卡尔");
    const strike = actions.find((action) => action.kind === "strike");
    expect(strike?.source).toEqual({
      kind: "slot",
      slot: "weapon",
      slotLabel: "武器",
      item: "封尸锤",
    });
    const cleave = actions.find((action) => action.kind === "cleave");
    expect(cleave?.maxTargets).toBe(2);

    // 主角手里是拾骨钩：只有挥击，没有横扫——上限仍是默认的 1。
    const asPlayer = await readActorActions(handle.db, slug);
    expect(asPlayer.actions.find((action) => action.kind === "strike")?.source).toEqual({
      kind: "slot",
      slot: "weapon",
      slotLabel: "武器",
      item: "拾骨钩",
    });
    expect(asPlayer.actions.some((action) => action.kind === "cleave")).toBe(false);
  });

  it("持有携带：带使用词缀的道具不看是否穿戴", async () => {
    const slug = await newGame("动作清单·持有", CROW_GRAVE_WORLD);

    // 鸦猎薇拉身上带着旧骨哨（valuable，不在任何槽里），照样借出 use。
    const { actions } = await readActorActions(handle.db, slug, "鸦猎薇拉");
    const use = actions.find((action) => action.kind === "use");
    expect(use?.source).toEqual({ kind: "held", item: "旧骨哨" });
    // 用哪件道具写在来源里，候选只剩「指向谁」——不再重复一遍道具名。
    expect(use).not.toHaveProperty("items");
    // 她的鸦啄是短刃：只提供挥击，没有横扫。
    expect(actions.find((action) => action.kind === "strike")?.source).toEqual({
      kind: "slot",
      slot: "weapon",
      slotLabel: "武器",
      item: "鸦啄",
    });
    expect(actions.some((action) => action.kind === "cleave")).toBe(false);
  });
});
