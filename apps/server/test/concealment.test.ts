import { afterAll, beforeAll, describe, expect, it } from "vitest";
import "../src/db/env";
import type { DatabaseHandle } from "../src/db/connect";
import { openDatabase } from "../src/db/connect";
import { resetDomainData, seedDevData } from "../src/db/maintenance";
import { runMigrations } from "../src/db/migrate";
import { describeSelf, describeStageForActor } from "../src/game/agents/actor-turn/tools";
import { buildStageTurnInput } from "../src/game/agents/stage-turn/prompt";
import { getActorView } from "../src/game/client-view/actor";
import { createGame } from "../src/game/create-game";
import { declareDeath } from "../src/game/deaths";
import { getGameState } from "../src/game/game-state";
import { signatureSeqOf } from "../src/game/kernel/addressing/refs";
import { getGameMemories } from "../src/game/memory/store";
import { takeActorControl } from "../src/game/persistence/actor-controls";
import { damageActor } from "../src/game/persistence/actors";
import { submitPlayerTurn } from "../src/game/player/turn";
import type { World } from "../src/game/world-definition/types";
import { DEVELOPER_USER } from "../src/identity";
import { buildActorTurnInput } from "./actor-turn-input";
import { actorItemSeq } from "./item-seq";
import { playerTurn } from "./player-turn";
import { allowAllDialogue } from "./test-dialogue-judge";
import { TEST_WORLD } from "./test-world";

const testDatabaseUrl = process.env.TEST_DATABASE_URL?.trim();

/** 测试局：抄经人开局隐匿；给守烬人一枚可偷的铜币。 */
function worldWith(): World {
  return {
    ...TEST_WORLD,
    contentVersion: "test-concealment.v1",
    actors: TEST_WORLD.actors.map((actor) => {
      if (actor.key === "silent-scribe") {
        return {
          ...actor,
          concealed: true,
          actions: ["steal", "inspect", "call", ...actor.actions, "reveal"],
          proficiencies: [
            ...(actor.proficiencies ?? []),
            {
              key: "test-ambush",
              name: "暗伏",
              description: "测试用藏身术。",
              actions: ["hide"] as const,
            },
          ],
        };
      }
      if (actor.key === "ember-keeper") {
        return {
          ...actor,
          actions: ["call", ...actor.actions, "reveal"],
          proficiencies: [
            ...(actor.proficiencies ?? []),
            {
              key: "test-ambush",
              name: "暗伏",
              description: "测试用藏身术。",
              actions: ["hide"] as const,
            },
          ],
          inventory: [
            ...actor.inventory,
            {
              key: "old-coin",
              name: "旧铜币",
              look: "一枚磨得发亮的旧铜币，边缘缺了一角。",
              kind: "special" as const,
              count: 1,
            },
          ],
        };
      }
      return actor;
    }),
  };
}

function memoriesOf(memories: Awaited<ReturnType<typeof getGameMemories>>, name: string): string {
  return (
    memories
      .find((memory) => memory.name === name)
      ?.messages.map((message) => message.content)
      .join("\n") ?? ""
  );
}

function actorIn(state: Awaited<ReturnType<typeof getGameState>>, name: string) {
  const found = state.world.stages.flatMap((stage) => stage.actors).find((a) => a.name === name);
  if (!found) {
    throw new Error(`缺少 actor: ${name}`);
  }
  return found;
}

function stageOf(state: Awaited<ReturnType<typeof getGameState>>, stageName: string) {
  const found = state.world.stages.find((stage) => stage.name === stageName);
  if (!found) {
    throw new Error(`缺少舞台: ${stageName}`);
  }
  return found;
}

