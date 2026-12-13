/**
 * 手动清作业行：孤儿（局已删）与超过给定年龄的终态作业。
 *
 * 作业表不挂外键（`gameId` 在 payload 里），删局不会级联清作业；也不自动归档——
 * 保留多久由调用方给，脚本只负责查出来与按这次的选择删掉。
 *
 * 默认只报告；`--apply` 才真删。有终态行超过报警线时以退出码 1 结束，供定时任务报警。
 */

import { openDatabase } from "../src/db/connect";

/** 可清的只有终态行；`pending` / `running` 永远不在选择范围内。 */
const TERMINAL = ["succeeded", "failed", "canceled"] as const;
type Terminal = (typeof TERMINAL)[number];

const UNIT_WORDS: Record<string, string> = {
  s: "seconds",
  m: "minutes",
  h: "hours",
  d: "days",
};

const DEFAULT_WARN_AGE = "30d";

type StatusCount = { status: string; count: string };
type JobRow = { id: string; kind: string; queue: string; status: string; at: Date };

type Options = {
  apply: boolean;
  /** null 表示这次不按年龄选。 */
  olderThan: { text: string; interval: string } | null;
  statuses: readonly Terminal[];
  warnAge: { text: string; interval: string };
};

function option(name: string): string | undefined {
  const index = process.argv.indexOf(name);
  if (index < 0) {
    return undefined;
  }
  const value = process.argv[index + 1];
  if (value === undefined || value.startsWith("--")) {
    throw new Error(`${name} 需要一个值`);
  }
  return value;
}

/** `30d` / `12h` / `45m` / `90s`；不带单位的按天。 */
function parseAge(text: string, flag: string): { text: string; interval: string } {
  const matched = /^(\d+)([smhd])?$/.exec(text.trim());
  if (matched === null) {
    throw new Error(`${flag} 需要形如 30d / 12h / 90s 的时长`);
  }
  const amount = Number(matched[1]);
  if (!Number.isInteger(amount) || amount <= 0) {
    throw new Error(`${flag} 的时长必须为正整数`);
  }
  const unit = matched[2] ?? "d";
  return { text, interval: `${amount} ${UNIT_WORDS[unit]}` };
}

function parseStatuses(raw: string | undefined): readonly Terminal[] {
  if (raw === undefined) {
    return TERMINAL;
  }
  const wanted = raw
    .split(",")
    .map((item) => item.trim())
    .filter((item) => item.length > 0);
  const rejected = wanted.filter((item) => !(TERMINAL as readonly string[]).includes(item));
  if (wanted.length === 0 || rejected.length > 0) {
    throw new Error(`--status 只收 ${TERMINAL.join(" / ")}，收到: ${raw}`);
  }
  return wanted as readonly Terminal[];
}

function parseOptions(): Options {
  const olderThan = option("--older-than");
  const warnAge = option("--warn-age");
  return {
    apply: process.argv.includes("--apply"),
    olderThan: olderThan === undefined ? null : parseAge(olderThan, "--older-than"),
    statuses: parseStatuses(option("--status")),
    warnAge: parseAge(warnAge ?? DEFAULT_WARN_AGE, "--warn-age"),
  };
}

function printHelp(): void {
  console.log(`用法：jobs-prune [选项]

  --older-than <age>  只处理终态时间早于它的作业（30d / 12h / 90s，不带单位按天）
  --status <list>     限定状态，逗号分隔（默认 ${TERMINAL.join(",")}）
  --warn-age <age>    报警线，默认 ${DEFAULT_WARN_AGE}；有终态行超过它以退出码 1 结束
  --apply             真删；不给只报告
  -h, --help          显示本帮助

孤儿（局已删）始终在报告与删除范围内，与 --older-than 无关。
退出码：0 干净；1 超过报警线；2 参数或连接失败。`);
}

function sum(rows: readonly StatusCount[]): number {
  return rows.reduce((total, row) => total + Number(row.count), 0);
}

function counts(rows: readonly StatusCount[]): Record<string, number> {
  return Object.fromEntries(rows.map((row) => [row.status, Number(row.count)]));
}

