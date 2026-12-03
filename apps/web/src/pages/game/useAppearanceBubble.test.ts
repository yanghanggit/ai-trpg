import { act, renderHook } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { useAppearanceBubble } from "./useAppearanceBubble";

describe("useAppearanceBubble", () => {
  it("机制还在：外观变了才冒泡，clear 收掉", () => {
    const { result, rerender } = renderHook(
      ({ actors }: { actors: { actorId: string; appearance: string }[] }) =>
        useAppearanceBubble(actors),
      { initialProps: { actors: [{ actorId: "a1", appearance: "旧斗篷" }] } },
    );
    // 第一次落下来只记底，不算「刚变过」。
    expect(result.current.bubbles).toEqual([]);

    rerender({ actors: [{ actorId: "a1", appearance: "新斗篷" }] });
    expect(result.current.bubbles).toEqual([{ actorId: "a1", kind: "外观", text: "新斗篷" }]);

    act(() => {
      result.current.clear();
    });
    expect(result.current.bubbles).toEqual([]);
  });

  it("关掉触发：外观变了也不冒，但底照记", () => {
    const { result, rerender } = renderHook(
      ({
        actors,
        enabled,
      }: {
        actors: { actorId: string; appearance: string }[];
        enabled: boolean;
      }) => useAppearanceBubble(actors, { enabled }),
      {
        initialProps: {
          actors: [{ actorId: "a1", appearance: "旧斗篷" }],
          enabled: false,
        },
      },
    );

    rerender({ actors: [{ actorId: "a1", appearance: "新斗篷" }], enabled: false });
    expect(result.current.bubbles).toEqual([]);

    // 重新打开只对「打开之后的变化」冒泡，不补关着时的那一笔。
    rerender({ actors: [{ actorId: "a1", appearance: "新斗篷" }], enabled: true });
    expect(result.current.bubbles).toEqual([]);
    rerender({ actors: [{ actorId: "a1", appearance: "更新的斗篷" }], enabled: true });
    expect(result.current.bubbles).toEqual([{ actorId: "a1", kind: "外观", text: "更新的斗篷" }]);
  });
});
