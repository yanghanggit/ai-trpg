/** 舞台内承载道具的两类容器：区域与通路。 */
export type StageContainerKind = "zone" | "gate";

const STAGE_CONTAINER_LABELS: Record<StageContainerKind, string> = {
  zone: "区域",
  gate: "通路",
};

/** 带类型的容器称呼：文案里区分同名区域与通路。 */
export function stageContainerLabel(kind: StageContainerKind, name: string): string {
  return `${STAGE_CONTAINER_LABELS[kind]}「${name}」`;
}
