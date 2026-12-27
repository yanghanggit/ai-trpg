import { randomUUID } from "node:crypto";
import { resolveGameplayRules } from "@ai-trpg/engine/rules";
import { toStats } from "@ai-trpg/engine/stats";
import { eq } from "drizzle-orm";
import { actorItems, actors } from "../../db/schema";
import { resolveAppearance } from "../agents/appearance/form";
import { GameError } from "../errors";
import { itemSeqOf } from "../kernel/addressing/refs";
import { toStatusEffect } from "../kernel/status-effects";
import type { EquipmentSlots } from "../kernel/types";
import { EQUIPMENT_SLOTS } from "../kernel/types";
import { buildActorSystemPrompt } from "../memory/prompts";
import { createActorMemory } from "../memory/store";
import { recordAppearance } from "../persistence/appearances";
import { allocateEntitySeq } from "../persistence/entity-seq";
import type { Executor } from "../persistence/rows";
import { upsertSignatureName } from "../persistence/signature-names";
import { insertSignature } from "../persistence/signatures";
import { recordStageVisit } from "../persistence/visits";
import { combatReadoutOf } from "../values/readout";
import { type Actor, actorInnateActions, type World } from "../world-definition/types";
import { itemValues } from "./item-row";
import type { OpeningActorRef, PromptDump } from "./types";

/**
 * 物化 actor：角色行、开局签名、外观快照、随身道具、记忆与起始到访。
 *
 * 开局只有一个签名（伪装 / 变身后才会插入新的）；外观与起始到访共享同一个时间戳，
 * 免得同一批数据出现先后差异。
 */

/** 物化 actor、开局签名、外观、随身道具、记忆与起始到访。 */
export async function createActors(
  tx: Executor,
  input: {
    gameId: string;
    worldId: string;
    world: World;
    stageIds: Map<string, string>;
    now: Date;
  },
): Promise<{
  actorRefs: Map<string, OpeningActorRef>;
  prompts: PromptDump[];
  /** 内容指认的默认可控角色：建局时把玩家端唯一的绑定落到他身上。 */
  playerActor: OpeningActorRef;
}> {
  const actorRefs = new Map<string, OpeningActorRef>();
  const prompts: PromptDump[] = [];
  const { gameId, worldId, world, stageIds, now } = input;
  const rules = resolveGameplayRules(world.gameplayRules);
  let playerActor: OpeningActorRef | undefined;

  for (const actor of world.actors) {
    const actorStageId = stageIds.get(actor.stageKey);
    if (!actorStageId) {
      throw new GameError("invalid_state", `actor 引用了不存在的 stage: ${actor.stageKey}`);
    }
    const actorId = await insertActor(tx, gameId, actor, actorStageId);

    // 开局只有一个签名。伪装 / 变身之后才会插入新签名。
    const signatureId = randomUUID();
    const signatureSeq = await allocateEntitySeq(tx, gameId);
    await insertSignature(tx, {
      id: signatureId,
      seq: signatureSeq,
      actorId,
      form: actor.signature.form,
    });
    await recordAppearance(tx, {
      gameId,
      actorId,
      signatureId,
      text: resolveAppearance(actor.signature),
      input: {
        source: "seed",
        worldKey: world.key,
        contentVersion: world.contentVersion,
        actorKey: actor.key,
        form: actor.signature.form,
        fallback: !actor.signature.appearance?.trim(),
      },
      now,
    });
    actorRefs.set(actor.key, { actorId, signatureId, signatureSeq, name: actor.name });
    if (actor.isDefaultPlayerActor === true) {
      // 内容校验已保证恰好一个；这里防绕过校验的写入。
      if (playerActor) {
        throw new GameError(
          "invalid_state",
          `默认可控角色不唯一: ${playerActor.name} / ${actor.name}`,
        );
      }
      playerActor = { actorId, signatureId, signatureSeq, name: actor.name };
    }

    const itemSeqByKey = new Map<string, number>();
    const resolvedItems: { seq: number; stats: ReturnType<typeof toStats> }[] = [];
    for (const item of actor.inventory) {
      const seq = await allocateEntitySeq(tx, gameId);
      const values = itemValues(item, seq);
      await tx.insert(actorItems).values({ ...values, actorId });
      itemSeqByKey.set(item.key.trim(), seq);
      resolvedItems.push({ seq, stats: values.stats });
    }
    const equipment: EquipmentSlots = {};
    for (const slot of EQUIPMENT_SLOTS) {
      const key = actor.equipment?.[slot];
      if (key === undefined) {
        continue;
      }
      const seq = itemSeqByKey.get(key.trim());
      if (seq === undefined) {
        throw new GameError("invalid_state", `穿戴引用的道具不在背包里: ${key}`);
      }
      equipment[slot] = itemSeqOf(seq);
    }
    if (Object.keys(equipment).length > 0) {
      await tx.update(actors).set({ equipment }).where(eq(actors.id, actorId));
    }

    // 初始生命也读本局上限：省略 hp 时满血，显式 hp 不超过上限。
    const stats = toStats(actor.stats);
    const statusEffects = (actor.statusEffects ?? []).map(toStatusEffect);
    const readout = combatReadoutOf(
      { stats, equipment, items: resolvedItems, statusEffects },
      rules,
    );
    const initialHp = Math.min(actor.hp ?? readout.stats.maxHp, readout.stats.maxHp);
    if (initialHp !== (actor.hp ?? stats.maxHp)) {
      await tx.update(actors).set({ hp: initialHp }).where(eq(actors.id, actorId));
    }

    const prompt = buildActorSystemPrompt(
      {
        id: worldId,
        name: world.name,
        campaignSetting: world.campaignSetting,
        globalRules: world.globalRules,
      },
      { name: actor.name, profile: actor.profile, form: actor.signature.form },
    );
    prompts.push({ name: actor.name, prompt });
    await createActorMemory(
      tx,
      gameId,
      {
        id: actorId,
        name: actor.name,
        profile: actor.profile,
        openingBriefing: actor.openingBriefing,
        form: actor.signature.form,
      },
      prompt,
    );
    // 开局即在起始舞台：起点算一次到访，起点名字从一开始就是 actor 的知识。
    await recordStageVisit(tx, gameId, actorId, actorStageId, now);
  }
  if (!playerActor) {
    throw new GameError(
      "invalid_state",
      "内容没有默认可控角色：需要一个 actor 标 isDefaultPlayerActor",
    );
  }
  return { actorRefs, prompts, playerActor };
}

