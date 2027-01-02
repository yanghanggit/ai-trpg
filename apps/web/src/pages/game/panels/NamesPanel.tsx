import type { GameView } from "../../../features/games/useGameView";

/**
 * 「称呼」：投影里的 `names`（`ViewerName`），一行一条。
 *
 * 每行都写「名字#序号」：序号是唯一身份，重名也分得清。
 * 来源（内容预设 / 改名）不回显；注释（角色自己写的备注）非空时压在名字下面。
 * `trueNameOf` 由调试开关给：按签名序号查真名。
 */
export default function NamesPanel({
  view,
  trueNameOf = null,
}: {
  view: GameView;
  trueNameOf?: ((signatureSeq: number) => string | null) | null;
}) {
  const { names } = view;

  if (names.length === 0) {
    return <p className="muted">还没有任何称呼。</p>;
  }

  return (
    <ul className="names">
      {names.map((entry) => {
        const trueName = trueNameOf?.(entry.signatureSeq) ?? null;
        return (
          <li key={entry.signatureSeq} className="names__row">
            <span className="names__name">
              {`${entry.name}#${entry.signatureSeq}`}
              {entry.note.length === 0 ? null : <span className="names__note">{entry.note}</span>}
              {trueName === null || trueName === entry.name ? null : (
                <span className="names__true">真名 {trueName}</span>
              )}
            </span>
            <span className="names__form">{entry.form}</span>
          </li>
        );
      })}
    </ul>
  );
}
