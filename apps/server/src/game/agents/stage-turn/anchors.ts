import { normalizeEntityName } from "../../entity-identity/normalize";
import { GameError } from "../../errors";
import type { StageAction } from "../../kernel/actor-action";
import { definitionKeyError } from "../../kernel/definition-key";
import { entityTextError } from "../../kernel/entity-text";

/** 一个舞台最多保留的可交互锚点数：舞台模型容量，schema 与运行时同值。 */
export const MAX_STAGE_ANCHORS = 8;

export type StoredAnchor = {
  id: string;
  seq: number;
  key: string;
  name: string;
  look: string;
  description?: string;
  situation?: string;
};
export type AnchorWrite = Extract<
  StageAction,
  { kind: "add_anchor" | "remove_anchor" | "update_anchor" }
>;

/** 一次锚点变更的完整结果：新列表、摘要，以及渲染事件所需的道具映射。 */
export type AnchorChange = {
  action: AnchorWrite;
  anchors: StoredAnchor[];
  summary: string;
  removedAnchorKey?: string;
  /** 按锚点 key 索引的现有道具名；变更不改道具，所以沿用变更前的读法。 */
  itemsByAnchor: ReadonlyMap<string, readonly string[]>;
};

export function isAnchorWrite(action: StageAction): action is AnchorWrite {
  return (
    action.kind === "add_anchor" ||
    action.kind === "remove_anchor" ||
    action.kind === "update_anchor"
  );
}

function anchorText(
  text: string,
  guard: (text: string, label: string) => void,
  what: string,
): string {
  const value = text.trim();
  const error = entityTextError(value, what);
  if (error !== undefined) {
    throw new GameError("invalid_action", error);
  }
  guard(value, what);
  return value;
}

/** 锚点列表的文本投影；给了道具映射就按 key 追加该锚点现有的道具名。 */
export function describeStoredAnchors(
  anchors: readonly StoredAnchor[],
  itemsByAnchor?: ReadonlyMap<string, readonly string[]>,
): string {
  if (anchors.length === 0) {
    return "无";
  }
  return anchors
    .flatMap((anchor) => {
      const lines = [`- ${anchor.name}`, `  外观：${anchor.look}`];
      if (anchor.situation !== undefined) {
        lines.push(`  现状：${anchor.situation}`);
      }
      if (anchor.description !== undefined) {
        lines.push(`  描述：${anchor.description}`);
      }
      const items = itemsByAnchor?.get(anchor.key) ?? [];
      if (items.length > 0) {
        lines.push(`  道具：${items.join("、")}`);
      }
      return lines;
    })
    .join("\n");
}

/**
 * 纯计算：校验一条锚点变更并返回新列表与摘要。道具挂在锚点的 key 上：
 * 改名不换 key，移除锚点则连带移除它上面的道具。
 */
export function computeAnchorChange(
  current: readonly StoredAnchor[],
  itemsByAnchor: ReadonlyMap<string, readonly string[]>,
  action: AnchorWrite,
  guard: (text: string, label: string) => void,
  newAnchor: Pick<StoredAnchor, "id" | "seq">,
): { anchors: StoredAnchor[]; summary: string; removedAnchorKey?: string } {
  const anchors = current.map((anchor) => ({ ...anchor }));
  if (action.kind === "add_anchor") {
    if (anchors.length >= MAX_STAGE_ANCHORS) {
      throw new GameError("invalid_action", `锚点最多 ${MAX_STAGE_ANCHORS} 个。`);
    }
    const key = action.key.trim();
    const keyError = definitionKeyError(key, "锚点 key");
    if (keyError !== undefined) {
      throw new GameError("invalid_action", keyError);
    }
    if (anchors.some((anchor) => anchor.key === key)) {
      throw new GameError("invalid_action", `锚点 key 重复：${key}。`);
    }
    const name = anchorText(action.name, guard, "锚点 name");
    const normalizedName = normalizeEntityName(name);
    if (anchors.some((anchor) => normalizeEntityName(anchor.name) === normalizedName)) {
      throw new GameError("invalid_action", `锚点 name 重复：${name}。`);
    }
    const look = anchorText(action.look, guard, "锚点 look");
    const description =
      action.description === undefined
        ? undefined
        : anchorText(action.description, guard, "锚点 description");
    const situation =
      action.situation === undefined
        ? undefined
        : anchorText(action.situation, guard, "锚点 situation");
    anchors.push({
      ...newAnchor,
      key,
      name,
      look,
      ...(description === undefined ? {} : { description }),
      ...(situation === undefined ? {} : { situation }),
    });
    return { anchors, summary: `新增：${name}` };
  }

  const index = anchors.findIndex((anchor) => anchor.key === action.targetAnchorKey);
  const target = anchors[index];
  if (!target) {
    throw new GameError("invalid_action", `当前舞台没有这个可交互锚点: ${action.targetAnchorKey}`);
  }
  if (action.kind === "remove_anchor") {
    const removedItems = itemsByAnchor.get(target.key) ?? [];
    anchors.splice(index, 1);
    return {
      anchors,
      summary:
        removedItems.length === 0
          ? `移除：${target.name}`
          : `移除：${target.name}（带走 ${removedItems.join("、")}）`,
      removedAnchorKey: target.key,
    };
  }

  const name = anchorText(action.name, guard, "锚点 name");
  const normalizedName = normalizeEntityName(name);
  if (
    anchors.some(
      (anchor, currentIndex) =>
        currentIndex !== index && normalizeEntityName(anchor.name) === normalizedName,
    )
  ) {
    throw new GameError("invalid_action", `锚点 name 重复：${name}。`);
  }
  const description =
    action.description === undefined
      ? undefined
      : anchorText(action.description, guard, "锚点 description");
  const situation =
    action.situation === undefined
      ? undefined
      : anchorText(action.situation, guard, "锚点 situation");
  anchors[index] = {
    id: target.id,
    seq: target.seq,
    key: target.key,
    name,
    look: target.look,
    ...(description === undefined ? {} : { description }),
    ...(situation === undefined ? {} : { situation }),
  };
  return {
    anchors,
    summary: target.name === name ? `更新：${name}` : `更新：${target.name} → ${name}`,
  };
}
