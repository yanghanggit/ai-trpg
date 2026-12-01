import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import type { ViewerAction } from "../../features/games/useAvailableActions";
import ActionsDialog from "./ActionsDialog";

const actions: ViewerAction[] = [
  {
    kind: "say",
    summary: "对目标公开说话",
    source: { kind: "innate" },
    maxTargets: 1,
    targets: ["掌柜的", "盐贩子"],
  },
  {
    kind: "strike",
    summary: "用装备的武器攻击同舞台目标",
    source: { kind: "slot", slot: "weapon", item: "拾骨钩" },
    maxTargets: 1,
    targets: ["收尸人卡尔"],
  },
  {
    kind: "cleave",
    summary: "用装备的武器同时攻击同舞台的多个目标",
    source: { kind: "slot", slot: "weapon", item: "封尸锤" },
    maxTargets: 2,
    targets: ["拾骨人伊莱"],
  },
  {
    kind: "use",
    summary: "用自己的道具作用于角色或舞台",
    source: { kind: "held", item: "旧骨哨" },
    maxTargets: 1,
    items: ["旧骨哨"],
    targets: ["薇拉"],
  },
];

function renderDialog(overrides: Partial<Parameters<typeof ActionsDialog>[0]> = {}) {
  render(
    <ActionsDialog
      actions={actions}
      loading={false}
      error={null}
      onClose={() => undefined}
      {...overrides}
    />,
  );
}

describe("可用动作清单", () => {
  it("一行一个动作：说明、标识、来源、候选都在", () => {
    renderDialog();

    expect(screen.getByText("对目标公开说话")).toBeInTheDocument();
    // 技术标识留在旁边：排查时对得上服务端的 kind。
    expect(screen.getByText("say")).toBeInTheDocument();
    // 来源分三种，各写各的。
    expect(screen.getAllByText("固有").length).toBe(1);
    expect(screen.getByText("装备 · 拾骨钩")).toBeInTheDocument();
    expect(screen.getByText("随身 · 旧骨哨")).toBeInTheDocument();
    // 候选按动作给：目标、道具都只出现在该出现的行上。
    expect(screen.getByText("目标：掌柜的 / 盐贩子")).toBeInTheDocument();
    expect(screen.getByText(/目标：薇拉\s+道具：旧骨哨/)).toBeInTheDocument();
  });

  it("目标上限大于一时才写出来", () => {
    renderDialog();

    // 横扫（cleave）来自封尸锤，锤子声明了最多 2 个目标。
    expect(screen.getByText("最多 2 个目标")).toBeInTheDocument();
    expect(screen.getAllByText(/最多 \d+ 个目标/)).toHaveLength(1);
  });

  it("空态、读中、报错各说一句话", () => {
    renderDialog({ actions: [] });
    expect(screen.getByText("此刻没有可用动作。")).toBeInTheDocument();
  });

  it("读取中不摆空态", () => {
    renderDialog({ actions: undefined, loading: true });
    expect(screen.getByText("读取中…")).toBeInTheDocument();
    expect(screen.queryByText("此刻没有可用动作。")).not.toBeInTheDocument();
  });

  it("报错原样给出，且不妨碍看已有清单", () => {
    renderDialog({ error: "读取失败" });
    expect(screen.getByRole("alert")).toHaveTextContent("读取失败");
    expect(screen.getByText("对目标公开说话")).toBeInTheDocument();
  });
});
