import { createHash } from "node:crypto";
import type { ToolDefinition } from "../../../llm/types";
import { GameError } from "../../errors";
import { equippedItems, participatesInAppearance } from "../../item-state";
import { assertWorldFaceText } from "../../kernel/addressing";
import { effectAppearsInAppearance } from "../../kernel/status-effects";
import {
  type ActorState,
  type AppearanceVisibleEffect,
  type AppearanceWornItem,
  type ConditionState,
  EQUIPMENT_SLOT_LABELS,
  ITEM_KIND_LABELS,
} from "../../kernel/types";
import { APPEARANCE_TOOL_NAMES } from "./tool-names";

/**
 * 外观渲染的提交契约与共享片段。
 *
 * 外观是无状态渲染：输入只有形态、穿戴与情景条件，没有记忆、没有旧外观。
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
            description: "融合形态、当前穿戴与情景条件后的第三人称外观快照",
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
 * 参与外观的穿戴。
 *
 * 武器与护甲总是参与；饰品由道具自己的 `appearsInAppearance` 决定——同一个槽位
 * 在不同题材里可能是项链，也可能是看不见的植入物，引擎不替内容判断。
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
      description: item.description,
    }));
}

export function renderWorn(worn: readonly AppearanceWornItem[]): string {
  if (worn.length === 0) {
    return "无";
  }
  return worn
    .map(
      ({ slot, name, kind, description }) =>
        `- ${EQUIPMENT_SLOT_LABELS[slot]}：${name}（${ITEM_KIND_LABELS[kind]}）：${description}`,
    )
    .join("\n");
}

/** 情景条件的三句事实；活着时为空，整节不出现。 */
export function renderConditions(conditions: ConditionState): string {
  const lines = [
    ["姿态", conditions.posture],
    ["表面", conditions.surface],
    ["结构", conditions.structure],
  ].flatMap(([label, value]) => (value === null ? [] : [`- ${label}：${value}`]));
  return lines.length === 0 ? "" : lines.join("\n");
}

/**
 * 参与外观的效果：非空可见文本才进公式。
 *
 * 按 key 排序：集合的插入顺序不是事实，同一组效果必须渲染出同一段任务文本，
 * 否则外观 key 会随无关的顺序变化抖动。时长不进这里——它变了样子不一定变。
 */
export function effectsForAppearance(actor: ActorState): AppearanceVisibleEffect[] {
  return actor.statusEffects
    .filter(effectAppearsInAppearance)
    .map((effect) => ({
      key: effect.key,
      name: effect.name,
      appearance: (effect.appearance ?? "").trim(),
    }))
    .sort((left, right) => (left.key < right.key ? -1 : left.key > right.key ? 1 : 0));
}

/** 效果那一节：一条一行，名称做标签；空集合渲染成空串，整节不出现。 */
export function renderEffects(effects: readonly AppearanceVisibleEffect[]): string {
  return effects.map(({ name, appearance }) => `- ${name}：${appearance}`).join("\n");
}

/** 外观渲染共用的可见性规则。 */
export const VISIBILITY_RULES = `穿戴只由上面列出的道具构成：除此之外提到的穿戴，就是已经不在身上了，不要写进外观。形态里已经写定的部分不要改写。

穿戴不等于露出：只写从外面能看见的部分。被外层遮住的部分与收在里面看不见的东西不要提，也不为了提到它去改写外形。

只写可见外观，不写心理、名字与规则；不要解释过程。产出是第三人称、不带名字与引用的可见描述。完成后调用 ${APPEARANCE_TOOL_NAMES.submit} 提交。`;

/** 有可见效果时才追加的一句：效果压在当前样子上，不新增穿戴。 */
const EFFECT_RULES = `状态写的是此刻压在身上、看得见的痕迹：只改可见的表面，不新增穿戴、不改形态，也不替人宣布新的事实。与穿戴或形态冲突时，以状态为准。`;

/** 公式里与 actor 有关的那部分：形态、穿戴、效果、条件与任务文本。 */
export type AppearanceFormula = {
  form: string;
  worn: AppearanceWornItem[];
  effects: AppearanceVisibleEffect[];
  conditions: ConditionState;
  task: string;
};

/**
 * 动态那一节：死者是条件三句，活人是效果一句，两者互斥。
 *
 * 同一格只放一种，因为它们是同一件事的两种来源——「此刻压在上面的可见状态」。
 * 都为空时整节省略。
 */
function renderDynamic(
  dead: boolean,
  effects: readonly AppearanceVisibleEffect[],
  conditions: ConditionState,
): string {
  return dead ? renderConditions(conditions) || "无记录" : renderEffects(effects);
}

/**
 * 锁定公式的模板端：只产出与 actor 有关的部分，样式包由调用方装配。
 * 活人与尸体共用同一份模板，差别只在动态那一节的来源。
 */
export function buildAppearanceFormula(
  actor: ActorState,
  conditions: ConditionState,
): AppearanceFormula {
  const worn = wornForAppearance(actor);
  const effects = effectsForAppearance(actor);
  const dead = conditions.life === "dead";
  const dynamicSection = renderDynamic(dead, effects, conditions);
  const dynamicBlock = dynamicSection === "" ? "" : `\n\n## 当前状态\n\n${dynamicSection}`;
  const taskLine = dead
    ? `你已经死亡。写出尸体此刻的样子：以形态与穿戴为底，把情景条件里的姿态、表面与结构写成看得见的样子。

- 只动姿态、表面与结构；条件里没有的事不要补。
- 不加原本没有的东西；形态与穿戴不变。`
    : effects.length === 0
      ? "写出此刻的可见外观：形态与穿戴合成一段第三人称快照。"
      : `写出此刻的可见外观：形态、穿戴与状态合成一段第三人称快照。

${EFFECT_RULES}`;
  const task = `# 外观

## 形态

${actor.signature.form}

## 当前穿戴

${renderWorn(worn)}${dynamicBlock}

# 本轮任务

${taskLine}

${VISIBILITY_RULES}`;
  return { form: actor.signature.form, worn, effects, conditions, task };
}
