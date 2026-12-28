import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import "../src/db/env";
import { BELL_MONASTERY_WORLD } from "../seeds/dark-fantasy";
import { type DatabaseHandle, openDatabase } from "../src/db/connect";
import { resetDomainData, seedDevData } from "../src/db/maintenance";
import { runMigrations } from "../src/db/migrate";
import { stages } from "../src/db/schema";
import { parseAnnounce } from "../src/game/actions/announce";
import { parseSay } from "../src/game/actions/say";
import { parseWhisper } from "../src/game/actions/whisper";
import { parseRecognizeIdentity } from "../src/game/agents/actor-turn/tools";
import { runAgentTurn } from "../src/game/agents/actor-turn/turn";
import { formatForm } from "../src/game/agents/appearance/form";
import { createGame } from "../src/game/create-game";
import { getGameState } from "../src/game/game-state";
import { addressLookupFor, refOf } from "../src/game/kernel/addressing/projection";
import {
  signatureSeqOf,
  stageSeqOf,
  UNNAMED_ACTOR_LABEL,
} from "../src/game/kernel/addressing/refs";
import type { ActorPlan } from "../src/game/kernel/plan";
import { resolveVisibleActor } from "../src/game/lookup";
import { MEMORY_KINDS } from "../src/game/memory/kinds";
import { getGameMemories } from "../src/game/memory/store";
import { takeActorControl } from "../src/game/persistence/actor-controls";
import { setActorConcealed } from "../src/game/persistence/actors";
import { recordAppearance } from "../src/game/persistence/appearances";
import { allocateEntitySeq } from "../src/game/persistence/entity-seq";
import { insertSignature, switchCurrentSignature } from "../src/game/persistence/signatures";
import { settleActorPlan } from "../src/game/settle-plan";
import { submitIdentityCognition } from "../src/game-ops/cognition";
import { DEVELOPER_USER } from "../src/identity";
import type { ChatCompletionService } from "../src/llm/protocol";
import { ChatCompletionResult } from "../src/llm/types";
import { buildActorTurnInput } from "./actor-turn-input";
import { playerTurn } from "./player-turn";
import { allowAllDialogue } from "./test-dialogue-judge";
import { TEST_WORLD } from "./test-world";

const testDatabaseUrl = process.env.TEST_DATABASE_URL?.trim();

function toolCall(name: string, args: Record<string, unknown>) {
  return {
    id: randomUUID(),
    type: "function" as const,
    function: { name, arguments: JSON.stringify(args) },
  };
}

/** 只做一件事：把某个指代记成名字，然后提交。 */
class RecognizeService implements ChatCompletionService {
  calls = 0;
  constructor(
    private readonly targetSignatureSeq: number,
    private readonly name = "无名者",
  ) {}

  async complete(request: Parameters<ChatCompletionService["complete"]>[0]) {
    this.calls += 1;
    const toolCalls = [
      toolCall("recognize_identity", {
        targetSignatureSeq: this.targetSignatureSeq,
        name: this.name,
      }),
      toolCall("finish_turn", {}),
    ];
    return new ChatCompletionResult({
      request,
      aiMessage: { type: "ai", content: "", toolCalls },
      finishReason: "tool_calls",
      toolCalls,
    });
  }
}

async function actorByName(slug: string, handle: DatabaseHandle, name: string) {
  const state = await getGameState(handle.db, slug);
  const actor = state.world.stages.flatMap((stage) => stage.actors).find((a) => a.name === name);
  if (!actor) {
    throw new Error(`缺少 actor: ${name}`);
  }
  return { state, actor };
}

