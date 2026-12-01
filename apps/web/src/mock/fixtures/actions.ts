import type { ViewerAction } from "../../features/games/useAvailableActions";

/**
 * 可用动作的 fixture：形状与服务端 `GET /games/{game}/actors/{actor}/actions` 一致。
 *
 * 这三套照着种子的实际情况写：断桥客栈三个人都没有武器（没有挥击），
 * 鸦葬岗的主角提着拾骨钩（有挥击、没有横扫），枯钟修道院的无名者空着手。
 */
const innActions: ViewerAction[] = [
  {
    kind: "say",
    summary: "对目标公开说话",
    source: { kind: "innate" },
    maxTargets: 1,
    targets: ["掌柜的", "盐贩子"],
  },
  {
    kind: "whisper",
    summary: "对目标耳语，只有对方听见",
    source: { kind: "innate" },
    maxTargets: 1,
    targets: ["掌柜的", "盐贩子"],
  },
  {
    kind: "announce",
    summary: "向当前舞台公开说话",
    source: { kind: "innate" },
    maxTargets: 1,
  },
  {
    kind: "wait",
    summary: "留在原地",
    source: { kind: "innate" },
    maxTargets: 1,
  },
  {
    kind: "brawl",
    summary: "用身体与同舞台目标肉搏",
    source: { kind: "innate" },
    maxTargets: 1,
    targets: ["掌柜的", "盐贩子"],
  },
  {
    kind: "equip",
    summary: "把背包里的道具穿到槽位",
    source: { kind: "innate" },
    maxTargets: 1,
    items: ["湿透的旧斗篷", "干羊毛斗篷", "灰羊毛围巾", "贴身的骨符"],
  },
  {
    kind: "unequip",
    summary: "卸下某个槽位的装备",
    source: { kind: "innate" },
    maxTargets: 1,
    slots: ["armor", "accessory"],
  },
];

const cryptActions: ViewerAction[] = [
  {
    kind: "say",
    summary: "对目标公开说话",
    source: { kind: "innate" },
    maxTargets: 1,
    targets: [],
  },
  {
    kind: "whisper",
    summary: "对目标耳语，只有对方听见",
    source: { kind: "innate" },
    maxTargets: 1,
    targets: [],
  },
  {
    kind: "announce",
    summary: "向当前舞台公开说话",
    source: { kind: "innate" },
    maxTargets: 1,
  },
  {
    kind: "wait",
    summary: "留在原地",
    source: { kind: "innate" },
    maxTargets: 1,
  },
  {
    kind: "brawl",
    summary: "用身体与同舞台目标肉搏",
    source: { kind: "innate" },
    maxTargets: 1,
    targets: [],
  },
];

const graveyardActions: ViewerAction[] = [
  ...cryptActions.slice(0, 3),
  {
    kind: "move",
    summary: "移动到相邻舞台",
    source: { kind: "innate" },
    maxTargets: 1,
    stages: ["地窖", "焚尸房", "铁闸门"],
  },
  {
    kind: "brawl",
    summary: "用身体与同舞台目标肉搏",
    source: { kind: "innate" },
    maxTargets: 1,
    targets: ["#8", "#9", "#10"],
  },
];

const crowActions: ViewerAction[] = [
  {
    kind: "say",
    summary: "对目标公开说话",
    source: { kind: "innate" },
    maxTargets: 1,
    targets: ["收尸人卡尔"],
  },
  {
    kind: "whisper",
    summary: "对目标耳语，只有对方听见",
    source: { kind: "innate" },
    maxTargets: 1,
    targets: ["收尸人卡尔"],
  },
  {
    kind: "move",
    summary: "移动到相邻舞台",
    source: { kind: "innate" },
    maxTargets: 1,
    stages: ["守夜塔", "封尸窖"],
  },
  {
    kind: "wait",
    summary: "留在原地",
    source: { kind: "innate" },
    maxTargets: 1,
  },
  {
    kind: "strike",
    summary: "用装备的武器攻击同舞台目标",
    source: { kind: "slot", slot: "weapon", item: "拾骨钩" },
    maxTargets: 1,
    targets: ["收尸人卡尔"],
  },
  {
    kind: "brawl",
    summary: "用身体与同舞台目标肉搏",
    source: { kind: "innate" },
    maxTargets: 1,
    targets: ["收尸人卡尔"],
  },
];

/** 按剧本与状态分：状态不同的地方，能用的东西也不同（例如只剩一个人时没有目标）。 */
export const gameActions: Record<string, Record<string, ViewerAction[]>> = {
  "dark-fantasy:broken-bridge-inn": { active: innActions, changed: innActions },
  "dark-fantasy:bell-monastery": { active: cryptActions, graveyard: graveyardActions },
  "dark-fantasy:crow-grave": {
    active: crowActions,
    fresh: crowActions
      .slice(0, 4)
      .map((action) => (action.targets === undefined ? action : { ...action, targets: [] })),
    sealed: crowActions
      .slice(0, 4)
      .map((action) => (action.targets === undefined ? action : { ...action, targets: [] })),
  },
};
