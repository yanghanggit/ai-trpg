import type { ObservationOp } from "../../kernel/observation-template";

export type AgentAffixOperation =
  | {
      kind: "damage";
      affixName: string;
      targetActorId: string;
      damageAmount: number;
      reason: string;
    }
  | ({
      kind: "observe";
      affixName: string;
      targetActorId?: string;
      targetAnchorName?: string;
      targetItemSeq?: number;
    } & ObservationOp);
