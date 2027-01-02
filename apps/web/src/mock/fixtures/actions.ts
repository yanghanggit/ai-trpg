import type { ViewerAction } from "../../features/games/useAvailableActions";

/**
 * 可用动作的 fixture：形状与服务端 `GET /games/{game}/actors/{actor}/actions` 一致。
 *
 * 每套照种子写：`move` 的目标是当前舞台开着的出口，指向人的动作只列在场且认得出的人。
 */
const STAGE_SEQS: Record<string, number> = {
  炉厅: 4,
  灶房: 5,
  后院: 6,
  墓园: 1,
  棺材: 2,
  地窖: 3,
  焚尸房: 5,
  铁闸门: 6,
  鸦葬岗: 4,
  封尸窖: 6,
  守夜塔: 7,
  河谷栈道: 8,
};

type ActionTarget = { signatureSeq: number; label: string };

function unnamed(signatureSeq: number): ActionTarget {
  return { signatureSeq, label: "未命名者" };
}

function stageRef(label: string) {
  return { stageSeq: STAGE_SEQS[label] ?? 0, label };
}

function actionsAt(stageLabels: string[], targets: readonly ActionTarget[]): ViewerAction[] {
  const stages = stageLabels.map(stageRef);
  return [
    {
      kind: "say",
      name: "说话",
      summary: "对目标公开说话，舞台内所有角色都会听见",
      sources: [{ kind: "innate" }],
      maxTargets: 1,
      targets: [...targets],
    },
    {
      kind: "whisper",
      name: "耳语",
      summary: "对目标耳语，只有对方听见",
      sources: [{ kind: "innate" }],
      maxTargets: 1,
      targets: [...targets],
    },
    {
      kind: "announce",
      name: "宣告",
      summary: "不指定目标地公开说话，舞台内所有角色都会听见",
      sources: [{ kind: "innate" }],
      maxTargets: 1,
    },
    // 没有开着的出口时 `stages` 为空：动作还在，只是此刻无处可去。
    {
      kind: "move",
      name: "移动",
      summary: "移动到相邻舞台",
      sources: [{ kind: "innate" }],
      maxTargets: 1,
      stages,
    },
    {
      kind: "wait",
      name: "空过",
      summary: "留在原地",
      sources: [{ kind: "innate" }],
      maxTargets: 1,
    },
    {
      kind: "brawl",
      name: "肉搏",
      summary: "用身体攻击同舞台目标，不使用武器",
      sources: [{ kind: "innate" }],
      maxTargets: 1,
      targets: [...targets],
    },
    // 穿脱只报「能做」，不列此刻有哪些道具能穿。
    {
      kind: "equip",
      name: "穿上",
      summary: "穿上一件随身道具，同槽那件被换下",
      sources: [{ kind: "innate" }],
      maxTargets: 1,
    },
    {
      kind: "unequip",
      name: "脱下",
      summary: "脱下身上穿着的一件道具",
      sources: [{ kind: "innate" }],
      maxTargets: 1,
    },
  ];
}

/** 武器槽上有东西时多出来的一行：借出它的那件写在 `sources` 上。 */
function withStrike(
  actions: ViewerAction[],
  item: string,
  itemSeq: number,
  targets: readonly ActionTarget[],
): ViewerAction[] {
  const strike: ViewerAction = {
    kind: "strike",
    name: "挥击",
    summary: "用提供挥击的装备攻击同舞台目标",
    sources: [{ kind: "slot", slot: "weapon", slotLabel: "武器", itemSeq, item, maxTargets: 1 }],
    maxTargets: 1,
    targets: [...targets],
  };
  const brawl = actions.findIndex((action) => action.kind === "brawl");
  return brawl === -1
    ? [...actions, strike]
    : [...actions.slice(0, brawl), strike, ...actions.slice(brawl)];
}

/**
 * 能拾取的那一份：mock 在炉厅演示两件与一件的屉——炉膛放火钳与半湿的柴，柜台放陶罐。
 *
 * 道具只列此刻真在舞台上的那几件。
 */
function withPickup(actions: ViewerAction[], items: string[]): ViewerAction[] {
  return [
    ...actions,
    {
      kind: "pickup",
      name: "拾取",
      summary: "拾起舞台道具",
      sources: [{ kind: "innate" }],
      maxTargets: 1,
      stageItems: items,
    },
  ];
}

const inHearth = [unnamed(2), unnamed(3)];
const innHearth = withPickup(actionsAt(["灶房", "后院"], inHearth), [
  "火钳",
  "半湿的柴",
  "封口的陶罐",
]);
// 这两处没有放得下的道具：动作还在，`stageItems` 就是空的。
const innKitchen = withPickup(actionsAt(["炉厅", "后院"], []), []);
const innYard = withPickup(actionsAt(["炉厅", "灶房"], []), []);

/** 棺材：只有自己。 */
const bellCoffinBare = actionsAt(["墓园"], []);
/** 墓园：三个人都只认得未命名展示。 */
const bellGraveyardTargets = [unnamed(8), unnamed(9), unnamed(10)];
const bellGraveyardBare = actionsAt(["地窖", "焚尸房", "铁闸门"], bellGraveyardTargets);

