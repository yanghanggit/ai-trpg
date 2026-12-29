import { itemChoiceOf } from "../item-state/choice";
import { describeItemText, itemSourceNote } from "../item-state/describe";
import type { StageState } from "../kernel/actor-state";
import { locateUnique } from "../kernel/identity-locate";
import { ITEM_KIND_LABELS } from "../kernel/item-kinds";
import type { ItemChoice } from "../kernel/item-state";
import type { StageAnchorState } from "../kernel/stage-anchor";

/**
 * 舞台内锚点的状态层定位。
 *
 * 锚点没有独立表，始终随所在舞台读出；四个入口按 `id` / `key` / `seq` / `name` 并存，
 * 上层按目标语义选用。名字只在舞台内唯一，锚点工具与玩家入口按名字或 key 指认。
 */
type AnchorIdentity = Pick<StageAnchorState, "id" | "seq" | "key" | "name">;

/** 锚点所属的舞台；`StageState` 与数据库 `StageRow` 都有 `anchors` 字段。 */
export type AnchorHolder<A extends AnchorIdentity = StageAnchorState> = {
  anchors: readonly A[];
};

/** 按锚点 id 定位。 */
export function findAnchorById<A extends AnchorIdentity>(stage: AnchorHolder<A>, id: string): A {
  return locateUnique(stage.anchors, (anchor) => anchor.id === id, {
    missing: `锚点不存在: ${id}`,
    ambiguous: `锚点 id 不唯一: ${id}`,
  });
}

/** 按舞台内稳定 key 定位；道具挂载与通道端点用它。 */
export function findAnchorByKey<A extends AnchorIdentity>(stage: AnchorHolder<A>, key: string): A {
  return locateUnique(stage.anchors, (anchor) => anchor.key === key, {
    missing: `锚点不存在: ${key}`,
    ambiguous: `锚点 key 不唯一: ${key}`,
  });
}

/** 按锚点实体序号定位。 */
export function findAnchorBySeq<A extends AnchorIdentity>(stage: AnchorHolder<A>, seq: number): A {
  return locateUnique(stage.anchors, (anchor) => anchor.seq === seq, {
    missing: `锚点不存在: ${seq}`,
    ambiguous: `锚点序号不唯一: ${seq}`,
  });
}

/** 按锚点展示名定位；名字只在舞台内唯一。 */
export function findAnchorByName<A extends AnchorIdentity>(
  stage: AnchorHolder<A>,
  name: string,
): A {
  return locateUnique(stage.anchors, (anchor) => anchor.name === name, {
    missing: `锚点不存在: ${name}`,
    ambiguous: `锚点名称不唯一: ${name}`,
  });
}

/** 锚点的统一文本：名字与 key、外观、现状与挂载道具。 */
export function describeStageAnchors(anchors: readonly StageAnchorState[]): string {
  if (anchors.length === 0) {
    return "无";
  }
  return anchors
    .flatMap((anchor) => {
      const lines = [`- ${anchor.name}（key：${anchor.key}）`, `  外观：${anchor.look}`];
      if (anchor.situation !== undefined) {
        lines.push(`  现状：${anchor.situation}`);
      }
      for (const item of anchor.items) {
        lines.push(
          `  - ${item.name}（道具序号 ${item.seq}，${ITEM_KIND_LABELS[item.kind]}${itemSourceNote(item)}）：${describeItemText(item)}`,
        );
      }
      return lines;
    })
    .join("\n");
}

/** 舞台里可拾取的道具名：道具挂在锚点上，顺序沿用锚点与道具的稳定序号。 */
export function stageItemNames(stage: Pick<StageState, "anchors">): string[] {
  return stage.anchors.flatMap((anchor) => anchor.items.map((item) => item.name));
}

/** 舞台里可拾取的道具候选：拾取工具按道具序号枚举。 */
export function stageItemChoices(stage: Pick<StageState, "anchors">): ItemChoice[] {
  return stage.anchors.flatMap((anchor) => anchor.items.map(itemChoiceOf));
}

/** 锚点连道具一起给。 */
export function describeStageAnchorsSection(anchors: readonly StageAnchorState[]): string {
  return anchors.length === 0 ? "可交互：无" : `可交互：\n${describeStageAnchors(anchors)}`;
}
