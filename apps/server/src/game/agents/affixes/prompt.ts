import { STAT_KEYS, STAT_LABELS, type Stats } from "@ai-trpg/engine/stats";
import type {
  Affix,
  AffixStaticEntry,
  AffixStaticResult,
  AffixTriggerKind,
} from "../../kernel/affixes";
import type { WorldState } from "../../kernel/world-state";
import { worldFunctionPrompt } from "../world-function";
import { AFFIX_TOOL_NAMES } from "./tool-names";

/** 属性渲染成 `力量 8、格挡 2`；未用到的字段不出现，全 0 写“无”。 */
function statsText(stats: Stats): string {
  const parts = STAT_KEYS.filter((key) => stats[key] !== 0).map(
    (key) => `${STAT_LABELS[key]} ${stats[key]}`,
  );
  return parts.length > 0 ? parts.join("、") : "无";
}

/**
 * 一个被作用到的角色：面板事实 + 这一下在静态阶段的真实结果。
 *
 * 目标是名单而不是单个角色：单体动作为一项，横扫是全部，渲染与判定都读同一份。
 */
export type AffixTargetFacts = {
  name: string;
  key?: string;
  form?: string;
  appearance?: string;
  block?: number;
  hp?: string;
  staticEntry?: AffixStaticEntry;
};

function describeStaticEntry(entry: AffixStaticEntry): string {
  if (!entry.hit) {
    return "";
  }
  if (entry.alreadyDead) {
    return "静态结算前目标已倒下";
  }
  return `静态实际造成伤害：${entry.dealtDamage}，HP 归零：${entry.targetDied ? "是" : "否"}（减防前 ${entry.intendedDamage}，减防后 ${entry.mitigatedDamage}）`;
}

/** 名单里的一行：名字 + 这个角色自己的事实。 */
function describeTarget(target: AffixTargetFacts): string {
  const facts = [
    target.key ? `角色 key：${target.key}` : "",
    target.form ? `形态：${target.form}` : "",
    target.appearance ? `外观：${target.appearance}` : "",
    target.block !== undefined ? `${STAT_LABELS.block}：${target.block}` : "",
    target.hp ? `HP：${target.hp}` : "",
    target.staticEntry ? describeStaticEntry(target.staticEntry) : "",
  ].filter((line) => line.length > 0);
  return `- ${target.name}${facts.length > 0 ? `｜${facts.join("｜")}` : ""}`;
}

/** 词缀判定的宪法：建局时装配好的完整文本。 */
export function buildAffixSystemPrompt(world: WorldState): string {
  return worldFunctionPrompt(world, "affixes");
}

export function buildAffixPrompt(input: {
  actorName: string;
  actorStats: Stats;
  itemName: string;
  itemLook: string;
  itemDescription?: string;
  itemStats: Stats;
  trigger: AffixTriggerKind;
  affixes: readonly Affix[];
  defaultFeedback: string;
  staticResult?: AffixStaticResult;
  /** 这次动作作用到的角色；每一项带自己的静态实际结果。 */
  targets?: readonly AffixTargetFacts[];
  /** 本舞台全部角色的稳定 key 与展示名，供工具点名。 */
  stageActors?: readonly { key: string; name: string }[];
  /** 本舞台全部锚点的稳定 key 与展示名，供工具点名。 */
  stageAnchors?: readonly { key: string; name: string }[];
  /** 本舞台通路上的布景道具：序号与展示名，供工具点名。 */
  stageScenery?: readonly { seq: number; name: string }[];
  terminalToolName: string;
  stageName: string;
}): string {
  const entries = input.staticResult?.entries ?? [];
  const staticLines = [...new Set(entries.flatMap((entry) => entry.lines))];
  const staticFacts =
    input.staticResult === undefined
      ? "无（本次没有静态词缀）"
      : [
          ...staticLines.map((line) => `- ${line}`),
          entries.some((entry) => entry.hasDamage)
            ? "静态伤害结果见目标行（各目标分别减防）"
            : "静态词缀没有造成伤害",
        ].join("\n");

  const roster =
    input.stageActors === undefined
      ? ""
      : `\n\n## 本舞台角色\n${
          input.stageActors.length === 0
            ? "无"
            : input.stageActors.map((actor) => `- ${actor.key}：${actor.name}`).join("\n")
        }`;
  const itemFacts = [
    `外观：${input.itemLook}`,
    ...(input.itemDescription === undefined ? [] : [`描述：${input.itemDescription}`]),
  ].join("\n");
  const anchorRoster =
    input.stageAnchors === undefined
      ? ""
      : `\n\n## 本舞台锚点\n${
          input.stageAnchors.length === 0
            ? "无"
            : input.stageAnchors.map((anchor) => `- ${anchor.key}：${anchor.name}`).join("\n")
        }`;
  const sceneryRoster =
    input.stageScenery === undefined
      ? ""
      : `\n\n## 本舞台布景\n${
          input.stageScenery.length === 0
            ? "无"
            : input.stageScenery.map((item) => `- 道具序号 ${item.seq}：${item.name}`).join("\n")
        }`;

  return `# 词缀任务

静态词缀已结算并提交；你只判定下列 mode=agent 的词缀，用工具追加后果。

## 静态结算
${staticFacts}

## 动作结果
${input.defaultFeedback}

## 结算对象
舞台：${input.stageName}
触发：${input.trigger}
持有者：${input.actorName}（${statsText(input.actorStats)}）
道具：${input.itemName}（${statsText(input.itemStats)}）
${itemFacts}
词缀：
${input.affixes.map((affix) => `- [${affix.name}]${affix.content}`).join("\n")}${roster}${anchorRoster}${sceneryRoster}

## 目标
${input.targets && input.targets.length > 0 ? input.targets.map(describeTarget).join("\n") : "无角色目标"}

## 规则

- **判定**：按语义读参与判定的对象、条件与比例，同义与上下位都算成立；过程可见但后果不成立，也可以写一条观察。
- **名单**：目标是名单时逐人判断；${AFFIX_TOOL_NAMES.damageTarget} 与 ${AFFIX_TOOL_NAMES.recordObservation} 点到谁，后果只落在谁身上。
- **减防**：${AFFIX_TOOL_NAMES.damageTarget} 填减防前的值，引擎会统一减去目标格挡；不要自己扣。
- **措辞**：观察模板是分段数组：text 段写旁人看得见的事实，ref 段只取 source / target / anchor / item / targetItem；不写名字、数值、机制与心理。
- **去重**：本次判定中同一词缀、同一目标只留一条观察，后一次覆盖前一次；多目标各写各的。
- **收尾**：无论是否落账，必调 ${input.terminalToolName}。`;
}