async function insertActor(
  tx: Executor,
  gameId: string,
  actor: Actor,
  stageId: string,
): Promise<string> {
  const actorId = randomUUID();
  const stats = toStats(actor.stats);
  // 角色自带的效果只在建局时注入；之后 actor 行是唯一真相，改内容不回改已建的局。
  const statusEffects = (actor.statusEffects ?? []).map(toStatusEffect);
  await tx.insert(actors).values({
    id: actorId,
    seq: await allocateEntitySeq(tx, gameId),
    stageId,
    key: actor.key,
    name: actor.name,
    profile: actor.profile,
    stats,
    // 内容只声明 hp：hp 为 0 就是尸体，没有单独的死亡状态可写。
    hp: actor.hp ?? stats.maxHp,
    statusEffects,
    isDefaultPlayerActor: actor.isDefaultPlayerActor ?? false,
    concealed: actor.concealed ?? false,
    equipment: {},
    knowledgeAccess: [...(actor.knowledgeAccess ?? [])],
    actions: actorInnateActions(actor),
  });
  return actorId;
}

/**
 * 开局前就去过的舞台：写一条到访，和真实走到那里一模一样。
 *
 * 它只影响记忆（认得出这道门、名字可用），不参与 move 权限；`sealed` 边该过不去还是过不去。
 */
export async function bindVisitedStages(
  tx: Executor,
  input: {
    gameId: string;
    world: World;
    stageIds: Map<string, string>;
    actorRefs: Map<string, OpeningActorRef>;
    now: Date;
  },
): Promise<void> {
  for (const entry of input.world.visitedStages ?? []) {
    const actorRef = input.actorRefs.get(entry.actor);
    const stageId = input.stageIds.get(entry.stage);
    if (!actorRef) {
      throw new GameError("invalid_state", `visitedStages 引用了不存在的 actor: ${entry.actor}`);
    }
    if (!stageId) {
      throw new GameError("invalid_state", `visitedStages 引用了不存在的舞台: ${entry.stage}`);
    }
    await recordStageVisit(tx, input.gameId, actorRef.actorId, stageId, input.now);
  }
}

/** 开局名字绑定：观察者与对象都用内容 key 引用，落库时变成 actor / 签名 id。 */
export async function bindSignatureNames(
  tx: Executor,
  input: { gameId: string; world: World; actorRefs: Map<string, OpeningActorRef> },
): Promise<void> {
  for (const binding of input.world.signatureNames ?? []) {
    const observer = input.actorRefs.get(binding.observer);
    const subject = input.actorRefs.get(binding.subject);
    if (!observer) {
      throw new GameError(
        "invalid_state",
        `signatureNames 引用了不存在的观察者: ${binding.observer}`,
      );
    }
    if (!subject) {
      throw new GameError("invalid_state", `signatureNames 引用了不存在的对象: ${binding.subject}`);
    }
    if (observer.actorId === subject.actorId) {
      throw new GameError(
        "invalid_state",
        `signatureNames 不能把自己记作他人: ${binding.observer}`,
      );
    }
    await upsertSignatureName(
      tx,
      {
        gameId: input.gameId,
        observerActorId: observer.actorId,
        signatureId: subject.signatureId,
        name: binding.name,
        source: "content",
        learnedStageId: null,
      },
      new Date(),
    );
  }
}
