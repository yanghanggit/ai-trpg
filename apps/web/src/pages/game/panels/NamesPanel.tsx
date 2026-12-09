import type { GameView } from "../../../features/games/useGameView";

/**
 * 「称呼」：这个角色记得的签名称呼——一行一条，编号 + 我叫他什么 + 形态。
 *
 * 数据就是投影里的 `names`（`ViewerName`）：签名称呼只说「我叫他什么」，不是身份。
 * 名字不是地址：一行里写的是「我叫他什么」，编号才是身份，所以两者都摆出来。
 * 称呼来自哪个内容或哪次改名不回显，那是引擎记账用的，看的人只关心结论。
 */
export default function NamesPanel({ view }: { view: GameView }) {
  const { names } = view;

  if (names.length === 0) {
    return <p className="muted">还没有任何称呼。</p>;
  }

  return (
    <ul className="names">
      {names.map((entry) => (
        <li key={entry.token} className="names__row">
          <code className="names__token">{entry.token}</code>
          <span className="names__name">{entry.name}</span>
          <span className="names__form">{entry.form}</span>
        </li>
      ))}
    </ul>
  );
}
