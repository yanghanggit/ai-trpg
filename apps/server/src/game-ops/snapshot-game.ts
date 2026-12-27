import type { Database } from "../db/pool";
import {
  formatSnapshotId,
  type JsonValue,
  type SessionEvent,
  saveSnapshot,
} from "../debug/snapshot";
import { GameError } from "../game/errors";
import { getGameStateSlice } from "../game/game-state";
import { messageAudienceOf } from "../game/kernel/message-audience";
import { getGameMemories } from "../game/memory/store";
import { listActionOrders, listActionOrderTurns } from "../game/persistence/action-orders";
import { listActorControls } from "../game/persistence/actor-controls";
import { listCorpseTasks } from "../game/persistence/corpse-tasks";
import { listGameMessages } from "../game/persistence/game-messages";
import { JobStore } from "../jobs/store";
import { ACTIVE_JOB_STATUSES } from "../jobs/types";

/**
 * 把一局落成文件快照：`agent:game snapshot` 与 `POST /games/:game/snapshot` 共用。
 *
 * 快照是提交后的只读投影，不是写入源；投影只在调试入口发生，所以引擎侧不留这份逻辑。
 */

/** 记忆文件名：保留可读性，只替换路径分隔符与文件名非法字符。 */
function memoryFileName(name: string): string {
  return name.replace(/[/\\\0:*?"<>|]/g, "_").replace(/^\.+$/, "_") || "actor";
}

export type GameSnapshotOptions = {
  root?: string;
  action?: string;
  now?: Date;
};

export async function snapshotGame(
  db: Database,
  gameRef: string,
  options: GameSnapshotOptions = {},
) {
  // 快照是控制面：活状态与公共事件流各自取，事件流可以单独分页。
  const slice = await getGameStateSlice(db, gameRef);
  // 存档点必须静止：拒绝活跃作业与待收尾尸体任务。
  const activeJobs = await new JobStore(db).list({
    gameId: slice.game.id,
    statuses: ACTIVE_JOB_STATUSES,
    limit: 1,
  });
  const activeJob = activeJobs[0];
  if (activeJob !== undefined) {
    throw new GameError(
      "invalid_state",
      `这一局还有活跃作业在跑（${activeJob.kind}），等终态或用 job-cancel 收尾后再存档`,
    );
  }
  const pendingCorpses = await listCorpseTasks(db, slice.game.id, {
    includeFinished: false,
    limit: 1,
  });
  const pendingCorpse = pendingCorpses[0];
  if (pendingCorpse !== undefined) {
    throw new GameError(
      "invalid_state",
      `这一局还有待收尾的尸体任务（${pendingCorpse.actorName}），先补跑尸体收尾后再存档`,
    );
  }
  const messages = await listGameMessages(db, slice.game.id);
  const state = { ...slice, messages };
  const memories = await getGameMemories(db, state.game.id);
  const [actionOrders, actorControls] = await Promise.all([
    listActionOrders(db, state.game.id),
    listActorControls(db, state.game.id),
  ]);
  const actionOrderTurns = await Promise.all(
    actionOrders.map((order) => listActionOrderTurns(db, order.id)),
  );
  const now = options.now ?? new Date();
  const session: SessionEvent[] = messages.map((message) => ({
    sequence: message.sequence,
    type: `message.${message.kind}`,
    at: message.createdAt,
    payload: {
      clock: message.clock,
      stageId: message.stageId,
      sourceActorId: message.sourceActorId,
      targetActorId: message.targetActorId,
      audience: messageAudienceOf(message.kind),
      content: message.content,
    },
  }));

  const memoryParts = Object.fromEntries(
    memories.flatMap((memory) => [
      [`memories/${memoryFileName(memory.name)}.json`, memory as unknown as JsonValue],
      [
        `memories/${memoryFileName(memory.name)}.meta.json`,
        {
          id: memory.id,
          ownerType: memory.ownerType,
          ownerId: memory.ownerId,
          name: memory.name,
          contextUsageRatio: memory.contextUsageRatio,
          messageCount: memory.messages.length,
        } as JsonValue,
      ],
    ]),
  );

  const actionOrderParts = actionOrders.map((order, index) => ({
    status: order.status,
    snapshot: order.snapshot,
    createdAt: order.createdAt.toISOString(),
    completedAt: order.completedAt === null ? null : order.completedAt.toISOString(),
    turns: (actionOrderTurns[index] ?? []).map((turn) => ({
      kind: turn.kind,
      subjectId: turn.subjectId,
      subjectName: turn.subjectName,
      stageId: turn.stageId,
      clock: turn.clock,
      at: turn.at.toISOString(),
    })),
  }));

  const snapshot = await saveSnapshot({
    root: options.root,
    user: state.game.ownerUsername,
    game: state.game.slug,
    snapshotId: `${formatSnapshotId(now)}-v${state.game.version}`,
    world: state as unknown as JsonValue,
    session,
    parts: {
      "game.json": state.game as unknown as JsonValue,
      "messages.json": state.messages as unknown as JsonValue,
      "action-orders.json": { orders: actionOrderParts } as unknown as JsonValue,
      "actor-controls.json": {
        controls: actorControls.map((control) => ({
          actorId: control.actorId,
          createdAt: control.createdAt.toISOString(),
          updatedAt: control.updatedAt.toISOString(),
        })),
      } as unknown as JsonValue,
      ...memoryParts,
    },
    action: options.action ?? "snapshot",
    source: "db",
    gameId: state.game.id,
    dbVersion: state.game.version,
    contentVersion: state.game.contentVersion,
    now,
  });

  return { state, snapshot };
}