describe.skipIf(!testDatabaseUrl)("names and addresses", () => {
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

  it("loads seed signature names per observer", async () => {
    const created = await createGame(handle.db, {
      username: DEVELOPER_USER.username,
      name: "开局识别测试局",
      world: BELL_MONASTERY_WORLD,
    });
    const state = await getGameState(handle.db, created.game.slug);
    expect(state.signatureNames).toHaveLength(6);
    expect(state.signatureNames.every((row) => row.source === "content")).toBe(true);

    const actors = state.world.stages.flatMap((stage) => stage.actors);
    const badLuck = actors.find((actor) => actor.name === "小鼠“坏运气”");
    const ratKing = actors.find((actor) => actor.name === "鼠王");
    // 幼崽的这条开局绑定显式把鼠王记作「鼠王」；「父王」只是台词里的关系称谓。
    expect(
      state.signatureNames.find(
        (row) => row.observerActorId === badLuck?.id && row.signatureId === ratKing?.signature.id,
      ),
    ).toMatchObject({ name: "鼠王", source: "content" });
    // 幼崽是被奥德里克捡回来的：设定里的真名与这条称呼一致。
    const odric = actors.find((actor) => actor.name === "奥德里克");
    expect(
      state.signatureNames.find(
        (row) => row.observerActorId === badLuck?.id && row.signatureId === odric?.signature.id,
      ),
    ).toMatchObject({ name: "奥德里克", source: "content" });
  });

  it("writes the opening observation with the observer's own addresses", async () => {
    const created = await createGame(handle.db, {
      username: DEVELOPER_USER.username,
      name: "开局观察测试局",
      world: BELL_MONASTERY_WORLD,
    });
    const state = await getGameState(handle.db, created.game.slug);
    const actors = state.world.stages.flatMap((stage) => stage.actors);
    const badLuck = actors.find((actor) => actor.name === "小鼠“坏运气”");
    const odric = actors.find((actor) => actor.name === "奥德里克");
    const cinder = actors.find((actor) => actor.name === "小狗“煤渣”");
    const nameless = actors.find((actor) => actor.name === "无名者");
    if (!badLuck || !odric || !cinder || !nameless) {
      throw new Error("缺少开局观察夹具");
    }

    const memories = await getGameMemories(handle.db, created.game.id);
    const openingOf = (actorId: string) => {
      const memory = memories.find((entry) => entry.ownerId === actorId);
      const observed = memory?.messages.find(
        (item) =>
          (item.metadata as { kind?: string } | undefined)?.kind ===
          MEMORY_KINDS.actorOpeningObservation,
      );
      return observed?.content ?? "";
    };

    // 有称呼写称呼；没称呼写未命名展示加外观。
    const badLuckView = openingOf(badLuck.id);
    expect(badLuckView).toContain("# 本局开局处境");
    expect(badLuckView).toContain("你所在：墓园");
    expect(badLuckView).toContain(`${odric.name}（`);
    expect(badLuckView).toMatch(new RegExp(`${UNNAMED_ACTOR_LABEL}#\\d+ 外观：`));
    expect(badLuckView).not.toContain("煤渣");

    // 棺材里只有自己：名单为空，但处境照样落账。
    const namelessView = openingOf(nameless.id);
    expect(namelessView).toContain("你所在：棺材");
    expect(namelessView).toContain("## 同舞台角色（只列你此刻看得见的角色）\n无");
  });

  it("uses a seed name as the observer's current name", async () => {
    const world = {
      ...TEST_WORLD,
      signatureNames: [{ observer: "ember-keeper", subject: "lantern-monk", name: "提灯人" }],
    };
    const created = await createGame(handle.db, {
      username: DEVELOPER_USER.username,
      name: "种子称呼测试局",
      world,
    });
    const state = await getGameState(handle.db, created.game.slug);
    const actors = state.world.stages.flatMap((stage) => stage.actors);
    const keeper = actors.find((actor) => actor.name === "守烬人");
    const monk = actors.find((actor) => actor.name === "提灯修士");
    const stage = state.world.stages.find((candidate) =>
      candidate.actors.some((actor) => actor.id === keeper?.id),
    );
    if (!keeper || !monk || !stage) {
      throw new Error("缺少测试角色");
    }

    expect(
      state.signatureNames.find(
        (row) => row.observerActorId === keeper.id && row.signatureId === monk.signature.id,
      ),
    ).toMatchObject({ name: "提灯人", source: "content" });
    const address = addressLookupFor(state, keeper, stage);
    expect(address(monk.id).name).toBe("提灯人");
    expect(address(monk.id).signatureSeq).toBe(signatureSeqOf(monk.signature.seq));
    await expect(
      resolveVisibleActor(handle.db, {
        gameId: state.game.id,
        observerId: keeper.id,
        stageId: stage.id,
        signatureSeq: signatureSeqOf(monk.signature.seq),
      }),
    ).resolves.toMatchObject({ id: monk.id });
  });

  it("keeps every emitted reference resolvable in both directions", async () => {
    const created = await createGame(handle.db, {
      username: DEVELOPER_USER.username,
      name: "双向寻址测试局",
      world: BELL_MONASTERY_WORLD,
    });
    await takeActorControl(handle.db, created.game.slug, "无名者");
    await playerTurn(handle.db, created.game.slug, "无名者", { kind: "move", to: "墓园" });

    const { state, actor } = await actorByName(created.game.slug, handle, "奥德里克");
    const stage = state.world.stages.find((candidate) =>
      candidate.actors.some((other) => other.id === actor.id),
    );
    if (!stage) {
      throw new Error("缺少墓园");
    }
    const address = addressLookupFor(state, actor, stage);
    const others = stage.actors.filter((other) => other.id !== actor.id);
    expect(others.some((other) => address(other.id).name !== undefined)).toBe(true);
    expect(others.some((other) => address(other.id).unnamedOrAmbiguous)).toBe(true);

    // 地址是结构化签名序号；每个可见对象都解析回自己。
    for (const target of others) {
      const emitted = address(target.id);
      expect(emitted.signatureSeq).toBe(signatureSeqOf(target.signature.seq));
      const resolved = await resolveVisibleActor(handle.db, {
        gameId: state.game.id,
        observerId: actor.id,
        stageId: stage.id,
        signatureSeq: emitted.signatureSeq as NonNullable<typeof emitted.signatureSeq>,
      });
      expect(resolved.id).toBe(target.id);
    }
  });

  it("only lets actor-facing lookup resolve a visible signature sequence", async () => {
    const created = await createGame(handle.db, {
      username: DEVELOPER_USER.username,
      name: "签名与真名入口测试局",
      world: BELL_MONASTERY_WORLD,
    });
    await takeActorControl(handle.db, created.game.slug, "无名者");
    await playerTurn(handle.db, created.game.slug, "无名者", { kind: "move", to: "墓园" });

    const { state, actor } = await actorByName(created.game.slug, handle, "奥德里克");
    const stage = state.world.stages.find((candidate) =>
      candidate.actors.some((other) => other.id === actor.id),
    );
    if (!stage) {
      throw new Error("缺少墓园");
    }
    const address = addressLookupFor(state, actor, stage);
    const others = stage.actors.filter((other) => other.id !== actor.id);
    const known = others.find((other) => address(other.id).name !== undefined);
    const unknown = others.find((other) => address(other.id).unnamedOrAmbiguous);
    if (!known || !unknown) {
      throw new Error("墓园缺少已知 / 未知目标");
    }

    const resolve = (signatureSeq: number) =>
      resolveVisibleActor(handle.db, {
        gameId: state.game.id,
        observerId: actor.id,
        stageId: stage.id,
        signatureSeq: signatureSeqOf(signatureSeq),
      });

    await expect(resolve(known.signature.seq)).resolves.toMatchObject({ id: known.id });
    await expect(resolve(unknown.signature.seq)).resolves.toMatchObject({ id: unknown.id });
    // 只有序号进入 actor-facing 解析；名字与 id 都不能代替。
    await expect(
      resolveVisibleActor(handle.db, {
        gameId: state.game.id,
        observerId: actor.id,
        stageId: stage.id,
        signatureSeq: signatureSeqOf(999999),
      }),
    ).rejects.toThrow(/找不到这个目标序号/);
  });

  it("keeps the observer's word as a label when two subjects share it", async () => {
    const world = {
      ...BELL_MONASTERY_WORLD,
      // 只覆盖奥德里克的两条称呼，其余种子绑定保留：设定里的真名必须仍有对应称呼。
      signatureNames: [
        ...(BELL_MONASTERY_WORLD.signatureNames ?? []).filter(
          (binding) => binding.observer !== "odric",
        ),
        { observer: "odric", subject: "cinder", name: "伙伴" },
        { observer: "odric", subject: "bad-luck", name: "伙伴" },
      ],
    };
    const created = await createGame(handle.db, {
      username: DEVELOPER_USER.username,
      name: "同名认知测试局",
      world,
    });
    const state = await getGameState(handle.db, created.game.slug);
    const actors = state.world.stages.flatMap((stage) => stage.actors);
    const keeper = actors.find((actor) => actor.name === "奥德里克");
    const monk = actors.find((actor) => actor.name === "小狗“煤渣”");
    const scribe = actors.find((actor) => actor.name === "小鼠“坏运气”");
    const stage = state.world.stages.find((candidate) =>
      candidate.actors.some((actor) => actor.id === keeper?.id),
    );
    if (!keeper || !monk || !scribe || !stage) {
      throw new Error("缺少同名夹具");
    }

    // 名字仍是观察者的认知，但两个同形地址无法指认，于是都退回未命名者。
    const address = addressLookupFor(state, keeper, stage);
    expect(address(monk.id).signatureSeq).toBe(signatureSeqOf(monk.signature.seq));
    expect(address(scribe.id).signatureSeq).toBe(signatureSeqOf(scribe.signature.seq));
    expect(address(monk.id).name).toBeUndefined();
    expect(address(monk.id).unnamedOrAmbiguous).toBe(true);
    // 展示里保留他给的称呼：认知不丢，只是不再是可提交的地址。
    expect(refOf(address(monk.id))).toContain("你的称呼：伙伴");

    const resolve = (signatureSeq: number) =>
      resolveVisibleActor(handle.db, {
        gameId: state.game.id,
        observerId: keeper.id,
        stageId: stage.id,
        signatureSeq: signatureSeqOf(signatureSeq),
      });
    await expect(resolve(monk.signature.seq)).resolves.toMatchObject({ id: monk.id });
    await expect(resolve(scribe.signature.seq)).resolves.toMatchObject({ id: scribe.id });
  });

  it("keeps unknown names out of observations, tool enums and prompts", async () => {
    const created = await createGame(handle.db, {
      username: DEVELOPER_USER.username,
      name: "名字隔离测试局",
      world: BELL_MONASTERY_WORLD,
    });
    await takeActorControl(handle.db, created.game.slug, "无名者");
    await playerTurn(handle.db, created.game.slug, "无名者", { kind: "move", to: "墓园" });

    const { state, actor } = await actorByName(created.game.slug, handle, "奥德里克");
    const stage = state.world.stages.find((candidate) =>
      candidate.actors.some((other) => other.id === actor.id),
    );
    if (!stage) {
      throw new Error("缺少墓园");
    }
    const observation = buildActorTurnInput(state, { actor, stage });

    // 已知的照常出现；没互相介绍过的只以外观出现。
    expect(observation).toContain("煤渣");
    expect(observation).toContain("坏运气");
    expect(observation).not.toContain("无名者");
    expect(observation).toContain("半幅发黄的裹尸布");
    // 控制面给出目标序号；叙述里不把序号当成称呼。
    const unknown = state.world.stages
      .flatMap((candidate) => candidate.actors)
      .find((candidate) => candidate.name === "无名者");
    if (!unknown) {
      throw new Error("缺少无名者");
    }
    expect(observation).toContain(`目标序号 ${unknown.signature.seq}`);
    // 名单里还有未命名角色时，提示词提醒可以记名字。
    expect(observation).toContain("recognize_identity");
  });

  it("renders the turn input environment through the observer's address", async () => {
    const created = await createGame(handle.db, {
      username: DEVELOPER_USER.username,
      name: "回合输入环境渲染测试局",
      world: BELL_MONASTERY_WORLD,
    });
    await takeActorControl(handle.db, created.game.slug, "无名者");
    await playerTurn(handle.db, created.game.slug, "无名者", { kind: "move", to: "墓园" });

    const before = await getGameState(handle.db, created.game.slug);
    const stage = before.world.stages.find((candidate) => candidate.name === "墓园");
    const nameless = stage?.actors.find((actor) => actor.name === "无名者");
    const odric = stage?.actors.find((actor) => actor.name === "奥德里克");
    if (!stage || !nameless || !odric) {
      throw new Error("墓园缺少夹具");
    }
    // 绕过写入守卫直写：模拟建局或历史数据里的裸名字与字面 # 文本。
    await handle.db
      .update(stages)
      .set({ environment: "无名者把灯放在#12旁。" })
      .where(eq(stages.id, stage.id));

    const state = await getGameState(handle.db, created.game.slug);
    const current = state.world.stages.find((candidate) => candidate.id === stage.id);
    const observer = current?.actors.find((actor) => actor.id === odric.id);
    if (!current || !observer) {
      throw new Error("墓园缺少夹具");
    }

    // 回合输入与 look_stage 共用同一套观察者渲染：裸名字改写成未命名展示加外观。
    const input = buildActorTurnInput(state, { actor: observer, stage: current });
    expect(input).toMatch(/未命名者#\d+把灯放在#12旁。/);
    expect(input).toMatch(/未命名者#\d+ 外观：/);
    expect(input).not.toContain("无名者");
  });

  it("lets an actor record a name in its plan without any action", async () => {
    const created = await createGame(handle.db, {
      username: DEVELOPER_USER.username,
      name: "记名字测试局",
      world: BELL_MONASTERY_WORLD,
    });
    await takeActorControl(handle.db, created.game.slug, "无名者");
    await playerTurn(handle.db, created.game.slug, "无名者", { kind: "move", to: "墓园" });
    const { actor } = await actorByName(created.game.slug, handle, "无名者");

    const service = new RecognizeService(actor.signature.seq, "裹尸布人");
    const turn = await runAgentTurn(handle.db, created.game.slug, "奥德里克", service);
    expect(turn.ok).toBe(true);
    expect(turn.loopSuccess).toBe(true);

    const after = await getGameState(handle.db, created.game.slug);
    const odric = after.world.stages
      .flatMap((stage) => stage.actors)
      .find((candidate) => candidate.name === "奥德里克");
    const nameless = after.world.stages
      .flatMap((stage) => stage.actors)
      .find((candidate) => candidate.name === "无名者");
    const name = after.signatureNames.find(
      (row) => row.observerActorId === odric?.id && row.signatureId === nameless?.signature.id,
    );
    expect(name).toMatchObject({ name: "裹尸布人", source: "self" });

    // 记下之后，下一次观察里就会出现这个名字。
    const odricNow = after.world.stages
      .flatMap((stage) => stage.actors)
      .find((candidate) => candidate.name === "奥德里克");
    const stage = after.world.stages.find((candidate) =>
      candidate.actors.some((other) => other.id === odricNow?.id),
    );
    if (!odricNow || !stage) {
      throw new Error("缺少墓园");
    }
    const promptAfter = buildActorTurnInput(after, { actor: odricNow, stage });
    expect(promptAfter).toContain("裹尸布人");
    expect(promptAfter).not.toContain("无名者");
    // 没有未命名角色之后，起名提醒不再出现。
    expect(promptAfter).not.toContain("用 recognize_identity 把它记成");
  });

  it("names a signature in another stage", async () => {
    const created = await createGame(handle.db, {
      username: DEVELOPER_USER.username,
      name: "场外起名测试局",
      world: BELL_MONASTERY_WORLD,
    });
    const state = await getGameState(handle.db, created.game.slug);
    const odric = state.world.stages
      .flatMap((stage) => stage.actors)
      .find((candidate) => candidate.name === "奥德里克");
    const ratKing = state.world.stages
      .flatMap((stage) => stage.actors)
      .find((candidate) => candidate.name === "鼠王");
    if (!odric || !ratKing) {
      throw new Error("缺少测试角色");
    }

    // 鼠王在地窖，奥德里克在墓园：名字是认知，不是视觉，所以照样能记。
    const plan: ActorPlan = {
      actions: [],
      identities: [
        { targetSignatureSeq: signatureSeqOf(ratKing.signature.seq), name: "地窖里的那个" },
      ],
    };
    const result = await settleActorPlan(handle.db, created.game.id, odric.id, plan, true);
    expect(result.ok).toBe(true);

    const after = await getGameState(handle.db, created.game.slug);
    expect(
      after.signatureNames.find(
        (row) => row.observerActorId === odric.id && row.signatureId === ratKing.signature.id,
      ),
    ).toMatchObject({ name: "地窖里的那个", source: "self" });
  });

  it("moves and names someone in the destination stage in one plan", async () => {
    const created = await createGame(handle.db, {
      username: DEVELOPER_USER.username,
      name: "移动中起名测试局",
      world: BELL_MONASTERY_WORLD,
    });
    const state = await getGameState(handle.db, created.game.slug);
    const cinder = state.world.stages
      .flatMap((stage) => stage.actors)
      .find((candidate) => candidate.name === "小狗“煤渣”");
    const ratKing = state.world.stages
      .flatMap((stage) => stage.actors)
      .find((candidate) => candidate.name === "鼠王");
    if (!cinder || !ratKing) {
      throw new Error("缺少测试角色");
    }

    // 走之前就知道地窖里有谁：位移与起名同在一份计划里，谁也不依赖谁。
    const plan: ActorPlan = {
      actions: [
        {
          kind: "move",
          targetStageSeq: stageSeqOf(
            state.world.stages.find((stage) => stage.name === "地窖")?.seq ?? 0,
          ),
        },
      ],
      identities: [
        { targetSignatureSeq: signatureSeqOf(ratKing.signature.seq), name: "地窖里的那个" },
      ],
    };
    const result = await settleActorPlan(handle.db, created.game.id, cinder.id, plan, true);
    expect(result.ok).toBe(true);

    const after = await getGameState(handle.db, created.game.slug);
    expect(
      after.signatureNames.find(
        (row) => row.observerActorId === cinder.id && row.signatureId === ratKing.signature.id,
      ),
    ).toMatchObject({ name: "地窖里的那个", source: "self" });
  });

  it("names a concealed signature", async () => {
    const created = await createGame(handle.db, {
      username: DEVELOPER_USER.username,
      name: "隐匿者起名测试局",
      world: BELL_MONASTERY_WORLD,
    });
    const state = await getGameState(handle.db, created.game.slug);
    const cinder = state.world.stages
      .flatMap((stage) => stage.actors)
      .find((candidate) => candidate.name === "小狗“煤渣”");
    const badLuck = state.world.stages
      .flatMap((stage) => stage.actors)
      .find((candidate) => candidate.name === "小鼠“坏运气”");
    if (!cinder || !badLuck) {
      throw new Error("缺少测试角色");
    }

    // 藏起来只影响别人能不能看见他，不影响我记不记得住他。
    await setActorConcealed(handle.db, badLuck.id, true, new Date());

    const plan: ActorPlan = {
      actions: [],
      identities: [{ targetSignatureSeq: signatureSeqOf(badLuck.signature.seq), name: "小东西" }],
    };
    const result = await settleActorPlan(handle.db, created.game.id, cinder.id, plan, true);
    expect(result.ok).toBe(true);

    const after = await getGameState(handle.db, created.game.slug);
    expect(
      after.signatureNames.find(
        (row) => row.observerActorId === cinder.id && row.signatureId === badLuck.signature.id,
      ),
    ).toMatchObject({ name: "小东西", source: "self" });
  });

  it("only accepts a signature that exists and is not the observer", async () => {
    const created = await createGame(handle.db, {
      username: DEVELOPER_USER.username,
      name: "起名边界测试局",
      world: BELL_MONASTERY_WORLD,
    });
    const state = await getGameState(handle.db, created.game.slug);
    const odric = state.world.stages
      .flatMap((stage) => stage.actors)
      .find((candidate) => candidate.name === "奥德里克");
    if (!odric) {
      throw new Error("缺少测试角色");
    }

    const unknown: ActorPlan = {
      actions: [],
      identities: [{ targetSignatureSeq: signatureSeqOf(9999), name: "谁" }],
    };
    const missing = await settleActorPlan(handle.db, created.game.id, odric.id, unknown, true);
    expect(missing.ok).toBe(false);
    expect(missing.rejection).toMatch(/世界内没有这个目标序号/);

    const self: ActorPlan = {
      actions: [],
      identities: [{ targetSignatureSeq: signatureSeqOf(odric.signature.seq), name: "我自己" }],
    };
    const own = await settleActorPlan(handle.db, created.game.id, odric.id, self, true);
    expect(own.ok).toBe(false);
    expect(own.rejection).toMatch(/不能给自己起名/);
  });

  it("accepts any current name from the player and overwrites it on update", async () => {
    const created = await createGame(handle.db, {
      username: DEVELOPER_USER.username,
      name: "玩家命名测试局",
      world: BELL_MONASTERY_WORLD,
    });
    await takeActorControl(handle.db, created.game.slug, "无名者");
    await playerTurn(handle.db, created.game.slug, "无名者", { kind: "move", to: "墓园" });

    const first = await submitIdentityCognition(handle.db, created.game.slug, "无名者", {
      identities: [{ target: "奥德里克", name: "守墓人" }],
    });
    expect(first.identities).toHaveLength(1);

    const second = await submitIdentityCognition(handle.db, created.game.slug, "无名者", {
      identities: [{ target: "奥德里克", name: "灰衣人" }],
    });
    expect(second.identities).toHaveLength(1);

    const after = await getGameState(handle.db, created.game.slug);
    const nameless = after.world.stages
      .flatMap((stage) => stage.actors)
      .find((candidate) => candidate.name === "无名者");
    const odric = after.world.stages
      .flatMap((stage) => stage.actors)
      .find((candidate) => candidate.name === "奥德里克");
    expect(
      after.signatureNames.find(
        (row) => row.observerActorId === nameless?.id && row.signatureId === odric?.signature.id,
      ),
    ).toMatchObject({ name: "灰衣人", source: "self" });

    // 当前名字就是唯一的 actor-facing 名字；真名不会自动成立。
    const stage = after.world.stages.find((candidate) =>
      candidate.actors.some((actor) => actor.id === nameless?.id),
    );
    if (!nameless || !odric || !stage) {
      throw new Error("缺少墓园夹具");
    }
    const address = addressLookupFor(after, nameless, stage);
    expect(address(odric.id).name).toBe("灰衣人");
    await expect(
      resolveVisibleActor(handle.db, {
        gameId: after.game.id,
        observerId: nameless.id,
        stageId: stage.id,
        signatureSeq: signatureSeqOf(odric.signature.seq),
      }),
    ).resolves.toMatchObject({ id: odric.id });
  });

  it("bumps the version for a direct name without adding a public message", async () => {
    const created = await createGame(handle.db, {
      username: DEVELOPER_USER.username,
      name: "认知版本测试局",
      world: BELL_MONASTERY_WORLD,
    });
    await takeActorControl(handle.db, created.game.slug, "无名者");
    await playerTurn(handle.db, created.game.slug, "无名者", { kind: "move", to: "墓园" });

    const before = await getGameState(handle.db, created.game.slug);
    const turn = await submitIdentityCognition(handle.db, created.game.slug, "无名者", {
      identities: [{ target: "奥德里克", name: "灰衣人" }],
    });
    expect(turn.version).toBe(before.game.version + 1);

    // 名字表在状态里，所以这是一次写：版本必须动，公共事件流不动。
    const after = await getGameState(handle.db, created.game.slug);
    expect(after.game.version).toBe(before.game.version + 1);
    expect(Date.parse(after.game.updatedAt)).toBeGreaterThan(Date.parse(before.game.updatedAt));
    expect(after.messages.length).toBe(before.messages.length);
  });

  it("counts one version bump when a plan carries both an action and a name", async () => {
    const created = await createGame(handle.db, {
      username: DEVELOPER_USER.username,
      name: "认知与动作同轮测试局",
      world: BELL_MONASTERY_WORLD,
    });
    await takeActorControl(handle.db, created.game.slug, "无名者");
    await playerTurn(handle.db, created.game.slug, "无名者", { kind: "move", to: "墓园" });

    const { state, actor: nameless } = await actorByName(created.game.slug, handle, "无名者");
    const odric = state.world.stages
      .flatMap((stage) => stage.actors)
      .find((candidate) => candidate.name === "奥德里克");
    if (!odric) {
      throw new Error("缺少奥德里克");
    }

    const plan: ActorPlan = {
      actions: [{ kind: "wait" }],
      identities: [{ targetSignatureSeq: signatureSeqOf(odric.signature.seq), name: "灰衣人" }],
    };
    const turn = await settleActorPlan(handle.db, state.game.id, nameless.id, plan, true);
    expect(turn.ok).toBe(true);

    // 动作自己已经 bump 过了，认知更新不重复计一次。
    const after = await getGameState(handle.db, created.game.slug);
    expect(after.game.version).toBe(state.game.version + 1);
    expect(
      after.signatureNames.find(
        (row) => row.observerActorId === nameless.id && row.signatureId === odric.signature.id,
      ),
    ).toMatchObject({ name: "灰衣人", source: "self" });
  });

  it("stops using a name after a signature change, and restores on switch back", async () => {
    const created = await createGame(handle.db, {
      username: DEVELOPER_USER.username,
      name: "签名切换识别测试局",
      world: BELL_MONASTERY_WORLD,
    });
    const { actor: odric } = await actorByName(created.game.slug, handle, "奥德里克");

    let maskedId = "";
    await handle.db.transaction(async (tx) => {
      maskedId = randomUUID();
      await insertSignature(tx, {
        id: maskedId,
        seq: await allocateEntitySeq(tx, created.game.id),
        actorId: odric.id,
        form: formatForm("人类", "蒙着面，只露出眼睛"),
        endedAt: new Date(),
      });
      await switchCurrentSignature(tx, odric.id, maskedId, new Date());
      await recordAppearance(tx, {
        gameId: created.game.id,
        actorId: odric.id,
        signatureId: maskedId,
        text: "一个蒙面人，斗篷把身形盖得严严实实。",
        input: {
          source: "seed",
          worldKey: "test",
          contentVersion: "test",
          actorKey: "odric",
          form: formatForm("人类", "蒙着面，只露出眼睛"),
          fallback: false,
        },
        now: new Date(),
      });
    });

    const masked = await getGameState(handle.db, created.game.slug);
    const cinder = masked.world.stages
      .flatMap((stage) => stage.actors)
      .find((candidate) => candidate.name === "小狗“煤渣”");
    const stage = masked.world.stages.find((candidate) =>
      candidate.actors.some((other) => other.id === cinder?.id),
    );
    if (!cinder || !stage) {
      throw new Error("缺少煤渣");
    }
    const maskedView = buildActorTurnInput(masked, { actor: cinder, stage });
    expect(maskedView).not.toContain("奥德里克");
    expect(maskedView).toContain("一个蒙面人");

    await handle.db.transaction(async (tx) => {
      await switchCurrentSignature(tx, odric.id, odric.signature.id, new Date());
    });
    const restored = await getGameState(handle.db, created.game.slug);
    const cinderBack = restored.world.stages
      .flatMap((candidate) => candidate.actors)
      .find((candidate) => candidate.name === "小狗“煤渣”");
    const stageBack = restored.world.stages.find((candidate) =>
      candidate.actors.some((other) => other.id === cinderBack?.id),
    );
    if (!cinderBack || !stageBack) {
      throw new Error("缺少煤渣");
    }
    expect(buildActorTurnInput(restored, { actor: cinderBack, stage: stageBack })).toContain(
      "奥德里克",
    );
  });

  it("lets god-view callers target by canonical name, id, or signature sequence", async () => {
    const created = await createGame(handle.db, {
      username: DEVELOPER_USER.username,
      name: "上帝视角寻址测试局",
      world: TEST_WORLD,
    });
    await takeActorControl(handle.db, created.game.slug, "守烬人");
    const state = await getGameState(handle.db, created.game.slug);
    const monk = state.world.stages
      .flatMap((stage) => stage.actors)
      .find((actor) => actor.name === "提灯修士");
    if (!monk) {
      throw new Error("缺少提灯修士");
    }

    for (const target of [monk.name, monk.id]) {
      const said = await playerTurn(
        handle.db,
        created.game.slug,
        "守烬人",
        { kind: "say", target, message: "测试寻址。" },
        { judge: allowAllDialogue },
      );
      expect(said.ok).toBe(true);
    }
    const bySeq = await playerTurn(
      handle.db,
      created.game.slug,
      "守烬人",
      {
        kind: "say",
        targetSignatureSeq: monk.signature.seq,
        message: "结构化寻址。",
      },
      { judge: allowAllDialogue },
    );
    expect(bySeq.ok).toBe(true);
    const after = await getGameState(handle.db, created.game.slug);
    const targets = after.messages.filter((message) => message.kind === "say");
    expect(targets).toHaveLength(3);
    expect(targets.every((message) => message.targetActorId === monk.id)).toBe(true);
  });

  it("lets speech use structured target seq and treats # as ordinary text", () => {
    expect(() => parseSay({ targetSignatureSeq: 2, message: "你是守烬人？" })).not.toThrow();
    expect(() => parseWhisper({ targetSignatureSeq: 2, message: "灰烬门廊见。" })).not.toThrow();
    expect(() => parseAnnounce({ message: "裂齿短刃在我手里。" })).not.toThrow();
    expect(() => parseSay({ targetSignatureSeq: 2, message: "编号是 #3。" })).not.toThrow();
  });

  it("records as many signature names as the plan carries, and keeps the last one per handle", async () => {
    const created = await createGame(handle.db, {
      username: DEVELOPER_USER.username,
      name: "多名认知测试局",
      world: BELL_MONASTERY_WORLD,
    });
    const state = await getGameState(handle.db, created.game.slug);
    const actors = state.world.stages.flatMap((stage) => stage.actors);
    const odric = actors.find((candidate) => candidate.name === "奥德里克");
    const cinder = actors.find((candidate) => candidate.name === "小狗“煤渣”");
    const badLuck = actors.find((candidate) => candidate.name === "小鼠“坏运气”");
    if (!odric || !cinder || !badLuck) {
      throw new Error("缺少开局角色");
    }

    // 一份计划里给同舞台两个角色起名，且奥德里克出现两次：后一次覆盖前一次。
    const plan: ActorPlan = {
      actions: [],
      identities: [
        { targetSignatureSeq: signatureSeqOf(odric.signature.seq), name: "守墓人" },
        { targetSignatureSeq: signatureSeqOf(badLuck.signature.seq), name: "小东西" },
        { targetSignatureSeq: signatureSeqOf(odric.signature.seq), name: "灰衣人" },
      ],
    };
    const result = await settleActorPlan(handle.db, created.game.id, cinder.id, plan, true);
    expect(result.ok).toBe(true);

    const after = await getGameState(handle.db, created.game.slug);
    const names = after.signatureNames.filter((row) => row.observerActorId === cinder.id);
    expect(names).toHaveLength(2);
    expect(names.every((row) => row.source === "self")).toBe(true);
    expect(names.find((row) => row.signatureId === odric.signature.id)).toMatchObject({
      name: "灰衣人",
    });

    // 只有名字更新的计划不产生公共事件。
    expect(after.messages).toEqual([]);
  });

  it("parses identity bindings by signature sequence and allows # in names", () => {
    expect(parseRecognizeIdentity({ targetSignatureSeq: 3, name: "编号 #3" })).toEqual({
      targetSignatureSeq: signatureSeqOf(3),
      name: "编号 #3",
    });
    expect(() => parseRecognizeIdentity({ targetSignatureSeq: 3, name: "" })).toThrow(/name/);
    expect(() => parseRecognizeIdentity({ targetSignatureSeq: "3", name: "守钟人" })).toThrow(
      /targetSignatureSeq/,
    );
  });
});
