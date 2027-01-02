import { createHash } from "node:crypto";
import type { ToolDefinition } from "../../../llm/types";
import { GameError } from "../../errors";
import { participatesInAppearance } from "../../item-state/project";
import { equippedItems } from "../../item-state/slots";
import type { ActorState } from "../../kernel/actor-state";
import { assertWorldFaceText } from "../../kernel/addressing/guard";
import {
  type AppearanceVisibleState,
  type AppearanceVisibleStatusEffect,
  type AppearanceWornItem,
  EQUIPMENT_SLOT_LABELS,
  ITEM_KIND_LABELS,
} from "../../kernel/item-kinds";
import { statusEffectParticipatesInAppearance } from "../../kernel/status-effects";
import { APPEARANCE_TOOL_NAMES } from "./tool-names";

/**
 * 外观渲染的提交契约与共享片段。
 *
 * 外观是无状态渲染：输入只有形态、穿戴与可见状态来源，没有记忆、没有旧外观。
 * 因此同一组输入永远对应同一段文本，key 相同就不该重算——见 `record.ts`。
 */

/** 外观渲染的终止工具。 */
export function buildSubmitAppearanceTool(): ToolDefinition {
  return {
    type: "function",
    function: {
      name: APPEARANCE_TOOL_NAMES.submit,
      description: "提交渲染后的当前可见外观。",
      parameters: {
        type: "object",
        properties: {
          appearance: {
            type: "string",
            description: "融合形态、当前穿戴与当前状态后的第三人称外观快照",
          },
        },
        required: ["appearance"],
      },
    },
  };
}

/**
 * 工具契约的指纹：工具描述变了，旧的文本就不再对应当前公式，key 必须失效。
 *
 * 模板本身不需要另算：渲染后的任务文本进 key，改一个字就是新 key。
 */
export const SUBMIT_APPEARANCE_TOOL_FINGERPRINT = createHash("sha256")
  .update(JSON.stringify(buildSubmitAppearanceTool()))
  .digest("hex");

export function parseAppearance(
  args: Record<string, unknown>,
  actorNames: readonly string[] = [],
): string {
  const appearance = typeof args.appearance === "string" ? args.appearance.trim() : "";
  if (appearance.length === 0) {
    throw new GameError("invalid_action", "appearance 不能为空");
  }
  // 外观会进名单与观察（世界面）：名字与引用都不允许混进来。
  assertWorldFaceText(appearance, actorNames, "appearance");
  return appearance;
}

/**
 * 参与外观的穿戴：武器与护甲总是参与，饰品看内容声明的 `participatesInAppearance`。
 * 见 docs/appearance.md。
 */
export function wornForAppearance(actor: ActorState): AppearanceWornItem[] {
  return equippedItems(actor)
    .filter(({ item }) => participatesInAppearance(item))
    .map(({ slot, item }) => ({
      slot,
      itemId: item.id,
      name: item.name,
      kind: item.kind,
      look: item.look,
    }));
}

export function renderWorn(worn: readonly AppearanceWornItem[]): string {
  if (worn.length === 0) {
    return "无";
  }
  return worn
    .map(
      ({ slot, name, kind, look }) =>
        `- ${EQUIPMENT_SLOT_LABELS[slot]}：${name}（${ITEM_KIND_LABELS[kind]}）：${look}`,
    )
    .join("\n");
}

/**
 * 参与外观的效果：非空可见文本才进公式。
 *
 * 按 key 排序：集合的插入顺序不是事实，同一组效果必须渲染出同一段任务文本，
 * 否则外观 key 会随无关的顺序变化抖动。时长不进这里——它变了样子不一定变。
 */
export function statusEffectsForAppearance(actor: ActorState): AppearanceVisibleStatusEffect[] {
  return actor.statusEffects
    .filter(statusEffectParticipatesInAppearance)
    .map((statusEffect) => ({
      key: statusEffect.key,
      name: statusEffect.name,
      appearance: (statusEffect.appearance ?? "").trim(),
    }))
    .sort((left, right) => (left.key < right.key ? -1 : left.key > right.key ? 1 : 0));
}

/** 效果那一节：一条一行，名称做标签；空集合渲染成空串，整节不出现。 */
export function renderStatusEffects(
  statusEffects: readonly AppearanceVisibleStatusEffect[],
): string {
  return statusEffects.map(({ name, appearance }) => `- ${name}：${appearance}`).join("\n");
}

/** 外观渲染共用的可见性规则。 */
export const VISIBILITY_RULES = `穿戴只由上面列出的道具构成：除此之外提到的穿戴，就是已经不在身上了，不要写进外观。形态里已经写定的部分不要改写。

穿戴不等于露出：只写从外面能看见的部分。被外层遮住的部分与收在里面看不见的东西不要提，也不为了提到它去改写外形。

只写可见外观，不写心理、名字与规则；不要解释过程。产出是第三人称、不带名字与引用的可见描述。完成后调用 ${APPEARANCE_TOOL_NAMES.submit} 提交。`;

/** 有可见效果时才追加的一句：效果压在当前样子上，不新增穿戴。 */
const STATUS_EFFECT_RULES = `状态写的是此刻压在身上、看得见的痕迹：只改可见的表面，不新增穿戴、不改形态，也不替人宣布新的事实。与穿戴或形态冲突时，以状态为准。`;

/** 公式里与 actor 有关的那部分：形态、穿戴、效果、可见状态来源与任务文本。 */
export type AppearanceFormula = {
  form: string;
  worn: AppearanceWornItem[];
  statusEffects: AppearanceVisibleStatusEffect[];
  visibleState: AppearanceVisibleState;
  task: string;
};

/** 动态那一节：合成效果，或用调用方给的那段；空的时候整节省略。 */
function renderDynamic(
  visibleState: AppearanceVisibleState,
  statusEffects: readonly AppearanceVisibleStatusEffect[],
): string {
  return visibleState.kind === "given"
    ? visibleState.text.trim() || "无记录"
    : renderStatusEffects(statusEffects);
}

/**
 * 锁定公式的模板端：只产出与 actor 有关的部分，样式包由调用方装配。
 * 两种来源共用同一份模板，差别只在动态那一节怎么填。
 */
export function buildAppearanceFormula(
  actor: ActorState,
  visibleState: AppearanceVisibleState,
): AppearanceFormula {
  const worn = wornForAppearance(actor);
  const statusEffects = statusEffectsForAppearance(actor);
  const dynamicSection = renderDynamic(visibleState, statusEffects);
  const dynamicBlock = dynamicSection === "" ? "" : `\n\n## 当前状态\n\n${dynamicSection}`;
  const taskLine =
    visibleState.kind === "given"
      ? `写出此刻的样子：以形态与穿戴为底，把当前状态里那段可见状态写成看得见的样子。

- 只写当前状态里写着的事；没有的事不要补。
- 不新增穿戴与形态；原本没有的东西不要加。`
      : statusEffects.length === 0
        ? "写出此刻的可见外观：形态与穿戴合成一段第三人称快照。"
        : `写出此刻的可见外观：形态、穿戴与状态合成一段第三人称快照。

${STATUS_EFFECT_RULES}`;
  const task = `# 外观

## 形态

${actor.signature.form}

## 当前穿戴

${renderWorn(worn)}${dynamicBlock}

# 本次任务

${taskLine}

${VISIBILITY_RULES}`;
  return { form: actor.signature.form, worn, statusEffects, visibleState, task };
}
