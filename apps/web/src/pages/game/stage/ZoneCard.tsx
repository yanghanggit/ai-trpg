import { useDraggable, useDroppable } from "@dnd-kit/core";
import { type CSSProperties, type PointerEvent as ReactPointerEvent, useState } from "react";
import type { GameView } from "../../../features/games/useGameView";
import type { DraftPickup } from "../../../features/turns/turnDraft";
import type { ActionCard } from "../deck/card";
import { useTapOrDrag } from "../deck/useTapOrDrag";

type Zone = GameView["stage"]["zones"][number];
type ZoneItem = Zone["items"][number];

/** 叠放态：草稿里正拾起的那一件，以及盖在它上面的 pickup 牌。 */
export type PickupPlan = {
  /** 计划里的那一项：区域名字与道具序号由服务端寻址。 */
  planned: DraftPickup | null;
  /** 盖牌长什么样：pickup 那张动作牌（清单重读之后可能一时读不到）。 */
  card: ActionCard | null;
  /** 点盖牌：开这个动作的详情（撤回在里面）。 */
  onOpen: () => void;
};

/**
 * 屋里的区域：一张区域卡；有道具时卡右缘挂一只把儿，点开卡右侧的屉。
 *
 * 点卡开区域详情；每张道具卡各自开那件的详情。空区域只有卡。
 * 屉默认摊开，点把儿才收回；摆位由 `layoutStage` 按屉的宽度预留。
 * 草稿里写着这一处时必定展开——那件盖牌得看得见。
 */
export default function ZoneCard({
  zone,
  style,
  dragging,
  pickup,
  onPointerDown,
  onOpenZone,
  onOpenItem,
}: {
  zone: Zone;
  style: CSSProperties;
  /** 正在拖这张卡：屉跟着走，卡面留一个拿起来的投影。 */
  dragging: boolean;
  pickup: PickupPlan;
  onPointerDown: (event: ReactPointerEvent<HTMLButtonElement>) => void;
  onOpenZone: (zone: Zone) => void;
  onOpenItem: (zone: Zone, item: ZoneItem) => void;
}) {
  const items = zone.items.filter((item) => item.kind !== "scenery");
  const scenery = zone.items.filter((item) => item.kind === "scenery");
  // 默认摊开：有道具就先让人看见，收起是玩家自己按的。
  const [open, setOpen] = useState(true);
  const plannedHere = pickup.planned?.zone === zone.name;
  const shown = items.length > 0 && (open || plannedHere);

  return (
    <div className="zone-group" style={style}>
      <button
        type="button"
        className={dragging ? "card zone-card zone-card--dragging" : "card zone-card"}
        aria-label={
          items.length > 0
            ? `区域 ${zone.name} · 上面 ${items.length} 件`
            : scenery.length === 0
              ? `区域 ${zone.name} · 空着`
              : `区域 ${zone.name} · 布景 ${scenery.map((item) => item.name).join("、")}`
        }
        onPointerDown={onPointerDown}
        onClick={() => onOpenZone(zone)}
      >
        <span className="card__kind">区域</span>
        <span className="card__title">{zone.name}</span>
        {items.length === 0 ? (
          <span className="zone-card__empty">{scenery.length === 0 ? "空着" : "布景"}</span>
        ) : null}
      </button>

      {items.length === 0 ? null : (
        <button
          type="button"
          className={shown ? "zone-pull zone-pull--open" : "zone-pull"}
          aria-label={`${zone.name} · 道具 ${items.length} 件`}
          aria-expanded={shown}
          onClick={() => setOpen((next) => !next)}
        >
          <span className="zone-pull__arrow" aria-hidden="true">
            ›
          </span>
          <span className="zone-pull__count">{items.length}</span>
        </button>
      )}

      {shown ? (
        <div className={plannedHere ? "zone-tray zone-tray--planned" : "zone-tray"}>
          {items.map((item) => (
            <TrayItem
              key={item.itemSeq}
              zone={zone}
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
  zone,
  item,
  card,
  onOpen,
}: {
  zone: Zone;
  item: ZoneItem;
  card: ActionCard | null;
  onOpen: () => void;
}) {
  const { attributes, listeners, setNodeRef, isDragging } = useDraggable({
    id: "cover:pickup",
    data: {
      cover: { zone: zone.name, itemSeq: item.itemSeq, itemName: item.name },
      face: card ?? undefined,
    },
  });
  const tap = useTapOrDrag();
  const classes = ["card", "zone-tray__cover", isDragging ? "zone-tray__cover--dragging" : ""]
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
  zone,
  item,
  pickup,
  onOpenItem,
}: {
  zone: Zone;
  item: ZoneItem;
  pickup: PickupPlan;
  onOpenItem: (zone: Zone, item: ZoneItem) => void;
}) {
  const { setNodeRef, isOver } = useDroppable({
    id: `zone-item:${zone.key}:${item.itemSeq}`,
    data: {
      pickup: { zone: zone.name, itemSeq: item.itemSeq, itemName: item.name },
    },
  });
  const covered =
    pickup.planned !== null &&
    pickup.planned.zone === zone.name &&
    pickup.planned.itemSeq === item.itemSeq;
  // 盖着的那一格只是标记：托盘的内距本来就是按盖牌留的，这里不再撑大。
  const slotClasses = ["zone-tray__slot", covered ? "zone-tray__slot--covered" : ""]
    .filter(Boolean)
    .join(" ");
  const classes = ["card", "zone-tray__item", isOver ? "zone-tray__item--over" : ""]
    .filter(Boolean)
    .join(" ");

  return (
    <div className={slotClasses} ref={setNodeRef}>
      <button
        type="button"
        className={classes}
        aria-label={`${item.kindLabel} ${item.name} · 放在${zone.name}上`}
        onClick={() => onOpenItem(zone, item)}
      >
        <span className="card__kind">{item.kindLabel}</span>
        <span className="card__title">{item.name}</span>
      </button>

      {covered ? (
        <CoverCard zone={zone} item={item} card={pickup.card} onOpen={pickup.onOpen} />
      ) : null}
    </div>
  );
}
