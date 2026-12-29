/**
 * 舞台的文本投影：可交互锚点与挂在上面的道具。
 *
 * stage 与 actor 看同一份公开列表，所以渲染只有一份；stage 额外传入通道注释，actor 不传。
 * 两者的差别在「谁能看」与「名字怎么叫」，那部分在各自的回合与 `client-view/` 里。
 */

import { itemChoiceOf } from "../item-state/choice";
import { describeItemText, itemSourceNote } from "../item-state/describe";
import type { StageState } from "../kernel/actor-state";
import { ITEM_KIND_LABELS } from "../kernel/item-kinds";
import type { ItemChoice } from "../kernel/item-state";
import type { PassageState, StageAnchorState } from "../kernel/stage-anchor";

/** 锚点行上的通道注释；只给 stage 提示词。 */
export type AnchorPassage = { targetName: string; passage: PassageState };

/** 舞台锚点的统一渲染：名字与 key 一行，外观与描述分行带标签；道具作为子项挂在锚点下；通道注释只由 stage 传入。 */
export function describeStageAnchors(
  anchors: readonly StageAnchorState[],
  passages?: ReadonlyMap<string, readonly AnchorPassage[]>,
): string {
  if (anchors.length === 0) {
    return "无";
  }
  return anchors
    .flatMap((anchor) => {
      const notes = passages?.get(anchor.key);
      // 只在 stage 视图传入；actor 看不到对面舞台名。
      const note =
        notes === undefined || notes.length === 0
          ? ""
          : `（通道：${notes
              .map(
                (item) => `${item.targetName}，${item.passage === "sealed" ? "未开启" : "已开启"}`,
              )
              .join("；")}）`;
      const lines = [`- ${anchor.name}（key：${anchor.key}）${note}`, `  外观：${anchor.look}`];
      if (anchor.situation !== undefined) {
        lines.push(`  现状：${anchor.situation}`);
      }
      if (anchor.description !== undefined) {
        lines.push(`  描述：${anchor.description}`);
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

/** 锚点连道具一起给；只列名字会丢掉 use 与 pickup 需要的细节。 */
export function describeStageAnchorsSection(anchors: readonly StageAnchorState[]): string {
  return anchors.length === 0 ? "可交互：无" : `可交互：\n${describeStageAnchors(anchors)}`;
}
