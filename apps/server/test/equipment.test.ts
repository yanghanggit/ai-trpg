import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { DEVELOPER_USER } from "../src/identity";
import { TEST_WORLD } from "./test-world";
import "../src/db/env";
import { type DatabaseHandle, openDatabase } from "../src/db/connect";
import { resetDomainData, seedDevData } from "../src/db/maintenance";
import { runMigrations } from "../src/db/migrate";
import { appearances } from "../src/db/schema";
import { describeSelf, describeStageForActor } from "../src/game/agents/actor-turn/tools";
import { getActorView } from "../src/game/client-view/actor";
import { createGame } from "../src/game/create-game";
import { getGameState } from "../src/game/game-state";
import { signatureSeqOf } from "../src/game/kernel/addressing/refs";
import { getGameMemories } from "../src/game/memory/store";
import { releaseActorControl, takeActorControl } from "../src/game/persistence/actor-controls";
import { setActorConcealed } from "../src/game/persistence/actors";
import { type PlayerActionRequest, playerActionBodySchema } from "../src/game/player/request";
import { advanceAgentTurns, submitPlayerAction } from "../src/game-ops/play";
import {
  abandonWearDraft,
  createWearDraft,
  editWearDraft,
  wearDraftTurn,
} from "../src/game-ops/wear-draft";
import type { ChatCompletionService } from "../src/llm/protocol";
import { ChatCompletionResult, type ToolCall } from "../src/llm/types";
import { buildActorTurnInput } from "./actor-turn-input";
import { actorItemSeq } from "./item-seq";
import { playerTurn } from "./player-turn";

const TEST_KEY = {
  key: "test-key",
  name: "测试钥匙",
  look: "铸铁的测试钥匙。",
  kind: "special" as const,
  count: 1,
};

const TEST_CHARM = {
  key: "test-charm",
  name: "测试护符",
  look: "挂在颈间的一枚测试护符。",
  kind: "accessory" as const,
  participatesInAppearance: true,
  count: 1,
};

const TEST_NAIL = {
  key: "test-nail",
  name: "测试棺钉",
  look: "一截用来测试武器槽的短锥。",
  kind: "weapon" as const,
  count: 1,
  stats: { damage: 2, block: 0 },
  actions: ["strike"] as const,
  affixes: {
    strike: [
      {
        key: "test-nail-pry",
        name: "测试刺击",
        content: "造成 {{actor.damage}} 点伤害",
        ops: [{ kind: "damage" as const, plugin: "affix-actor-damage", version: 1, params: {} }],
      },
    ],
  },
};

const EQUIP_WORLD = {
  ...TEST_WORLD,
  // 三名角色同在门廊：守烬人是换装者，缄默抄经人带着饰品与备用武器，提灯修士只做旁观者。
  signatureNames: (TEST_WORLD.signatureNames ?? []).filter(
    (row) => !(row.observer === "lantern-monk" && row.subject === "silent-scribe"),
  ),
  actors: TEST_WORLD.actors.map((actor) => {
    if (actor.name === "守烬人") {
      return { ...actor, items: [...actor.items, TEST_KEY] };
    }
    if (actor.name === "缄默抄经人") {
      return {
        ...actor,
        stageKey: "gate",
        equipment: { ...actor.equipment, accessory: "test-charm" },
        items: [...actor.items, TEST_CHARM, TEST_NAIL],
      };
    }
    if (actor.name === "提灯修士") {
      return {
        ...actor,
        actions: actor.actions.filter((action) => action !== "equip" && action !== "unequip"),
      };
    }
    return actor;
  }),
};

const testDatabaseUrl = process.env.TEST_DATABASE_URL?.trim();

