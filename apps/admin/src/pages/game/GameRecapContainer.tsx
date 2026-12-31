import { describeApiError } from "../../api/describeApiError";
import { useRecap } from "../../features/games/useDebugFiles";
import GameRecapPage from "./GameRecapPage";
import type { GameRecapData } from "./types";

export default function GameRecapContainer({ slug, name }: { slug: string; name: string }) {
  const recap = useRecap(slug, name);

  const data: GameRecapData = {
    slug,
    name,
    content: recap.data?.content,
    path: recap.data?.path,
    recapError: recap.isError ? describeApiError(recap.error) : undefined,
  };

  return <GameRecapPage data={data} onRefresh={() => void recap.refetch()} />;
}
