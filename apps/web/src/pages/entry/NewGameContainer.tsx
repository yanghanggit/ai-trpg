import { describeApiError } from "../../api/describeApiError";
import { useContentPacks } from "../../features/games/useContentPacks";
import { useCreateGame } from "../../features/games/useCreateGame";
import NewGamePage from "./NewGamePage";
import type { CreateGameRequest, NewGamePageData } from "./types";

type Props = {
  onBack: () => void;
  onEnter: (slug: string) => void;
};

/** 建局成功后交上层跳转。 */
export default function NewGameContainer({ onBack, onEnter }: Props) {
  const packs = useContentPacks();
  const createGame = useCreateGame();

  const data: NewGamePageData = {
    packs: packs.data,
    packsError: packs.isError ? describeApiError(packs.error) : undefined,
  };

  async function handleCreate(input: CreateGameRequest): Promise<void> {
    const view = await createGame.mutateAsync(input);
    onEnter(view.game.slug);
  }

  return <NewGamePage data={data} onBack={onBack} onCreate={handleCreate} />;
}
