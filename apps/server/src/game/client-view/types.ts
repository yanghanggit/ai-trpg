import type { GameStatus } from "../kernel/game-state";
import type { EquipmentSlot } from "../kernel/item-kinds";
import type { SignatureNameSource } from "../kernel/signature-name";
import type { PassageState } from "../kernel/stage-gate";
import type { StatusEffectMode } from "../kernel/status-effects";

/**
 * 客户端用的「世界面」投影形状。
 *
 * - 可提交引用是 `signatureSeq` / `stageSeq`；展示文案由引擎按观察者渲染。
 * - 公共标签（舞台名、道具名、大类）不做观察者遮蔽。
 */

export type ViewerAddress = {
  actorId: string;
  signatureId: string;
  /** 可提交的签名序号，客户端提交 actor 目标时用它。 */
  signatureSeq: number;
  /** 名字是否不能作为唯一称呼（未命名或重名）。 */
  unnamed: boolean;
  /** 观察者此刻的称呼：唯一称呼、保留称呼或未命名者。 */
  name: string;
  /** 当前外观原文；界面不再把它拼进标题。 */
  appearance: string;
  /** 该签名的稳定形态，`种族:描述`；认得与认不得都给。 */
  form: string;
  self: boolean;
  alive: boolean;
  /** 这位此刻的面板读数。 */
  sheet: ViewerSheet;
};

/** 一位在场者此刻的面板读数；观看者的 `viewer` 就是这一份再加上身份。 */
export type ViewerSheet = {
  /** 当前生命；`hp === 0` 即死亡。 */
  hp: number;
  /** 源属性：本体 + 穿戴 + 状态效果。 */
  stats: ViewerStat[];
  /** 结算期读数：伤害与格挡，动手那条公式的顺时输出。 */
  finals: ViewerStat[];
  items: ViewerItem[];
  equipmentSlots: ViewerSlot[];
  /**
   * 挂在身上的状态效果。
   *
   * 与外观的分工：声明了可见文本的那几条已经折进 `appearance`（`docs/appearance.md`），
   * 这里读的是名字、还能撑多久、以及它改了什么。
   */
  statusEffects: ViewerStatusEffect[];
  concealed: boolean;
};

/** 一条状态效果的面板读数。 */
export type ViewerStatusEffect = {
  /** 角色内唯一 key；同一条效果刷新时长时不变。 */
  key: string;
  name: string;
  /** 给模型读的表现与规则文本；面板照抄，不解析。 */
  content: string;
  /** 还能撑几个自己的回合；`-1` 是永久。 */
  duration: number;
  /** 看见的样子；没声明可见文本时省略。 */
  appearance?: string;
  /** 谁来结算：引擎按 ops，或推理端按规则文本追加后果。 */
  mode: StatusEffectMode;
  /** 这条效果参不参与外观：只看它有没有声明可见文本。 */
  participatesInAppearance: boolean;
  /** 属性调整，带正负；只有本局白名单里的键会进来。 */
  stats: ViewerRead[];
  /** 逐回合的伤害与治疗；静态 DOT/HOT 才有。 */
  turnReads: ViewerRead[];
};

/** 一个装备槽的读数：枚举值给提交用，展示名给界面用。 */
export type ViewerSlot = {
  key: EquipmentSlot;
  label: string;
};

/**
 * 一件道具的一条读数（伤害、格挡、最多目标、数量…）。
 *
 * 只给「有数」的项，展示名由服务端给：同一件东西在不同大类下读出来的项不一样，
 * 客户端不按大类自己列字段，也就不会漏一项、多一项。
 */
export type ViewerRead = { label: string; value: number };

/** 一件道具的世界面：实例序号、名字、大类（公共标签）、外观、可选描述与读数。 */
export type ViewerItem = {
  /** 可提交的道具序号，客户端操作道具时用它。 */
  itemSeq: number;
  name: string;
  /** 大类枚举值。 */
  kind: string;
  /** 大类的展示名；客户端不自己翻译枚举。 */
  kindLabel: string;
  /** 一眼可见的样子。 */
  look: string;
  /** 可选的表面之外信息；不复述 look。 */
  description?: string;
  /** 有数的项才在；一把没有数值的钥匙就是空数组。 */
  reads: ViewerRead[];
  /**
   * 能穿的话，它该去的槽。
   *
   * 槽位与道具大类是一一对应的，所以「穿到哪」不用问人，也不用客户端猜：
   * 有这一项就是能穿，没有就是穿不上（书、钥匙之类）。
   */
  wearableSlot?: ViewerSlot;
  /** 现在穿在哪个槽。没有这一项就是没穿着；被搜走前仍留在该角色身上（随身或掉落）。 */
  wornSlot?: ViewerSlot;
};

