/**
 * 手动清待执行计划行：超过给定年龄仍未被消费的 `planning` / `ready` 行。
 *
 * 真实回合先在独立事务落下就绪行、再由落账事务消费；两步之间进程崩掉会留下孤儿行，
 * 这里只按 `created_at` 查出来与删掉。计划不自动归档、不自动续跑，保留多久由调用方给。
 *
 * 默认只报告；`--apply` 才真删。有行超过报警线时以退出码 1 结束，供定时任务报警。
 */

import { openDatabase } from "../src/db/connect";

const UNIT_WORDS: Record<string, string> = {
  s: "seconds",
  m: "minutes",
  h: "hours",
  d: "days",
};

const DEFAULT_AGE = "1d";

type StatusCount = { status: string; count: string };
type PlanRow = {
  id: string;
  kind: string;
  status: string;
  subject_name: string;
  at: Date;
};

type Args = {
  apply: boolean;
  olderThan: { text: string; interval: string };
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

/** `1d` / `12h` / `45m` / `90s`；不带单位的按天。 */
function parseAge(text: string, flag: string): { text: string; interval: string } {
  const matched = /^(\d+)([smhd])?$/.exec(text.trim());
  if (matched === null) {
    throw new Error(`${flag} 需要形如 1d / 12h / 90s 的时长`);
  }
  const count = Number(matched[1]);
  if (!Number.isInteger(count) || count <= 0) {
    throw new Error(`${flag} 的时长必须为正整数`);
  }
  const unit = matched[2] ?? "d";
  return { text, interval: `${count} ${UNIT_WORDS[unit]}` };
}

function parseOptions(): Args {
  const olderThan = option("--older-than");
  const warnAge = option("--warn-age");
  return {
    apply: process.argv.includes("--apply"),
    olderThan: parseAge(olderThan ?? DEFAULT_AGE, "--older-than"),
    warnAge: parseAge(warnAge ?? DEFAULT_AGE, "--warn-age"),
  };
}

function printHelp(): void {
  console.log(`用法：plans-prune [选项]

  --older-than <age>  只处理 createdAt 早于它的计划行（默认 ${DEFAULT_AGE}；1d / 12h / 90s，不带单位按天）
  --warn-age <age>    报警线，默认 ${DEFAULT_AGE}；有行超过它以退出码 1 结束
  --apply             真删；不给只报告
  -h, --help          显示本帮助

两种状态都在范围内：没消费掉的 planning / ready 行都算待执行凭据。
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

  try {
    const total = await pool.query<{ total: string }>(
      "SELECT count(*)::text AS total FROM turn_plans",
    );
    const byStatus = await pool.query<StatusCount>(
      `SELECT status, count(*)::text AS count FROM turn_plans GROUP BY status ORDER BY status`,
    );

    const selected = await pool.query<StatusCount>(
      `SELECT status, count(*)::text AS count
         FROM turn_plans
        WHERE created_at < now() - $1::interval
        GROUP BY status
        ORDER BY status`,
      [options.olderThan.interval],
    );
    const oldCount = sum(selected.rows);
    const oldest = await pool.query<PlanRow>(
      `SELECT id, kind, status, subject_name, created_at AS at
         FROM turn_plans
        WHERE created_at < now() - $1::interval
        ORDER BY at
        LIMIT 5`,
      [options.olderThan.interval],
    );

    let deleted = 0;
    if (options.apply && oldCount > 0) {
      const result = await pool.query(
        `DELETE FROM turn_plans
          WHERE created_at < now() - $1::interval
          RETURNING id`,
        [options.olderThan.interval],
      );
      deleted = result.rowCount ?? 0;
    }

    // 报警线在删除之后量：`--apply` 清干净了就不该再报。
    const warnRows = await pool.query<{ count: string }>(
      `SELECT count(*)::text AS count
         FROM turn_plans
        WHERE created_at < now() - $1::interval`,
      [options.warnAge.interval],
    );
    const warnCount = Number(warnRows.rows[0]?.count ?? 0);

    console.log(
      JSON.stringify({
        ok: true,
        action: "plans-prune",
        apply: options.apply,
        total: Number(total.rows[0]?.total ?? 0),
        byStatus: counts(byStatus.rows),
        old: {
          age: options.olderThan.text,
          count: oldCount,
          byStatus: counts(selected.rows),
          // 最先到期的几条。
          sample: oldest.rows.map((row) => ({ ...row, at: row.at.toISOString() })),
        },
        deleted,
        warn: { age: options.warnAge.text, count: warnCount },
      }),
    );
    if (!options.apply && oldCount > 0) {
      console.log(JSON.stringify({ hint: "加 --apply 才会真删" }));
    }
    if (warnCount > 0) {
      console.error(
        `超过 ${options.warnAge.text} 的待执行计划有 ${warnCount} 行；清理用 --older-than ${options.warnAge.text} --apply`,
      );
      process.exitCode = 1;
    }
  } finally {
    await pool.end();
  }
}

main().catch((error: unknown) => {
  console.error(JSON.stringify({ ok: false, action: "plans-prune", error: String(error) }));
  process.exit(2);
});
