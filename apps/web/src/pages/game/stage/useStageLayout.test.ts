import { act, renderHook } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { gameViewFixtures } from "../../../test/gameViews";
import { useStageLayout } from "./useStageLayout";

describe("useStageLayout", () => {
  const stage = gameViewFixtures.active.stage;

  it("宣告牌：松手在哪就落在哪，挪一次抬一层，撤回就没了", () => {
    const { result } = renderHook(() => useStageLayout(stage));
    // 桌上本来没有这张牌：位置由放下那一刻给。
    expect(result.current.announce).toBeNull();

    act(() => result.current.placeAnnounce({ x: 40, y: 120 }));
    expect(result.current.announce).toEqual({ x: 40, y: 120, z: 1 });

    act(() => result.current.placeAnnounce({ x: -60, y: 200 }));
    expect(result.current.announce).toEqual({ x: -60, y: 200, z: 2 });

    act(() => result.current.unplaceAnnounce());
    expect(result.current.announce).toBeNull();
  });

  it("换过屋子就不再记得上一间的位置", () => {
    const { result, rerender } = renderHook(
      ({ id }: { id: string }) => useStageLayout({ ...stage, id }),
      { initialProps: { id: stage.id } },
    );
    act(() => result.current.placeAnnounce({ x: 10, y: 10 }));
    expect(result.current.announce).not.toBeNull();

    rerender({ id: "another-stage" });
    expect(result.current.announce).toBeNull();
  });

  it("复位把位置一起收回去", () => {
    const { result } = renderHook(() => useStageLayout(stage));
    act(() => result.current.placeAnnounce({ x: 10, y: 10 }));
    act(() => result.current.reset());
    expect(result.current.announce).toBeNull();
  });
});
