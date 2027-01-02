import { useDraggable, useDroppable } from "@dnd-kit/core";
import type { StageContainerKind } from "../../../features/games/stageContainer";
import type { GameView } from "../../../features/games/useGameView";
import type { DraftPickup } from "../../../features/turns/turnDraft";
import { ActionCardFace } from "../deck/ActionCard";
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
 * 一件舞台道具的卡位：pickup 牌的落点，也可能被盖牌叠住。
 * 区域板与通路板共用这一格；盖牌伸出板外的留白由板自己预留。
 */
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
  const slotClasses = ["stage-item-slot", covered ? "stage-item-slot--covered" : ""]
    .filter(Boolean)
    .join(" ");
  const classes = ["card", "stage-item", isOver ? "stage-item--over" : ""]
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
  const classes = ["card", "stage-item__cover", isDragging ? "stage-item__cover--dragging" : ""]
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
      {card === null ? (
        <>
          <span className="card__kind">动作</span>
          <span className="card__title">拾取</span>
        </>
      ) : (
        <ActionCardFace action={card.action} source={card.source} />
      )}
    </button>
  );
}
