import type { StepActorsView } from "../../../features/turns/stepActors";
import Dialog from "./Dialog";

/**
 * 「这一按推谁」：按下运行键之后会走的人，一个不多一个不少。
 *
 * 键上只放得下三个人与一句「还有 N 人」，轮到我时更是只剩自己那一份；
 * 这里给全，名字与键上同一套（我的称呼 / `#序号` / `??`）。
 */
export default function StepActorsDialog({
  actors,
  onClose,
}: {
  actors: StepActorsView;
  onClose: () => void;
}) {
  return (
    <Dialog
      title="即将行动"
      aside={actors.missing ? undefined : `${actors.actors.length} 人`}
      onClose={onClose}
      variant="grid"
    >
      {actors.missing ? (
        <p className="step-actors__empty">这一局还没有顺位。</p>
      ) : actors.actors.length === 0 ? (
        <p className="step-actors__empty">名单里没有人能动。</p>
      ) : (
        <ul className="step-actors">
          {actors.actors.map((actor) => (
            <li
              key={actor.actorId}
              className={
                actor.dead ? "step-actors__entry step-actors__entry--dead" : "step-actors__entry"
              }
            >
              <span className="step-actors__mark" aria-hidden="true">
                {actor.dead ? "✕" : "◍"}
              </span>
              <span className="step-actors__name">{actor.name}</span>
              <span className="step-actors__note">
                {actor.dead ? "已死" : actor.mine ? "你" : actor.where}
              </span>
            </li>
          ))}
        </ul>
      )}
    </Dialog>
  );
}