/**
 * 一条属性读数。
 *
 * 只给源属性（本体 + 穿戴 + 状态效果）：`damage` / `block` 是结算期的顺时输出，
 * 不进面板。`key` 是引擎字段名，`label` 是它的中文名，客户端不自己翻译。
 */
export type ViewerStat = { key: string; label: string; value: number };

/** 区域连它承载的全部道具（含布景）一起给；道具不再有独立的扁平列表。 */
export type ViewerZone = {
  key: string;
  name: string;
  /** 区域此刻的状态与变化。 */
  situation?: string;
  items: ViewerItem[];
};

/** 通路上的一条联通：舞台序号永远在，`name` 只在这个观察者去过那头之后才有。 */
export type ViewerGatePassage = {
  stageId: string;
  stageSeq: number;
  name: string | null;
  displayLabel: string;
  passage: PassageState;
};

/** 通路实体：与区域平级；挂载道具（当前为 scenery 布景）都在 items。 */
export type ViewerGate = {
  key: string;
  name: string;
  /** 通路此刻的状态与变化。 */
  situation?: string;
  items: ViewerItem[];
  passages: ViewerGatePassage[];
};

export type ViewerStage = {
  id: string;
  /** 舞台序号；客户端展示舞台名时与名字一起写。 */
  stageSeq: number;
  name: string;
  environment: string;
  /** 公共标签，不做观察者遮蔽。 */
  zones: ViewerZone[];
  /** 通路实体：本舞台的连接面与方向状态。 */
  gates: ViewerGate[];
  actors: ViewerAddress[];
  /**
   * 出口：`stageSeq` 永远在；`name` 与 `headcount` 只在去过之后才有。
   * 展示用 `displayLabel`；`headcount` 不计隐匿者。
   */
  exits: {
    stageId: string;
    stageSeq: number;
    name: string | null;
    displayLabel: string;
    headcount: number | null;
  }[];
  /** 去过、但现在封着的出口：认得出名字，但过不去。不是可移动目标。 */
  sealedExits: { stageId: string; stageSeq: number; name: string }[];
};

/**
 * 一条"我把他当作谁"的记录。
 *
 * 身份锚在签名上：同一个签名换了称呼仍是一行，换了签名就是另一个人。名字只是称呼，
 * 不要求是真名；`form` 是签名的稳定形态，用来区分同名者。
 */
export type ViewerName = {
  /** 我叫他什么。 */
  name: string;
  /** 我自己写的注释：凭什么把他对上号；空串表示没写。 */
  note: string;
  /** 签名序号；不随称呼变。 */
  signatureSeq: number;
  /** 该签名的稳定形态，`种族:描述`。 */
  form: string;
  /** 这条称呼从哪来：内容预设，还是角色自己起的。 */
  source: SignatureNameSource;
  /**
   * 自己起名时所在的舞台（内容预设为 `null`）。
   *
   * 改名会覆盖它，所以它是最近一次下笔的地方，不是第一次认得的时机。
   */
  learnedAt: string | null;
};

export type ViewerLogEntry = {
  sequence: number;
  kind: string;
  content: string;
  createdAt: string;
};

/** 两个视图共用的游戏头；不随观察者变化。 */
export type ViewerGame = {
  id: string;
  /** 局名；与观察者无关，标题用它。 */
  name: string;
  slug: string;
  status: GameStatus;
  version: number;
  contentVersion: string;
};

