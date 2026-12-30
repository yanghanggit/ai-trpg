import { ArrowUpRight, Ban, Lock } from "lucide-react";
import { stageTargetLabel } from "../../../features/games/stageName";
import type { GameView } from "../../../features/games/useGameView";
import type { StageTrueNameOf } from "../../../features/games/useStageRoster";
import type { DraftMove as PlannedMove } from "../../../features/turns/turnDraft";
import { passageState, passageTarget } from "./passageWords";
import {
  type PickupContainer,
  PickupItemSlot,
  type PickupPlan,
  type StageItem,
} from "./StageItemSlot";
import type { StagePoint } from "./stageView";

type Gate = GameView["stage"]["gates"][number];

type Tag = { text: string; tone: "open" | "sealed" | "armed" };

/**
 * 桌沿的通路板：板上方是名字便签，板内第一格恒为通路默认槽，其余是挂载道具卡位。
 * 默认槽点击开浮窗、可作移动计划落点；装下那一趟时槽上只写目的地标签。
 */
export default function GateBoard({
  gate,
  point,
  armed,
  over,
  showSlot,
  trueStageNameOf = null,
  pickup,
  onOpen,
  onOpenItem,
}: {
  gate: Gate;
  /** 整组（便签 + 板）的中心（世界坐标）。 */
  point: StagePoint | undefined;
  /** 已经攒下的那一趟。 */
  armed: PlannedMove | null;
  /** 拖着的卡此刻正悬在这只默认槽上。 */
  over: boolean;
  /** 拖着自己的卡且能攒计划：默认槽亮出落点。 */
  showSlot: boolean;
  /** 没去过的舞台补真名与序号；关着时照投影写展示占位。 */
  trueStageNameOf?: StageTrueNameOf | null;
  /** 草稿里的拾取：盖在哪一件上、盖牌长什么样。 */
  pickup: PickupPlan;
  onOpen: () => void;
  onOpenItem: (container: PickupContainer, item: StageItem) => void;
}) {
  const items = gate.items.filter((item) => item.kind !== "scenery");
  const open = gate.passages.some((passage) => passage.passage === "open");
  const ways =
    armed === null
      ? gate.passages
      : gate.passages.filter((passage) => passage.stageId === armed.stageId);

  const classes = [
    "passage-gate",
    open ? "" : "passage-gate--sealed",
    over ? "passage-gate--over" : "",
    armed === null ? "" : "passage-gate--armed",
    showSlot && open ? "passage-gate--slot" : "",
  ]
    .filter(Boolean)
    .join(" ");

  const targetOf = (passage: Gate["passages"][number]) =>
    passageTarget(passage, trueStageNameOf?.(passage.stageId)?.name ?? null);
  const armedTarget =
    armed === null ? null : stageTargetLabel(armed, trueStageNameOf?.(armed.stageId)?.name ?? null);
  const tags: Tag[] =
    armed !== null
      ? [{ text: `去 ${armedTarget}`, tone: "armed" }]
      : ways.length === 1 && ways[0] !== undefined
        ? [
            { text: `通往 ${targetOf(ways[0])}`, tone: "open" },
            { text: passageState(ways[0]), tone: open ? "open" : "sealed" },
          ]
        : [{ text: `${ways.length} 条通路`, tone: open ? "open" : "sealed" }];

  const container: PickupContainer = { kind: "gate", key: gate.key, name: gate.name };

  return (
    <div className="gate-group" style={placeOf(point)}>
      <span className="stage-title gate-title">
        {open ? (
          <ArrowUpRight className="passage-gate__mark" />
        ) : (
          <Ban className="passage-gate__mark" />
        )}
        <span className="gate-title__name">{gate.name}</span>
        {tags.map((tag) => (
          <span key={tag.text} className={`gate-tag gate-tag--${tag.tone}`}>
            {tag.text}
          </span>
        ))}
      </span>

      <div className="gate-board">
        <button
          type="button"
          className="gate-board__surface"
          aria-label={`通路板 ${gate.name}`}
          title={gate.situation ?? gate.name}
          onClick={onOpen}
        />

        <div className="gate-board__slots">
          <button
            type="button"
            className={classes}
            aria-label={`通路 ${gate.name} · ${ways
              .map((passage) => `通往 ${targetOf(passage)} · ${passageState(passage)}`)
              .join("，")}${armed === null ? "" : " · 待出发"}`}
            title={gate.situation ?? gate.name}
            onClick={onOpen}
          >
            <span className="passage-gate__recess">
              {open ? null : (
                <span className="passage-gate__lock">
                  <Lock />
                </span>
              )}
            </span>
          </button>

          {items.map((item) => (
            <PickupItemSlot
              key={item.itemSeq}
              container={container}
              item={item}
              pickup={pickup}
              onOpenItem={onOpenItem}
            />
          ))}
        </div>
      </div>
    </div>
  );
}

/** 整组中心落在世界坐标那一点上。 */
function placeOf(point: StagePoint | undefined): { left: number; top: number } {
  const at = point ?? { x: 0, y: 0 };
  return { left: at.x, top: at.y };
}
