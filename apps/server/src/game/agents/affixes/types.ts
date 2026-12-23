import type { WitnessTemplate } from "../../kernel/types";

export type AffixOperation =
  | {
      kind: "damage";
      affixName: string;
      targetActorId: string;
      amount: number;
      reason: string;
    }
  | {
      kind: "witness";
      affixName: string;
      targetActorId?: string;
      targetAnchorLabel?: string;
      template: WitnessTemplate;
      visibility: "stage" | "target";
    };
