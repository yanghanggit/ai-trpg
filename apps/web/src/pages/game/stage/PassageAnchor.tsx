import { ArrowUpRight, Ban, Lock } from "lucide-react";
import { stageTargetLabel } from "../../../features/games/stageName";
import type { GameView } from "../../../features/games/useGameView";
import type { StageTrueNameOf } from "../../../features/games/useStageRoster";
import type { DraftMove as PlannedMove } from "../../../features/turns/turnDraft";
import { passageState, passageTarget } from "./passageWords";
import type { StagePoint } from "./stageView";

type Anchor = GameView["stage"]["anchors"][number];

/**
 * 画布上的一只卡槽（带通道的锚点）：槽口与角色卡同尺寸，胶囊是入口。
 *
 * 点胶囊或槽开锚点浮窗；拖自己的卡到槽上，松手才嵌进去并攒下这一趟，
 * 拖出去松手即撤销。封着的槽只显示锁与禁行记号，不做吸附。
 */
export default function PassageAnchor({
  anchor,
  point,
  armed,
  over,
  showSlot,
  trueStageNameOf = null,
  onOpen,
}: {
  anchor: Anchor;
  /** 槽心落在哪儿（世界坐标）。 */
  point: StagePoint | undefined;
  /** 已经攒下的那一趟：卡嵌在槽里，胶囊改成目的地。 */
  armed: PlannedMove | null;
  /** 拖着的卡此刻正悬在这只槽上。 */
  over: boolean;
  /** 拖着自己的卡且能攒计划：槽沿提示落点。 */
  showSlot: boolean;
  /** 没去过的舞台补真名与序号；关着时照投影写展示占位。 */
  trueStageNameOf?: StageTrueNameOf | null;
  onOpen: () => void;
}) {
  const open = anchor.passages.some((passage) => passage.passage === "open");
  // 攒下后只保留这一趟的通道。
  const ways =
    armed === null
      ? anchor.passages
      : anchor.passages.filter((passage) => passage.stageId === armed.stageId);

  const classes = [
    "passage-anchor",
    open ? "" : "passage-anchor--sealed",
    over ? "passage-anchor--over" : "",
    armed === null ? "" : "passage-anchor--armed",
    showSlot && open ? "passage-anchor--slot" : "",
  ]
    .filter(Boolean)
    .join(" ");

  const targetOf = (passage: Anchor["passages"][number]) =>
    passageTarget(passage, trueStageNameOf?.(passage.stageId)?.name ?? null);
  const armedTarget =
    armed === null ? null : stageTargetLabel(armed, trueStageNameOf?.(armed.stageId)?.name ?? null);
  const meta =
    armed !== null
      ? `从${armed.anchorName}`
      : ways.length === 1 && ways[0] !== undefined
        ? `${targetOf(ways[0])} · ${passageState(ways[0])}`
        : `${ways.length} 条通路`;

  return (
    <button
      type="button"
      className={classes}
      style={placeOf(point)}
      aria-label={`联通点 ${anchor.name} · ${ways
        .map((passage) => `通往 ${targetOf(passage)} · ${passageState(passage)}`)
        .join("，")}${armed === null ? "" : " · 待出发"}`}
      onClick={onOpen}
    >
      <span className="passage-anchor__capsule" aria-hidden="true">
        {/* 通着用箭头，封着用禁行记号。 */}
        {open ? (
          <ArrowUpRight className="passage-anchor__mark" />
        ) : (
          <Ban className="passage-anchor__mark" />
        )}
        <span className="passage-anchor__name">
          {armed === null ? anchor.name : `去 ${armedTarget}`}
        </span>
        <span className="passage-anchor__meta">{meta}</span>
      </span>

      {/* 封着时槽里放锁。 */}
      <span className="passage-anchor__recess" aria-hidden="true">
        {open ? null : (
          <span className="passage-anchor__lock">
            <Lock />
          </span>
        )}
      </span>
    </button>
  );
}

/** 槽心落在世界坐标那一点上（与 `StageCanvas` 里的 `placeOf` 同一套写法）。 */
function placeOf(point: StagePoint | undefined): { left: number; top: number } {
  const at = point ?? { x: 0, y: 0 };
  return { left: at.x, top: at.y };
}
