import type { ObservationOp } from "../../kernel/observation-template";

export type AgentAffixOperation =
  | {
      kind: "damage";
      affixName: string;
      targetActorId: string;
      amount: number;
      reason: string;
    }
  | ({
      kind: "observe";
      affixName: string;
      targetActorId?: string;
      targetAnchorName?: string;
    } & ObservationOp);
