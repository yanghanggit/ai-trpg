import { useState } from "react";
import { describeApiError } from "../../api/describeApiError";
import EntryHeader from "./EntryHeader";
import type { CreateGameHandler, NewGamePageData } from "./types";

type Props = {
  data: NewGamePageData;
  onBack: () => void;
  onCreate: CreateGameHandler;
};

/** 开始新游戏：选内容包，建局交给注入回调。 */
export default function NewGamePage({ data, onBack, onCreate }: Props) {
  const [seed, setSeed] = useState("");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | undefined>(undefined);

  const packs = data.packs ?? [];
  const selectedSeed = seed === "" ? (packs[0] ?? "") : seed;
  const canSubmit = selectedSeed !== "" && !pending && data.packsError === undefined;

  async function handleSubmit(event: React.FormEvent) {
    event.preventDefault();
    if (!canSubmit) {
      return;
    }
    setPending(true);
    setError(undefined);
    try {
      await onCreate({ seed: selectedSeed });
    } catch (caught) {
      setError(describeApiError(caught));
    } finally {
      setPending(false);
    }
  }

  return (
    <main className="entry-page">
      <div className="entry-shell">
        <EntryHeader
          eyebrow="AI TRPG · 开始新游戏"
          title="开始新游戏"
          subtitle="选择一个内容包，创建一条属于自己的世界时间线。"
        />

        <div className="entry-body entry-body--form">
          <form className="entry-form entry-new-form" onSubmit={handleSubmit}>
            <label className="field">
              <span>内容包</span>
              <select
                value={selectedSeed}
                onChange={(event) => setSeed(event.target.value)}
                disabled={packs.length === 0 || pending}
              >
                {packs.map((pack) => (
                  <option key={pack} value={pack}>
                    {pack}
                  </option>
                ))}
              </select>
            </label>

            {data.packsError !== undefined ? (
              <p className="form-error" role="alert">
                {data.packsError}
              </p>
            ) : data.packs === undefined ? (
              <p className="muted">内容包读取中…</p>
            ) : data.packs.length === 0 ? (
              <p className="muted">没有可选的内容包。</p>
            ) : null}

            {error === undefined ? null : (
              <p className="form-error" role="alert">
                {error}
              </p>
            )}

            <div className="entry-form__actions entry-form__actions--split">
              <button type="submit" className="button entry-primary-button" disabled={!canSubmit}>
                {pending ? "创建中…" : "创建世界并开始"}
              </button>
              <button type="button" className="button button--ghost" onClick={onBack}>
                返回大厅
              </button>
            </div>
          </form>
        </div>
      </div>
    </main>
  );
}
