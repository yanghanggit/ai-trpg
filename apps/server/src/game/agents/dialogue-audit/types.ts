import type { WorldState } from "../../kernel/world-state";
import type {
  DialogueActionKind,
  DialogueCategory,
  DialogueFailureKind,
} from "../../persistence/dialogue-blocks";

/**
 * 审核的形状：问什么、答什么、调用方在审核之后拿到什么。
 *
 * 审核只管「这句话能不能进入游戏」，不判断角色是否知道它——认知由名字与记忆负责。
 */

/** 待审的一句话：动作种类决定语气与场合，文本本身是待审数据。 */
export type DialogueAuditLine = {
  actionKind: DialogueActionKind;
  message: string;
};

/** 审核判断的是“这些话能不能进入游戏”，不是角色是否知道它们。 */
export type DialogueAuditRequest = {
  /** 按计划里的顺序；整批一个结论——任一句违规就拒绝整批。 */
  lines: readonly DialogueAuditLine[];
  actorName: string;
  stageName: string;
  world: WorldState;
};

export type DialogueVerdict = {
  allowed: boolean;
  categories: DialogueCategory[];
  reason: string;
};

export type DialogueJudge = (input: DialogueAuditRequest) => Promise<DialogueVerdict>;

export type DialogueAuditResult = {
  allowed: boolean;
  reason: string;
  categories: DialogueCategory[];
  failureKind?: DialogueFailureKind;
  auditId?: string;
  latencyMs: number;
  contentHash: string;
  model: string;
};

export type DialogueContext = {
  gameId: string;
  playerId: string;
  actorId: string;
  actorName: string;
  stageName: string;
  world: WorldState;
  /** 这一个回合送审的台词动作，按落账顺序；目标是解析后的 actor id（`announce` 没有目标）。 */
  lines: readonly {
    actionKind: DialogueActionKind;
    message: string;
    targetActorId?: string | null;
  }[];
};
