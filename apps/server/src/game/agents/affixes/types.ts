import type { MessageAudience } from "../../kernel/audience";
import type { ObservationTemplate } from "../../kernel/observation-template";

export type AffixOperation =
  | {
      kind: "damage";
      affixName: string;
      targetActorId: string;
      amount: number;
      reason: string;
    }
  | {
      kind: "observe";
      affixName: string;
      targetActorId?: string;
      targetAnchorName?: string;
      template: ObservationTemplate;
      audience: MessageAudience;
    };