describe.skipIf(!testDatabaseUrl)("concealment", () => {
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

  async function create() {
    const created = await createGame(handle.db, {
      username: DEVELOPER_USER.username,
      name: `隐匿测试局-${Math.random().toString(36).slice(2, 8)}`,
      world: worldWith(),
    });
    await takeControl(created.game.slug, "守烬人");
    return created.game.slug;
  }

  /** 动手前重新绑定：接管新的会放开旧的。 */
  async function takeControl(slug: string, name: string): Promise<void> {
    await takeActorControl(handle.db, slug, name);
  }

  /** 把守烬人移到中殿，与隐匿的抄经人同场；提灯修士可一起移过去当旁观者。 */
  async function gather(slug: string, withLantern = false) {
    await takeControl(slug, "守烬人");
    await playerTurn(handle.db, slug, "守烬人", { kind: "move", to: "断钟中殿" });
    if (withLantern) {
      await takeControl(slug, "提灯修士");
      await playerTurn(handle.db, slug, "提灯修士", { kind: "move", to: "断钟中殿" });
    }
  }

  it("隐匿者不进名单、不可被指向，但自己仍看得见别人", async () => {
    const slug = await create();
    await playerTurn(handle.db, slug, "守烬人", { kind: "move", to: "断钟中殿" });
    const state = await getGameState(handle.db, slug);
    const nave = stageOf(state, "断钟中殿");
    const ember = actorIn(state, "守烬人");
    const scribe = actorIn(state, "缄默抄经人");

    expect(scribe.concealed).toBe(true);
    expect(buildActorTurnInput(state, { actor: ember, stage: nave })).not.toContain("缄默抄经人");
    // 隐匿者不在可见枚举里：点名查它只得到「没有可查看的对象」，不泄露它在这里。
    const hiddenLook = describeStageForActor(
      state,
      { actor: ember, stage: nave },
      { actorSeqs: [signatureSeqOf(scribe.signature.seq)], itemSeqs: [] },
    );
    expect(hiddenLook).not.toContain("缄默抄经人");
    expect(hiddenLook).toContain("没有可定点查看");
    expect(describeSelf(scribe)).toContain("（隐匿）");
    // 隐匿只影响旁人如何看它；它自己仍看得见同场的人。
    expect(buildActorTurnInput(state, { actor: scribe, stage: nave })).toContain("守烬人");
    expect(actorIn(state, "提灯修士").concealed).toBe(false);

    // 显式声明的 reveal 在已现身时幂等。
    await takeControl(slug, "守烬人");
    const visibleReveal = await playerTurn(handle.db, slug, "守烬人", { kind: "reveal" });
    expect(visibleReveal.ok).toBe(true);

    const view = await getActorView(handle.db, slug, "守烬人");
    expect(view.stage?.actors.map((actor) => actor.actorId)).not.toContain(scribe.id);

    // 名字指向被隐匿者时按「找不到」拒绝，不确认他在这里。
    await takeControl(slug, "守烬人");
    await expect(
      playerTurn(
        handle.db,
        slug,
        "守烬人",
        { kind: "say", target: "缄默抄经人", message: "出来。" },
        { judge: allowAllDialogue },
      ),
    ).rejects.toThrow("找不到");
    await takeControl(slug, "守烬人");
    await expect(
      playerTurn(
        handle.db,
        slug,
        "守烬人",
        { kind: "say", targetSignatureSeq: scribe.signature.seq, message: "出来。" },
        { judge: allowAllDialogue },
      ),
    ).rejects.toThrow("找不到");
  });

  it("说话自动先现身，只追加一次反馈，之后进名单", async () => {
    const slug = await create();
    await gather(slug);
    await takeControl(slug, "缄默抄经人");
    const result = await playerTurn(
      handle.db,
      slug,
      "缄默抄经人",
      { kind: "say", target: "守烬人", message: "别动。" },
      { judge: allowAllDialogue },
    );
    expect(result.ok).toBe(true);

    const state = await getGameState(handle.db, slug);
    const nave = stageOf(state, "断钟中殿");
    expect(actorIn(state, "缄默抄经人").concealed).toBe(false);
    expect(buildActorTurnInput(state, { actor: actorIn(state, "守烬人"), stage: nave })).toContain(
      "缄默抄经人",
    );

    const memories = await getGameMemories(handle.db, state.game.id);
    const own = memoriesOf(memories, "缄默抄经人");
    expect(own).toContain("你从暗处现身了");
    expect(own.match(/你从暗处现身了/g)).toHaveLength(1);
    expect(memoriesOf(memories, "守烬人")).toContain("别动。");
  });

  it("耳语会先现身：目标听见耳语，旁观者看到现身事件", async () => {
    const slug = await create();
    await gather(slug, true);
    await takeControl(slug, "缄默抄经人");
    const result = await playerTurn(
      handle.db,
      slug,
      "缄默抄经人",
      { kind: "whisper", target: "守烬人", message: "有人在等你。" },
      { judge: allowAllDialogue },
    );
    expect(result.ok).toBe(true);

    const state = await getGameState(handle.db, slug);
    const memories = await getGameMemories(handle.db, state.game.id);
    const target = memoriesOf(memories, "守烬人");
    expect(target).toContain("有人在等你。");
    expect(target).toContain("从暗处现身");
    const bystander = memoriesOf(memories, "提灯修士");
    expect(bystander).toContain("从暗处现身");
    expect(bystander).not.toContain("有人在等你。");
  });

  it("传音不现身：目标听见，旁人看不到现身", async () => {
    const slug = await create();
    await takeControl(slug, "缄默抄经人");
    const result = await playerTurn(
      handle.db,
      slug,
      "缄默抄经人",
      { kind: "call", target: "守烬人", message: "在门廊等我。" },
      { judge: allowAllDialogue },
    );
    expect(result.ok).toBe(true);
    const state = await getGameState(handle.db, slug);
    expect(actorIn(state, "缄默抄经人").concealed).toBe(true);
    const memories = await getGameMemories(handle.db, state.game.id);
    expect(memoriesOf(memories, "守烬人")).toContain("在门廊等我。");
    expect(memoriesOf(memories, "守烬人")).not.toContain("从暗处现身");
  });

  it("隐匿中查看留痕但只给目标匿名提示，仍保持隐匿", async () => {
    const slug = await create();
    await gather(slug);
    await takeControl(slug, "缄默抄经人");
    const result = await playerTurn(handle.db, slug, "缄默抄经人", {
      kind: "inspect",
      target: "守烬人",
    });
    expect(result.ok).toBe(true);

    const state = await getGameState(handle.db, slug);
    expect(actorIn(state, "缄默抄经人").concealed).toBe(true);
    const memories = await getGameMemories(handle.db, state.game.id);
    const target = memoriesOf(memories, "守烬人");
    expect(target).toContain("有人翻看了你随身携带的东西");
    expect(target).not.toContain("缄默抄经人");
  });

  it("隐匿中窃取一律先现身：不留无声的窃取", async () => {
    const slug = await create();
    await gather(slug);
    await takeControl(slug, "缄默抄经人");
    const stolen = await playerTurn(handle.db, slug, "缄默抄经人", {
      kind: "steal",
      target: "守烬人",
      item: await actorItemSeq(handle.db, slug, "守烬人", "旧铜币"),
    });
    expect(stolen.ok).toBe(true);

    const state = await getGameState(handle.db, slug);
    expect(actorIn(state, "缄默抄经人").concealed).toBe(false);
    // 现身是一条舞台可见的事件，窃取本身只写给目标。
    const memories = await getGameMemories(handle.db, state.game.id);
    expect(memoriesOf(memories, "守烬人")).toContain("取走了");
  });

  it("隐匿移动不写旁人观察；之后可重新隐匿与主动现身", async () => {
    const slug = await create();
    await takeControl(slug, "缄默抄经人");
    await playerTurn(handle.db, slug, "缄默抄经人", { kind: "move", to: "灰烬门廊" });

    const state = await getGameState(handle.db, slug);
    const gate = stageOf(state, "灰烬门廊");
    expect(actorIn(state, "缄默抄经人").concealed).toBe(true);
    expect(
      buildActorTurnInput(state, { actor: actorIn(state, "守烬人"), stage: gate }),
    ).not.toContain("缄默抄经人");
    // 公共事件流仍是上帝视角：移动本身有记录，只是不进旁人记忆。
    expect(
      state.messages.some((message) =>
        message.content.includes(
          "缄默抄经人从断钟中殿的「拱门」离开，从灰烬门廊的「门闩」进入灰烬门廊",
        ),
      ),
    ).toBe(true);
    const memories = await getGameMemories(handle.db, state.game.id);
    const emberMemory = memoriesOf(memories, "守烬人");
    expect(emberMemory).not.toContain("进入了灰烬门廊");
    expect(emberMemory).not.toContain("缄默抄经人");

    // 显式 hide 幂等；reveal 让旁人看见，随后还能再 hide。
    await takeControl(slug, "缄默抄经人");
    const hinted = await playerTurn(
      handle.db,
      slug,
      "缄默抄经人",
      { kind: "say", target: "守烬人", message: "我在这里。" },
      { judge: allowAllDialogue },
    );
    expect(hinted.ok).toBe(true);
    expect(actorIn(await getGameState(handle.db, slug), "缄默抄经人").concealed).toBe(false);

    await takeControl(slug, "缄默抄经人");
    const hidden = await playerTurn(handle.db, slug, "缄默抄经人", { kind: "hide" });
    expect(hidden.ok).toBe(true);
    const hiddenState = await getGameState(handle.db, slug);
    const hiddenScribe = actorIn(hiddenState, "缄默抄经人");
    expect(hiddenScribe.concealed).toBe(true);
    const hideMessage = hiddenState.messages.find(
      (message) => message.kind === "hide" && message.sourceActorId === hiddenScribe.id,
    );
    expect(hideMessage?.content).toBe("缄默抄经人隐入暗处。");
    const hiddenMemories = await getGameMemories(handle.db, hiddenState.game.id);
    expect(memoriesOf(hiddenMemories, "缄默抄经人")).toContain("你隐入暗处");
    expect(memoriesOf(hiddenMemories, "守烬人")).not.toContain("隐入暗处");
    const hiddenStage = hiddenState.world.stages.find((stage) =>
      stage.actors.some((actor) => actor.id === hiddenScribe.id),
    );
    const hiddenStageMemory = hiddenMemories.find(
      (memory) => memory.ownerType === "stage" && memory.ownerId === hiddenStage?.id,
    );
    expect(
      hiddenStageMemory?.messages.some((message) => message.content.includes("隐入暗处")),
    ).toBe(false);
    const worldMemory = hiddenMemories.find((memory) => memory.ownerType === "world");
    expect(worldMemory?.messages.some((message) => message.content.includes("隐入暗处"))).toBe(
      false,
    );

    const hideCount = hiddenState.messages.filter((message) => message.kind === "hide").length;
    await takeControl(slug, "缄默抄经人");
    const hiddenAgain = await playerTurn(handle.db, slug, "缄默抄经人", { kind: "hide" });
    expect(hiddenAgain.ok).toBe(true);
    expect(
      (await getGameState(handle.db, slug)).messages.filter((message) => message.kind === "hide")
        .length,
    ).toBe(hideCount);

    await takeControl(slug, "缄默抄经人");
    const revealed = await playerTurn(handle.db, slug, "缄默抄经人", { kind: "reveal" });
    expect(revealed.ok).toBe(true);
    expect(actorIn(await getGameState(handle.db, slug), "缄默抄经人").concealed).toBe(false);
  });

  it("同回合动作按对话段在前排序：hide 与 announce 提交顺序不影响落账顺序", async () => {
    for (const [actions, reordered] of [
      [[{ kind: "hide" as const }, { kind: "announce" as const, message: "我先说一句。" }], true],
      [[{ kind: "announce" as const, message: "我先说一句。" }, { kind: "hide" as const }], false],
    ] as const) {
      const slug = await create();
      await takeControl(slug, "守烬人");
      const result = await submitPlayerTurn(
        handle.db,
        slug,
        "守烬人",
        { actions: [...actions] },
        { judge: allowAllDialogue },
      );
      expect(result.ok).toBe(true);
      const state = await getGameState(handle.db, slug);
      expect(state.messages.map((message) => message.kind)).toEqual(["announce", "hide"]);
      expect(actorIn(state, "守烬人").concealed).toBe(true);
      const keeperMemory = memoriesOf(await getGameMemories(handle.db, state.game.id), "守烬人");
      expect(keeperMemory.includes("本回合提交顺序与执行顺序不同")).toBe(reordered);
      if (reordered) {
        expect(keeperMemory).toContain("announce → hide");
      }
    }
  });

  it("死亡会解除隐匿：尸体必须能被发现", async () => {
    const slug = await create();
    await takeControl(slug, "守烬人");
    await playerTurn(handle.db, slug, "守烬人", { kind: "move", to: "断钟中殿" });
    const state = await getGameState(handle.db, slug);
    const scribe = actorIn(state, "缄默抄经人");
    const stage = state.world.stages.find((candidate) =>
      candidate.actors.some((actor) => actor.id === scribe.id),
    );
    if (!stage) throw new Error("缺少舞台");
    await damageActor(handle.db, scribe.id, 999, new Date());
    const declared = await declareDeath(handle.db, state.game.id, {
      id: scribe.id,
      name: scribe.name,
      stageId: stage.id,
    });
    expect(declared.declared).toBe(true);
    const after = await getGameState(handle.db, slug);
    expect(actorIn(after, "缄默抄经人").concealed).toBe(false);
    const memories = await getGameMemories(handle.db, state.game.id);
    expect(memoriesOf(memories, "守烬人")).toContain("倒下了");
  });

  it("舞台提示词把隐匿者放进独立区块，并禁止写进 environment", async () => {
    const slug = await create();
    const state = await getGameState(handle.db, slug);
    const nave = stageOf(state, "断钟中殿");
    const prompt = buildStageTurnInput(state, nave);
    expect(prompt).toContain("隐匿中的角色");
    expect(prompt).toContain("缄默抄经人（隐匿，角色 key：silent-scribe）");
    expect(prompt).toContain("不要写进 environment");
  });
});
