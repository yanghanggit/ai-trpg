import type { WitnessTemplate } from "../../kernel/witness";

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
      targetAnchorName?: string;
      template: WitnessTemplate;
      visibility: "stage" | "target";
    };
