import { ArrowUpRight, Ban, Lock } from "lucide-react";
import { stageTargetLabel } from "../../../features/games/stageName";
import type { GameView } from "../../../features/games/useGameView";
import type { StageTrueNameOf } from "../../../features/games/useStageRoster";
import type { DraftMove as PlannedMove } from "../../../features/turns/turnDraft";
import { passageState, passageTarget } from "./passageWords";
import type { StagePoint } from "./stageView";

type Gate = GameView["stage"]["gates"][number];

/** 画布上的通路卡槽：点击开通路浮窗，拖自己的卡到通着的槽攒移动计划。 */
export default function GateCard({
  gate,
  point,
  armed,
  over,
  showSlot,
  trueStageNameOf = null,
  onOpen,
}: {
  gate: Gate;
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
  const open = gate.passages.some((passage) => passage.passage === "open");
  const ways =
    armed === null
      ? gate.passages
      : gate.passages.filter((passage) => passage.stageId === armed.stageId);

  const classes = [
    "passage-anchor",
    open ? "" : "passage-anchor--sealed",
    over ? "passage-anchor--over" : "",
    armed === null ? "" : "passage-anchor--armed",
    showSlot && open ? "passage-anchor--slot" : "",
  ]
    .filter(Boolean)
    .join(" ");

  const targetOf = (passage: Gate["passages"][number]) =>
    passageTarget(passage, trueStageNameOf?.(passage.stageId)?.name ?? null);
  const armedTarget =
    armed === null ? null : stageTargetLabel(armed, trueStageNameOf?.(armed.stageId)?.name ?? null);
  const meta =
    armed !== null
      ? `从${armed.gateName}`
      : ways.length === 1 && ways[0] !== undefined
        ? `${targetOf(ways[0])} · ${passageState(ways[0])}`
        : `${ways.length} 条通路`;

  return (
    <button
      type="button"
      className={classes}
      style={placeOf(point)}
      aria-label={`通路 ${gate.name} · ${ways
        .map((passage) => `通往 ${targetOf(passage)} · ${passageState(passage)}`)
        .join("，")}${armed === null ? "" : " · 待出发"}`}
      title={gate.situation ?? gate.name}
      onClick={onOpen}
    >
      <span className="passage-anchor__capsule" aria-hidden="true">
        {open ? (
          <ArrowUpRight className="passage-anchor__mark" />
        ) : (
          <Ban className="passage-anchor__mark" />
        )}
        <span className="passage-anchor__name">
          {armed === null ? gate.name : `去 ${armedTarget}`}
        </span>
        <span className="passage-anchor__meta">{meta}</span>
      </span>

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

/** 槽心落在世界坐标那一点上。 */
function placeOf(point: StagePoint | undefined): { left: number; top: number } {
  const at = point ?? { x: 0, y: 0 };
  return { left: at.x, top: at.y };
}
