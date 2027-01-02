import { fireEvent, render, screen, within } from "@testing-library/react";
import { expect, it } from "vitest";
import { requireActions } from "../../mock/fixtures/actions";
import { innFixtures } from "../../mock/fixtures/brokenBridgeInn";
import { gameViewFixtures } from "../../test/gameViews";
import {
  chooseFromMenu,
  equipmentFor,
  handCard,
  openMap,
  renderGame,
  roundOnMe,
} from "../../test/stagePage";
import StagePage from "./StagePage";

describe("StagePage：浮窗与详情", () => {
  it("点画布上的舞台看环境全文，出口在「世界」那张地图里", () => {
    renderGame();

    fireEvent.click(screen.getByRole("button", { name: /舞台\s*鸦葬岗/ }));
    const stageSheet = screen.getByRole("dialog", { name: "舞台详情" });
    // 与角色、区域同一块面板：同尺寸、同层，不是原生 dialog。
    expect(stageSheet.tagName).toBe("SECTION");
    expect(stageSheet).toHaveClass("actor-detail");
    expect(stageSheet.closest("dialog")).toBeNull();
    // 画布只放摘要；全文在浮窗里。出口不在这里重复，画布切到「世界」就看得见。
    expect(stageSheet).toHaveTextContent("鸦葬岗");
    expect(stageSheet).toHaveTextContent("坡地上插满木杆");
    expect(stageSheet.querySelectorAll(".slot")).toHaveLength(0);
    expect(stageSheet).not.toHaveTextContent("通着");
    // 侧板不是模态：底部手牌没被遮罩吃掉，照样点得开（同层详情）。
    expect(document.querySelectorAll("[data-hand-card]").length).toBeGreaterThan(0);
    fireEvent.click(within(stageSheet).getByRole("button", { name: "关闭" }));

    // 地图上的出口节点只回答「认得出、通不通」，不假装能走过去。
    const map = openMap();
    fireEvent.click(within(map).getByRole("button", { name: /通路\s*守夜塔/ }));
    const exitSheet = screen.getByRole("dialog", { name: "守夜塔" });
    expect(exitSheet).toHaveTextContent("通着");
    expect(exitSheet).toHaveTextContent("守夜塔");
    fireEvent.click(within(exitSheet).getByRole("button", { name: "关闭" }));
  });

  it("角色详情只留角色明细；局信息在菜单的「基本世界信息」里", () => {
    renderGame();

    fireEvent.click(screen.getByRole("button", { name: /主角\s*拾骨人伊莱/ }));

    const sheet = screen.getByRole("dialog", { name: "角色" });
    // 形态与外观留在角色详情里；目标序号不单占一行，挂在小字后面。
    expect(within(sheet).getByText("角色#1")).toBeInTheDocument();
    expect(within(sheet).getByText("形态").closest("div")).toHaveTextContent(
      "人类:瘦高，指节粗大，指甲缝里嵌着骨粉",
    );
    expect(within(sheet).queryByText("目标序号")).not.toBeInTheDocument();
    // 状态效果改由手牌呈现，主角详情不再重复这一行。
    expect(within(sheet).queryByText("状态效果")).not.toBeInTheDocument();
    expect(within(sheet).queryByText("鸦葬岗的夜")).not.toBeInTheDocument();
    expect(within(sheet).queryByText("crow-run-1")).not.toBeInTheDocument();
    fireEvent.click(within(sheet).getByRole("button", { name: "关闭" }));

    chooseFromMenu("基本世界信息");
    const world = screen.getByRole("dialog", { name: "基本世界信息" });
    expect(within(world).getByText("鸦葬岗的夜")).toBeInTheDocument();
    expect(within(world).getByText("crow-run-1")).toBeInTheDocument();
    expect(within(world).getByText("active")).toBeInTheDocument();
    expect(within(world).getByText(/^v\d+/)).toBeInTheDocument();
  });

  it("点详情页旁边的画布：详情先关掉，画布上的点击照常生效", () => {
    renderGame();

    fireEvent.click(screen.getByRole("button", { name: /主角\s*拾骨人伊莱/ }));
    expect(screen.getByRole("dialog", { name: "角色" })).toBeInTheDocument();

    // 点在面板外：pointerdown 先收详情，随后的 click 才落到画布的舞台上。
    const scene = screen.getByRole("button", { name: /舞台\s*鸦葬岗/ });
    fireEvent.pointerDown(scene);
    fireEvent.click(scene);

    expect(screen.queryByRole("dialog", { name: "角色" })).not.toBeInTheDocument();
    expect(screen.getByRole("dialog", { name: "舞台详情" })).toBeInTheDocument();
  });

  it("点道具详情旁边的画布：道具详情先关掉", () => {
    renderGame();

    fireEvent.click(handCard(/旧骨哨/));
    expect(screen.getByRole("dialog", { name: "旧骨哨" })).toBeInTheDocument();

    const scene = screen.getByRole("button", { name: /舞台\s*鸦葬岗/ });
    fireEvent.pointerDown(scene);
    fireEvent.click(scene);

    expect(screen.queryByRole("dialog", { name: "旧骨哨" })).not.toBeInTheDocument();
    expect(screen.getByRole("dialog", { name: "舞台详情" })).toBeInTheDocument();
  });

  it("角色详情是同层大面板：手牌不被压住，照样点得开", () => {
    render(
      <StagePage
        view={innFixtures.active}
        renderActions={() => null}
        renderHistory={() => null}
        round={roundOnMe()}
        equipment={equipmentFor()}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: /主角\s*无名旅人/ }));
    expect(screen.getByRole("dialog", { name: "角色" })).toBeInTheDocument();

    // 侧板不是模态：底部手牌没被遮罩吃掉，未装备的那件仍然点得开。
    fireEvent.click(screen.getByRole("button", { name: /羊毛斗篷/ }));
    expect(screen.getByRole("dialog", { name: "羊毛斗篷" })).toBeInTheDocument();
  });

  it("手牌详情锁定上移：点第二张，第一张复位，详情换过去", () => {
    renderGame();

    // 角色详情从画布上自己那张卡打开：它不是模态，手牌照样点得开。
    fireEvent.click(screen.getByRole("button", { name: /主角\s*拾骨人伊莱/ }));
    expect(screen.getByRole("dialog", { name: "角色" })).toBeInTheDocument();

    // 点手牌上的另一张，详情换成它，角色详情退掉。
    const whistle = handCard(/旧骨哨/);
    fireEvent.click(whistle);
    expect(screen.queryByRole("dialog", { name: "角色" })).not.toBeInTheDocument();
    expect(screen.getByRole("dialog", { name: "旧骨哨" })).toBeInTheDocument();
    expect(whistle).toHaveClass("hand-card--active");

    // 再点第三张：上一张复位，这一张锁定；详情仍然只有一层。
    const candle = screen.getByRole("button", { name: /半截蜡烛/ });
    fireEvent.click(candle);
    expect(screen.getByRole("dialog", { name: "半截蜡烛" })).toBeInTheDocument();
    expect(whistle).not.toHaveClass("hand-card--active");
    expect(candle).toHaveClass("hand-card--active");

    // ESC 关掉手牌详情，锁定的上移也跟着复位。
    fireEvent.keyDown(window, { key: "Escape" });
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(candle).not.toHaveClass("hand-card--active");
  });

  it("系统设置里五条开关都默认关", () => {
    renderGame();
    chooseFromMenu("系统设置");

    const settings = screen.getByRole("dialog", { name: "系统设置" });
    expect(within(settings).getByRole("checkbox", { name: /事件的调试明细/ })).not.toBeChecked();
    expect(within(settings).getByRole("checkbox", { name: /显示 NPC 真名/ })).not.toBeChecked();
    expect(
      within(settings).getByRole("checkbox", { name: /显示没去过的舞台真名/ }),
    ).not.toBeChecked();
    expect(
      within(settings).getByRole("checkbox", { name: /在世界地图显示回合顺位/ }),
    ).not.toBeChecked();
    expect(
      within(settings).getByRole("checkbox", { name: /NPC 角色详情显示完整信息/ }),
    ).not.toBeChecked();
  });

  it("完整信息打开：NPC 那一层按主角的粒度画读数，身上的件能点开明细", () => {
    renderGame("active", { npcFullInfo: true });

    fireEvent.click(screen.getByRole("button", { name: /NPC\s*收尸人卡尔/ }));
    const sheet = screen.getByRole("dialog", { name: "角色" });

    // 与主角同一栏：三个槽、源属性与结算期读数。
    expect(sheet.querySelectorAll("[data-worn-slot]")).toHaveLength(3);
    expect(within(sheet).getByText("生命 20 / 20")).toBeInTheDocument();
    expect(within(sheet).getByText("力量 8")).toBeInTheDocument();
    expect(within(sheet).getAllByText(/格挡/).length).toBeGreaterThan(0);
    // 完整信息与主角同粒度：两条状态效果都画，不按参不参与外观筛。
    expect(within(sheet).getByText("石灰粉")).toBeInTheDocument();
    expect(within(sheet).getByText("还剩 2 回合")).toBeInTheDocument();
    expect(within(sheet).getByText("敏捷 -1")).toBeInTheDocument();
    expect(within(sheet).getByText("袖口一抖就落下一层白灰", { exact: false })).toBeInTheDocument();
    expect(
      within(sheet).getByText("可见外观：围裙上落了一层白灰，袖口一动就往下掉。"),
    ).toBeInTheDocument();
    expect(within(sheet).getByText("暗伤")).toBeInTheDocument();
    expect(within(sheet).getByText("永久")).toBeInTheDocument();
    expect(within(sheet).getByText("肋下的旧伤在发热，只有他自己按得到。")).toBeInTheDocument();
    // 别人的东西只读：这一栏没有换装，也没有拖拽。
    expect(within(sheet).queryByText("卸下")).not.toBeInTheDocument();
    expect(within(sheet).queryByText("拖回手牌")).not.toBeInTheDocument();

    // 点开身上那件：明细压在角色详情之上，仍然只读。
    fireEvent.click(within(sheet).getByRole("button", { name: /石灰围裙/ }));
    const item = screen.getByRole("dialog", { name: "石灰围裙" });
    expect(item).toHaveTextContent("浸过石灰的粗布围裙");
    expect(item).toHaveTextContent("护甲 · 穿着");
    expect(within(item).queryByRole("button", { name: "卸下" })).not.toBeInTheDocument();

    // 关掉明细退回来还是角色详情。
    fireEvent.keyDown(window, { key: "Escape" });
    expect(screen.getByRole("dialog", { name: "角色" })).toBeInTheDocument();
    expect(screen.queryByRole("dialog", { name: "石灰围裙" })).not.toBeInTheDocument();
  });

  it("完整信息打开：倒下的 NPC 仍写生命状态，不把它和状态效果混在一起", () => {
    renderGame("sealed", { npcFullInfo: true });

    fireEvent.click(screen.getByRole("button", { name: /NPC\s*收尸人卡尔/ }));
    const sheet = screen.getByRole("dialog", { name: "角色" });

    expect(within(sheet).getByText("生命状态").closest("div")).toHaveTextContent("没有站起来");
    expect(within(sheet).getByText("状态效果").closest("div")).toHaveTextContent("无");
  });

  it("角色详情按 ESC 关闭", () => {
    renderGame();

    fireEvent.click(screen.getByRole("button", { name: /主角\s*拾骨人伊莱/ }));
    expect(screen.getByRole("dialog", { name: "角色" })).toBeInTheDocument();

    fireEvent.keyDown(window, { key: "Escape" });
    expect(screen.queryByRole("dialog", { name: "角色" })).not.toBeInTheDocument();
  });

  it("顶部让出来：菜单只占屏幕左缘一条窄键，入口收在滑出的侧板里", () => {
    renderGame();

    // 顶部不再有导航条，也不再常驻读数。
    expect(screen.queryByRole("navigation")).not.toBeInTheDocument();
    expect(screen.queryByText("生命")).not.toBeInTheDocument();

    // 左缘窄键：点开才是侧板；牌库与三行在右下那排键里。
    const panel = screen.getByRole("button", { name: "菜单" });
    expect(panel).toHaveTextContent("菜单");

    fireEvent.click(panel);
    const menu = screen.getByRole("dialog", { name: "菜单" });
    // 侧板只有入口：身份、生命与这一局的读数都不在这里。
    expect(menu).toHaveClass("sheet--drawer-left");
    expect(within(menu).queryByText("拾骨人伊莱")).not.toBeInTheDocument();
    expect(within(menu).queryByText(/生命/)).not.toBeInTheDocument();
    expect(within(menu).queryByText("力量")).not.toBeInTheDocument();
    expect(within(menu).queryByText("鸦葬岗的夜")).not.toBeInTheDocument();
    for (const label of ["当前可用动作", "称呼", "存档", "基本世界信息", "系统设置"]) {
      expect(
        within(menu).getByRole("button", { name: new RegExp(`^${label}`) }),
      ).toBeInTheDocument();
    }

    // 角色明细从手牌上的主角卡进；菜单关掉之后装备仍按三个槽一排小卡。
    fireEvent.click(within(menu).getByRole("button", { name: "关闭" }));
    fireEvent.click(screen.getByRole("button", { name: /主角\s*拾骨人伊莱/ }));
    const me = screen.getByRole("dialog", { name: "角色" });
    const weaponSlot = me.querySelector('[data-worn-slot="weapon"]');
    expect(weaponSlot).toHaveTextContent("武器");
    expect(weaponSlot).toHaveTextContent("拾骨钩");
    // 空槽也要占着：槽位名在卡上方，虚线空卡就在它下面。
    expect(me.querySelector('[data-worn-slot="armor"]')).toHaveTextContent("护甲");
    expect(me.querySelector('[data-worn-slot="armor"] .card--worn-empty')).not.toBeNull();
    expect(me.querySelector('[data-worn-slot="accessory"] .card--worn-empty')).not.toBeNull();
    // 属性读数照服务端给的画：源属性 + 结算期读数；生命写成「当前 / 上限」，不单列「最大生命」。
    const stats = within(me).getByText("属性").closest("div");
    expect(stats).toHaveTextContent("生命 9 / 12");
    expect(stats).not.toHaveTextContent("最大生命");
    expect(stats).toHaveTextContent("力量 4");
    expect(stats).toHaveTextContent("敏捷 3");
    expect(stats).toHaveTextContent("伤害 9");
    expect(stats).toHaveTextContent("格挡 0");
  });

  it("菜单的「存档」只打开外层注入的存档浮窗", () => {
    render(
      <StagePage
        view={gameViewFixtures.active}
        renderActions={() => null}
        renderHistory={() => null}
        renderSaves={({ onClose }) => (
          <button type="button" onClick={onClose}>
            存档测试
          </button>
        )}
      />,
    );

    chooseFromMenu("存档");
    expect(screen.getByRole("button", { name: "存档测试" })).toBeInTheDocument();
  });

  it("右下一排键：牌库入口打开牌库，三行直接切手牌", () => {
    renderGame();

    // 点行只切当前行，不打开牌库。
    fireEvent.click(screen.getByRole("button", { name: /第 II 行，0 张/ }));
    expect(screen.queryByRole("dialog", { name: "牌库" })).not.toBeInTheDocument();
    expect(screen.getByText("这一行还没有牌")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /第 II 行，0 张/ })).toHaveClass("seat-key--active");

    // 牌库入口是四个按钮里的第一个。
    fireEvent.click(screen.getByRole("button", { name: "打开牌库" }));

    const deck = screen.getByRole("dialog", { name: "牌库" });
    // 牌里只有道具：主角是画布上的一张卡，不跟着牌一起整理。
    expect(within(deck).queryByRole("button", { name: /主角/ })).not.toBeInTheDocument();
    expect(within(deck).getByRole("button", { name: /饰品 旧骨哨/ })).toBeInTheDocument();
    // 已装备的拾骨钩不进牌库，也不带「穿着」标记。
    expect(within(deck).queryByRole("button", { name: /武器 拾骨钩/ })).not.toBeInTheDocument();
    expect(within(deck).queryByText("穿着")).not.toBeInTheDocument();
    // 空行仍在：落点还在，只是不再写操作说明。
    expect(deck.querySelectorAll(".deck-row__cards")).toHaveLength(3);
    expect(deck.querySelectorAll(".deck-row__head")).toHaveLength(3);
  });

  it("牌里只有道具：主角不跟着牌一起整理，点开仍在画布上", () => {
    renderGame();

    fireEvent.click(screen.getByRole("button", { name: "打开牌库" }));
    const deck = screen.getByRole("dialog", { name: "牌库" });
    expect(within(deck).queryByRole("button", { name: /主角/ })).not.toBeInTheDocument();
    fireEvent.click(within(deck).getByRole("button", { name: "关闭" }));

    // 主角卡还在画布上：点开就是角色详情。
    fireEvent.click(screen.getByRole("button", { name: /主角\s*拾骨人伊莱/ }));
    expect(screen.getByRole("dialog", { name: "角色" })).toBeInTheDocument();
  });

  it("牌库里点道具：宽详情压在牌库上，未穿的不摆按钮", () => {
    renderGame();

    fireEvent.click(screen.getByRole("button", { name: "打开牌库" }));
    const deck = screen.getByRole("dialog", { name: "牌库" });
    fireEvent.click(within(deck).getByRole("button", { name: /饰品 旧骨哨/ }));

    // 牌库上层用宽详情；未穿的只读——穿上仍从手牌拖进立绘区。
    const item = screen.getByRole("dialog", { name: "旧骨哨" });
    expect(item).toBeInTheDocument();
    expect(document.querySelector(".item-detail--modal")).not.toBeNull();
    expect(within(item).queryByRole("button", { name: "穿上" })).not.toBeInTheDocument();
    expect(within(item).queryByRole("button", { name: "卸下" })).not.toBeInTheDocument();
    expect(screen.getByRole("dialog", { name: "牌库" })).toBeInTheDocument();

    fireEvent.click(within(item).getByRole("button", { name: "关闭" }));
    expect(screen.getByRole("dialog", { name: "牌库" })).toBeInTheDocument();
  });
});

