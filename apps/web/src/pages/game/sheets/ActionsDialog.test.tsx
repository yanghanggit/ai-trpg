import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import type { ViewerAction } from "../../../features/games/useAvailableActions";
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
    source: { kind: "slot", slot: "weapon", slotLabel: "武器", item: "拾骨钩" },
    maxTargets: 1,
    targets: ["收尸人卡尔"],
  },
  {
    kind: "cleave",
    summary: "用装备的武器同时攻击同舞台的多个目标",
    source: { kind: "slot", slot: "weapon", slotLabel: "武器", item: "封尸锤" },
    maxTargets: 2,
    targets: ["拾骨人伊莱"],
  },
  {
    kind: "use",
    summary: "用自己的道具作用于角色或舞台",
    source: { kind: "held", item: "旧骨哨" },
    maxTargets: 1,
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
  it("一行一个动作：说明、标识、来源，仅此三样", () => {
    renderDialog();

    expect(screen.getByText("对目标公开说话")).toBeInTheDocument();
    // 技术标识留在旁边：排查时对得上服务端的 kind。
    expect(screen.getByText("say")).toBeInTheDocument();
    // 来源分三种，各写各的。
    expect(screen.getByText("武器 · 拾骨钩")).toBeInTheDocument();
    expect(screen.getByText("随身 · 旧骨哨")).toBeInTheDocument();
    expect(screen.getAllByText("固有")).toHaveLength(1);

    // 清单只回答「此刻能做什么」：目标、候选、上限这些动态解释不摆在这里。
    expect(screen.queryByText(/目标：/)).not.toBeInTheDocument();
    expect(screen.queryByText(/最多 \d+ 个目标/)).not.toBeInTheDocument();
  });

  it("纯读数：没有输入、没有提交，只有关闭", () => {
    renderDialog();

    expect(screen.queryByRole("textbox")).not.toBeInTheDocument();
    expect(screen.queryByRole("combobox")).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /提交|确定|发送/ })).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "关闭" })).toBeInTheDocument();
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