/** 伊莱那三处：卡面上的人只有未命名展示。 */
const crowTarget = [unnamed(2)];
const crowGraveyard = withSceneryTargets(
  withStrike(actionsAt([], crowTarget), "拾骨钩", 1, crowTarget),
  [
    { itemSeq: 91, label: "塔门" },
    { itemSeq: 92, label: "锁石" },
  ],
  {
    useSource: { name: "旧骨哨", itemSeq: 2 },
    fitSource: { name: "塔门钥匙", itemSeq: 5 },
  },
);
const crowWatchtower = withSceneryTargets(
  withStrike(actionsAt(["鸦葬岗"], []), "拾骨钩", 1, []),
  [],
  { fitSource: { name: "塔门钥匙", itemSeq: 5 } },
);
const crowCellar = withSceneryTargets(
  withStrike(actionsAt(["鸦葬岗"], crowTarget), "拾骨钩", 1, crowTarget),
  [],
  { fitSource: { name: "窖钉", itemSeq: 4 } },
);

/** use / fit 的目标候选：布景列道具序号与展示名。 */
function withSceneryTargets(
  actions: ViewerAction[],
  sceneryItems: { itemSeq: number; label: string }[],
  options: {
    useSource?: { name: string; itemSeq: number };
    fitSource?: { name: string; itemSeq: number };
  } = {},
): ViewerAction[] {
  const list = [...actions];
  if (options.useSource !== undefined) {
    list.push({
      kind: "use",
      name: "使用",
      summary: "使用一件自己带着的道具，作用于一个角色、当前舞台或布景",
      sources: [
        {
          kind: "held",
          itemSeq: options.useSource.itemSeq,
          item: options.useSource.name,
          maxTargets: 1,
        },
      ],
      maxTargets: 1,
      targets: [],
      ...(sceneryItems.length === 0 ? {} : { sceneryItems }),
    });
  }
  if (options.fitSource !== undefined) {
    list.push({
      kind: "fit",
      name: "对上",
      summary: "用随身携带的道具匹配舞台内道具",
      sources: [
        {
          kind: "held",
          itemSeq: options.fitSource.itemSeq,
          item: options.fitSource.name,
          maxTargets: 1,
        },
      ],
      maxTargets: 1,
      ...(sceneryItems.length === 0 ? {} : { sceneryItems }),
    });
  }
  return list;
}

/**
 * 空手那一份：只去掉武器借出的动作，固有动作原样保留。
 *
 * 合并只在服务端发生；mock 只切换用哪一份，不推导「为什么这份里有它」。
 */
function withoutStrike(actions: ViewerAction[]): ViewerAction[] {
  return actions.filter((action) => action.kind !== "strike");
}

/** 按剧本与状态分：状态不同的地方，能用的东西也不同。 */
export const gameActions: Record<string, Record<string, ViewerAction[]>> = {
  "dark-fantasy:broken-bridge-inn": {
    active: withStrike(innHearth, "短刀", 5, inHearth),
    ready: withStrike(innHearth, "短刀", 5, inHearth),
    changed: withStrike(innHearth, "短刀", 5, inHearth),
    packed: withStrike(innHearth, "短刀", 5, inHearth),
    // 记名字不改能力，也不改引用：重名时目标仍用签名序号区分。
    named: withStrike(innHearth, "短刀", 5, inHearth),
    sameName: withStrike(innHearth, "短刀", 5, inHearth),
    // 多车道只改顺位：人还在炉厅，能用的东西不变。
    lanes: withStrike(innHearth, "短刀", 5, inHearth),
    kitchen: withStrike(innKitchen, "短刀", 5, []),
    yard: withStrike(innYard, "短刀", 5, []),
  },
  "dark-fantasy:bell-monastery": {
    // 棺钉还在包里；穿上之后才借得出挥击。
    coffin: withStrike(bellCoffinBare, "撬弯的棺钉", 3, []),
    graveyard: withStrike(bellGraveyardBare, "撬弯的棺钉", 3, bellGraveyardTargets),
  },
  "dark-fantasy:crow-grave": {
    graveyard: crowGraveyard,
    watchtower: crowWatchtower,
    cellar: crowCellar,
  },
};

/** 武器槽空着时用这一份。页面按 `wornSlot` 在两份之间切，不自己合并。 */
export const bareActions: Record<string, Record<string, ViewerAction[]>> = {
  "dark-fantasy:broken-bridge-inn": {
    active: innHearth,
    ready: innHearth,
    changed: innHearth,
    packed: innHearth,
    named: innHearth,
    sameName: innHearth,
    lanes: innHearth,
    kitchen: innKitchen,
    yard: innYard,
  },
  "dark-fantasy:bell-monastery": {
    coffin: bellCoffinBare,
    graveyard: bellGraveyardBare,
  },
  "dark-fantasy:crow-grave": {
    graveyard: withoutStrike(crowGraveyard),
    watchtower: withoutStrike(crowWatchtower),
    cellar: withoutStrike(crowCellar),
  },
};

/** 取一份动作清单：键写错就直接失败，不让用例拿着 `undefined` 静默通过。 */
export function requireActions(game: string, state: string): ViewerAction[] {
  const list = gameActions[game]?.[state];
  if (list === undefined) {
    throw new Error(`fixture 里没有 ${game} / ${state} 的可用动作`);
  }
  return list;
}
