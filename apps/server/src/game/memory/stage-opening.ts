import type { StageOpeningBriefingEntry } from "../kernel/actor-state";
import { listStageItems } from "../persistence/items";
import { MEMORY_KINDS } from "./kinds";
import { buildStageOpeningBriefing, buildStageOpeningSnapshot } from "./prompts";
import { appendMemoryMessages, claimOpeningKind, hasOpeningKind } from "./store";
import type { LoadedMemory, MemoryExecutor } from "./types";

/**
 * 舞台的开场记忆，幂等补写两次：**状态快照**是那一刻的环境、区域、通路、布景与道具（从库里算）；
 * **开场简报**是内容给舞台的开场输入（写什么由内容决定）。
 *
 * 两次都是「开场」：只发生一次，与消息能不能活下来无关。判据是 memory 行上的
 * `opening_kinds`，不是消息列表——消息会被压缩吃掉，压缩之后绝不能重演开场。
 */

export function hasStageOpeningSnapshot(memory: LoadedMemory): boolean {
  return hasOpeningKind(memory, MEMORY_KINDS.stageOpeningSnapshot);
}

/**
 * 幂等补写：只记录「这个舞台第一次落记忆那一刻」的状态，不追现状；老局无需回填，
 * 从未被写过的舞台也不付这条记忆。
 */
export async function ensureStageOpeningSnapshot(
  executor: MemoryExecutor,
  memory: LoadedMemory,
  stage: {
    id: string;
    name: string;
    environment: string;
    zones: readonly {
      key: string;
      name: string;
      situation?: string;
    }[];
    gates?: readonly {
      key: string;
      name: string;
      situation?: string;
    }[];
  },
): Promise<boolean> {
  if (!(await claimOpeningKind(executor, memory, MEMORY_KINDS.stageOpeningSnapshot))) {
    return false;
  }
  const itemsByZone = new Map<string, string[]>();
  const sceneryByZone = new Map<string, string>();
  const sceneryByGate = new Map<string, string>();
  for (const item of await listStageItems(executor, stage.id)) {
    if (item.zoneKey !== null) {
      if (item.kind === "scenery") {
        sceneryByZone.set(item.zoneKey, item.name);
      } else {
        const list = itemsByZone.get(item.zoneKey) ?? [];
        list.push(item.name);
        itemsByZone.set(item.zoneKey, list);
      }
    } else if (item.gateKey !== null) {
      sceneryByGate.set(item.gateKey, item.name);
    }
  }
  const zones = stage.zones.map((zone) => {
    const scenery = sceneryByZone.get(zone.key);
    return {
      ...zone,
      items: (itemsByZone.get(zone.key) ?? []).map((name) => ({ name })),
      ...(scenery === undefined ? {} : { scenery: { name: scenery } }),
    };
  });
  const gates = (stage.gates ?? []).map((gate) => {
    const scenery = sceneryByGate.get(gate.key);
    return {
      ...gate,
      ...(scenery === undefined ? {} : { scenery: { name: scenery } }),
    };
  });
  await appendMemoryMessages(
    executor,
    memory.row.id,
    [
      {
        type: "human",
        content: buildStageOpeningSnapshot({ ...stage, zones, gates }),
        metadata: { kind: MEMORY_KINDS.stageOpeningSnapshot },
      },
    ],
    // 补写落在任意时刻，但它描述的是开局：时刻固定为 0，不跟着「现在」漂。
    { at: 0 },
  );
  return true;
}

export function hasStageOpeningBriefing(memory: LoadedMemory): boolean {
  return hasOpeningKind(memory, MEMORY_KINDS.stageOpeningBriefing);
}

/**
 * 幂等补写：第一次推动舞台时把开场简报写进记忆，此后不再写。
 * 返回是否真的写了，调用方据此重读记忆。
 */
export async function ensureStageOpeningBriefing(
  executor: MemoryExecutor,
  memory: LoadedMemory,
  openingBriefing: readonly StageOpeningBriefingEntry[],
): Promise<boolean> {
  if (openingBriefing.length === 0) {
    return false;
  }
  if (!(await claimOpeningKind(executor, memory, MEMORY_KINDS.stageOpeningBriefing))) {
    return false;
  }
  await appendMemoryMessages(executor, memory.row.id, [
    {
      type: "human",
      content: buildStageOpeningBriefing(openingBriefing),
      metadata: { kind: MEMORY_KINDS.stageOpeningBriefing },
    },
  ]);
  return true;
}
