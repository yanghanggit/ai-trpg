import { fireEvent, screen, within } from "@testing-library/react";
import { expect, it } from "vitest";
import { setDebugDetails } from "../../features/viewer/useDebugDetails";
import { chooseFromMenu, openMap, openRecord, renderGame } from "../../test/stagePage";

describe("StagePage：记录与空态", () => {
  it("「记录」浮窗由注入的容器渲染事件流", () => {
    renderGame();

    openRecord();

    const sheet = screen.getByRole("dialog", { name: "记录" });
    // 记录是右侧板，不是居中浮窗。
    expect(sheet).toHaveClass("sheet--drawer");
    expect(within(sheet).getByText(/今晚别往窖里去/)).toBeInTheDocument();
    expect(within(sheet).getByText("已载入 17 / 17 条")).toBeInTheDocument();
    // 换装的两行也在流里：穿脱一条、外观一条——客户端读的就是这几行。
    expect(within(sheet).getByText(/穿上了旧骨哨（饰品）/)).toBeInTheDocument();
    expect(within(sheet).getByText(/的可见外观变了/)).toBeInTheDocument();
  });

  it("记录的每一条都带调试入口：点开是这条消息的原始数据", () => {
    setDebugDetails(true);
    renderGame();
    openRecord();

    const sheet = screen.getByRole("dialog", { name: "记录" });
    expect(within(sheet).getAllByRole("button", { name: /条的数据源/ })).toHaveLength(17);

    fireEvent.click(within(sheet).getByRole("button", { name: "第 2 条的数据源" }));

    const json = screen.getByRole("dialog", { name: "第 2 条的数据源" });
    // 原样打出来的那一条：序、类别、内容与 payload 都在。
    expect(json).toHaveTextContent('"sequence": 2');
    expect(json).toHaveTextContent('"kind": "environment_change"');
    expect(json).toHaveTextContent('"payload"');
  });

  it("调试明细默认关，打开之后记录才挂那颗键", () => {
    renderGame();
    chooseFromMenu("系统设置");

    const settings = screen.getByRole("dialog", { name: "系统设置" });
    const toggle = within(settings).getByRole("checkbox", { name: /事件的调试明细/ });
    expect(toggle).not.toBeChecked();
    fireEvent.click(toggle);
    expect(toggle).toBeChecked();
    fireEvent.click(within(settings).getByRole("button", { name: "关闭" }));

    openRecord();
    const sheet = screen.getByRole("dialog", { name: "记录" });
    expect(within(sheet).getAllByRole("button", { name: /条的数据源/ })).toHaveLength(17);
    // 正文照旧：开关管的是明细入口，不是记录。
    expect(within(sheet).getByText(/今晚别往窖里去/)).toBeInTheDocument();
  });

  it("空态：刚开局没有历史，也没有别处去过", () => {
    renderGame("fresh");

    openRecord();
    expect(screen.getByText("还没有任何事件。")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "关闭" }));

    chooseFromMenu("称呼");
    expect(screen.getByText("还没有任何称呼。")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "关闭" }));

    // 世界地图上只有此刻这一座舞台加它看得见的那扇门：没有走过的别处。
    const map = openMap();
    expect(within(map).getByRole("button", { name: /此刻\s*墓园/ })).toBeInTheDocument();
    expect(map.querySelectorAll(".map-marker--visited")).toHaveLength(0);
  });
});
