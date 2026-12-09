/**
 * 牌库的整理规则：三个自由容器、按卡片 id 对齐。
 *
 * 这里只有纯函数：牌库是客户端的视图状态，不改引擎、不落盘。三行没有分类语义，
 * 卡片可以放到任意一行。牌里不装「我」——主角是舞台画布上的一张卡。
 */

/** 行号；行本身没有名字，也不绑定任何类别。行数就是这个数组的长度。 */
export const DECK_ROW_MARKS = ["I", "II", "III"] as const;

/** 牌库的行数：只是能把牌摊开的三处地方，没有分类语义。 */
const DECK_ROW_COUNT = DECK_ROW_MARKS.length;

/** 拖动时行里的临时占位 id；只活在预览里，不落到 `useDeck` 的正式牌库。 */
export const DRAG_PLACEHOLDER_ID = "__drag_placeholder__";

/** 手牌这一行的 droppable id；牌库的三行用 `DECK_ROW_DROP_PREFIX`。 */
export const HAND_ROW_DROP_ID = "hand-row";

/** 手牌拖到左下角某一行按钮时的 droppable id 前缀。 */
export const HAND_ROW_DROP_PREFIX = "hand-row-";

/**
 * 牌库只认 id：这张牌怎么画、能干什么由 `Card` 决定（见 `card.ts`）。
 *
 * 行里存的、拖拽 id、占位之后要填回去的都只是它，所以加牌种不用动整理规则。
 */
export type DeckCard = { id: string };

/** 三行卡片 id；行内顺序就是玩家整理出来的顺序。 */
export type DeckRows = string[][];

function emptyRows(): DeckRows {
  return Array.from({ length: DECK_ROW_COUNT }, () => []);
}

/** 行与顺序都没变时返回 true；拖拽悬停会高频触发，用它挡掉无意义的 setState。 */
export function sameRows(a: DeckRows, b: DeckRows): boolean {
  if (a.length !== b.length) {
    return false;
  }
  return a.every((row, index) => {
    const other = b[index] ?? [];
    return row.length === other.length && row.every((id, at) => id === other[at]);
  });
}

/** 初始牌库：不分类，全部放进第一行。 */
export function defaultRows(cards: readonly DeckCard[]): DeckRows {
  const rows = emptyRows();
  rows[0] = cards.map((card) => card.id);
  return rows;
}

/**
 * 投影重读之后的重新对齐。
 *
 * 保留玩家已经排好的行与顺序；消失的牌移除；新牌追加到第一行。
 */
export function reconcile(rows: DeckRows, cards: readonly DeckCard[]): DeckRows {
  const known = new Set(cards.map((card) => card.id));
  const seen = new Set<string>();
  const next: DeckRows = Array.from({ length: DECK_ROW_COUNT }, (_, index) =>
    (rows[index] ?? []).filter((id) => {
      if (seen.has(id)) {
        return false;
      }
      if (known.has(id)) {
        seen.add(id);
        return true;
      }
      return false;
    }),
  );

  const first = next[0];
  if (first === undefined) {
    return next;
  }
  for (const card of cards) {
    if (seen.has(card.id)) {
      continue;
    }
    seen.add(card.id);
    first.push(card.id);
  }
  return next;
}

/**
 * 钉在第一行的牌：整理规则不知道牌种，钉哪些由调用方按 id 给出。
 *
 * 本来就在第一行的保持原位；跑到别行的收回来，按原来的先后接在第一行末尾。
 */
export function pinFirstRow(rows: DeckRows, pinned: ReadonlySet<string>): DeckRows {
  if (pinned.size === 0) {
    return rows;
  }
  const stray = rows.flatMap((row, index) =>
    index === 0 ? [] : row.filter((id) => pinned.has(id)),
  );
  if (stray.length === 0) {
    return rows;
  }
  const next = rows.map((row, index) =>
    index === 0 ? [...row] : row.filter((id) => !pinned.has(id)),
  );
  next[0] = [...(next[0] ?? []), ...stray];
  return next;
}

/**
 * 把一张卡移到某一行某个位置。
 *
 * `toIndex` 是**移动前**目标行里的插入位置（落在一张卡左边就是那张卡的下标，
 * 右边就是下标 + 1）；同一行里往后挪时，先移除再插入会让下标左移一位，这里
 * 统一扣掉，调用方不用自己算。
 */
export function moveCard(rows: DeckRows, id: string, toRow: number, toIndex: number): DeckRows {
  const fromRow = rows.findIndex((row) => row.includes(id));
  if (fromRow === -1) {
    return rows;
  }
  const fromIndex = rows[fromRow]?.indexOf(id) ?? -1;
  if (fromIndex === -1) {
    return rows;
  }
  const targetRow = clamp(toRow, 0, DECK_ROW_COUNT - 1);
  const next = rows.map((row) => [...row]);
  next[fromRow]?.splice(fromIndex, 1);

  let index = toIndex;
  if (fromRow === targetRow && fromIndex < toIndex) {
    index -= 1;
  }
  const target = next[targetRow] ?? [];
  next[targetRow] = insertAt(target, id, index);
  return next;
}

function insertAt(row: string[], id: string, index: number): string[] {
  const at = clamp(index, 0, row.length);
  return [...row.slice(0, at), id, ...row.slice(at)];
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

/**
 * 按卡片中心算插入位置：拖着的卡中心落在哪两张卡的中心之间，就插到那里。
 *
 * `current` 是原来所在的插入位（行内第几张之前）；给一点回滞，避免中心压线时
 * 占位在两张卡之间来回跳。没有 `current`（跨行）时不设回滞。
 */
export function insertionIndex(
  centers: readonly number[],
  centerX: number,
  current?: number,
  hysteresis = 6,
): number {
  const at = centers.findIndex((center) => center > centerX);
  const next = at === -1 ? centers.length : at;
  if (current === undefined || next === current) {
    return next;
  }
  if (next > current) {
    const boundary = centers[next - 1];
    if (boundary !== undefined && centerX < boundary + hysteresis) {
      return current;
    }
  } else {
    const boundary = centers[next];
    if (boundary !== undefined && centerX > boundary - hysteresis) {
      return current;
    }
  }
  return next;
}

/** 行容器的 droppable id 前缀；拖到行空白处就是追加到行末。 */
export const DECK_ROW_DROP_PREFIX = "row-";

export type DeckDrop = { row: number; index: number };

/**
 * 把 dnd-kit 的 over id 翻成落点：
 * `row-n` 是行容器（追加到行末），其它就是某张卡的 id（插到它前面）。
 */
export function resolveDrop(rows: DeckRows, overId: string): DeckDrop | null {
  if (overId.startsWith(DECK_ROW_DROP_PREFIX)) {
    const row = Number(overId.slice(DECK_ROW_DROP_PREFIX.length));
    if (!Number.isInteger(row) || row < 0 || row >= DECK_ROW_COUNT) {
      return null;
    }
    return { row, index: rows[row]?.length ?? 0 };
  }
  const row = rows.findIndex((ids) => ids.includes(overId));
  if (row === -1) {
    return null;
  }
  return { row, index: rows[row]?.indexOf(overId) ?? 0 };
}