async function main(): Promise<void> {
  if (process.argv.includes("--help") || process.argv.includes("-h")) {
    printHelp();
    return;
  }
  const options = parseOptions();
  const { pool } = openDatabase();
  const statuses = [...options.statuses];

  try {
    const total = await pool.query<{ total: string }>("SELECT count(*)::text AS total FROM jobs");
    const byStatus = await pool.query<StatusCount>(
      `SELECT status, count(*)::text AS count FROM jobs GROUP BY status ORDER BY status`,
    );

    const orphanRows = await pool.query<StatusCount>(
      `SELECT status, count(*)::text AS count
         FROM jobs j
        WHERE j.payload ? 'gameId'
          AND NOT EXISTS (
            SELECT 1 FROM games g WHERE g.id::text = j.payload ->> 'gameId'
          )
        GROUP BY status
        ORDER BY status`,
    );
    const orphanCount = sum(orphanRows.rows);

    let oldRows: StatusCount[] = [];
    let sample: JobRow[] = [];
    if (options.olderThan !== null) {
      const selected = await pool.query<StatusCount>(
        `SELECT status, count(*)::text AS count
           FROM jobs
          WHERE status = ANY($1)
            AND coalesce(finished_at, updated_at) < now() - $2::interval
          GROUP BY status
          ORDER BY status`,
        [statuses, options.olderThan.interval],
      );
      oldRows = selected.rows;
      const oldest = await pool.query<JobRow>(
        `SELECT id, kind, queue, status, coalesce(finished_at, updated_at) AS at
           FROM jobs
          WHERE status = ANY($1)
            AND coalesce(finished_at, updated_at) < now() - $2::interval
          ORDER BY at
          LIMIT 5`,
        [statuses, options.olderThan.interval],
      );
      sample = oldest.rows;
    }
    const oldCount = sum(oldRows);

    let deletedOrphans = 0;
    let deletedOld = 0;
    if (options.apply && orphanCount > 0) {
      const result = await pool.query(
        `DELETE FROM jobs j
          WHERE j.payload ? 'gameId'
            AND NOT EXISTS (
              SELECT 1 FROM games g WHERE g.id::text = j.payload ->> 'gameId'
            )
          RETURNING j.id`,
      );
      deletedOrphans = result.rowCount ?? 0;
    }
    if (options.apply && options.olderThan !== null && oldCount > 0) {
      const result = await pool.query(
        `DELETE FROM jobs
          WHERE status = ANY($1)
            AND coalesce(finished_at, updated_at) < now() - $2::interval
          RETURNING id`,
        [statuses, options.olderThan.interval],
      );
      deletedOld = result.rowCount ?? 0;
    }

    // 报警线在删除之后量：`--apply` 清干净了就不该再报。
    const warnRows = await pool.query<{ count: string }>(
      `SELECT count(*)::text AS count
         FROM jobs
        WHERE status = ANY($1)
          AND coalesce(finished_at, updated_at) < now() - $2::interval`,
      [statuses, options.warnAge.interval],
    );
    const warnCount = Number(warnRows.rows[0]?.count ?? 0);

    console.log(
      JSON.stringify({
        ok: true,
        action: "jobs-prune",
        apply: options.apply,
        total: Number(total.rows[0]?.total ?? 0),
        byStatus: counts(byStatus.rows),
        orphans: { count: orphanCount, byStatus: counts(orphanRows.rows) },
        old:
          options.olderThan === null
            ? null
            : {
                age: options.olderThan.text,
                statuses,
                count: oldCount,
                byStatus: counts(oldRows),
                // 最先到期的几条。
                sample: sample.map((row) => ({ ...row, at: row.at.toISOString() })),
              },
        deleted: { orphans: deletedOrphans, old: deletedOld },
        warn: { age: options.warnAge.text, count: warnCount },
      }),
    );
    if (!options.apply && orphanCount + oldCount > 0) {
      console.log(JSON.stringify({ hint: "加 --apply 才会真删" }));
    }
    if (warnCount > 0) {
      const scope = statuses.length === TERMINAL.length ? "终态" : statuses.join("/");
      console.error(
        `超过 ${options.warnAge.text} 的${scope}作业有 ${warnCount} 行；清理用 --older-than ${options.warnAge.text} --apply`,
      );
      process.exitCode = 1;
    }
  } finally {
    await pool.end();
  }
}

main().catch((error: unknown) => {
  console.error(JSON.stringify({ ok: false, action: "jobs-prune", error: String(error) }));
  process.exit(2);
});
