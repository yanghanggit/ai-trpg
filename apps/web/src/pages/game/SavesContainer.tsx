import { describeApiError } from "../../api/describeApiError";
import { useGameSnapshots } from "../../features/games/useGameSnapshots";
import { useSaveSnapshot } from "../../features/games/useSaveSnapshot";
import SaveDialog from "./sheets/SaveDialog";

/** 局内存档浮窗。 */
export default function SavesContainer({
  slug,
  gameName,
  onClose,
}: {
  slug: string;
  gameName: string;
  onClose: () => void;
}) {
  const snapshots = useGameSnapshots(slug);
  const save = useSaveSnapshot(slug);
  return (
    <SaveDialog
      gameName={gameName}
      snapshots={snapshots.data}
      loading={snapshots.isPending}
      listError={snapshots.isError ? describeApiError(snapshots.error) : null}
      saving={save.isPending}
      saveError={save.isError ? describeApiError(save.error) : null}
      saved={save.isSuccess}
      onSave={() => save.mutate()}
      onClose={onClose}
    />
  );
}
