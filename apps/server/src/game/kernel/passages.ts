import type { ConnectionState, StagePassageState } from "./world-state";

/** 把通道展开成有向边；`none` 的方向不生成边。 */
export function connectionsFromPassages(passages: readonly StagePassageState[]): ConnectionState[] {
  return passages.flatMap((passage) => {
    const edges: ConnectionState[] = [];
    if (passage.forward !== "none") {
      edges.push({
        id: `${passage.id}:forward`,
        fromStageId: passage.fromStageId,
        toStageId: passage.toStageId,
        passage: passage.forward,
      });
    }
    if (passage.backward !== "none") {
      edges.push({
        id: `${passage.id}:backward`,
        fromStageId: passage.toStageId,
        toStageId: passage.fromStageId,
        passage: passage.backward,
      });
    }
    return edges;
  });
}
