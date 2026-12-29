import { randomUUID } from "node:crypto";
import { stageItems, stagePassages, stages } from "../../db/schema";
import { GameError } from "../errors";
import { buildStageSystemPrompt } from "../memory/prompts";
import { createStageMemory } from "../memory/store";
import { allocateEntitySeq } from "../persistence/entity-seq";
import type { Executor } from "../persistence/rows";
import { assertEdgeShape } from "../stage-state/graph";
import type { Stage, World } from "../world-definition/types";
import { itemValues } from "./item-row";
import type { PromptDump } from "./types";

/**
 * 物化舞台：舞台行、舞台道具、舞台记忆与舞台图。
 *
 * 顺序是强制的：先有 stage id 才能挂道具与记忆；连接必须等两端都建好，
 * 否则只能在写了一半的图上做引用校验。
 */

/** 物化舞台与舞台道具；key 的唯一性由 `parseWorldContent` 保证。 */
export async function createStages(
  tx: Executor,
  input: { gameId: string; worldId: string; world: World },
): Promise<{ stageIds: Map<string, string>; prompts: PromptDump[] }> {
  const stageIds = new Map<string, string>();
  const prompts: PromptDump[] = [];
  const { gameId, worldId, world } = input;

  for (const [ordinal, stage] of world.stages.entries()) {
    const stageId = randomUUID();
    stageIds.set(stage.key, stageId);
    const stageSeq = await allocateEntitySeq(tx, gameId);
    const zones = [];
    for (const zone of stage.zones ?? []) {
      zones.push({
        id: randomUUID(),
        key: zone.key,
        name: zone.name,
        ...(zone.situation === undefined ? {} : { situation: zone.situation }),
      });
    }
    const gates = [];
    for (const gate of stage.gates ?? []) {
      gates.push({
        id: randomUUID(),
        seq: await allocateEntitySeq(tx, gameId),
        key: gate.key,
        name: gate.name,
        ...(gate.situation === undefined ? {} : { situation: gate.situation }),
      });
    }
    await insertStage(tx, worldId, stage, stageId, stageSeq, zones, gates, ordinal);
    const prompt = buildStageSystemPrompt(
      {
        name: world.name,
        campaignSetting: world.campaignSetting,
        globalRules: world.globalRules,
      },
      stage,
    );
    prompts.push({ name: stage.name, prompt });
    await createStageMemory(
      tx,
      gameId,
      { id: stageId, name: stage.name, profile: stage.profile },
      prompt,
    );
    for (const zone of stage.zones ?? []) {
      for (const item of zone.items ?? []) {
        await tx.insert(stageItems).values({
          ...itemValues(item, await allocateEntitySeq(tx, gameId)),
          stageId,
          zoneKey: zone.key,
          gateKey: null,
        });
      }
      if (zone.scenery !== undefined) {
        await tx.insert(stageItems).values({
          ...itemValues(zone.scenery, await allocateEntitySeq(tx, gameId)),
          stageId,
          zoneKey: zone.key,
          gateKey: null,
        });
      }
    }
    for (const gate of stage.gates ?? []) {
      if (gate.scenery === undefined) {
        continue;
      }
      await tx.insert(stageItems).values({
        ...itemValues(gate.scenery, await allocateEntitySeq(tx, gameId)),
        stageId,
        zoneKey: null,
        gateKey: gate.key,
      });
    }
  }
  return { stageIds, prompts };
}

async function insertStage(
  tx: Executor,
  worldId: string,
  stage: Stage,
  stageId: string,
  stageSeq: number,
  zones: readonly {
    id: string;
    key: string;
    name: string;
    situation?: string;
  }[],
  gates: readonly {
    id: string;
    seq: number;
    key: string;
    name: string;
    situation?: string;
  }[],
  ordinal: number,
): Promise<void> {
  await tx.insert(stages).values({
    id: stageId,
    seq: stageSeq,
    worldId,
    key: stage.key,
    name: stage.name,
    profile: stage.profile,
    environment: stage.environment,
    // 区域行只存身份与文本；道具在 stage_items，靠 zone_key 挂回去。
    zones: zones.map((zone) => ({
      id: zone.id,
      key: zone.key,
      name: zone.name,
      ...(zone.situation === undefined ? {} : { situation: zone.situation }),
    })),
    gates: gates.map((gate) => ({
      id: gate.id,
      seq: gate.seq,
      key: gate.key,
      name: gate.name,
      ...(gate.situation === undefined ? {} : { situation: gate.situation }),
    })),
    actions: [...stage.actions],
    // 开场简报与区域初值同一条口径：建局时拷进行，运行时不再回查内容包。
    openingBriefing: (stage.openingBriefing ?? []).map((entry) => ({ ...entry })),
    teleportBlocked: stage.teleportBlocked ?? false,
    ordinal,
  });
}

/** 物化物理通道；两端都必须是本 world 里已声明的 stage，通路实体必须已存在。 */
export async function createPassages(
  tx: Executor,
  input: { worldId: string; world: World; stageIds: Map<string, string> },
): Promise<void> {
  for (const passage of input.world.passages) {
    const fromStageId = input.stageIds.get(passage.from);
    const toStageId = input.stageIds.get(passage.to);
    if (!fromStageId || !toStageId) {
      throw new GameError(
        "invalid_state",
        `通道引用了不存在的 stage: ${passage.from} <-> ${passage.to}`,
      );
    }
    assertEdgeShape(fromStageId, toStageId);
    await tx.insert(stagePassages).values({
      id: randomUUID(),
      worldId: input.worldId,
      fromStageId,
      toStageId,
      fromGateKey: passage.fromGate,
      toGateKey: passage.toGate,
      forward: passage.forward ?? "open",
      backward: passage.backward ?? "open",
    });
  }
}