export type ActorView = {
  game: ViewerGame;
  viewer: {
    actorId: string;
    signatureId: string;
    /** 自己的本名；自知不查名字表。 */
    name: string;
    appearance: string;
    /** 自己是否处于隐匿；只有自己看得到这个状态。 */
    concealed: boolean;
    /** 当前生命；上限在同名属性里（`maxHp`）。 */
    hp: number;
    /** 源属性现值，按展示顺序。 */
    stats: ViewerStat[];
    /** 结算期读数（伤害 / 格挡），与动手时那条公式同源。 */
    finals: ViewerStat[];
    /** 身上的道具：自己看得见全部，包括不参与外观的那些。 */
    items: ViewerItem[];
    /**
     * 装备槽的固定表：三个槽，顺序即展示顺序。
     *
     * 只给槽位与展示名，不给穿着状态——状态在道具的 `wornSlot` 上，一处只有一份。
     * 空槽因此不需要额外字段：表里有这一格，道具里没有一件穿着它。
     */
    equipmentSlots: ViewerSlot[];
    /** 身上的状态效果；与在场名单里那份同一形状。 */
    statusEffects: ViewerStatusEffect[];
  };
  /**
   * 公共事件流的最新序号；一条没有就是 0。
   *
   * 给客户端算未读用：它记住自己读到第几条，两者一减就是「新的有几条」。
   * 事件流本身不跟着投影下发——它随局线性增长，按需增量拉。
   */
  messageCursor: number;
  /** 角色所在的舞台；actor 一定属于某个舞台，所以这里不是可空引用。 */
  stage: ViewerStage;
  /** 这个观察者认得的人：他给各签名的当前称呼。其它观察者的名字不出现。 */
  names: ViewerName[];
  /** 他此刻知道的那部分世界：地图画的就是这一份。 */
  knownWorld: ViewerKnownWorld;
};

/** 一个已知的地方：去过的有名字，没去过的只有舞台序号与展示占位。 */
export type ViewerPlace = {
  stageId: string;
  /** 去过才有名字；没去过的名字是 `null`，界面写 `displayLabel`。 */
  name: string | null;
  /** 舞台序号，永远在。 */
  stageSeq: number;
  /** 展示文案：去过是名字，没去过是“未探明地点”。 */
  displayLabel: string;
  /** 此刻那边看得见几个人；没去过的是一无所知，`null`。 */
  headcount: number | null;
  /** 去过：名字、人数都作数；没去过只留舞台序号与展示占位。 */
  visited: boolean;
};

/**
 * 一条已知的通路，按方向给。
 *
 * 同一条通道的两头各自独立：可以两头都通，也可以只从这一头过去。所以这里不合并成
 * 「一对舞台一条边」——合并就把方向丢了，而方向正是走路时唯一要紧的东西。
 */
export type ViewerPassage = { from: string; to: string; passage: PassageState };

/**
 * 一个角色知道的那部分世界：去过的舞台，与站在那儿确实看见的通路。
 *
 * 认知边界与舞台投影同一条规则：到过才有名字、才知道那边有几个人；站在去过的地方
 * 看见的门后只有展示占位。通路也只在他站过的那一头算数。
 */
export type ViewerKnownWorld = {
  places: ViewerPlace[];
  passages: ViewerPassage[];
};

/**
 * 观看者的感知日志：从该角色的记忆里挑出他真正收到的那几类。
 *
 * 与观看者投影分开读：主页不需要它，需要它的是「我经历过什么」这类回看时刻，
 * 所以它有自己的端点，不跟着每次投影一起发。
 */
export type ActorLogView = {
  owner: {
    actorId: string;
    name: string;
  };
  entries: ViewerLogEntry[];
};

export type StageViewLogEntry = {
  sequence: number;
  kind: string;
  /** 只有 stage_observation 携带。 */
  eventKind?: string;
  content: string;
  createdAt: string;
};

export type StageViewActor = {
  actorId: string;
  name: string;
  appearance: string;
  alive: boolean;
  /** 舞台全知，因此看得到哪些角色正隐匿。 */
  concealed: boolean;
};

export type StageViewExit = {
  stageId: string;
  name: string;
  passage: PassageState;
};

export type StageView = {
  game: ViewerGame;
  viewer: {
    stageId: string;
    name: string;
  };
  stage: {
    id: string;
    name: string;
    environment: string;
    zones: ViewerZone[];
    gates: ViewerGate[];
    actors: StageViewActor[];
    exits: StageViewExit[];
  };
  log: StageViewLogEntry[];
};
