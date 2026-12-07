import type { GameView } from "../../../features/games/useGameView";

/**
 * 「相识」：这个角色的认知账本——把谁当作谁，一行一个人。
 *
 * 名字不是地址：一行里写的是「我叫他什么」，编号才是身份，所以两者都摆出来。
 * 称呼来自哪个内容或哪次改名不回显，那是引擎记账用的，看的人只关心结论。
 */
export default function PeoplePanel({ view }: { view: GameView }) {
  const { names } = view;

  if (names.length === 0) {
    return <p className="muted">还没认得任何人。</p>;
  }

  return (
    <ul className="people">
      {names.map((entry) => (
        <li key={entry.token} className="people__row">
          <code className="people__token">{entry.token}</code>
          <span className="people__name">{entry.name}</span>
          <span className="people__form">{entry.form}</span>
        </li>
      ))}
    </ul>
  );
}
