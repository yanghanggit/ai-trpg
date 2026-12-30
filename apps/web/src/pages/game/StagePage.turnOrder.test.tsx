import { fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import type { Round } from "../../features/round/useRound";
import { setTurnOrderProjectionOnMap } from "../../features/viewer/useTurnOrderProjectionOnMap";
import { gameRounds } from "../../mock/fixtures/game";
import { MockGame } from "../../mock/pages/game";
import { gameViewFixtures } from "../../test/gameViews";
import { chooseFromMenu, renderGame, roundWithLanes } from "../../test/stagePage";
import StagePage from "./StagePage";

const baseRound = (): Round => {
  const round = gameRounds["dark-fantasy:crow-grave"]?.graveyard;
  if (round === undefined || round === null) {
    throw new Error("fixture 里没有鸦葬岗的回合顺位");
  }
  return round;
};

/** 一条直线：我、同伴，再加一个不在本舞台的人。 */
function lineWithElsewhere(): Round {
  const round = baseRound();
  const last = round.slots[1];
  if (last === undefined) {
    throw new Error("fixture 里的槽位不够");
  }
  return {
    ...round,
    slots: [
      ...round.slots,
      { ...last, actorId: "x9", actorName: "守夜人", acted: false, empty: false },
    ],
  };
}

afterEach(() => {
  setTurnOrderProjectionOnMap(false);
});

const roster = [
  {
    id: "st1",
    name: "鸦葬岗",
    stageSeq: 2,
    actors: [
      { id: "a1", name: "拾骨人伊莱", signatureSeq: 1, concealed: false },
      { id: "a2", name: "收尸人卡尔", signatureSeq: 2, concealed: false },
    ],
  },
  {
    id: "st2",
    name: "守夜塔",
    stageSeq: 4,
    actors: [{ id: "x9", name: "守夜人", signatureSeq: 9, concealed: false }],
  },
];

describe("StagePage：回合顺位投影", () => {
  it("舞台的 line 用占位补齐；世界地图的 line 全显示", () => {
    renderGame("active", { round: lineWithElsewhere(), showTurnOrderProjectionOnMap: true });

    fireEvent.click(screen.getByRole("button", { name: "回合顺位" }));
    const stageDialog = screen.getByRole("dialog", { name: "本舞台回合顺位" });
    expect(within(stageDialog).getByText("拾骨人伊莱")).toBeInTheDocument();
    expect(within(stageDialog).getByText("收尸人卡尔")).toBeInTheDocument();
    expect(
      within(stageDialog).getByText("别处", { selector: ".turn-order-line__name" }),
    ).toBeInTheDocument();
    // 别处的人不露名字，也不写成 ??
    expect(within(stageDialog).queryByText(/守夜人/)).not.toBeInTheDocument();
    expect(within(stageDialog).queryByText("??")).not.toBeInTheDocument();
    fireEvent.click(within(stageDialog).getByRole("button", { name: "关闭" }));

    fireEvent.click(screen.getByRole("button", { name: "世界地图" }));
    fireEvent.click(screen.getByRole("button", { name: "回合顺位" }));
    const worldDialog = screen.getByRole("dialog", { name: "世界回合顺位" });
    expect(within(worldDialog).queryByText(/守夜人/)).not.toBeInTheDocument();
    expect(within(worldDialog).getByText("??")).toBeInTheDocument();
  });

  it("调试真名只在世界视图顶掉别处的 ??；舞台占位仍不露名", () => {
    renderGame("active", {
      round: lineWithElsewhere(),
      roster,
      revealNames: true,
      showTurnOrderProjectionOnMap: true,
    });

    fireEvent.click(screen.getByRole("button", { name: "回合顺位" }));
    const stageDialog = screen.getByRole("dialog", { name: "本舞台回合顺位" });
    expect(within(stageDialog).queryByText(/守夜人/)).not.toBeInTheDocument();
    fireEvent.click(within(stageDialog).getByRole("button", { name: "关闭" }));

    fireEvent.click(screen.getByRole("button", { name: "世界地图" }));
    fireEvent.click(screen.getByRole("button", { name: "回合顺位" }));
    const worldDialog = screen.getByRole("dialog", { name: "世界回合顺位" });
    expect(within(worldDialog).getByText("拾骨人伊莱")).toBeInTheDocument();
    expect(within(worldDialog).queryByText("拾骨人伊莱#1")).not.toBeInTheDocument();
    expect(within(worldDialog).getByText("守夜人")).toBeInTheDocument();
    expect(within(worldDialog).queryByText("守夜人#9")).not.toBeInTheDocument();
  });

  it("舞台真名开关打开后，世界回合顺位里没去过的车道写世界里的真名", () => {
    const round = roundWithLanes(baseRound(), [
      { actorId: "a1", laneId: "st1" },
      { actorId: "a2", laneId: "st1" },
      { actorId: "x9", laneId: "st3" },
    ]);
    renderGame("active", {
      round,
      roster: [...roster, { id: "st3", name: "封尸窖", stageSeq: 5, actors: [] }],
      revealStageNames: true,
      showTurnOrderProjectionOnMap: true,
    });

    fireEvent.click(screen.getByRole("button", { name: "世界地图" }));
    fireEvent.click(screen.getByRole("button", { name: "回合顺位" }));
    const dialog = screen.getByRole("dialog", { name: "世界回合顺位" });
    expect(within(dialog).getByRole("region", { name: "车道 封尸窖" })).toBeInTheDocument();
  });

  it("舞台的 lanes 只画本车道；世界地图的 lanes 是整棵树", () => {
    const round = roundWithLanes(baseRound(), [
      { actorId: "a1", laneId: "st1" },
      { actorId: "a2", laneId: "st1" },
      { actorId: "x9", laneId: "st2" },
    ]);
    renderGame("active", { round, showTurnOrderProjectionOnMap: true });

    fireEvent.click(screen.getByRole("button", { name: "回合顺位" }));
    const stageDialog = screen.getByRole("dialog", { name: "本舞台回合顺位" });
    expect(within(stageDialog).getByRole("region", { name: "车道 鸦葬岗" })).toBeInTheDocument();
    expect(within(stageDialog).queryByRole("region", { name: "车道 守夜塔" })).toBeNull();
    fireEvent.click(within(stageDialog).getByRole("button", { name: "关闭" }));

    fireEvent.click(screen.getByRole("button", { name: "世界地图" }));
    fireEvent.click(screen.getByRole("button", { name: "回合顺位" }));
    const worldDialog = screen.getByRole("dialog", { name: "世界回合顺位" });
    expect(within(worldDialog).getByRole("region", { name: "车道 鸦葬岗" })).toBeInTheDocument();
    expect(within(worldDialog).getByRole("region", { name: "车道 守夜塔" })).toBeInTheDocument();
    expect(within(worldDialog).getByText("??")).toBeInTheDocument();
  });

  it("舞台入口一直有；世界地图入口默认关，开关打开才出现", () => {
    const { rerender } = render(
      <StagePage
        view={gameViewFixtures.active}
        showTurnOrderProjectionOnMap={false}
        renderActions={() => null}
        renderHistory={() => null}
      />,
    );
    expect(screen.getByRole("button", { name: "回合顺位" })).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "世界地图" }));
    expect(screen.queryByRole("button", { name: "回合顺位" })).not.toBeInTheDocument();

    rerender(
      <StagePage
        view={gameViewFixtures.active}
        showTurnOrderProjectionOnMap
        renderActions={() => null}
        renderHistory={() => null}
      />,
    );
    expect(screen.getByRole("button", { name: "回合顺位" })).toBeInTheDocument();
  });

  it("系统设置打开后，世界地图才出现回合顺位入口", () => {
    render(<MockGame pack="dark-fantasy:broken-bridge-inn" state="lanes" />);
    expect(screen.getByRole("button", { name: "回合顺位" })).toBeInTheDocument();

    chooseFromMenu("系统设置");
    const settings = screen.getByRole("dialog", { name: "系统设置" });
    const toggle = within(settings).getByRole("checkbox", {
      name: /在世界地图显示回合顺位/,
    });
    expect(toggle).not.toBeChecked();
    fireEvent.click(toggle);
    fireEvent.click(within(settings).getByRole("button", { name: "关闭" }));

    fireEvent.click(screen.getByRole("button", { name: "世界地图" }));
    expect(screen.getByRole("button", { name: "回合顺位" })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "回合顺位" }));
    expect(screen.getByRole("dialog", { name: "世界回合顺位" })).toBeInTheDocument();
  });
});
