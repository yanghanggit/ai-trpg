/** 舞台内承载道具的两类容器：区域与通路。 */
export type StageContainerKind = "zone" | "gate";

/** 带类型的容器称呼，与引擎文案同口径。 */
export function stageContainerLabel(kind: StageContainerKind, name: string): string {
  return `${kind === "zone" ? "区域" : "通路"}「${name}」`;
}
