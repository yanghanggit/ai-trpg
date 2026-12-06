import { advanceEach, type TurnJob, type TurnRequest, waitForTurnJob } from "@ai-trpg/api-client";
import { useState } from "react";
import { describeApiError } from "../../api/describeApiError";
import {
  createAdvancePort,
  enqueueTurn,
  fetchTurnJob,
  fetchTurnState,
  labelOf,
} from "../../features/games/advance";
import { useGameActions } from "../../features/games/useGameActions";
import { useMessageCursor, useNameLeaks } from "../../features/games/useGameData";
import { useGameGraph } from "../../features/games/useGameGraph";
import GamePanels from "./GamePanels";
import { readSeenCursor, unseenCount } from "./seenCursor";
import { stepWarning } from "./stepOutcome";
import type { AdvanceStep, GamePageActions, GamePageData } from "./types";

/**
 * 局控制台。
 *
 * 两件事只在这里做：发控制面请求、读回来。展示层拿到的都是已经收窄好的数据与回调，
 * 它不判断作业算不算成功，也不自己重读——那两条口径只由容器执行一次。
 */
export default function GameConsole({ slug }: { slug: string }) {
  const actions = useGameActions(slug);

  const graph = useGameGraph(slug);
  const [advanceSteps, setAdvanceSteps] = useState<AdvanceStep[]>([]);
  const [advanceNote, setAdvanceNote] = useState<string>();
  // 布局在下一条顺位上生效。
  const [orderStrategy, setOrderStrategy] = useState<"line" | "lanes">("lanes");

  const [leaksOpen, setLeaksOpen] = useState(false);
  const leaks = useNameLeaks(slug, leaksOpen);

  // 「新事件」：推进刚产出的事件不该在主事件流那张全量表里找，所以按钮放在推进面板上。
  // 条数 = 当前最大序号 − 这个浏览器的阅读水位；水位在关窗时重读一次。
  const cursor = useMessageCursor(slug);
  const [feedOpen, setFeedOpen] = useState(false);
  const [seen, setSeen] = useState(() => readSeenCursor(slug));

  const [busy, setBusy] = useState<string>();
  const [actionError, setActionError] = useState<string>();

  /** 所有写操作走这一条：失败只留一行原因，不把上一次的结果留在屏幕上。 */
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

  /**
   * 跑一个回合：入队 → 轮询到终态 → 记进步骤日志。
   *
   * 日志在终态时补写，所以失败那一步也留得住作业 id 与错误原因。
   */
  async function runStep(request: TurnRequest): Promise<TurnJob> {
    const job = await enqueueTurn(slug, request);
    setAdvanceSteps((previous) => [
      ...previous,
      { label: labelOf(request), jobId: job.jobId, status: job.status },
    ]);
    try {
      const done = await waitForTurnJobSafe(job);
      const warning = stepWarning(done.result);
      setAdvanceSteps((previous) =>
        previous.map((step) =>
          step.jobId === job.jobId
            ? { ...step, status: done.status, ...(warning === undefined ? {} : { warning }) }
            : step,
        ),
      );
      return done;
    } catch (caught) {
      setAdvanceSteps((previous) =>
        previous.map((step) =>
          step.jobId === job.jobId
            ? { ...step, status: "failed", detail: describeApiError(caught) }
            : step,
        ),
      );
      throw caught;
    }
  }

  const waitForTurnJobSafe = (job: TurnJob): Promise<TurnJob> =>
    waitForTurnJob(job, (jobId) => fetchTurnJob(slug, jobId));

  /** 编排端口：规则来自契约包，`runTurn` 换成带日志的那一版。 */
  const port = createAdvancePort(slug, runStep);

  const handlers: GamePageActions = {
    refresh: async () => {
      await run("刷新", async () => {
        await actions.refresh();
      });
    },
    setOrderStrategy,
    next: async () => {
      await run("推一步", async () => {
        setAdvanceSteps([]);
        setAdvanceNote(undefined);
        // 每一步都重新读：面板上那份 5 秒前的图不能拿来做决定。
        const order = await fetchTurnState(slug);
        // 五步循环：开 → 按计划推 → world 收尾 → 删除 → 再开。
        if (order === null) {
          const created = await actions.openOrder(orderStrategy);
          await actions.refresh();
          setAdvanceNote(
            `开了一条顺位（${created.strategy}，${created.slots.length} 个名次）。再点一次开始推。`,
          );
          return;
        }
        if (order.nextActors.length === 0 && !order.worldPending) {
          await actions.completeOrder(order.id);
          setAdvanceNote("计划上已经没人了：这条顺位已收工，再点一次开新的一条。");
          return;
        }
        // 名单上的每个人各推一个。
        const result = await advanceEach(port, { retryOnStale: true });
        // 这一下收尾了：五步循环的最后一步是把它删掉，下一遍重新开。
        if (result.kind === "advanced" && result.closedOrderId !== undefined) {
          await actions.removeOrder(result.closedOrderId);
        }
        await actions.refresh();
        setAdvanceNote(noteOf(result));
      });
    },

    closeGame: async (input) => {
      await run("运维强制关闭本局", async () => {
        await actions.closeGame(input);
      });
    },
    openFeed: () => setFeedOpen(true),
    closeFeed: () => {
      setFeedOpen(false);
      setSeen(readSeenCursor(slug));
    },
    openLeaks: () => setLeaksOpen(true),
    closeLeaks: () => setLeaksOpen(false),
    rescanLeaks: () => void leaks.refetch(),
  };

  const data: GamePageData = {
    slug,
    busy,
    actionError,
    advanceSteps,
    ...(advanceNote === undefined ? {} : { advanceNote }),
    orderStrategy,
    ...(graph.data === undefined ? {} : { graph: graph.data }),
    ...(graph.isError ? { graphError: describeApiError(graph.error) } : {}),
    leaks: leaks.data,
    leaksError: leaks.isError ? describeApiError(leaks.error) : undefined,
    leaksOpen,
    ...(cursor.data === undefined ? {} : { latestCursor: cursor.data }),
    unseen: unseenCount(cursor.data, seen),
    feedOpen,
  };

  return <GamePanels data={data} actions={handlers} />;
}

const STEP_LABEL = {
  pass: "空回合",
  npc: "NPC 回合",
  stage: "舞台回合",
  world: "world 收尾回合",
} as const;

/** 编排回到界面时的一句话：停在哪、为什么停。 */
function noteOf(result: Awaited<ReturnType<typeof advanceEach>>): string {
  switch (result.kind) {
    case "no-order":
      return "没有进行中的顺位：先开一条再推。";
    case "idle":
      return `停住了：${result.reason}。`;
    case "player":
      return `轮到 ${result.actorName}，这是玩家席位：由玩家端自己动手，后台不替他决定。`;
    case "advanced": {
      const head = `已推：${result.steps.map((step) => STEP_LABEL[step]).join(" → ")}。`;
      return result.waiting === undefined
        ? head
        : `${head}停在玩家席位：${result.waiting.join("、")}。`;
    }
  }
}
