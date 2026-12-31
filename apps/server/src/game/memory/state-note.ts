import { mentionOf } from "../kernel/addressing/projection";
import { isAlive, loadStageVisibility, type StageVisibility } from "../lookup";
import { loadActorWithStageById } from "../persistence/actors";
import { listStageItems } from "../persistence/items";
import type { Executor, StageRow } from "../persistence/rows";
import { attachedItemLabels, groupAttachedItemNames } from "./attached-items";

/**
 * 行动落账后的“当时状态”，供 actor 长期 memory 使用。
 *
 * 只写观察者视角的地址、舞台名与“区域（其上的道具名）”；不写 environment、外观或随身道具，
 * 也不使用真实姓名或稳定 id。状态取落账后的最终舞台，move / teleport 才不会写成起点。
 */
export async function describeMemoryState(
  executor: Executor,
  gameId: string,
  actorId: string,
  worldId: string,
  preloaded: { stage?: StageRow; visibility?: StageVisibility } = {},
): Promise<string | undefined> {
  let stage = preloaded.stage;
  if (!stage) {
    const current = await loadActorWithStageById(executor, worldId, actorId);
    if (!current) {
      return undefined;
    }
    stage = current.stage;
  }
  // 同一个事务 executor 上不能并发查询；按顺序读，避免 pg 9 的并发告警。
  const { views, address } =
    preloaded.visibility ?? (await loadStageVisibility(executor, gameId, actorId, stage.id));
  const items = await listStageItems(executor, stage.id);
  const actors =
    views.length === 0
      ? "无"
      : views
          .map(({ actor }) => {
            const label = mentionOf(address(actor.id));
            return `${label}${isAlive(actor) ? "" : "（已死亡）"}`;
          })
          .join("、");
  const { byZone, byGate } = groupAttachedItemNames(items);
  const zones =
    stage.zones.length === 0
      ? "无"
      : stage.zones
          .map((zone) => {
            const names = attachedItemLabels(byZone.get(zone.key) ?? []);
            return names.length === 0 ? zone.name : `${zone.name}（${names.join("、")}）`;
          })
          .join("、");
  const gates =
    stage.gates.length === 0
      ? "无"
      : stage.gates
          .map((gate) => {
            const names = attachedItemLabels(byGate.get(gate.key) ?? []);
            return names.length === 0 ? gate.name : `${gate.name}（${names.join("、")}）`;
          })
          .join("、");
  return `# 当时
舞台：${stage.name}
在场：${actors}
区域：${zones}
通路：${gates}`;
}
