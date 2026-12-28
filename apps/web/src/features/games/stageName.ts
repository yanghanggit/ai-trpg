/** 已知舞台的展示名：只写名字，不拼序号。 */
export function displayStageName(name: string): string {
  return name;
}

/** 未探明舞台的展示名：只有「未探明地点」拼舞台序号。 */
export function displayUnknownStageName(displayLabel: string, stageSeq: number): string {
  return displayLabel === "未探明地点" ? `${displayLabel}#${stageSeq}` : displayLabel;
}

/** 有名字的舞台展示名。 */
export function labeledStageName(stage: { name: string }): string {
  return displayStageName(stage.name);
}

/** 去向类目标的展示名：已去过的名字或调试真名优先；都没有才写未探明地点占位。 */
export function stageTargetLabel(
  target: { name: string | null; displayLabel: string; stageSeq: number },
  trueName: string | null = null,
): string {
  const known = target.name ?? trueName;
  return known === null
    ? displayUnknownStageName(target.displayLabel, target.stageSeq)
    : displayStageName(known);
}
