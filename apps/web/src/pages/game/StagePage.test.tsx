/** 版面与播放键：画布、卡面、键上写谁、菜单与边缘键。 */

import { fireEvent, render, screen, within } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { EMPTY_DRAFT } from "../../features/turns/turnDraft";
import { innFixtures } from "../../mock/fixtures/brokenBridgeInn";
import { gameOrders } from "../../mock/fixtures/game";
import { gameViewFixtures } from "../../test/gameViews";
import {
  handCard,
  openMap,
  orderAt,
  orderOnMeInView,
  orderWithLanes,
  renderGame,
} from "../../test/stagePage";
import { draftWith } from "../../test/turnDrafts";
import StagePage from "./StagePage";

describe("StagePage", () => {
  it("主页是一张已知地图：当前舞台 + 出口 + 在场手牌", () => {
    renderGame();

    const canvas = screen.getByRole("region", { name: "当前舞台" });
    // 舞台在画布上只是一颗珠子：名字而已，环境全文折进点开的舞台浮窗。
    expect(within(canvas).getByRole("button", { name: /舞台\s*鸦葬岗/ })).toHaveTextContent(
      "鸦葬岗",
    );
    expect(canvas).not.toHaveTextContent("坡地上插满木杆");
    // 锚点也在画布上：种类、名字与「上面有几件」，明细在浮窗里。
    expect(within(canvas).getByRole("button", { name: /交互点\s*最高的木杆/ })).toBeInTheDocument();
    expect(within(canvas).getByRole("button", { name: /交互点\s*新挖的坑/ })).toBeInTheDocument();

    // 在场的人都画在画布上，卡面同一套读法：自己多一个「穿戴 n」。
    expect(canvas.querySelectorAll(".actor-card")).toHaveLength(2);
    expect(within(canvas).getByRole("button", { name: /主角\s*拾骨人伊莱/ })).toBeInTheDocument();
    expect(within(canvas).getByRole("button", { name: /NPC\s*#2 收尸人卡尔/ })).toBeInTheDocument();
    // 已知地图不在这张画布上：这张画的是这一间屋子，路在菜单里的「世界」。
    expect(canvas.querySelectorAll(".map-marker, .map-edge")).toHaveLength(0);

    // 手牌只有我的道具：主角不在牌里，已装备的拾骨钩也不在。
    expect(screen.queryByRole("button", { name: /拾骨钩/ })).not.toBeInTheDocument();
    expect(handCard(/旧骨哨/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /半截蜡烛/ })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /锈铁扣/ })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /塔门钥匙/ })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /角色\s*收尸人卡尔/ })).not.toBeInTheDocument();

    // 左下面板是三行计数：默认不分类，四件道具都在第一行。
    expect(screen.getByRole("button", { name: /第 I 行，4 张/ })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /第 II 行，0 张/ })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /第 III 行，0 张/ })).toBeInTheDocument();

    // 局的信息仍不铺在主页上。
    expect(screen.queryByText("鸦葬岗的夜")).not.toBeInTheDocument();
    expect(screen.queryByText("crow-run-1")).not.toBeInTheDocument();
  });

  it("播放键只剩右下角这一颗：一步没落地时禁着", () => {
    const onStep = vi.fn();
    const { rerender } = render(
      <StagePage
        view={gameViewFixtures.active}
        play={{ pending: false, onStep }}
        renderActions={() => null}
        renderHistory={() => null}
      />,
    );

    // 顶部让出来之后，播放只留右下角这一颗；没有顺位时一下直推。
    const key = screen.getByRole("button", { name: "顺位没跑起来" });
    fireEvent.click(key);
    expect(onStep).toHaveBeenCalledTimes(1);

    // 一步没落地时这颗键禁着：连点不该把同一回合推两遍。
    rerender(
      <StagePage
        view={gameViewFixtures.active}
        play={{ pending: true, onStep }}
        renderActions={() => null}
        renderHistory={() => null}
      />,
    );
    expect(screen.getByRole("button", { name: "顺位没跑起来" })).toBeDisabled();
  });

  it("地图只画已知的地方：没走过、也没有路的地方不出现", () => {
    // 只到过炉厅、一条路都不知道：地图上只该剩当前舞台。
    const onlyRoom = {
      ...innFixtures.active,
      stage: { ...innFixtures.active.stage, exits: [], sealedExits: [] },
      knownWorld: {
        places: innFixtures.active.knownWorld.places.slice(0, 1),
        passages: [],
      },
    };
    render(<StagePage view={onlyRoom} renderActions={() => null} renderHistory={() => null} />);

    const map = openMap();
    expect(within(map).queryByRole("button", { name: /通路/ })).not.toBeInTheDocument();
    expect(within(map).queryByRole("button", { name: /封着/ })).not.toBeInTheDocument();
    expect(within(map).getAllByRole("button")).toHaveLength(1);
    expect(within(map).getByRole("button", { name: /此刻\s*炉厅/ })).toBeInTheDocument();
  });

  it("卡面只写类别与名字；读数在角色详情里", () => {
    renderGame();

    // 手牌不摆引用与读数：卡面只留类别、名字（主角再多一个穿戴胶囊）。
    expect(screen.getByRole("button", { name: /主角\s*拾骨人伊莱/ })).not.toHaveTextContent("#1");
    expect(handCard(/旧骨哨/)).not.toHaveTextContent("#");
    expect(screen.getByRole("button", { name: /锈铁扣/ })).not.toHaveTextContent(/格挡|伤害/);
    // 已装备的拾骨钩不在手牌；点主角卡，角色详情把它摆成一排小卡，读数就在卡面上。
    expect(screen.queryByRole("button", { name: /拾骨钩/ })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /主角\s*拾骨人伊莱/ }));
    const detail = screen.getByRole("dialog", { name: "角色详情" });
    const weapon = detail.querySelector('[data-worn-slot="weapon"]');
    expect(weapon).toHaveTextContent("武器");
    expect(weapon).toHaveTextContent("拾骨钩");
    expect(weapon).toHaveTextContent("伤害 5");
    // 空槽留一张虚线空卡：槽位有几个是引擎说的，不随穿戴数量缩。
    expect(detail.querySelector('[data-worn-slot="armor"] .card--worn-empty')).not.toBeNull();
    expect(detail.querySelector('[data-worn-slot="accessory"] .card--worn-empty')).not.toBeNull();
    // 卡是入口：点开是道具明细，叠在角色详情上而不是把它顶掉。
    fireEvent.click(within(detail).getByRole("button", { name: /拾骨钩/ }));
    expect(screen.getByRole("dialog", { name: "拾骨钩" })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "关闭" }));
    expect(screen.getByRole("dialog", { name: "角色详情" })).toBeInTheDocument();
  });

  it("旁人的卡点开是角色面板：卡面同一套，内容只到投影为止", () => {
    renderGame();

    const card = screen.getByRole("button", { name: /NPC\s*#2 收尸人卡尔/ });
    // 卡面只写类别与名字——和主角卡同一种写法，只是没有「穿戴 n」。
    expect(card).toHaveClass("actor-card");
    expect(card).toHaveTextContent("NPC");
    expect(card).toHaveTextContent("收尸人卡尔");
    expect(card.querySelector(".card__wear")).toBeNull();

    fireEvent.click(card);
    const sheet = screen.getByRole("dialog", { name: "角色" });
    expect(sheet).toHaveTextContent("收尸人卡尔");
    // 引用、形态与外观都是投影给的；槽位、属性、换装都是主角自己的读数，这里没有。
    expect(sheet).toHaveTextContent("#2");
    expect(within(sheet).getByText("形态").closest("div")).toHaveTextContent(
      "人类:瘦小，左眼被一块黑蜡封住",
    );
    expect(within(sheet).getByText("外观").closest("div")).toHaveTextContent("浸过石灰的粗布围裙");
    expect(within(sheet).queryByText("武器")).not.toBeInTheDocument();
    expect(within(sheet).queryByText("卸下")).not.toBeInTheDocument();
    // 认得谁只改自己的账：这一层只给一个入口。
    expect(within(sheet).getByRole("button", { name: "改名" })).toBeInTheDocument();

    // 同层：手牌照样点得开，点它就换成道具详情。
    fireEvent.click(handCard(/旧骨哨/));
    expect(screen.queryByRole("dialog", { name: "角色" })).not.toBeInTheDocument();
    expect(screen.getByRole("dialog", { name: "旧骨哨" })).toBeInTheDocument();
  });

  it("改名：记下只进这一回合的计划，提交的是编号，这一层随即关掉", () => {
    const add = vi.fn();
    renderGame("active", { addIdentity: add, order: orderOnMeInView() });

    fireEvent.click(screen.getByRole("button", { name: /NPC\s*#2 收尸人卡尔/ }));
    fireEvent.click(
      within(screen.getByRole("dialog", { name: "角色" })).getByRole("button", { name: "改名" }),
    );

    const dialog = screen.getByRole("dialog", { name: "改名" });
    // 引用就是地址：记的是编号，不是卡面上的称呼。
    expect(dialog).toHaveTextContent("#2");
    fireEvent.change(within(dialog).getByRole("textbox"), { target: { value: "卡尔" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "记下" }));

    expect(add).toHaveBeenCalledWith("#2", "卡尔");
    // 不在这里提交：弹窗关掉，等「推动」那一下跟着回合走。
    expect(screen.queryByRole("dialog", { name: "改名" })).not.toBeInTheDocument();
  });

  it("不是我的回合：键只讲下一位，我攒下的称呼不搭在这句话上", () => {
    renderGame("active", {
      draft: draftWith({ identities: [{ target: "#2", name: "卡尔" }] }),
      order: orderAt(gameOrders["dark-fantasy:crow-grave"]?.graveyard, "a2"),
      play: { pending: false, onStep: vi.fn() },
    });

    expect(screen.getByRole("button", { name: "收尸人卡尔 行动" })).toBeInTheDocument();
    // 主语是别人，我的账不挂在这颗键上（清单里才说得清是谁的）。
    expect(screen.queryByText(/已攒下/)).not.toBeInTheDocument();
  });

  it("不是一个角色在推：几个车道各写一个人，名字按我的视角给", () => {
    renderGame("active", {
      order: orderWithLanes(gameOrders["dark-fantasy:crow-grave"]?.graveyard, [
        { actorId: "a2", laneId: "st1" },
        { actorId: "x9", laneId: "st2" },
        { actorId: "y8", laneId: "st3" },
      ]),
      play: { pending: false, onStep: vi.fn() },
    });

    // 本舞台这位我叫得出名字；另外两处的人不在眼前，重名合并成 ?? ×2。
    const key = screen.getByRole("button", { name: "收尸人卡尔 · ?? ×2 · 行动" });
    expect(key.getAttribute("title")).toBe("按下去走他们这几步");
  });

  it("我在名单里：键上只有我的这一回合，不带别人的车道", () => {
    renderGame("active", {
      order: orderWithLanes(gameOrders["dark-fantasy:crow-grave"]?.graveyard, [
        { actorId: "a1", laneId: "st1" },
        { actorId: "x9", laneId: "st2" },
      ]),
      draft: EMPTY_DRAFT,
      play: { pending: false, onStep: vi.fn() },
    });

    expect(screen.getByRole("button", { name: "拾骨人伊莱 · 等待" })).toBeInTheDocument();
    // 别的车道不挤进这颗键；完整名单在「即将行动」里看。
    expect(screen.queryByText("??")).not.toBeInTheDocument();
  });

  it("小键说清这一按推谁：键上装不下的名字都在这里", () => {
    renderGame("active", {
      order: orderWithLanes(gameOrders["dark-fantasy:crow-grave"]?.graveyard, [
        { actorId: "a2", laneId: "st1" },
        { actorId: "x9", laneId: "st2" },
      ]),
      play: { pending: false, onStep: vi.fn() },
    });

    fireEvent.click(screen.getByRole("button", { name: "即将行动" }));
    const dialog = screen.getByRole("dialog", { name: "即将行动" });
    expect(dialog).toHaveTextContent("2 人");
    expect(within(dialog).getByText("收尸人卡尔")).toBeInTheDocument();
    // 本舞台写舞台名，别处只写「别处」。
    expect(within(dialog).getByText("鸦葬岗")).toBeInTheDocument();
    expect(within(dialog).getByText("别处")).toBeInTheDocument();
    expect(within(dialog).getByText("??")).toBeInTheDocument();
  });

  it("轮到我时：键上只有我的计划，小键里仍看得到别人在等", () => {
    renderGame("active", {
      order: orderWithLanes(gameOrders["dark-fantasy:crow-grave"]?.graveyard, [
        { actorId: "a1", laneId: "st1" },
        { actorId: "x9", laneId: "st2" },
      ]),
      draft: EMPTY_DRAFT,
      play: { pending: false, onStep: vi.fn() },
    });

    expect(screen.getByRole("button", { name: "拾骨人伊莱 · 等待" })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "即将行动" }));
    const dialog = screen.getByRole("dialog", { name: "即将行动" });
    // 我那一行标「你」，另一条车道的人也在。
    expect(within(dialog).getByText("拾骨人伊莱")).toBeInTheDocument();
    expect(within(dialog).getByText("你")).toBeInTheDocument();
    expect(within(dialog).getByText("??")).toBeInTheDocument();
  });

  it("「主角」卡保留独立语义：视觉与道具卡同一套", () => {
    renderGame();

    // 三个槽各一枚图标：穿着的那枚亮着，空着的压暗；名字里也说得出穿了什么。
    const self = screen.getByRole("button", { name: /主角\s*拾骨人伊莱/ });
    expect(self).toHaveClass("card--player");
    expect(self).toHaveTextContent("主角");
    expect(self.getAttribute("aria-label")).toContain("穿戴 武器");
    expect(self.querySelectorAll(".card__wear-mark")).toHaveLength(3);
    expect(self.querySelectorAll(".card__wear-mark--on")).toHaveLength(1);
    expect(handCard(/旧骨哨/)).not.toHaveClass("card--player");
  });
});
