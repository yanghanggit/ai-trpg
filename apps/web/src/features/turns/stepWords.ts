/**
 * 非我回合时键上写谁：这一按会推的人。
 *
 * `lanes` 下一车道一个舞台，所以可能同时推好几个人，全列出来。名字默认读投影：
 * 我起过称呼就写称呼，没起过退回「未命名者」并跟 `#序号`；名单里没有的（在别的舞台，或隐匿）写 `??`。
 * `trueLabelOf` 由调试开关给：给的是展示名，连 `??` 也一并换掉。
 */

import { displayActorName } from "../games/actorName";

/** 键上最多列几个人：车道数就是舞台数，全列会把圆键撑成一段名单。 */
const MAX_NAMES = 3;

export type StepView = {
  /** 键上的段：`卡尔 行动` / `卡尔 · 12 · 还有 2 人 · 行动`。 */
  parts: string[];
  /** 悬停说明：这一按会发生什么。 */
  hint: string;
  /** 名单上没有人：这个键按下去也没有可推的。 */
  idle: boolean;
};

/** 重名的段合并成 `名字 ×2`，按首次出现的顺序排。 */
function merge(names: readonly string[]): string[] {
  const counts = new Map<string, number>();
  for (const name of names) {
    counts.set(name, (counts.get(name) ?? 0) + 1);
  }
  return [...counts].map(([name, count]) => (count === 1 ? name : `${name} ×${count}`));
}

/** 一个人在我眼里叫什么：真名优先，其次投影里的称呼；只有未命名者带 `#序号`，都没有就是 `??`。 */
export function nameIn(
  roster: readonly { actorId: string; name: string; signatureSeq: number }[],
  actorId: string,
  trueLabelOf: ((actorId: string) => string | null) | null = null,
): string {
  const trueLabel = trueLabelOf?.(actorId);
  if (trueLabel !== null && trueLabel !== undefined) {
    return trueLabel;
  }
  const actor = roster.find((entry) => entry.actorId === actorId);
  return actor === undefined ? "??" : displayActorName(actor.name, actor.signatureSeq);
}

/**
 * 把这一步读成人话。`nextActors` 为 `null` / `undefined` 表示这一局还没有行动轮。
 *
 * 一个人时名字与「行动」连写，两个人以上才用分隔点把名字并列起来：动词归全句，
 * 不给每个人各配一个。重名合并成 `?? ×2`——好几处陌生人在动时不至于排一列问号，
 * 段也因此不会重名（键上按段取身份）。
 */
export function describeStep(
  nextActors: readonly { actorId: string }[] | null | undefined,
  roster: readonly { actorId: string; name: string; signatureSeq: number }[],
  trueLabelOf: ((actorId: string) => string | null) | null = null,
): StepView {
  if (nextActors === null || nextActors === undefined) {
    return { parts: ["行动轮没跑起来"], hint: "名单里没有人能动", idle: true };
  }
  const names = nextActors.map((next) => nameIn(roster, next.actorId, trueLabelOf));
  if (names.length === 0) {
    return { parts: ["没人能行动"], hint: "名单里没有人能动", idle: true };
  }
  const shown = names.slice(0, MAX_NAMES);
  const rest = names.length - shown.length;
  if (shown.length === 1) {
    return { parts: [`${shown[0]} 行动`], hint: "按下去走他这一步", idle: false };
  }
  return {
    parts: [...merge(shown), ...(rest === 0 ? [] : [`还有 ${rest} 人`]), "行动"],
    hint: "按下去走他们这几步",
    idle: false,
  };
}