describe("StagePage：动作做成手牌", () => {
  it("除四个已有表达的动作外，动作都是牌；点开是同层详情", () => {
    renderGame("active", { actions: requireActions("dark-fantasy:broken-bridge-inn", "active") });

    const say = handCard(/^动作 说话/);
    expect(say).toHaveAttribute("data-hand-card", "action:say:innate");
    // 牌面写类别、名字与来源；说明留给详情。
    expect(say).not.toHaveTextContent("对目标公开说话，舞台内所有角色都会听见");
    expect(say).toHaveTextContent("固有");
    // 四个已有别的表达的动作不做牌。
    for (const kind of ["move", "wait", "equip", "unequip"]) {
      expect(document.querySelector(`[data-hand-card^="action:${kind}:"]`)).toBeNull();
    }
    expect(handCard(/^动作 挥击/)).toHaveTextContent("武器 · 短刀");

    fireEvent.click(say);
    const detail = screen.getByRole("dialog", { name: "说话" });
    expect(detail).toHaveClass("action-detail");
    expect(detail.closest("dialog")).toBeNull();
    // 说明留在详情里，来源牌面与详情都写；立绘位留着。
    expect(detail).toHaveTextContent("对目标公开说话，舞台内所有角色都会听见");
    expect(detail).toHaveTextContent("类别");
    expect(detail).toHaveTextContent("动作");
    expect(detail).toHaveTextContent("固有");
    expect(detail.querySelector(".detail-art")).not.toBeNull();
    // 候选一律不摆。
    for (const label of ["可指向", "区域", "舞台道具"]) {
      expect(detail).not.toHaveTextContent(label);
    }
    expect(document.querySelectorAll("[data-hand-card]").length).toBeGreaterThan(0);

    fireEvent.click(handCard(/^动作 拾取/));
    expect(screen.queryByRole("dialog", { name: "说话" })).not.toBeInTheDocument();
    expect(screen.getByRole("dialog", { name: "拾取" })).toHaveTextContent("拾起舞台道具");
  });
});
