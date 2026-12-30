import { useState } from "react";
import { describeApiError } from "../../api/describeApiError";
import { useGameActions } from "../../features/games/useGameActions";
import { useNameLeaks } from "../../features/games/useGameData";
import { useGameGraph } from "../../features/games/useGameGraph";
import GamePanels from "./GamePanels";
import type { GamePageActions, GamePageData } from "./types";

/**
 * 局控制台。
 *
 * 这一页只读：看图谱、看当前行动轮，唯一的写操作是运维强制关闭本局。
 * 推进由客户端（玩家端 / CLI）发起——后台不替任何人决定次序，也不替谁动手。
 *
 * 两件事只在这里做：发控制面请求、读回来。展示层拿到的都是已经收窄好的数据与回调。
 */
export default function GameConsole({ slug }: { slug: string }) {
  const actions = useGameActions(slug);

  const graph = useGameGraph(slug);

  const [leaksOpen, setLeaksOpen] = useState(false);
  const leaks = useNameLeaks(slug, leaksOpen);

  const [busy, setBusy] = useState<string>();
  const [actionError, setActionError] = useState<string>();

  /** 写操作走这一条：失败只留一行原因，不把上一次的结果留在屏幕上。 */
  async function run(label: string, work: () => Promise<void>) {
    setBusy(label);
    setActionError(undefined);
    try {
      await work();
    } catch (caught) {
      setActionError(describeApiError(caught));
    } finally {
      setBusy(undefined);
    }
  }

  const handlers: GamePageActions = {
    refresh: async () => {
      await run("刷新", async () => {
        await actions.refresh();
      });
    },
    closeGame: async (input) => {
      await run("运维强制关闭本局", async () => {
        await actions.closeGame(input);
      });
    },
    openLeaks: () => setLeaksOpen(true),
    closeLeaks: () => setLeaksOpen(false),
    rescanLeaks: () => void leaks.refetch(),
  };

  const data: GamePageData = {
    slug,
    busy,
    actionError,
    ...(graph.data === undefined ? {} : { graph: graph.data }),
    ...(graph.isError ? { graphError: describeApiError(graph.error) } : {}),
    leaks: leaks.data,
    leaksError: leaks.isError ? describeApiError(leaks.error) : undefined,
    leaksOpen,
  };

  return <GamePanels data={data} actions={handlers} />;
}
