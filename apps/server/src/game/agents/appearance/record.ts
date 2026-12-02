import type { Database } from "../../../db/pool";
import type { TraceContext } from "../../../debug/trace";
import { GameError } from "../../errors";
import { appearanceChangeText, renderAppearanceChange } from "../../kernel/observation-text";
import { appendCustomStageObservation, appendSelfObservation } from "../../observations";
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
  text: string;
  /** 是否把这次可见变化写进观察：广播策略归调用方。 */
  notify: boolean;
  /** 这段文本来自历史快照（没有调用模型）。 */
  reused: boolean;
  trace?: TraceContext;
};

/**
 * 落账：写回一条当前外观，`notify` 且文本确实变了时才广播。
 *
 * 一个事务：锁游戏、旧记录标为已取代、写新记录、可选广播、递增 game version。
 * 广播与落账因此要么一起发生、要么都不发生，不存在「外观变了但没人被通知」的中间态。
 *
 * 写之前在同一事务里再比一次 key 与文本：并发生成的同一张快照若连文本都相同，
 * 后到的那次不再落账——它的广播判定本来也是「文本没变」，不会丢事件。
 * key 相同而文本不同，说明两次渲染各出了一个版本：两条都保留，各自按文本是否
 * 变化决定要不要广播。串行的穿 / 脱 / 穿不受影响，每次都变文本，每次都广播。
 *
 * 外观变化是可见事实：自己一条用「你」，旁人各一条用观察者相对的引用，都不带真名。
 * 文本逐字相同时不广播——key 变了不等于旁人看到的样子变了。
 */
export async function writeAppearanceSnapshot(
  db: Database,
  write: AppearanceSnapshot,
): Promise<{ text: string; written: boolean }> {
  const { subject, text, notify, reused, trace } = write;
  const { state, actor, stage, styleHash, inputMessage, worn, key } = subject;
  const now = new Date();
  const input: AppearanceInput = {
    source: "runtime",
    // provider 契约尚未暴露模型名；先留空，不为审计改 LLM 基建。
    model: null,
    key,
    styleHash,
    contentVersion: state.game.contentVersion,
    form: actor.signature.form,
    worn,
    conditionsKey: actor.conditions.key,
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
      return { text: previous.text, written: false };
    }
    await recordAppearance(tx, {
      gameId: state.game.id,
      actorId: actor.id,
      text,
      key,
      input,
      now,
    });
    // 隐匿中的外观变化不广播：旁人看不见当事人，也就不存在「外观变了」这条事实。
    if (notify && !actor.concealed && text !== previous?.text) {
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
      // 公共事件流同样落一行：外观变化是世界事实，客户端要能凭它做后续处理
      // （例如刷新立绘）。与记忆同一条事务、同一个条件——不广播的那次不写。
      await appendPublicMessage(tx, state.game.id, actor.id, {
        kind: "appearance",
        stageId: stage.id,
        visibility: "stage",
        // 记忆那条带「# 舞台动态」的标题（给人读段落用），公共事件流是一行句子——
        // 与 say / pickup 那些同一种写法，不带标题。
        content: `${actor.name}的可见外观变了：${text}`,
      });
    }
    await bumpGameVersion(tx, state.game.id, now);
    return { text, written: true };
  });
}
