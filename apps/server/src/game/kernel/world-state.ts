import type { GameplayRules } from "@ai-trpg/engine/rule-slots/gameplay-rules";
import type { StageState } from "./actor-state";
import type { MessagePayload } from "./message-payload";
import type { WorldActionKind } from "./plan/world";
import type { PassageState, TraversalState } from "./stage-gate";
import type { FunctionPrompts } from "./world-function";

export type ConnectionState = {
  id: string;
  fromStageId: string;
  toStageId: string;
  passage: PassageState;
};

/** 通道的实例身份与寻址。 */
export type StagePassageIdentity = {
  id: string;
};

/** 建局时写入的端点与两端通路；运行时不改。 */
export type StagePassageFrozenFields = Readonly<{
  fromStageId: string;
  toStageId: string;
  /** 起点舞台上的通路 key。 */
  fromGateKey: string;
  /** 终点舞台上的通路 key。 */
  toGateKey: string;
}>;

/** 两个方向的通行状态；运行时可由舞台打开。 */
export type StagePassageRuntimeFields = {
  /** from → to。 */
  forward: TraversalState;
  /** to → from。 */
  backward: TraversalState;
};

/** 物理通道：两端舞台与通路实体，两个方向各自独立。 */
export type StagePassageState = StagePassageIdentity &
  StagePassageFrozenFields &
  StagePassageRuntimeFields;

export type MessageState = {
  id: string;
  sequence: number;
  /**
   * 落账时的回合时刻，与同事务记忆的 `at` 同源。
   *
   * 是「写下这一行」的刻，不是「导致这件事的回合」：回合之后单独落账的观察可能更晚。
   */
  turnClock: number;
  kind: string;
  stageId: string | null;
  sourceActorId: string | null;
  targetActorId: string | null;
  /** 结构化附加参数；形状按 `kind` 约定，见 `MessagePayloadByKind`。 */
  payload: MessagePayload;
  content: string;
  createdAt: string;
};

export type PlayerState = {
  id: string;
  userId: string;
};

/** world 的实例身份与寻址。 */
export type WorldIdentity = {
  id: string;
  /** 本局内唯一的排序号；身份仍用 id。 */
  seq: number;
};

/** 建局时冻结的世界宪法与规则快照；运行时不回写。 */
export type WorldFrozenFields = Readonly<{
  name: string;
  profile: string;
  key: string;
  campaignSetting: string;
  globalRules: string;
  /** 开局时定档的世界职能宪法：每个职能一份完整 system prompt，运行时直接用。 */
  functionPrompts: FunctionPrompts;
  /** 本局冻结的玩法规则快照。 */
  gameplayRules: GameplayRules;
  actions: readonly WorldActionKind[];
}>;

/** 运行时子状态与装配投影。 */
export type WorldRuntimeFields = {
  stages: StageState[];
  /** 物理通道。 */
  passages: StagePassageState[];
  /** 由 `passages` 派生的有向边。 */
  connections: ConnectionState[];
};

/** 运行时 world 状态；由 worlds/stages/stage_passages 表水合得到。 */
export type WorldState = WorldIdentity & WorldFrozenFields & WorldRuntimeFields;

/**
 * actor 去过哪些舞台：舞台认知的唯一账本，不是通行证。
 *
 * 建局时起点算一次到访，之后每次 move / teleport 到达都记一条（同一舞台只刷新
 * `lastVisitedAt`）。名字认知只来自到访：没走过的舞台对 actor 而言只有展示占位。
 * 它只影响地图、方向名显示与查看；move 的权限在邻接边，teleport 只要求真名能对应到舞台。
 */
export type StageVisitState = {
  actorId: string;
  stageId: string;
  firstVisitedAt: string;
  lastVisitedAt: string;
};
