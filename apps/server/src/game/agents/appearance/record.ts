import type { Database } from "../../../db/pool";
import type { TraceContext } from "../../../var-files/trace";
import { GameError } from "../../errors";
import { appearanceChangeText, renderAppearanceChange } from "../../kernel/observation-text/action";
import { appendCustomStageObservation } from "../../observations/broadcast";
import { appendSelfObservation, appendStageMemory } from "../../observations/direct";
import {
  type AppearanceInput,
  currentAppearance,
  recordAppearance,
} from "../../persistence/appearances";
import { appendPublicMessage } from "../../persistence/game-messages";
import { bumpGameVersion, lockGameRow } from "../../persistence/games";
import type { AppearanceSubject } from "./subject";

/** 落账要写的东西：新外观 + 生成它的输入快照 + 广播策略。 */
export type AppearanceSnapshot = {
  subject: AppearanceSubject;
  /** 输入哈希，由渲染器指纹、样式包与任务文本算出。 */
  key: string;
  /** 产出这段文本的渲染器。 */
  rendererId: string;
  text: string;
  /** 是否把这次可见变化写进观察：广播策略归调用方。 */
  notify: boolean;
  /** 这段文本来自历史快照（没有调用渲染器）。 */
  reused: boolean;
  trace?: TraceContext;
};

/**
 * 落账：一个事务里锁游戏、取代旧当前行、写新行、按 `notify` 广播、递增版本。
 *
 * key 与文本都相同的重复写入不再落账；文本逐字相同时不广播。
 * 广播是自己一条用「你」、旁人各一条观察者相对的引用，都不带真名。
 */
export async function writeAppearanceSnapshot(
  db: Database,
  write: AppearanceSnapshot,
): Promise<{ text: string; written: boolean; notified: boolean }> {
  const { subject, text, notify, reused, trace, key, rendererId } = write;
  const { state, actor, stage } = subject;
  const { styleHash, form, worn, statusEffects, visibleState, task: inputMessage } = subject.input;
  const now = new Date();
  const input: AppearanceInput = {
    source: "runtime",
    // provider 契约尚未暴露模型名；先留空，不为审计改 LLM 基建。
    model: null,
    renderer: rendererId,
    key,
    styleHash,
    contentVersion: state.game.contentVersion,
    form,
    worn,
    statusEffects,
    visibleState,
    inputMessage,
    reused,
  };

  return db.transaction(async (tx) => {
    const game = await lockGameRow(tx, state.game.id);
    if (!game) {
      throw new GameError("not_found", `游戏不存在: ${state.game.id}`);
    }
    if (game.status !== "active") {
      throw new GameError("invalid_state", `游戏已结束，不能更新外观: ${game.status}`);
    }
    const previous = await currentAppearance(tx, actor.signature.id);
    if (previous?.key === key && previous.text === text) {
      return { text: previous.text, written: false, notified: false };
    }
    await recordAppearance(tx, {
      gameId: state.game.id,
      actorId: actor.id,
      signatureId: actor.signature.id,
      text,
      key,
      input,
      now,
    });
    const notified = notify && text !== previous?.text;
    if (notified) {
      // 舞台全知：隐匿只跳过下面的广播。
      await appendStageMemory(
        tx,
        state.game.id,
        stage.id,
        `# 舞台事件\n${actor.name}的可见外观变了：\n${text}`,
        { eventKind: "appearance", targetActorId: actor.id },
        trace,
      );
      if (!actor.concealed) {
        await appendSelfObservation(
          tx,
          state.game.id,
          stage.id,
          actor.id,
          appearanceChangeText("你", text),
          {},
          trace,
        );
        await appendCustomStageObservation(
          tx,
          state.game.id,
          stage.id,
          actor.id,
          (_observerId, address) => renderAppearanceChange(address(actor.id), text, stage.id),
          trace,
        );
        // 公共事件流一行无标题，供客户端做后续处理（如刷新立绘）。
        await appendPublicMessage(tx, state.game.id, actor.id, {
          kind: "appearance",
          stageId: stage.id,
          // 记忆那条带「# 舞台动态」的标题（给人读段落用），公共事件流是一行句子——
          // 与 say / pickup 那些同一种写法，不带标题。
          content: `${actor.name}的可见外观变了：${text}`,
        });
      }
    }
    await bumpGameVersion(tx, state.game.id, now);
    return { text, written: true, notified };
  });
}
