/** 舞台展示名：`名字#舞台序号`，与角色展示名同一格式。 */
export function displayStageName(name: string, stageSeq: number): string {
  return `${name}#${stageSeq}`;
}

/** 有名字的舞台展示名。 */
export function labeledStageName(stage: { name: string; stageSeq: number }): string {
  return displayStageName(stage.name, stage.stageSeq);
}

/** 去向类目标的展示名：已去过的名字优先，其次调试真名，最后是展示占位。 */
export function stageTargetLabel(
  target: { name: string | null; displayLabel: string; stageSeq: number },
  trueName: string | null = null,
): string {
  return displayStageName(target.name ?? trueName ?? target.displayLabel, target.stageSeq);
}
