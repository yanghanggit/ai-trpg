/**
 * 舞台的文本投影：可交互锚点与挂在上面的道具。
 *
 * stage 与 actor 看同一份公开列表，所以渲染只有一份；stage 额外传入通道注释，actor 不传。
 * 两者的差别在「谁能看」与「名字怎么叫」，那部分在各自的回合与 `client-view/` 里。
 */

import { itemSourceNote } from "../item-state/describe";
import {
  ITEM_KIND_LABELS,
  type PassageState,
  type StageAnchorState,
  type StageState,
} from "../kernel/types";

/** 锚点行上的通道注释：只在 stage 提示词里给，actor 与 world 不传。 */
export type AnchorPassage = { targetName: string; passage: PassageState };

/** 舞台锚点的统一渲染：道具作为子项挂在锚点下；通道注释只由 stage 传入。 */
export function describeStageAnchors(
  anchors: readonly StageAnchorState[],
  passages?: ReadonlyMap<string, AnchorPassage>,
): string {
  if (anchors.length === 0) {
    return "无";
  }
  return anchors
    .flatMap((anchor) => {
      const head = anchor.description
        ? `- ${anchor.label}：${anchor.description}`
        : `- ${anchor.label}`;
      const passage = passages?.get(anchor.key);
      // 通道关系属于 stage 的裁决面：actor 只看得到门本身，看不到对面是哪座舞台。
      const line =
        passage === undefined
          ? head
          : `${head}（通道：${passage.targetName}，${passage.passage === "sealed" ? "未开启" : "已开启"}）`;
      const items = anchor.items.map(
        (item) =>
          `  - ${item.name}（${ITEM_KIND_LABELS[item.kind]}${itemSourceNote(item)}）：${item.description}`,
      );
      return [line, ...items];
    })
    .join("\n");
}

/** 舞台里可拾取的道具名：道具挂在锚点上，顺序沿用锚点与道具的稳定序号。 */
export function stageItemNames(stage: Pick<StageState, "anchors">): string[] {
  return stage.anchors.flatMap((anchor) => anchor.items.map((item) => item.name));
}

/** 锚点连道具一起给；只列标签会丢掉 use 与 pickup 需要的细节。 */
export function describeStageAnchorsSection(anchors: readonly StageAnchorState[]): string {
  return anchors.length === 0 ? "可交互：无" : `可交互：\n${describeStageAnchors(anchors)}`;
}
