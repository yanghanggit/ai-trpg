import { useState } from "react";
import { describeApiError } from "../../api/describeApiError";
import EntryHeader from "./EntryHeader";
import type { LoginHandler, LoginPageData } from "./types";

type Props = {
  data: LoginPageData;
  onSubmit: LoginHandler;
};

/** 登录并确认玩家身份。 */
export default function LoginPage({ data, onSubmit }: Props) {
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | undefined>(undefined);

  const canSubmit = username.trim() !== "" && password !== "" && !pending;

  async function handleSubmit(event: React.FormEvent) {
    event.preventDefault();
    if (!canSubmit) {
      return;
    }
    setPending(true);
    setError(undefined);
    try {
      await onSubmit({ username: username.trim(), password });
    } catch (caught) {
      setError(describeApiError(caught));
    } finally {
      setPending(false);
    }
  }

  return (
    <main className="entry-page">
      <div className="entry-shell">
        <EntryHeader title="身份确认" subtitle="登录后进入玩家大厅。" />

        <div className="entry-body entry-body--narrow">
          <form className="entry-form entry-login-form" onSubmit={handleSubmit}>
            <label className="field">
              <span>用户名</span>
              <input
                type="text"
                autoComplete="username"
                value={username}
                onChange={(event) => setUsername(event.target.value)}
                disabled={pending}
              />
            </label>
            <label className="field">
              <span>口令</span>
              <input
                type="password"
                autoComplete="current-password"
                value={password}
                onChange={(event) => setPassword(event.target.value)}
                disabled={pending}
              />
            </label>

            {error === undefined ? null : (
              <p className="form-error" role="alert">
                {error}
              </p>
            )}

            <button type="submit" className="button entry-primary-button" disabled={!canSubmit}>
              {pending ? "登录中…" : "登录"}
            </button>
          </form>

          {data.hint === undefined ? null : <p className="entry-hint">{data.hint}</p>}
        </div>
      </div>
    </main>
  );
}
