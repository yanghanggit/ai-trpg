import { useDraggable, useDroppable } from "@dnd-kit/core";
import { useState } from "react";
import type { StageContainerKind } from "../../../features/games/stageContainer";
import type { GameView } from "../../../features/games/useGameView";
import type { DraftPickup } from "../../../features/turns/turnDraft";
import type { ActionCard } from "../deck/card";
import { useTapOrDrag } from "../deck/useTapOrDrag";

export type StageItem = GameView["stage"]["zones"][number]["items"][number];

/** 承载道具的容器：区域或通路。 */
export type PickupContainer = { kind: StageContainerKind; key: string; name: string };

/** 叠放态：草稿里正拾起的那一件，以及盖在它上面的 pickup 牌。 */
export type PickupPlan = {
  /** 计划里的那一项：容器与道具序号只用于读数，提交只交道具序号。 */
  planned: DraftPickup | null;
  /** 盖牌长什么样：pickup 那张动作牌（清单重读之后可能一时读不到）。 */
  card: ActionCard | null;
  /** 点盖牌：开这个动作的详情（撤回在里面）。 */
  onOpen: () => void;
};

/**
 * 通路卡的道具屉：可开合，道具单行排开；草稿落在这一处时必定展开，保证盖牌可见。
 * 区域板上的道具卡位由 `PickupItemSlot` 复用。
 */
export function PickupTray({
  container,
  items,
  pickup,
  onOpenItem,
}: {
  container: PickupContainer;
  items: readonly StageItem[];
  pickup: PickupPlan;
  onOpenItem: (container: PickupContainer, item: StageItem) => void;
}) {
  const pickupItems = items.filter((item) => item.kind !== "scenery");
  const [open, setOpen] = useState(true);
  const plannedHere =
    pickup.planned !== null &&
    pickup.planned.containerKind === container.kind &&
    pickup.planned.containerName === container.name;
  const shown = pickupItems.length > 0 && (open || plannedHere);

  if (pickupItems.length === 0) {
    return null;
  }

  return (
    <>
      <button
        type="button"
        className={shown ? "zone-pull zone-pull--open" : "zone-pull"}
        aria-label={`${container.name} · 道具 ${pickupItems.length} 件`}
        aria-expanded={shown}
        onClick={() => setOpen((next) => !next)}
      >
        <span className="zone-pull__arrow" aria-hidden="true">
          ›
        </span>
        <span className="zone-pull__count">{pickupItems.length}</span>
      </button>

      {shown ? (
        <div className={plannedHere ? "zone-tray zone-tray--planned" : "zone-tray"}>
          {pickupItems.map((item) => (
            <PickupItemSlot
              key={item.itemSeq}
              container={container}
              item={item}
              pickup={pickup}
              onOpenItem={onOpenItem}
            />
          ))}
        </div>
      ) : null}
    </>
  );
}

/** 盖在道具上的拾取牌：既读书，也可拖到别的道具上改拾或拖开撤回。 */
function CoverCard({
  container,
  item,
  card,
  onOpen,
}: {
  container: PickupContainer;
  item: StageItem;
  card: ActionCard | null;
  onOpen: () => void;
}) {
  const { attributes, listeners, setNodeRef, isDragging } = useDraggable({
    id: "cover:pickup",
    data: {
      cover: {
        containerKind: container.kind,
        containerName: container.name,
        itemSeq: item.itemSeq,
        itemName: item.name,
      },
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

/** 一件舞台道具的卡位：pickup 牌的落点，也可能被盖牌叠住。区域板与通路屉共用。 */
export function PickupItemSlot({
  container,
  item,
  pickup,
  onOpenItem,
}: {
  container: PickupContainer;
  item: StageItem;
  pickup: PickupPlan;
  onOpenItem: (container: PickupContainer, item: StageItem) => void;
}) {
  const { setNodeRef, isOver } = useDroppable({
    id: `stage-item:${container.kind}:${container.key}:${item.itemSeq}`,
    data: {
      pickup: {
        containerKind: container.kind,
        containerName: container.name,
        itemSeq: item.itemSeq,
        itemName: item.name,
      },
    },
  });
  const covered =
    pickup.planned !== null &&
    pickup.planned.containerKind === container.kind &&
    pickup.planned.containerName === container.name &&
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
        aria-label={`${item.kindLabel} ${item.name} · 放在${container.name}上`}
        onClick={() => onOpenItem(container, item)}
      >
        <span className="card__kind">{item.kindLabel}</span>
        <span className="card__title">{item.name}</span>
      </button>

      {covered ? (
        <CoverCard container={container} item={item} card={pickup.card} onOpen={pickup.onOpen} />
      ) : null}
    </div>
  );
}
