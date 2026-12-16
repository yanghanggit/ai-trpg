import { describeApiError } from "../../api/describeApiError";
import { useGames } from "../../features/games/useGames";
import ContinuePage from "./ContinuePage";
import type { ContinuePageData } from "./types";

type Props = {
  onBack: () => void;
  onEnter: (slug: string) => void;
};

/** 只取进行中的局。 */
export default function ContinueContainer({ onBack, onEnter }: Props) {
  const games = useGames("active");

  const data: ContinuePageData = {
    games: games.data,
    gamesError: games.isError ? describeApiError(games.error) : undefined,
  };

  return <ContinuePage data={data} onBack={onBack} onContinue={(game) => onEnter(game.slug)} />;
}
