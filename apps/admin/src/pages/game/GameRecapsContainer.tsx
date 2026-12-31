import { useState } from "react";
import { useNavigate } from "react-router";
import { describeApiError } from "../../api/describeApiError";
import { useRecaps } from "../../features/games/useDebugFiles";
import { useGameActions } from "../../features/games/useGameActions";
import { useRefreshGame } from "../../features/games/useRefreshGame";
import GameRecapsPage from "./GameRecapsPage";
import type { GameRecapsData } from "./types";

export default function GameRecapsContainer({ slug }: { slug: string }) {
  const navigate = useNavigate();
  const refresh = useRefreshGame(slug);
  const actions = useGameActions(slug);
  const recaps = useRecaps(slug);

  const [busy, setBusy] = useState<string>();
  const [actionError, setActionError] = useState<string>();
  const [lastPath, setLastPath] = useState<string>();

  const data: GameRecapsData = {
    slug,
    dir: recaps.data?.dir,
    recaps: recaps.data?.recaps,
    recapsError: recaps.isError ? describeApiError(recaps.error) : undefined,
    busy,
    actionError,
    lastPath,
  };

  return (
    <GameRecapsPage
      data={data}
      onOpen={(name) =>
        navigate(`/g/${encodeURIComponent(slug)}/recaps/${encodeURIComponent(name)}`)
      }
      onRefresh={refresh}
      onRun={async () => {
        setBusy("跑一次回顾");
        setActionError(undefined);
        try {
          const result = (await actions.recap()) as { path?: unknown };
          setLastPath(typeof result.path === "string" ? result.path : undefined);
          await recaps.refetch();
        } catch (caught) {
          setActionError(describeApiError(caught));
        } finally {
          setBusy(undefined);
        }
      }}
    />
  );
}
