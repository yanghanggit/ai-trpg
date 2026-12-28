import { describe, expect, it } from "vitest";
import { connectionsFromPassages } from "../src/game/kernel/passages";
import type { StagePassageState } from "../src/game/kernel/world-state";

const passage = (overrides: Partial<StagePassageState> = {}): StagePassageState => ({
  id: "p1",
  fromStageId: "a",
  toStageId: "b",
  fromAnchorKey: "door-a",
  toAnchorKey: "door-b",
  forward: "open",
  backward: "open",
  ...overrides,
});

describe("connectionsFromPassages", () => {
  it("expands a two-way passage into two directed edges", () => {
    expect(connectionsFromPassages([passage()])).toEqual([
      { id: "p1:forward", fromStageId: "a", toStageId: "b", passage: "open" },
      { id: "p1:backward", fromStageId: "b", toStageId: "a", passage: "open" },
    ]);
  });

  it("keeps the two directions independent", () => {
    const edges = connectionsFromPassages([passage({ forward: "sealed", backward: "open" })]);
    expect(edges.map((edge) => [edge.fromStageId, edge.passage])).toEqual([
      ["a", "sealed"],
      ["b", "open"],
    ]);
  });

  it("drops the direction that does not exist", () => {
    expect(connectionsFromPassages([passage({ backward: "none" })])).toEqual([
      { id: "p1:forward", fromStageId: "a", toStageId: "b", passage: "open" },
    ]);
    expect(connectionsFromPassages([passage({ forward: "none", backward: "sealed" })])).toEqual([
      { id: "p1:backward", fromStageId: "b", toStageId: "a", passage: "sealed" },
    ]);
  });
});
