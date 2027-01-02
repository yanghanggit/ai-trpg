import { STAT_LABELS } from "@ai-trpg/engine/stats";
import { ACTION_KINDS, ACTION_NAMES } from "../game/actions/catalog";

/**
 * 框架机制词汇：换一份内容包仍然成立的机制名，供提示词审查与通用性测试共用。
 * 判据与边界见 `docs/data-driven.md` 的「题材包络」；工具名是标识符，不参与散文判断。
 */

/** 词面带题材味、但在框架里指固定机制的词；内容包换不掉它指的东西。 */
const MECHANISM_ONLY_TERMS = [
  "窃取", // steal 的短称：动作标签写的是「取物」
  "搜刮", // loot 的短称：动作标签写的是「搜走道具」
  "挥击", // strike：单体动作
  "横扫", // cleave：多目标动作
  "传音", // call：跨舞台传话
  "真名", // teleport / call 的寻址规则，不是世界的设定
  "禁传", // teleport 的可用性，来自舞台声明
  "状态效果", // status effect：角色身上的静态属性调整，与 buff / debuff 无关
] as const;

/** 动作标识符、动作短名、属性名与机制术语；不去重，同词不同身份对审查都成立。 */
export const MECHANISM_TERMS: readonly string[] = [
  ...ACTION_KINDS,
  ...Object.values(ACTION_NAMES),
  ...Object.keys(STAT_LABELS),
  ...Object.values(STAT_LABELS),
  ...MECHANISM_ONLY_TERMS,
];

/** 注入审查 prompt 的分组清单：审查器据此跳过机制词汇。 */
export function renderMechanismTerms(): string {
  return [
    `动作名（工具标识符）：${ACTION_KINDS.join(" / ")}`,
    `动作的中文标签：${Object.values(ACTION_NAMES).join(" / ")}`,
    `属性名：${Object.keys(STAT_LABELS).join(" / ")}（${Object.values(STAT_LABELS).join(" / ")}）`,
    `机制术语：${MECHANISM_ONLY_TERMS.join(" / ")}`,
  ].join("\n");
}
