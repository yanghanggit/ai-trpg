import { describe, expect, it } from "vitest";
import type { AddressLookup } from "../src/game/kernel/addressing/projection";
import { signatureSeqOf } from "../src/game/kernel/addressing/refs";
import { renderEmanate } from "../src/game/kernel/observation-text/emanate";
import { MEMORY_KINDS } from "../src/game/memory/kinds";

const STAGE = { id: "stage-1", name: "墓园" };
const SOURCE = { id: "cinder", name: "煤渣" };

const ADDRESS: AddressLookup = (actorId) =>
  actorId === SOURCE.id
    ? {
        signatureSeq: signatureSeqOf(1),
        name: "煤渣",
        appearance: "灰毛，左耳缺了一角。",
        isSelf: false,
        unnamedOrAmbiguous: false,
      }
    : {
        signatureSeq: null,
        appearance: "",
        isSelf: false,
        unnamedOrAmbiguous: true,
      };

describe("renderEmanate", () => {
  it("写成舞台动态，带发出者外观；不挂台词字段", () => {
    const view = renderEmanate(
      STAGE,
      { source: SOURCE, message: "（低吼）喉咙里滚出一串闷响。" },
      ADDRESS,
    );
    expect(view.content).toBe(
      "# 舞台动态\n煤渣发出（舞台：墓园）：（低吼）喉咙里滚出一串闷响。\n\n煤渣（灰毛，左耳缺了一角。）",
    );
    expect(view.metadata).toEqual({
      kind: MEMORY_KINDS.actionObservation,
      stageId: STAGE.id,
      sourceActorId: SOURCE.id,
    });
  });
});
