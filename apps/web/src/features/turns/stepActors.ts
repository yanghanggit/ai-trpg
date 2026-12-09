import { nameIn } from "./stepWords";

/**
 * 这一按会推进谁：`nextActors` 的完整名单。
 *
 * 键上只装得下三个名字和一句「还有 N 人」；这里给全，轮到我时也看得到别的车道在等谁。
 * 名字与键上同一份（我的称呼 / `#序号` / `??`），地点只说投影已经说过的事：
 * 我的舞台给名字，别处两个字，`line` 不分地点。
 */

export type StepActor = {
  actorId: string;
  /** 我眼里的名字：我的称呼 / `#序号` / `??`。 */
  name: string;
  /** 已经死了：轮到他也只是记一个空回合。 */
  dead: boolean;
  /** 是我自己。 */
  mine: boolean;
  /** 在哪：`line` 为 null；我的舞台写舞台名；别处写「别处」。 */
  where: string | null;
};

export type StepActorsView = {
  actors: StepActor[];
  /** 这一局还没有顺位：与「名单里没人能动」是两件事。 */
  missing: boolean;
};

type NextActor = { actorId: string; alive: boolean; laneId: string | null };

type Me = { actorId: string; stageId: string; stageName: string };

export function describeStepActors(
  nextActors: readonly NextActor[] | null | undefined,
  roster: readonly { actorId: string; name: string }[],
  me: Me,
  trueNameOf: ((actorId: string) => string | null) | null = null,
): StepActorsView {
  if (nextActors === null || nextActors === undefined) {
    return { actors: [], missing: true };
  }
  return {
    actors: nextActors.map((next) => ({
      actorId: next.actorId,
      name: nameIn(roster, next.actorId, trueNameOf),
      dead: !next.alive,
      mine: next.actorId === me.actorId,
      where: next.laneId === null ? null : next.laneId === me.stageId ? me.stageName : "别处",
    })),
    missing: false,
  };
}
