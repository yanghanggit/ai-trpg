import type { ActorAction } from "../actor-action";
import type { SignatureSeq } from "../addressing/refs";

/** 把某个引用记成自己当前的称呼；只改自己的记忆。 */
export type IdentityBinding = {
  targetSignatureSeq: SignatureSeq;
  /** 观察者当前想怎么称呼这个签名；不必是真名。 */
  name: string;
  /** 观察者自己写的注释；空串表示不写（重新记录时缺省即清空旧注释）。 */
  note: string;
};

/** 回忆路线：端点 id 由引擎解析后写入；结论只进自己的记忆。 */
export type RouteQuery = {
  fromStageId: string;
  toStageId: string;
};

/**
 * 一次失败的路线回忆：端点真名解析不到舞台。
 *
 * 只存结构（起点 id 或原始引用、终点原始引用、失败类别）；文案由引擎在落账时渲染，
 * 记忆里不接模型转述的整句文本。
 */
export type RouteFailure = {
  /** 起点已解析时是舞台 id；起点自己就解析失败时为 undefined。 */
  fromStageId?: string;
  /** 起点原始引用；只在起点解析失败时有值。 */
  fromStageRef?: string;
  toStageRef: string;
  /** 解析失败的原因，只用于选择一句固定文案，不透露地形。 */
  reason: "empty" | "unknown_stage" | "ambiguous";
};

/**
 * 一个回合的计划：对话段在前、动作段在后，结算前按类别稳定分区。
 *
 * 动作段从自身 / 换装 / 对外 / 位置四类里只取一类；段内保持提交顺序。
 */
export type ActorPlan = {
  actions: ActorAction[];
  /** 认知更新：与动作同事务落账，但不产生公共事件、不占行动名额。 */
  identities?: IdentityBinding[];
  /** 路线回忆：同样是自己的认知，端点必须是已解析的舞台 id。 */
  routes?: RouteQuery[];
  /** 失败的路线回忆：终点真名查不到舞台，留一条“寻路失败”的认知。 */
  routeFailures?: RouteFailure[];
};
