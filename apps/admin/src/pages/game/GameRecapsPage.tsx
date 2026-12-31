import GamePageLinks from "../../components/GamePageLinks";
import Hint from "../../components/Hint";
import PageHeader from "../../components/PageHeader";
import { formatAt, formatNumber } from "../../lib/format";
import type { GameRecapsData } from "./types";

type Props = {
  data: GameRecapsData;
  onOpen: (name: string) => void;
  onRefresh: () => Promise<void>;
  onRun: () => Promise<void>;
};

/**
 * 回顾：这一局生成过哪几份回顾。
 *
 * 「跑一次」是真的起一个 agent：读全部记忆 + 事件流、多次迭代 LLM，回来才落一份 .md，
 * 并在轨迹里留一条 recap 回合。所以它带着「跑一次要等一会儿」，也允许刷新后接着看清单。
 */
export default function GameRecapsPage({ data, onOpen, onRefresh, onRun }: Props) {
  const recaps = data.recaps ?? [];

  return (
    <main className="admin">
      <PageHeader
        crumbs={[
          { label: "总览", to: "/" },
          { label: "局", to: "/games" },
          { label: data.slug, to: `/g/${encodeURIComponent(data.slug)}` },
        ]}
        nav={<GamePageLinks slug={data.slug} current="recaps" />}
        title={<code>{data.slug}</code>}
        onRefresh={() => void onRefresh()}
      >
        {data.busy === undefined ? null : <span className="badge badge--pending">{data.busy}</span>}
        <button type="button" className="button" onClick={() => void onRun()}>
          跑一次
        </button>
      </PageHeader>

      {data.actionError === undefined ? null : <p className="form-error">{data.actionError}</p>}
      {data.lastPath === undefined ? null : (
        <p className="muted">
          已写入 <code>{data.lastPath}</code>
        </p>
      )}

      <section className="panel">
        <h2>
          本局回顾
          <Hint text="recap agent 读全部记忆与事件流、多次迭代 LLM 后交一份回顾。落盘在 var/recaps；跑它不改局状态，但会在轨迹里留一条 recap 回合。" />
        </h2>
        <p className="muted">
          <code>{data.dir ?? "…"}</code>
        </p>

        {data.recaps === undefined ? (
          <p className="muted">{data.recapsError ?? "读取中…"}</p>
        ) : recaps.length === 0 ? (
          <p className="muted">这一局还没有回顾。点右上角「跑一次」。</p>
        ) : (
          <table className="table">
            <thead>
              <tr>
                <th>生成时间</th>
                <th>标题</th>
                <th>版本</th>
                <th>迭代数</th>
                <th>文件</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {recaps.map((recap) => (
                <tr key={recap.name}>
                  <td>{formatAt(recap.createdAt)}</td>
                  <td>{recap.title}</td>
                  <td>{recap.version === null ? "—" : formatNumber(recap.version)}</td>
                  <td>{recap.iterations === null ? "—" : formatNumber(recap.iterations)}</td>
                  <td>
                    <code>{recap.name}</code>
                  </td>
                  <td>
                    <button
                      type="button"
                      className="button button--ghost"
                      onClick={() => onOpen(recap.name)}
                    >
                      原文
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>
    </main>
  );
}