describe.skipIf(!testDatabaseUrl)("equip and unequip actions", () => {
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

  const createKeeperGame = async (name: string) => {
    const created = await createGame(handle.db, {
      username: DEVELOPER_USER.username,
      name,
      world: EQUIP_WORLD,
    });
    await takeActorControl(handle.db, created.game.slug, "守烬人");
    return created;
  };

  it("草稿隔离：编辑只改预览，确认才成为普通回合", async () => {
    const created = await createKeeperGame("换装草稿隔离测试局");
    const cloakSeq = await actorItemSeq(handle.db, created.game.slug, "守烬人", "旧羊毛斗篷");
    const keySeq = await actorItemSeq(handle.db, created.game.slug, "守烬人", "测试钥匙");
    const before = await getGameState(handle.db, created.game.slug);
    const keeperBefore = before.world.stages
      .flatMap((stage) => stage.actors)
      .find((actor) => actor.name === "守烬人");
    const appearanceBefore = keeperBefore?.appearance.text;

    // 第一条编辑：脱下护甲。世界一个字节都不动。
    const draft = await createWearDraft(handle.db, created.game.slug, "守烬人", {
      kind: "unequip",
      item: cloakSeq,
    });
    expect(draft.preview.changed).toBe(true);
    expect(
      draft.preview.items.find((item) => item.name === "旧羊毛斗篷")?.wornSlot,
    ).toBeUndefined();
    expect(draft.preview.actions.some((action) => action.kind === "equip")).toBe(true);

    const untouched = await getGameState(handle.db, created.game.slug);
    const keeperUntouched = untouched.world.stages
      .flatMap((stage) => stage.actors)
      .find((actor) => actor.name === "守烬人");
    expect(keeperUntouched?.equipment.armor).toBe(cloakSeq);
    expect(untouched.messages).toHaveLength(before.messages.length);
    expect(untouched.game.turnClock).toBe(before.game.turnClock);

    // 再穿回去：净变化归零，草稿还在。
    const back = await editWearDraft(handle.db, created.game.slug, "守烬人", draft.draftId, {
      kind: "equip",
      item: cloakSeq,
    });
    expect(back.preview.changed).toBe(false);

    // 规则错误不改变草稿。
    await expect(
      editWearDraft(handle.db, created.game.slug, "守烬人", draft.draftId, {
        kind: "equip",
        item: keySeq,
      }),
    ).rejects.toThrow("这件道具不能穿戴");
    expect(
      (
        await editWearDraft(handle.db, created.game.slug, "守烬人", draft.draftId, {
          kind: "unequip",
          item: cloakSeq,
        })
      ).preview.changed,
    ).toBe(true);

    // 放弃即清：旧 id 失效。
    await abandonWearDraft(handle.db, created.game.slug, "守烬人", draft.draftId);
    await expect(
      editWearDraft(handle.db, created.game.slug, "守烬人", draft.draftId, {
        kind: "unequip",
        item: cloakSeq,
      }),
    ).rejects.toThrow("不存在或已过期");

    // 新草稿确认：净差量变回普通回合，与 NPC 同路（时钟、记忆、事件、外观都在这一下）。
    const confirmed = await createWearDraft(handle.db, created.game.slug, "守烬人", {
      kind: "unequip",
      item: cloakSeq,
    });
    const turn = await wearDraftTurn(handle.db, created.game.slug, "守烬人", confirmed.draftId, {});
    expect(turn.actions).toEqual([{ kind: "unequip", item: [cloakSeq] }]);
    const service = new AppearanceSubmitService("只穿旧衬衣，手背沾着新土。");
    const result = await submitPlayerAction(handle.db, created.game.slug, "守烬人", turn, {
      service,
      inferenceService: service,
    });
    expect(result.ok).toBe(true);
    expect(service.calls).toBe(1);

    const state = await getGameState(handle.db, created.game.slug);
    const keeper = state.world.stages
      .flatMap((stage) => stage.actors)
      .find((actor) => actor.name === "守烬人");
    expect(keeper?.equipment.armor).toBeUndefined();
    expect(keeper?.appearance.text).toBe("只穿旧衬衣，手背沾着新土。");
    expect(keeper?.appearance.text).not.toBe(appearanceBefore);
    expect(state.game.turnClock).toBe(before.game.turnClock + 1);
    // 公共事件：确认时按净差量一件一行；外观变化另起一条。
    expect(state.messages.slice(-2).map((message) => message.kind)).toEqual([
      "unequip",
      "appearance",
    ]);
    expect(state.messages.at(-2)?.content).toBe("守烬人卸下了旧羊毛斗篷（护甲）。");
    const memories = await getGameMemories(handle.db, created.game.id);
    const own =
      memories
        .find((memory) => memory.name === "守烬人")
        ?.messages.map((message) => message.content)
        .join("\n") ?? "";
    // 确认后是正常回合：自己的记忆里有这次行动反馈。
    expect(own).toContain("你卸下了旧羊毛斗篷（护甲）。");
  });

  it("草稿的净差量可以同时含穿与脱：同一回合里合并计一个非对话名额", async () => {
    const spare = {
      key: "spare-blade",
      name: "备用短刀",
      look: "刀背磨得发亮。",
      kind: "weapon" as const,
      count: 1,
      stats: { damage: 2, block: 0 },
    };
    const world = {
      ...TEST_WORLD,
      actors: TEST_WORLD.actors.map((actor) =>
        actor.name === "守烬人" ? { ...actor, items: [...actor.items, spare] } : actor,
      ),
    };
    const created = await createGame(handle.db, {
      username: DEVELOPER_USER.username,
      name: "草稿混合差量测试局",
      world,
    });
    await takeActorControl(handle.db, created.game.slug, "守烬人");
    const cloakSeq = await actorItemSeq(handle.db, created.game.slug, "守烬人", "旧羊毛斗篷");
    const spareSeq = await actorItemSeq(handle.db, created.game.slug, "守烬人", "备用短刀");

    const draft = await createWearDraft(handle.db, created.game.slug, "守烬人", {
      kind: "unequip",
      item: cloakSeq,
    });
    const armed = await editWearDraft(handle.db, created.game.slug, "守烬人", draft.draftId, {
      kind: "equip",
      item: spareSeq,
    });
    expect(armed.preview.changed).toBe(true);
    // 预览的读数跟着草稿穿戴走：新武器已穿在武器槽，护甲槽空了，伤害按新武器算。
    expect(armed.preview.items.find((item) => item.name === "备用短刀")?.wornSlot?.key).toBe(
      "weapon",
    );
    expect(
      armed.preview.items.find((item) => item.name === "旧羊毛斗篷")?.wornSlot,
    ).toBeUndefined();
    expect(armed.preview.finals.find((read) => read.key === "damage")?.value).toBe(8);

    const turn = await wearDraftTurn(handle.db, created.game.slug, "守烬人", draft.draftId, {});
    expect(turn.actions).toEqual([
      { kind: "equip", item: [spareSeq] },
      { kind: "unequip", item: [cloakSeq] },
    ]);
    const service = new AppearanceSubmitService("腰上挂着备用短刀，旧斗篷不在身上。");
    const result = await submitPlayerAction(handle.db, created.game.slug, "守烬人", turn, {
      service,
      inferenceService: service,
    });
    expect(result.ok).toBe(true);
    // 穿与脱合占一个非对话名额，当回合照常渲染一次外观。
    expect(service.calls).toBe(1);

    const state = await getGameState(handle.db, created.game.slug);
    const keeper = state.world.stages
      .flatMap((stage) => stage.actors)
      .find((actor) => actor.name === "守烬人");
    expect(keeper?.equipment).toEqual({ weapon: spareSeq });
    expect(state.messages.map((message) => message.kind)).toEqual([
      "equip",
      "unequip",
      "appearance",
    ]);
    expect(state.messages[0]?.content).toBe("守烬人穿上了备用短刀（武器），换下了裂齿短刃。");
    expect(state.messages[1]?.content).toBe("守烬人卸下了旧羊毛斗篷（护甲）。");
  });

  it("可以只给道具序号脱下，道具仍在随身道具里", async () => {
    const created = await createKeeperGame("卸下后仍在随身道具测试局");
    const shovelSeq = await actorItemSeq(handle.db, created.game.slug, "守烬人", "裂齿短刃");
    const removed = await playerTurn(handle.db, created.game.slug, "守烬人", {
      kind: "unequip",
      item: [shovelSeq],
    });
    expect(removed.ok).toBe(true);
    expect(removed.plan?.actions[0]).toEqual({
      kind: "unequip",
      itemSeqs: [expect.any(Number)],
    });

    const state = await getGameState(handle.db, created.game.slug);
    const keeper = state.world.stages
      .flatMap((stage) => stage.actors)
      .find((actor) => actor.name === "守烬人");
    expect(keeper?.equipment.weapon).toBeUndefined();
    expect(keeper?.items.map((item) => item.name)).toContain("裂齿短刃");
    expect(state.messages[0]?.content).toBe("守烬人卸下了裂齿短刃（武器）。");
  });

  it("玩家入口只接受道具序号，按名字输入被拒", async () => {
    const created = await createKeeperGame("道具序号换装测试局");
    const state = await getGameState(handle.db, created.game.slug);
    const shovel = state.world.stages
      .flatMap((stage) => stage.actors)
      .find((actor) => actor.name === "守烬人")
      ?.items.find((item) => item.name === "裂齿短刃");
    if (!shovel) {
      throw new Error("缺少裂齿短刃");
    }
    const removed = await playerTurn(handle.db, created.game.slug, "守烬人", {
      kind: "unequip",
      item: [shovel.seq],
    });
    expect(removed.ok).toBe(true);
    expect(removed.plan?.actions[0]).toEqual({ kind: "unequip", itemSeqs: [shovel.seq] });
    expect(playerActionBodySchema.safeParse({ kind: "unequip", item: ["裂齿短刃"] }).success).toBe(
      false,
    );
  });

  /**
   * 走路由那一层：请求形状 → 动作分派 → 服务层。
   *
   * 服务层的用例直接调 `playerEquip` / `playerUnequip`，绕过了分派；这里专门盯住
   * 「请求里的字段有没有被原样带下去」——漏一个字段，服务层只会看到「什么都没给」。
   */
  it("HTTP/CLI 的请求形状原样带到服务层：槽位可省，道具按序号", async () => {
    const created = await createKeeperGame("换装请求形状测试局");
    const state = await getGameState(handle.db, created.game.slug);
    const keeper = state.world.stages
      .flatMap((stage) => stage.actors)
      .find((actor) => actor.name === "守烬人");
    const shovel = keeper?.items.find((item) => item.name === "裂齿短刃");
    if (!shovel) {
      throw new Error("缺少裂齿短刃");
    }
    // 换装不跑规划 loop；外观那一步给一个假服务，好让这一趟离线跑完。
    const services = {
      service: new AppearanceSubmitService("空着手，短刃靠在肩上。"),
      inferenceService: new AppearanceSubmitService("空着手，短刃靠在肩上。"),
    };
    // 先把武器脱掉，留出能按序号重穿的一件。
    await submitPlayerAction(
      handle.db,
      created.game.slug,
      "守烬人",
      { actions: [{ kind: "unequip", item: shovel.seq }] },
      services,
    );
    const afterUnequip = await getGameState(handle.db, created.game.slug);
    const bare = afterUnequip.world.stages
      .flatMap((stage) => stage.actors)
      .find((actor) => actor.name === "守烬人");
    expect(bare?.equipment.weapon).toBeUndefined();
    expect(afterUnequip.messages.map((message) => message.content)).toContain(
      "守烬人卸下了裂齿短刃（武器）。",
    );

    // 穿回去：不给槽位（本来也没有这个字段），由大类推出。
    await submitPlayerAction(
      handle.db,
      created.game.slug,
      "守烬人",
      { actions: [{ kind: "equip", item: shovel.seq }] },
      services,
    );
    const afterEquip = await getGameState(handle.db, created.game.slug);
    const armed = afterEquip.world.stages
      .flatMap((stage) => stage.actors)
      .find((actor) => actor.id === keeper?.id);
    expect(armed?.equipment.weapon).toBe(shovel.seq);
  });

  it("请求体：道具序号可单个或成组，名字输入被拒", () => {
    expect(playerActionBodySchema.parse({ kind: "equip", item: 7 })).toEqual({
      kind: "equip",
      item: 7,
    });
    expect(playerActionBodySchema.parse({ kind: "equip", item: [7, 8] })).toEqual({
      kind: "equip",
      item: [7, 8],
    });
    expect(playerActionBodySchema.parse({ kind: "unequip", slot: "armor" })).toEqual({
      kind: "unequip",
      slot: "armor",
    });
    expect(
      playerActionBodySchema.parse({ kind: "unequip", item: 7, slot: ["weapon", "armor"] }),
    ).toEqual({ kind: "unequip", item: 7, slot: ["weapon", "armor"] });
    expect(() => playerActionBodySchema.parse({ kind: "unequip" })).toThrow(
      "unequip 需要道具序号或槽位",
    );
    expect(() => playerActionBodySchema.parse({ kind: "equip", item: "旧羊毛斗篷" })).toThrow();
    expect(() => playerActionBodySchema.parse({ kind: "equip", item: [] })).toThrow();
  });

  it("没穿着的、穿不上的、重复穿同一件，都直接拒绝且不烧回合", async () => {
    const created = await createKeeperGame("换装拒绝测试局");
    const keySeq = await actorItemSeq(handle.db, created.game.slug, "守烬人", "测试钥匙");
    const cloakSeq = await actorItemSeq(handle.db, created.game.slug, "守烬人", "旧羊毛斗篷");
    const before = await getGameState(handle.db, created.game.slug);

    await expect(
      playerTurn(handle.db, created.game.slug, "守烬人", { kind: "unequip", item: [keySeq] }),
    ).rejects.toThrow("你身上没有穿着这件道具");
    await expect(
      playerTurn(handle.db, created.game.slug, "守烬人", { kind: "equip", item: [keySeq] }),
    ).rejects.toThrow("这件道具不能穿戴");
    // 已经穿着的那件再穿一次什么都不会变：拒绝，而不是白烧一个回合。
    await expect(
      playerTurn(handle.db, created.game.slug, "守烬人", { kind: "equip", item: [cloakSeq] }),
    ).rejects.toThrow("已经穿着这件道具");
    // 一批里只要有一件不成立，整批不落账：前面那件也不穿上。
    await expect(
      playerTurn(handle.db, created.game.slug, "守烬人", {
        kind: "equip",
        item: [keySeq, cloakSeq],
      }),
    ).rejects.toThrow("这件道具不能穿戴");

    const after = await getGameState(handle.db, created.game.slug);
    expect(after.messages).toHaveLength(before.messages.length);
    expect(after.game.turnClock).toBe(before.game.turnClock);
  });

  it("没有声明 equip / unequip 的角色被拒时给出定向说明", async () => {
    const created = await createGame(handle.db, {
      username: DEVELOPER_USER.username,
      name: "穿脱授权测试局",
      world: EQUIP_WORLD,
    });
    // 提灯修士的动作表里没有穿脱：工具表里不会出现，控制面硬提交也要说清为什么不行。
    await takeActorControl(handle.db, created.game.slug, "提灯修士");
    const cloakSeq = await actorItemSeq(handle.db, created.game.slug, "守烬人", "旧羊毛斗篷");
    await expect(
      playerTurn(handle.db, created.game.slug, "提灯修士", { kind: "equip", item: [cloakSeq] }),
    ).rejects.toThrow("不会装备：equip 是固有动作");
    await expect(
      playerTurn(handle.db, created.game.slug, "提灯修士", { kind: "unequip", slot: ["armor"] }),
    ).rejects.toThrow("不会卸装：unequip 是固有动作");
  });

  it("同一批里两件要进同一个槽，整批拒绝", async () => {
    const spare = {
      key: "spare-blade",
      name: "备用短刀",
      look: "刀背磨得发亮。",
      kind: "weapon" as const,
      count: 1,
      stats: { damage: 2, block: 0 },
    };
    const world = {
      ...TEST_WORLD,
      actors: TEST_WORLD.actors.map((actor) =>
        actor.name === "守烬人" ? { ...actor, items: [...actor.items, spare] } : actor,
      ),
    };
    const created = await createGame(handle.db, {
      username: DEVELOPER_USER.username,
      name: "同槽两件测试局",
      world,
    });
    await takeActorControl(handle.db, created.game.slug, "守烬人");
    const spareSeq = await actorItemSeq(handle.db, created.game.slug, "守烬人", "备用短刀");
    const bladeSeq = await actorItemSeq(handle.db, created.game.slug, "守烬人", "裂齿短刃");
    // 随身道具里有两把武器：一个槽只放得下一件，先到先得会让结果取决于数组顺序。
    await expect(
      playerTurn(handle.db, created.game.slug, "守烬人", {
        kind: "equip",
        item: [spareSeq, bladeSeq],
      }),
    ).rejects.toThrow("武器槽一次只能穿一件");

    // 整批拒绝：前面那件也没有穿上。
    const state = await getGameState(handle.db, created.game.slug);
    const keeper = state.world.stages
      .flatMap((stage) => stage.actors)
      .find((actor) => actor.name === "守烬人");
    expect(keeper?.equipment.weapon).toBe(bladeSeq);
    expect(state.messages).toHaveLength(0);
  });

  // 目标态换装：玩家专属，一次说清整身要改成什么。以下守它的三条语义。
  it("空槽位不能卸下", async () => {
    const created = await createKeeperGame("空槽位测试局");
    await expect(
      playerTurn(handle.db, created.game.slug, "守烬人", {
        kind: "unequip",
        slot: ["accessory"],
      }),
    ).rejects.toThrow("槽没有装备");
  });

  it("同槽再穿一件是替换：旧装备退回随身道具，只改索引", async () => {
    const spare = {
      key: "spare-blade",
      name: "备用短刀",
      look: "刀背磨得发亮。",
      kind: "weapon" as const,
      count: 1,
      stats: { damage: 2, block: 0 },
    };
    const world = {
      ...TEST_WORLD,
      actors: TEST_WORLD.actors.map((actor) =>
        actor.name === "守烬人" ? { ...actor, items: [...actor.items, spare] } : actor,
      ),
    };
    const created = await createGame(handle.db, {
      username: DEVELOPER_USER.username,
      name: "同槽替换测试局",
      world,
    });
    await takeActorControl(handle.db, created.game.slug, "守烬人");
    const appearanceBefore = created.world.stages
      .flatMap((stage) => stage.actors)
      .find((actor) => actor.name === "守烬人")?.appearance.text;

    const spareSeq = await actorItemSeq(handle.db, created.game.slug, "守烬人", "备用短刀");
    const bladeSeq = await actorItemSeq(handle.db, created.game.slug, "守烬人", "裂齿短刃");
    // 随身道具里已有裂齿短刃，换成备用短刀。
    await playerTurn(handle.db, created.game.slug, "守烬人", { kind: "equip", item: [spareSeq] });
    let state = await getGameState(handle.db, created.game.slug);
    const afterFirst = state.world.stages
      .flatMap((stage) => stage.actors)
      .find((actor) => actor.name === "守烬人");
    expect(afterFirst?.equipment.weapon).toBe(spareSeq);

    // 再穿回裂齿短刃：不报错、不需要先卸下，槽位直接替换。
    await playerTurn(handle.db, created.game.slug, "守烬人", { kind: "equip", item: [bladeSeq] });
    state = await getGameState(handle.db, created.game.slug);
    const keeper = state.world.stages
      .flatMap((stage) => stage.actors)
      .find((actor) => actor.name === "守烬人");
    expect(keeper?.equipment.weapon).toBe(bladeSeq);
    // 被替换下来的装备仍在随身道具里，没有丢也没有重复穿戴。
    expect(keeper?.items.map((item) => item.name).sort()).toEqual([
      "备用短刀",
      "旧羊毛斗篷",
      "裂齿短刃",
    ]);
    expect(Object.values(keeper?.equipment ?? {}).filter((seq) => seq === spareSeq)).toEqual([]);
    // 结算层只标要不要重算外观；渲染由编排层在事务外补，这里直接落账所以快照未动。
    expect(keeper?.appearance.text).toBe(appearanceBefore);
    // 公共事件流按次记，不做「净变化」归并：两次换装就是两条。
    expect(state.messages.map((message) => message.kind)).toEqual(["equip", "equip"]);
    // 「换一下」要写在文里：被换下的那件仍留着，但世界要知道换的是谁。
    expect(state.messages.map((message) => message.content)).toEqual([
      "守烬人穿上了备用短刀（武器），换下了裂齿短刃。",
      "守烬人穿上了裂齿短刃（武器），换下了备用短刀。",
    ]);

    // 旁观者与舞台记忆只看到「拿起了武器」：替换不说被换下的是谁，也不写道具名。
    const memories = await getGameMemories(handle.db, created.game.id);
    const observerText =
      memories
        .find((memory) => memory.name === "提灯修士")
        ?.messages.map((message) => message.content)
        .join("\n") ?? "";
    expect(observerText.match(/拿起了武器/g)).toHaveLength(2);
    expect(observerText).not.toContain("备用短刀");
    expect(observerText).not.toContain("裂齿短刃");
    const gate = state.world.stages.find((candidate) => candidate.name === "灰烬门廊");
    const stageText =
      memories
        .find((memory) => memory.ownerType === "stage" && memory.ownerId === gate?.id)
        ?.messages.map((message) => message.content)
        .join("\n") ?? "";
    expect(stageText.match(/守烬人拿起了武器。/g)).toHaveLength(2);
    expect(stageText).not.toContain("备用短刀");
    expect(stageText).not.toContain("裂齿短刃");
  });

  it("同舞台可见穿戴由 look_stage 定点展开，环境索引只列角色", async () => {
    const created = await createGame(handle.db, {
      username: DEVELOPER_USER.username,
      name: "名单穿戴测试局",
      world: EQUIP_WORLD,
    });
    await takeActorControl(handle.db, created.game.slug, "守烬人");
    const state = await getGameState(handle.db, created.game.slug);
    const bystander = state.world.stages
      .flatMap((stage) => stage.actors)
      .find((actor) => actor.name === "提灯修士");
    const stage = state.world.stages.find((candidate) =>
      candidate.actors.some((actor) => actor.id === bystander?.id),
    );
    if (!bystander || !stage) {
      throw new Error("缺少灰烬门廊夹具");
    }

    const input = buildActorTurnInput(state, { actor: bystander, stage });
    expect(input).not.toContain("武器：裂齿短刃");
    const others = stage.actors.filter((actor) => actor.id !== bystander.id);
    const look = describeStageForActor(
      state,
      { actor: bystander, stage },
      { actorSeqs: others.map((actor) => signatureSeqOf(actor.signature.seq)), itemSeqs: [] },
    );
    expect(look).toContain("武器：裂齿短刃");
    expect(look).toContain("护甲：旧羊毛斗篷");
  });

  it("默认可控角色亮出武器后，point look 能看到，旁人只收到匿名的换装观察", async () => {
    const created = await createGame(handle.db, {
      username: DEVELOPER_USER.username,
      name: "亮武器测试局",
      world: EQUIP_WORLD,
    });
    await takeActorControl(handle.db, created.game.slug, "缄默抄经人");
    const nailSeq = await actorItemSeq(handle.db, created.game.slug, "缄默抄经人", "测试棺钉");
    await playerTurn(handle.db, created.game.slug, "缄默抄经人", {
      kind: "equip",
      item: [nailSeq],
    });

    const state = await getGameState(handle.db, created.game.slug);
    const bystander = state.world.stages
      .flatMap((candidate) => candidate.actors)
      .find((actor) => actor.name === "提灯修士");
    const stage = state.world.stages.find((candidate) =>
      candidate.actors.some((actor) => actor.id === bystander?.id),
    );
    if (!bystander || !stage) {
      throw new Error("缺少灰烬门廊夹具");
    }

    const input = buildActorTurnInput(state, { actor: bystander, stage });
    expect(input).not.toContain("武器：测试棺钉");
    const scribe = state.world.stages
      .flatMap((candidate) => candidate.actors)
      .find((actor) => actor.name === "缄默抄经人");
    if (!scribe) {
      throw new Error("缺少缄默抄经人");
    }
    expect(
      describeStageForActor(
        state,
        { actor: bystander, stage },
        { actorSeqs: [signatureSeqOf(scribe.signature.seq)], itemSeqs: [] },
      ),
    ).toContain("武器：测试棺钉");
    // 旁人只知道哪一类换了，不知道是哪一件；也不泄露真名。
    const memories = await getGameMemories(handle.db, created.game.id);
    const seen =
      memories
        .find((memory) => memory.name === "提灯修士")
        ?.messages.map((message) => message.content)
        .join("\n") ?? "";
    expect(seen).toContain("拿起了武器。");
    expect(seen).not.toContain("测试棺钉");
    expect(seen).not.toContain("缄默抄经人");
    // 舞台记忆同样只记行为大类，不写道具名。
    const stageText =
      memories
        .find((memory) => memory.ownerType === "stage" && memory.ownerId === stage.id)
        ?.messages.map((message) => message.content)
        .join("\n") ?? "";
    expect(stageText).toContain("缄默抄经人拿起了武器。");
    expect(stageText).not.toContain("测试棺钉");
  });

  it("隐匿中换装：旁人不写观察，舞台记忆照写", async () => {
    const created = await createKeeperGame("隐匿换装观察测试局");
    const state = await getGameState(handle.db, created.game.slug);
    const keeper = state.world.stages
      .flatMap((candidate) => candidate.actors)
      .find((actor) => actor.name === "守烬人");
    const stage = state.world.stages.find((candidate) =>
      candidate.actors.some((actor) => actor.id === keeper?.id),
    );
    if (!keeper || !stage) {
      throw new Error("缺少灰烬门廊夹具");
    }
    await setActorConcealed(handle.db, keeper.id, true, new Date());
    await playerTurn(handle.db, created.game.slug, "守烬人", {
      kind: "unequip",
      slot: ["armor"],
    });

    const memories = await getGameMemories(handle.db, created.game.id);
    const seen =
      memories
        .find((memory) => memory.name === "提灯修士")
        ?.messages.map((message) => message.content)
        .join("\n") ?? "";
    expect(seen).not.toContain("脱下了护甲");
    const stageText =
      memories
        .find((memory) => memory.ownerType === "stage" && memory.ownerId === stage.id)
        ?.messages.map((message) => message.content)
        .join("\n") ?? "";
    expect(stageText).toContain("守烬人脱下了护甲。");
  });

  it("不参与外观的饰品不进名单，穿脱照记公共事件但不碰外观", async () => {
    const world = {
      ...EQUIP_WORLD,
      actors: EQUIP_WORLD.actors.map((actor) => ({
        ...actor,
        items: actor.items.map((item) =>
          item.name === "测试护符" ? { ...item, participatesInAppearance: false } : item,
        ),
      })),
    };
    const created = await createGame(handle.db, {
      username: DEVELOPER_USER.username,
      name: "隐藏饰品名单测试局",
      world,
    });
    await takeActorControl(handle.db, created.game.slug, "缄默抄经人");

    let state = await getGameState(handle.db, created.game.slug);
    const bystander = state.world.stages
      .flatMap((candidate) => candidate.actors)
      .find((actor) => actor.name === "提灯修士");
    const stage = state.world.stages.find((candidate) =>
      candidate.actors.some((actor) => actor.id === bystander?.id),
    );
    const scribe = state.world.stages
      .flatMap((candidate) => candidate.actors)
      .find((actor) => actor.name === "缄默抄经人");
    if (!bystander || !stage || !scribe) {
      throw new Error("缺少灰烬门廊夹具");
    }

    // 别人只看得到参与外观的穿戴；自己仍知道自己戴着什么。
    const input = buildActorTurnInput(state, { actor: bystander, stage });
    expect(input).not.toContain("护甲：无字经页");
    expect(input).not.toContain("测试护符");
    const look = describeStageForActor(
      state,
      { actor: bystander, stage },
      { actorSeqs: [signatureSeqOf(scribe.signature.seq)], itemSeqs: [] },
    );
    expect(look).toContain("护甲：无字经页");
    expect(look).not.toContain("测试护符");
    expect(describeSelf(scribe)).toContain("测试护符");

    // 卸下：公共事件流照常记一条（上帝视角），但旁人没有对应的观察与记忆，
    // 也没有外观行——不参与外观的饰品，世界面上什么都不变。
    await playerTurn(handle.db, created.game.slug, "缄默抄经人", {
      kind: "unequip",
      slot: ["accessory"],
    });
    state = await getGameState(handle.db, created.game.slug);
    expect(
      state.messages.filter(
        (message) => message.kind === "unequip" && message.content.includes("测试护符"),
      ),
    ).toHaveLength(1);
    expect(state.messages.some((message) => message.kind === "appearance")).toBe(false);
    const memories = await getGameMemories(handle.db, created.game.id);
    const seen =
      memories
        .find((memory) => memory.name === "提灯修士")
        ?.messages.map((message) => message.content)
        .join("\n") ?? "";
    expect(seen).not.toContain("卸下了测试护符");
    expect(seen).not.toContain("摘下了饰品");
    // 不参与外观的饰品不写舞台记忆，公共事件流仍是唯一痕迹。
    const stageText =
      memories
        .find((memory) => memory.ownerType === "stage" && memory.ownerId === stage.id)
        ?.messages.map((message) => message.content)
        .join("\n") ?? "";
    expect(stageText).not.toContain("摘下了饰品");
    // 换装是普通回合：自己的记忆里有这次行动反馈；隐形饰品不改可见外观。
    const own =
      memories
        .find((memory) => memory.name === "缄默抄经人")
        ?.messages.map((message) => message.content)
        .join("\n") ?? "";
    expect(own).toContain("你卸下了测试护符（饰品）。");
  });

  it("草稿确认后当回合渲染一次外观", async () => {
    const created = await createKeeperGame("换装推外观测试局");
    const cloakSeq = await actorItemSeq(handle.db, created.game.slug, "守烬人", "旧羊毛斗篷");
    const service = new AppearanceSubmitService("只穿旧衬衣，腰间别着短刃。");
    // 编辑：只改草稿，外观一个字都不动。
    const draft = await createWearDraft(handle.db, created.game.slug, "守烬人", {
      kind: "unequip",
      item: cloakSeq,
    });
    expect(service.calls).toBe(0);

    // 确认：变成普通回合，当回合在事务外补一次外观推理。
    const turn = await wearDraftTurn(handle.db, created.game.slug, "守烬人", draft.draftId, {});
    const submitted = await submitPlayerAction(handle.db, created.game.slug, "守烬人", turn, {
      service,
      inferenceService: service,
    });
    expect(submitted.ok).toBe(true);
    expect(submitted.needsStage).toBe(true);
    // 玩家路径没有规划 loop，只有这一次外观 loop。
    expect(service.calls).toBe(1);
    expect(service.input).toContain("人类:");
    expect(service.input).not.toContain("旧羊毛斗篷");

    const state = await getGameState(handle.db, created.game.slug);
    const keeper = state.world.stages
      .flatMap((stage) => stage.actors)
      .find((actor) => actor.name === "守烬人");
    expect(keeper?.appearance.text).toBe("只穿旧衬衣，腰间别着短刃。");
    expect(keeper?.equipment.armor).toBeUndefined();

    // 新外观已广播给同舞台知道名字的提灯修士。
    const memories = await getGameMemories(handle.db, created.game.id);
    const seen =
      memories
        .find((memory) => memory.name === "提灯修士")
        ?.messages.map((message) => message.content)
        .join("\n") ?? "";
    expect(seen).toContain("只穿旧衬衣，腰间别着短刃。");
  });

  it("草稿预览命中历史外观快照：只读复用，不写记录不调模型", async () => {
    const created = await createKeeperGame("草稿外观缓存测试局");
    const cloakSeq = await actorItemSeq(handle.db, created.game.slug, "守烬人", "旧羊毛斗篷");
    const render = async (appearance: string, action: PlayerActionRequest) => {
      const service = new AppearanceSubmitService(appearance);
      const result = await submitPlayerAction(
        handle.db,
        created.game.slug,
        "守烬人",
        { actions: [action] },
        { service, inferenceService: service },
      );
      expect(result.ok).toBe(true);
      expect(service.calls).toBe(1);
    };
    // 先渲染两个穿戴状态：无甲与有甲。
    await render("空着手，短刃靠在肩上。", { kind: "unequip", slot: "armor" });
    await render("旧斗篷披回肩上，短刃靠在墙边。", { kind: "equip", item: cloakSeq });

    const state = await getGameState(handle.db, created.game.slug);
    const keeper = state.world.stages
      .flatMap((stage) => stage.actors)
      .find((actor) => actor.name === "守烬人");
    if (!keeper) {
      throw new Error("缺少守烬人");
    }
    const rowsBefore = await handle.db
      .select()
      .from(appearances)
      .where(eq(appearances.signatureId, keeper.signature.id));

    const draft = await createWearDraft(handle.db, created.game.slug, "守烬人", {
      kind: "unequip",
      item: cloakSeq,
    });
    // 回到之前那一身：预览直接复用历史快照文本，不写新行。
    expect(draft.preview.appearance).toBe("空着手，短刃靠在肩上。");
    const rowsAfter = await handle.db
      .select()
      .from(appearances)
      .where(eq(appearances.signatureId, keeper.signature.id));
    expect(rowsAfter).toHaveLength(rowsBefore.length);
    await abandonWearDraft(handle.db, created.game.slug, "守烬人", draft.draftId);
  });

  it("NPC 换装是规划与外观两个 loop", async () => {
    const created = await createGame(handle.db, {
      username: DEVELOPER_USER.username,
      name: "NPC换装双循环测试局",
      world: EQUIP_WORLD,
    });
    const initial = await getGameState(handle.db, created.game.slug);
    const shovel = initial.world.stages
      .flatMap((stage) => stage.actors)
      .find((actor) => actor.name === "守烬人")
      ?.items.find((item) => item.name === "裂齿短刃");
    if (!shovel) {
      throw new Error("缺少裂齿短刃");
    }
    await releaseActorControl(handle.db, created.game.slug, "守烬人");
    const planner = new UnequipPlanService(shovel.seq);
    const appearance = new AppearanceSubmitService("空着手，旧斗篷还披在肩上。");
    const { results } = await advanceAgentTurns(
      handle.db,
      created.game.slug,
      { actors: ["守烬人"] },
      { service: planner, inferenceService: appearance },
    );
    expect(results[0]?.ok).toBe(true);
    expect(planner.calls).toBe(1);
    expect(appearance.calls).toBe(1);

    const state = await getGameState(handle.db, created.game.slug);
    const keeper = state.world.stages
      .flatMap((stage) => stage.actors)
      .find((actor) => actor.name === "守烬人");
    expect(keeper?.equipment.weapon).toBeUndefined();
    expect(keeper?.appearance.text).toBe("空着手，旧斗篷还披在肩上。");

    // 公共事件流与玩家入口完全同路：NPC 自己换装也留下穿脱一条与外观一条。
    expect(state.messages.map((message) => message.kind)).toEqual(["unequip", "appearance"]);
    expect(state.messages[0]?.content).toBe("守烬人卸下了裂齿短刃（武器）。");
    expect(state.messages[1]?.content).toBe("守烬人的可见外观变了：空着手，旧斗篷还披在肩上。");
    expect(state.messages.every((message) => message.sourceActorId === keeper?.id)).toBe(true);
    // 槽位在句子里读不出来。
    expect(state.messages[0]?.payload).toMatchObject({
      slot: "weapon",
      itemName: "裂齿短刃",
    });
    expect(state.messages[0]?.turnClock).toBe(state.game.turnClock);
  });

  /** 同舞台多人的一条线路：NPC 换装 → 外观重算 → 另一个人的投影与游标。 */
  it("同舞台里一个人换装：另一个观看者立刻读到新外观，游标也往前走了两条", async () => {
    const created = await createGame(handle.db, {
      username: DEVELOPER_USER.username,
      name: "同舞台换装线路测试局",
      world: EQUIP_WORLD,
    });

    // 换装前：提灯修士和守烬人同处灰烬门廊，是这件事的另一双眼睛。
    const before = await getActorView(handle.db, created.game.slug, "提灯修士");
    const keeperBefore = before.stage.actors.find((actor) => actor.name === "守烬人");
    expect(keeperBefore?.appearance).not.toContain("短刃靠在墙边");

    const initial = await getGameState(handle.db, created.game.slug);
    const shovel = initial.world.stages
      .flatMap((stage) => stage.actors)
      .find((actor) => actor.name === "守烬人")
      ?.items.find((item) => item.name === "裂齿短刃");
    if (!shovel) {
      throw new Error("缺少裂齿短刃");
    }
    await releaseActorControl(handle.db, created.game.slug, "守烬人");
    const { results } = await advanceAgentTurns(
      handle.db,
      created.game.slug,
      { actors: ["守烬人"] },
      {
        service: new UnequipPlanService(shovel.seq),
        inferenceService: new AppearanceSubmitService("短刃靠在墙边，旧斗篷上沾着新泥。"),
      },
    );
    expect(results[0]?.ok).toBe(true);

    // 客户端要的两样都在这一份投影里：新的外观（泡泡的判据）与往前走的游标（未读数）。
    const after = await getActorView(handle.db, created.game.slug, "提灯修士");
    const keeperAfter = after.stage.actors.find((actor) => actor.name === "守烬人");
    expect(keeperAfter?.appearance).toBe("短刃靠在墙边，旧斗篷上沾着新泥。");
    expect(after.messageCursor - before.messageCursor).toBe(2);

    // 两条都在公共事件流上：穿脱一条、外观一条，来源都是换装的那个人。
    const state = await getGameState(handle.db, created.game.slug);
    const fresh = state.messages.slice(-2);
    expect(fresh.map((message) => message.kind)).toEqual(["unequip", "appearance"]);
    expect(fresh.every((message) => message.sourceActorId === keeperAfter?.actorId)).toBe(true);
  });
});

/** 只提交一个外观的假服务；calls 用来数外观 loop。 */
class AppearanceSubmitService implements ChatCompletionService {
  calls = 0;
  input = "";

  constructor(private readonly appearance: string) {}

  async complete(request: Parameters<ChatCompletionService["complete"]>[0]) {
    this.calls += 1;
    this.input = request.inputMessage;
    const toolCalls: ToolCall[] = [
      {
        id: randomUUID(),
        type: "function",
        function: {
          name: "submit_appearance",
          arguments: JSON.stringify({ appearance: this.appearance }),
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

/** 只提交一个卸装计划的假服务；calls 用来数规划 loop。 */
class UnequipPlanService implements ChatCompletionService {
  calls = 0;

  constructor(private readonly itemSeq: number) {}

  async complete(request: Parameters<ChatCompletionService["complete"]>[0]) {
    this.calls += 1;
    const toolCalls: ToolCall[] = [
      {
        id: randomUUID(),
        type: "function",
        function: {
          name: "unequip",
          arguments: JSON.stringify({ itemSeqs: [this.itemSeq] }),
        },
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
