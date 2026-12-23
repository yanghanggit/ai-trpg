import type { WitnessTemplate } from "../../kernel/types";

export type AffixOperation =
  | {
      kind: "damage";
      affixName: string;
      targetActorHandle: string;
      amount: number;
      reason: string;
    }
  | {
      kind: "witness";
      affixName: string;
      targetActorHandle?: string;
      targetAnchor?: string;
      template: WitnessTemplate;
      visibility: "stage" | "target";
    };
