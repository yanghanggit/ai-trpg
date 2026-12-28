import type { StageRoster } from "../../features/games/useStageRoster";
import { gameVariants } from "./game";

/**
 * 舞台名单的 fixture：真名与隐匿按世界写，只给这一屏用得到的舞台。
 *
 * 真名不进 `ActorView`：投影里的 `name` 永远是观看者称呼。
 */
const TRUE_NAMES: Record<string, Record<string, string>> = {
  "dark-fantasy:broken-bridge-inn": {
    t1: "无名旅人",
    w1: "温娜",
    g1: "戈特",
    k1: "烧火的伙计",
    y1: "看院子的",
  },
  "dark-fantasy:bell-monastery": {
    n1: "无名者",
    o1: "奥德里克",
    c1: "小狗“煤渣”",
    b1: "小鼠“坏运气”",
  },
  "dark-fantasy:crow-grave": {
    a1: "拾骨人伊莱",
    a2: "收尸人卡尔",
    a3: "鸦猎薇拉",
  },
};

/** 每个剧本的全部舞台：名字与序号给调试开关用，不随到访遮蔽。 */
const STAGES: Record<string, readonly { id: string; name: string; stageSeq: number }[]> = {
  "dark-fantasy:broken-bridge-inn": [
    { id: "st1", name: "炉厅", stageSeq: 4 },
    { id: "st2", name: "灶房", stageSeq: 5 },
    { id: "st3", name: "后院", stageSeq: 6 },
  ],
  "dark-fantasy:bell-monastery": [
    { id: "st-graveyard", name: "墓园", stageSeq: 1 },
    { id: "st-coffin", name: "棺材", stageSeq: 2 },
    { id: "st-cellar", name: "地窖", stageSeq: 3 },
    { id: "st-crematorium", name: "焚尸房", stageSeq: 5 },
    { id: "st-gate", name: "铁闸门", stageSeq: 6 },
  ],
  "dark-fantasy:crow-grave": [
    { id: "st-graveyard", name: "鸦葬岗", stageSeq: 4 },
    { id: "st-plague-cellar", name: "封尸窖", stageSeq: 6 },
    { id: "st-watchtower", name: "守夜塔", stageSeq: 7 },
    { id: "st-river-ford", name: "河谷栈道", stageSeq: 8 },
  ],
};

/** 顺位会推到、但不在这一屏舞台上的那几个人：播放键按真名写出来。 */
const ELSEWHERE: Record<string, Record<string, StageRoster[]>> = {
  "dark-fantasy:broken-bridge-inn": {
    lanes: [
      {
        id: "st2",
        name: "灶房",
        stageSeq: 5,
        actors: [{ id: "k1", name: "烧火的伙计", signatureSeq: 4, concealed: false }],
      },
      {
        id: "st3",
        name: "后院",
        stageSeq: 6,
        actors: [{ id: "y1", name: "看院子的", signatureSeq: 5, concealed: false }],
      },
    ],
  },
};

/** 投影里看不见、但确实在这个舞台的人（隐匿）：名单给，卡面不画。 */
const HIDDEN: Record<
  string,
  Record<string, { id: string; name: string; signatureSeq: number }[]>
> = {
  "dark-fantasy:crow-grave": {
    "st-graveyard": [{ id: "a3", name: "鸦猎薇拉", signatureSeq: 3 }],
  },
};

/** 这一屏所在舞台的名单。 */
export function stageRosterOf(pack: string, state: string): StageRoster[] {
  const view = gameVariants[pack]?.[state];
  if (view === undefined) {
    return [];
  }
  const names = TRUE_NAMES[pack] ?? {};
  const visible = view.stage.actors.map((actor) => ({
    id: actor.actorId,
    name: names[actor.actorId] ?? actor.name,
    signatureSeq: actor.signatureSeq,
    concealed: false,
  }));
  const hidden = (HIDDEN[pack]?.[view.stage.id] ?? []).map((actor) => ({
    ...actor,
    concealed: true,
  }));
  const current: StageRoster = {
    id: view.stage.id,
    name: view.stage.name,
    stageSeq: view.stage.stageSeq,
    actors: [...visible, ...hidden],
  };
  const elsewhere = ELSEWHERE[pack]?.[state] ?? [];
  const stages = STAGES[pack] ?? [
    { id: view.stage.id, name: view.stage.name, stageSeq: view.stage.stageSeq },
  ];
  return stages.map((stage) => {
    if (stage.id === view.stage.id) {
      return current;
    }
    return elsewhere.find((row) => row.id === stage.id) ?? { ...stage, actors: [] };
  });
}
