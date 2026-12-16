import { useQueryClient } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { useNavigate } from "react-router";
import { clearSessionToken, hasSessionToken, login, logout } from "../../api/client";
import { useMe } from "../../features/viewer/useMe";
import ContinueContainer from "./ContinueContainer";
import LoadContainer from "./LoadContainer";
import LobbyPage from "./LobbyPage";
import LoginPage from "./LoginPage";
import NewGameContainer from "./NewGameContainer";
import type { EntryIdentity, LoginRequest } from "./types";

type EntryScreen = "lobby" | "new" | "continue" | "load";

/** 入口流程容器：身份确认与各层切换；进局交给 `/g/:slug`。 */
export default function EntryContainer() {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [identity, setIdentity] = useState<EntryIdentity | null>(null);
  const [booting, setBooting] = useState(() => hasSessionToken());
  const [screen, setScreen] = useState<EntryScreen>("lobby");
  const me = useMe({ enabled: booting });

  useEffect(() => {
    if (!booting) {
      return;
    }
    if (me.data !== undefined) {
      setIdentity({ username: me.data.username, displayName: me.data.displayName });
      setBooting(false);
    } else if (me.isError) {
      clearSessionToken();
      setBooting(false);
    }
  }, [booting, me.data, me.isError]);

  async function handleLogin(input: LoginRequest): Promise<void> {
    const user = await login(input);
    setIdentity(user);
    setScreen("lobby");
  }

  async function handleExit(): Promise<void> {
    await logout();
    queryClient.clear();
    setIdentity(null);
    setScreen("lobby");
  }

  const enter = (slug: string) => {
    navigate(`/g/${encodeURIComponent(slug)}`);
  };

  if (booting) {
    return (
      <main className="launch">
        <div className="launch__inner">
          <p className="muted">确认身份中…</p>
        </div>
      </main>
    );
  }

  if (identity === null) {
    return (
      <LoginPage
        data={{ hint: "开发期账号：developer / admin / player，口令 123" }}
        onSubmit={handleLogin}
      />
    );
  }

  if (screen === "new") {
    return <NewGameContainer onBack={() => setScreen("lobby")} onEnter={enter} />;
  }
  if (screen === "continue") {
    return <ContinueContainer onBack={() => setScreen("lobby")} onEnter={enter} />;
  }
  if (screen === "load") {
    return <LoadContainer onBack={() => setScreen("lobby")} onEnter={enter} />;
  }
  return (
    <LobbyPage
      identity={identity}
      onNewGame={() => setScreen("new")}
      onContinue={() => setScreen("continue")}
      onLoad={() => setScreen("load")}
      onExit={handleExit}
    />
  );
}
