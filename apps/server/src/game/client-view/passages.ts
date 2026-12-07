import type { GameStateSlice } from "../kernel/types";
import type { ViewerAnchorPassage } from "./types";

/**
 * 一个舞台的联通点：锚点 key → 通向哪、此刻通不通。
 *
 * 通道两端各是一个锚点（通道口），所以这里的索引按锚点建；一条通道口可能挂两个方向
 * （来回各一条），形状因此是数组。名字怎么渲染由调用方给：观察者视角按到访遮蔽，
 * 舞台自己的投影照直写名字。
 */
export function passagesOfStage(
  state: GameStateSlice,
  stageId: string,
  nameOf: (targetId: string) => string | null,
): (anchorKey: string) => ViewerAnchorPassage[] {
  const byAnchor = new Map<string, ViewerAnchorPassage[]>();
  const add = (anchorKey: string, targetId: string, passage: "open" | "sealed") => {
    const target = state.world.stages.find((stage) => stage.id === targetId);
    if (target === undefined) {
      return;
    }
    const list = byAnchor.get(anchorKey) ?? [];
    list.push({
      stageId: target.id,
      ref: `#${target.seq}`,
      name: nameOf(target.id),
      passage,
    });
    byAnchor.set(anchorKey, list);
  };
  for (const passage of state.world.passages) {
    if (passage.fromStageId === stageId && passage.forward !== "none") {
      add(passage.fromAnchorKey, passage.toStageId, passage.forward);
    }
    if (passage.toStageId === stageId && passage.backward !== "none") {
      add(passage.toAnchorKey, passage.fromStageId, passage.backward);
    }
  }
  return (anchorKey) => byAnchor.get(anchorKey) ?? [];
}
