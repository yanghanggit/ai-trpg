import { describe, expect, it } from "vitest";
import type { StatePartitionChecks } from "../src/game/kernel/state-partition";

/** `state-partition.ts` 只有编译期内容，这里显式消费，防止编译范围改成按依赖图收集时静默失效。 */
const checksAreSatisfied: StatePartitionChecks extends readonly true[] ? true : false = true;

describe("状态字段分区", () => {
  it("编译期守卫留在程序里", () => {
    expect(checksAreSatisfied).toBe(true);
  });
});
