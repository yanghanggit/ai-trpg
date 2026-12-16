import { useState } from "react";
import { describeApiError } from "../../api/describeApiError";
import { useGameSnapshots } from "../../features/games/useGameSnapshots";
import { useGames } from "../../features/games/useGames";
import { useRestoreSnapshot } from "../../features/games/useRestoreSnapshot";
import LoadPage from "./LoadPage";
import type { EntryGameSummary, LoadPageData, RestoreSnapshotRequest } from "./types";

type Props = {
  onBack: () => void;
  onEnter: (slug: string) => void;
};

/** 按所选局取快照，读档成功后交上层跳转。 */
export default function LoadContainer({ onBack, onEnter }: Props) {
  const [selected, setSelected] = useState<EntryGameSummary | undefined>(undefined);
  const games = useGames();
  const snapshots = useGameSnapshots(selected?.slug);
  const restore = useRestoreSnapshot();

  const data: LoadPageData =
    selected === undefined
      ? {
          step: "pick-game",
          games: games.data,
          gamesError: games.isError ? describeApiError(games.error) : undefined,
        }
      : {
          step: "pick-snapshot",
          game: selected,
          snapshots: snapshots.data,
          snapshotsError: snapshots.isError ? describeApiError(snapshots.error) : undefined,
        };

  async function handleRestore(input: RestoreSnapshotRequest): Promise<void> {
    const slug = await restore.mutateAsync({
      game: input.game.slug,
      snapshot: input.snapshot.snapshotId,
    });
    onEnter(slug);
  }

  return (
    <LoadPage
      data={data}
      onBack={onBack}
      onChooseGame={setSelected}
      onBackToGames={() => setSelected(undefined)}
      onRestore={handleRestore}
    />
  );
}
