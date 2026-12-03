/**
 * 「我」的卡面：和道具卡同一套骨架，类别写「主角」。
 *
 * 身上穿着几件不另做一张清单，只压一个「穿戴 n」胶囊；有穿戴时用强调色，
 * 一眼能看出这个人现在是不是披挂齐了。
 */
export function SelfCardFace({ name, wearCount = 0 }: { name: string; wearCount?: number }) {
  return (
    <>
      <span className="card__kind">主角</span>
      <span className="card__title">{name}</span>
      <span className={`card__wear${wearCount > 0 ? " card__wear--on" : ""}`}>
        穿戴 {wearCount}
      </span>
    </>
  );
}
