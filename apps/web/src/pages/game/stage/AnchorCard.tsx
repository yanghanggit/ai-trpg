import { useDraggable, useDroppable } from "@dnd-kit/core";
import { type CSSProperties, type PointerEvent as ReactPointerEvent, useState } from "react";
import type { GameView } from "../../../features/games/useGameView";
import type { DraftPickup } from "../../../features/turns/turnDraft";
import type { ActionCard } from "../deck/card";
import { useTapOrDrag } from "../deck/useTapOrDrag";

type Anchor = GameView["stage"]["anchors"][number];
type AnchorItem = Anchor["items"][number];

/** 叠放态：草稿里正拾起的那一件，以及盖在它上面的 pickup 牌。 */
export type PickupPlan = {
  /** 计划里的那一项：锚点名字与道具序号由服务端寻址。 */
  planned: DraftPickup | null;
  /** 盖牌长什么样：pickup 那张动作牌（清单重读之后可能一时读不到）。 */
  card: ActionCard | null;
  /** 点盖牌：开这个动作的详情（撤回在里面）。 */
  onOpen: () => void;
};

/**
 * 屋里的锚点：一张交互点卡；有道具时卡右缘挂一只把儿，点开卡右侧的屉。
 *
 * 点卡开锚点详情；每张道具卡各自开那件的详情。空锚点只有卡。
 * 屉默认摊开——道具就摆在卡右侧看得见的地方，点把儿才收回；
 * 摆位由 `layoutStage` 按屉的宽度留好了，开合只换屉本身，不挪谁。
 * 草稿里写着这一处时必定展开——那件盖牌得看得见。
 * 位置由 `layoutStage` 给的是卡中心。
 *
 * 屉里的每一件同时是 pickup 牌的落点：落上去就在草稿里写一条，并把 pickup 牌盖在那件上。
 */
export default function AnchorCard({
  anchor,
  style,
  dragging,
  pickup,
  onPointerDown,
  onOpenAnchor,
  onOpenItem,
}: {
  anchor: Anchor;
  style: CSSProperties;
  /** 正在拖这张卡：屉跟着走，卡面留一个拿起来的投影。 */
  dragging: boolean;
  pickup: PickupPlan;
  onPointerDown: (event: ReactPointerEvent<HTMLButtonElement>) => void;
  onOpenAnchor: (anchor: Anchor) => void;
  onOpenItem: (anchor: Anchor, item: AnchorItem) => void;
}) {
  const items = anchor.items;
  // 默认摊开：有道具就先让人看见，收起是玩家自己按的。
  const [open, setOpen] = useState(true);
  const plannedHere = pickup.planned?.anchor === anchor.name;
  const shown = items.length > 0 && (open || plannedHere);

  return (
    <div className="anchor-group" style={style}>
      <button
        type="button"
        className={dragging ? "card anchor-card anchor-card--dragging" : "card anchor-card"}
        aria-label={
          items.length === 0
            ? `交互点 ${anchor.name} · 空着`
            : `交互点 ${anchor.name} · 上面 ${items.length} 件`
        }
        onPointerDown={onPointerDown}
        onClick={() => onOpenAnchor(anchor)}
      >
        <span className="card__kind">交互点</span>
        <span className="card__title">{anchor.name}</span>
        {items.length === 0 ? <span className="anchor-card__empty">空着</span> : null}
      </button>

      {items.length === 0 ? null : (
        <button
          type="button"
          className={shown ? "anchor-pull anchor-pull--open" : "anchor-pull"}
          aria-label={`${anchor.name} · 道具 ${items.length} 件`}
          aria-expanded={shown}
          onClick={() => setOpen((next) => !next)}
        >
          <span className="anchor-pull__arrow" aria-hidden="true">
            ›
          </span>
          <span className="anchor-pull__count">{items.length}</span>
        </button>
      )}

      {shown ? (
        <div className={plannedHere ? "anchor-tray anchor-tray--planned" : "anchor-tray"}>
          {items.map((item) => (
            <TrayItem
              key={item.itemSeq}
              anchor={anchor}
              item={item}
              pickup={pickup}
              onOpenItem={onOpenItem}
            />
          ))}
        </div>
      ) : null}
    </div>
  );
}

/**
 * 盖在道具上的那一张拾取牌。
 *
 * 它既是「这一回合拾起这件」的读数，也是这张计划的把手：拖下来就撤回，
 * 拖到别的道具上就改拾那一件（落点由屉里那几件自己声明）。
 */
function CoverCard({
  anchor,
  item,
  card,
  onOpen,
}: {
  anchor: Anchor;
  item: AnchorItem;
  card: ActionCard | null;
  onOpen: () => void;
}) {
  const { attributes, listeners, setNodeRef, isDragging } = useDraggable({
    id: "cover:pickup",
    data: {
      cover: { anchor: anchor.name, itemSeq: item.itemSeq, itemName: item.name },
      face: card ?? undefined,
    },
  });
  const tap = useTapOrDrag();
  const classes = ["card", "anchor-tray__cover", isDragging ? "anchor-tray__cover--dragging" : ""]
    .filter(Boolean)
    .join(" ");

  return (
    <button
      ref={setNodeRef}
      type="button"
      className={classes}
      data-cover-card=""
      aria-label={`动作 ${card?.action.name ?? "拾取"} · 盖着${item.name}`}
      onClick={() => {
        if (tap.tapped()) {
          onOpen();
        }
      }}
      {...attributes}
      {...listeners}
      onPointerDown={(event) => tap.press(event, listeners)}
      onPointerMove={tap.move}
    >
      <span className="card__kind">动作</span>
      <span className="card__title">{card?.action.name ?? "拾取"}</span>
    </button>
  );
}

/**
 * 屉里的一件：既是落点，也可能被盖着。
 *
 * 盖着时底牌什么都不动：两行标签留在原处，盖牌错开在右下，露出来的正是它。
 * 点盖牌开动作详情（拖开就是撤回），点底牌开这件道具。
 */
function TrayItem({
  anchor,
  item,
  pickup,
  onOpenItem,
}: {
  anchor: Anchor;
  item: AnchorItem;
  pickup: PickupPlan;
  onOpenItem: (anchor: Anchor, item: AnchorItem) => void;
}) {
  const { setNodeRef, isOver } = useDroppable({
    id: `anchor-item:${anchor.key}:${item.itemSeq}`,
    data: {
      pickup: { anchor: anchor.name, itemSeq: item.itemSeq, itemName: item.name },
    },
  });
  const covered =
    pickup.planned !== null &&
    pickup.planned.anchor === anchor.name &&
    pickup.planned.itemSeq === item.itemSeq;
  // 盖着的那一格只是标记：托盘的内距本来就是按盖牌留的，这里不再撑大。
  const slotClasses = ["anchor-tray__slot", covered ? "anchor-tray__slot--covered" : ""]
    .filter(Boolean)
    .join(" ");
  const classes = ["card", "anchor-tray__item", isOver ? "anchor-tray__item--over" : ""]
    .filter(Boolean)
    .join(" ");

  return (
    <div className={slotClasses} ref={setNodeRef}>
      <button
        type="button"
        className={classes}
        aria-label={`${item.kindLabel} ${item.name} · 放在${anchor.name}上`}
        onClick={() => onOpenItem(anchor, item)}
      >
        <span className="card__kind">{item.kindLabel}</span>
        <span className="card__title">{item.name}</span>
      </button>

      {covered ? (
        <CoverCard anchor={anchor} item={item} card={pickup.card} onOpen={pickup.onOpen} />
      ) : null}
    </div>
  );
}
