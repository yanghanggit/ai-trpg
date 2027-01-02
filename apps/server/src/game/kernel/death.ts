import type { ActionKind } from "./actor-action";

/** 宣布那一段：认领赢了才算宣布成功。 */
export type DeathDeclaration = {
  declared: boolean;
  /** 宣布失败、需要重试的原因；这类失败不写标记，下次扫描会再来。 */
  failure?: string;
};

/** 收尾那一段：情景条件、尸体外观与死亡计划各自的缺口。业务失败只落在这里。 */
export type DeathSettlement = {
  /** 情景条件没写下来的原因；后两段照跑。 */
  conditionFailure?: string;
  /** 死亡已宣布、但尸体外观快照没推成的原因；按设计放着不管。 */
  corpseAppearanceFailure?: string;
  /** 这次死亡计划写进掉落道具的材料名；靠 `loot` 取走。 */
  dropped: string[];
  /** 宣布成功但死亡计划没跑成、或返回物不合法的原因；按设计放着不管。 */
  dropFailure?: string;
};

/**
 * 一个死者的交付记录：宣布与收尾各占一段。
 *
 * 收尾逐人推进——调用方先取名单再逐个调用，所以这里不聚合多人，也不表达「这一局
 * 死了几个」。没宣布成功就没有 `settlement`；没跑收尾（交给作业）时也没有。
 */
export type DeathReport = {
  actorName: string;
  declaration: DeathDeclaration;
  settlement?: DeathSettlement;
};

/** 本次回合打死的目标：登记尸体任务时用它还原触发动作与致死方式。 */
export type DeathTrigger = {
  actorId: string;
  stageId: string;
  actionIndex: number;
  /** 致死动作种类；情景条件用它还原死因。 */
  kind: ActionKind;
};
