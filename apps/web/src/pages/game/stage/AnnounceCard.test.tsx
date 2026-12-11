import { DndContext } from "@dnd-kit/core";
import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import AnnounceCard from "./AnnounceCard";

describe("AnnounceCard", () => {
  function renderCard({
    message = "",
    onOpen = vi.fn(),
  }: {
    message?: string;
    onOpen?: () => void;
  } = {}) {
    render(
      <DndContext>
        <AnnounceCard
          style={{ left: 0, top: 0, zIndex: 0 }}
          message={message}
          face={null}
          onOpen={onOpen}
        />
      </DndContext>,
    );
    return onOpen;
  }

  it("放下了还没写：卡面写「还没写」，名字也这么说", () => {
    renderCard();
    const card = screen.getByRole("button", { name: "宣告 · 还没写" });
    expect(card).toHaveTextContent("还没写");
    expect(card).toHaveClass("announce-card");
  });

  it("写好的那一句就是卡面：点一下开写它的那一层", () => {
    const onOpen = renderCard({ message: "今夜谁都别上楼" });
    const card = screen.getByRole("button", { name: "宣告 · 今夜谁都别上楼" });

    fireEvent.click(card);
    expect(onOpen).toHaveBeenCalled();
  });
});
