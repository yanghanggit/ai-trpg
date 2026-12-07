import type { ViewerAction } from "../../features/games/useAvailableActions";

/**
 * 可用动作的 fixture：形状与服务端 `GET /games/{game}/actors/{actor}/actions` 一致。
 *
 * 这几套照着种子的实际情况写：断桥客栈的旅人行李里有一柄短刀（穿上才借出挥击），
 * 鸦葬岗的主角提着拾骨钩（有挥击、没有横扫），枯钟修道院的无名者空着手。
 *
 * 动作清单是「这个人此刻能做什么」，所以随舞台变：断桥客栈三处连成环，`move` 的
 * 目标就是当前舞台那两个出口；走开后同舞台没有别人，指向人的动作就不列目标。
 */
function innActionsAt(stages: string[], targets: string[]): ViewerAction[] {
  return [
    {
      kind: "say",
      summary: "对目标公开说话",
      source: { kind: "innate" },
      maxTargets: 1,
      targets,
    },
    {
      kind: "whisper",
      summary: "对目标耳语，只有对方听见",
      source: { kind: "innate" },
      maxTargets: 1,
      targets,
    },
    {
      kind: "announce",
      summary: "向当前舞台公开说话",
      source: { kind: "innate" },
      maxTargets: 1,
    },
    // 只有旅人声明了 move：两个 NPC 留在炉厅。
    {
      kind: "move",
      summary: "移动到相邻舞台",
      source: { kind: "innate" },
      maxTargets: 1,
      stages,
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
      targets,
    },
    // 穿脱是人的固有动作：只报「能做」，不列此刻有哪些道具能穿。
    {
      kind: "equip",
      summary: "穿上背包里的一件道具，同槽那件被换下",
      source: { kind: "innate" },
      maxTargets: 1,
    },
    {
      kind: "unequip",
      summary: "脱下身上穿着的一件道具",
      source: { kind: "innate" },
      maxTargets: 1,
    },
  ];
}

/** 武器槽上有东西时多出来的那一行：谁借出的写在行上，一眼可读。 */
function withStrike(actions: ViewerAction[], targets: string[]): ViewerAction[] {
  const strike: ViewerAction = {
    kind: "strike",
    summary: "用装备的武器攻击同舞台目标",
    source: { kind: "slot", slot: "weapon", slotLabel: "武器", item: "短刀" },
    maxTargets: 1,
    targets,
  };
  const brawl = actions.findIndex((action) => action.kind === "brawl");
  return brawl === -1
    ? [...actions, strike]
    : [...actions.slice(0, brawl), strike, ...actions.slice(brawl)];
}

const inHearth = ["掌柜的", "盐贩子"];
const innHearth = innActionsAt(["灶房", "后院"], inHearth);
const innKitchen = innActionsAt(["炉厅", "后院"], []);
const innYard = innActionsAt(["炉厅", "灶房"], []);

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
    source: { kind: "slot", slot: "weapon", slotLabel: "武器", item: "拾骨钩" },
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

/**
 * 空手时的那一份：只有挥击是武器借出来的，其余都是固有动作，一行也不用改。
 *
 * 手写整份而不是在页面里重算合并——合并只存在于服务端（固有 ∪ 槽位携带 ∪ 持有携带），
 * mock 只切换「哪一份」，不推导「为什么这份里有它」。
 */
const crowBare: ViewerAction[] = crowActions.filter((action) => action.kind !== "strike");

/** 按剧本与状态分：状态不同的地方，能用的东西也不同（例如只剩一个人时没有目标）。 */
export const gameActions: Record<string, Record<string, ViewerAction[]>> = {
  "dark-fantasy:broken-bridge-inn": {
    active: withStrike(innHearth, inHearth),
    changed: withStrike(innHearth, inHearth),
    packed: withStrike(innHearth, inHearth),
    kitchen: withStrike(innKitchen, []),
    yard: withStrike(innYard, []),
  },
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

/**
 * 空手时该用哪一份：只有写过的那几处需要另说，其余剧本手上本来就没有武器。
 *
 * 页面按「武器槽上有没有东西」在两组之间切——它读的是同一个事实（`wornSlot`），
 * 不重新判断「哪个动作由哪件道具借出」。
 */
export const bareActions: Record<string, Record<string, ViewerAction[]>> = {
  "dark-fantasy:broken-bridge-inn": {
    active: innHearth,
    changed: innHearth,
    packed: innHearth,
    kitchen: innKitchen,
    yard: innYard,
  },
  "dark-fantasy:crow-grave": { active: crowBare, fresh: crowBare, sealed: crowBare },
};
