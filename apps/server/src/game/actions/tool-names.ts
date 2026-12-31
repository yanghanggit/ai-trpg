import type { ActionKind } from "../kernel/actor-action";

/**
 * 动作工具名：工具定义、提示词与错误文案共用一份。
 *
 * 名字与 `kind` 是两件事：`kind` 是引擎的动作种类，名字是模型要调用的函数名。
 * 今天两者恰好一致，但两者可以分开走——改名字只改这张表。
 */
export const ACTION_TOOL_NAMES = {
  say: "say",
  whisper: "whisper",
  announce: "announce",
  emanate: "emanate",
  call: "call",
  move: "move",
  teleport: "teleport",
  wait: "wait",
  hide: "hide",
  reveal: "reveal",
  strike: "strike",
  cleave: "cleave",
  brawl: "brawl",
  steal: "steal",
  examine: "examine",
  loot: "loot",
  give: "give",
  pickup: "pickup",
  use: "use",
  fit: "fit",
  equip: "equip",
  unequip: "unequip",
} as const satisfies Record<ActionKind, string>;
