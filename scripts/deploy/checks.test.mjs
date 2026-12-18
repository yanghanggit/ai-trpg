import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { DeployUsageError, parseDeployArgs } from "./args.mjs";
import {
  checkNodeVersion,
  classifyDbCheckFailure,
  evaluateBaseFindings,
  isPlaceholderValue,
  parseDotEnvContent,
  parseMinNodeMajor,
  parseSharedPorts,
  resolveServicePorts,
  summarizeFindings,
} from "./checks.mjs";
import { PREPARE_STEPS, parseJsonOutput } from "./commands.mjs";

describe("parseDeployArgs", () => {
  it("accepts check and prepare", () => {
    assert.deepEqual(parseDeployArgs(["check"]), { mode: "check", help: false });
    assert.deepEqual(parseDeployArgs(["prepare"]), { mode: "prepare", help: false });
  });

  it("treats --help anywhere as help", () => {
    assert.deepEqual(parseDeployArgs(["--help"]), { mode: null, help: true });
    assert.deepEqual(parseDeployArgs(["check", "-h"]), { mode: null, help: true });
  });

  it("rejects unknown or missing arguments with usage code", () => {
    for (const argv of [[], ["deploy"], ["check", "extra"], ["--json"]]) {
      assert.throws(
        () => parseDeployArgs(argv),
        (error) => error instanceof DeployUsageError && error.exitCode === 2,
      );
    }
  });
});

describe("node version", () => {
  it("parses engines range and compares majors", () => {
    assert.equal(parseMinNodeMajor(">=22"), 22);
    assert.equal(parseMinNodeMajor("^20.0.0"), 20);
    assert.equal(parseMinNodeMajor(undefined), null);
    assert.equal(checkNodeVersion("22.11.0", 22).ok, true);
    assert.equal(checkNodeVersion("20.19.0", 22).ok, false);
    assert.equal(checkNodeVersion("v22.1.0", 22).ok, true);
  });
});

describe(".env parsing", () => {
  it("parses comments, quotes and export prefix", () => {
    const parsed = parseDotEnvContent(
      [
        "# comment",
        "PORT=9001",
        'VITE_API_BASE_URL="http://example.test"',
        "export CORS_ORIGINS='*'",
        "BAD_LINE",
      ].join("\n"),
    );
    assert.deepEqual(parsed, {
      PORT: "9001",
      VITE_API_BASE_URL: "http://example.test",
      CORS_ORIGINS: "*",
    });
  });

  it("detects placeholder values", () => {
    assert.equal(isPlaceholderValue("postgresql://<user>@127.0.0.1/db"), true);
    assert.equal(isPlaceholderValue("postgresql://app@127.0.0.1/db"), false);
    assert.equal(isPlaceholderValue(""), false);
  });
});

describe("ports", () => {
  const sharedSource = [
    "export const DEFAULT_SERVER_PORT = 19001;",
    "export const DEFAULT_WEB_PORT = 19002;",
    "export const DEFAULT_EMBEDDING_PORT = 19003;",
  ].join("\n");

  it("reads default ports from shared source and lets env override", () => {
    const ports = parseSharedPorts(sharedSource);
    assert.deepEqual(ports, { server: 19001, web: 19002, embedding: 19003 });
    assert.deepEqual(resolveServicePorts({}, ports).ports, [
      { name: "服务端", envKey: "PORT", port: 19001 },
      { name: "embedding 服务", envKey: "EMBEDDING_PORT", port: 19003 },
    ]);
    assert.deepEqual(resolveServicePorts({ PORT: "19101", EMBEDDING_PORT: "19102" }, ports).ports, [
      { name: "服务端", envKey: "PORT", port: 19101 },
      { name: "embedding 服务", envKey: "EMBEDDING_PORT", port: 19102 },
    ]);
  });

  it("reports invalid port values instead of probing them", () => {
    const result = resolveServicePorts({ PORT: "abc", EMBEDDING_PORT: "70000" }, {});
    assert.deepEqual(result.ports, []);
    assert.equal(result.errors.length, 2);
  });
});

describe("evaluateBaseFindings", () => {
  const goodEnv = {
    DATABASE_URL: "postgresql://app@127.0.0.1:5432/ai_trpg",
    DEEPSEEK_API_KEY: "key",
    ADMIN_TOKEN: "token",
    VITE_ADMIN_TOKEN: "token",
    CORS_ORIGINS: "https://example.test",
  };

  it("passes with a complete env", () => {
    const findings = evaluateBaseFindings({
      env: goodEnv,
      envFileExists: true,
      nodeVersion: "22.11.0",
      enginesNode: ">=22",
      sharedPorts: { server: 19001, embedding: 19003 },
      totalMemoryBytes: 8 * 1024 ** 3,
    });
    assert.deepEqual(summarizeFindings(findings), { errors: 0, warnings: 0, oks: 3 });
  });

  it("fails on missing database url, old node and invalid ports with hints", () => {
    const findings = evaluateBaseFindings({
      env: { PORT: "bad" },
      envFileExists: false,
      nodeVersion: "20.1.0",
      enginesNode: ">=22",
      sharedPorts: {},
      totalMemoryBytes: 2 * 1024 ** 3,
    });
    const summary = summarizeFindings(findings);
    assert.equal(summary.errors, 3);
    const dbFinding = findings.find((finding) => finding.name === "DATABASE_URL");
    assert.match(dbFinding.hint, /cp \.env\.example \.env/);
    assert.equal(findings.find((finding) => finding.name === "Node.js").status, "fail");
    assert.equal(findings.find((finding) => finding.name === "端口配置").status, "fail");
    assert.equal(findings.find((finding) => finding.name === "系统内存").status, "warn");
  });

  it("fails on placeholder database url", () => {
    const findings = evaluateBaseFindings({
      env: { ...goodEnv, DATABASE_URL: "postgresql://<user>@127.0.0.1/ai_trpg" },
      envFileExists: true,
      nodeVersion: "22.11.0",
      enginesNode: ">=22",
      sharedPorts: { server: 19001, embedding: 19003 },
      totalMemoryBytes: 8 * 1024 ** 3,
    });
    const finding = findings.find((item) => item.name === "DATABASE_URL");
    assert.equal(finding.status, "fail");
    assert.match(finding.hint, /<user>/);
  });

  it("warns on occupied ports, missing .env, admin token mismatch and wildcard cors", () => {
    const findings = evaluateBaseFindings({
      env: {
        DATABASE_URL: goodEnv.DATABASE_URL,
        ADMIN_TOKEN: "a",
        VITE_ADMIN_TOKEN: "b",
        CORS_ORIGINS: "*",
      },
      envFileExists: false,
      nodeVersion: "22.11.0",
      enginesNode: ">=22",
      sharedPorts: { server: 19001, embedding: 19003 },
      totalMemoryBytes: 8 * 1024 ** 3,
      occupiedPorts: { 19001: true },
    });
    const byName = Object.fromEntries(findings.map((finding) => [finding.name, finding]));
    assert.equal(byName["根目录 .env"].status, "warn");
    assert.equal(byName["服务端端口"].status, "warn");
    assert.equal(byName.VITE_ADMIN_TOKEN.status, "warn");
    assert.equal(byName.CORS_ORIGINS.status, "warn");
    assert.equal(byName.DEEPSEEK_API_KEY.status, "warn");
  });
});

describe("failure classification", () => {
  it("points missing schema/extension failures at migration and pgvector", () => {
    const hint = classifyDbCheckFailure('relation "app_meta" does not exist');
    assert.match(hint, /pnpm db:migrate/);
    assert.match(hint, /pgvector/);
  });

  it("points connection failures at DATABASE_URL and PostgreSQL", () => {
    const hint = classifyDbCheckFailure("connect ECONNREFUSED 127.0.0.1:5432");
    assert.match(hint, /DATABASE_URL/);
    assert.match(hint, /PostgreSQL/);
  });
});

describe("json output parsing", () => {
  it("ignores pnpm script echo before JSON", () => {
    const parsed = parseJsonOutput(
      '$ pnpm -C apps/embedding exec tsx scripts/download-model.ts --check\n{"ok":false,"error":"missing model"}',
    );
    assert.deepEqual(parsed, { ok: false, error: "missing model" });
    assert.equal(parseJsonOutput("not json"), undefined);
  });
});

describe("prepare steps", () => {
  it("runs only non-destructive maintenance steps in order", () => {
    assert.deepEqual(
      PREPARE_STEPS.map((step) => step.command),
      ["install", "db:migrate", "db:check", "embedding:download", "build"],
    );
    assert.equal(
      PREPARE_STEPS.some((step) => step.command.includes("demo")),
      false,
    );
    assert.equal(
      PREPARE_STEPS.some((step) => step.command.includes("reset")),
      false,
    );
    assert.deepEqual(PREPARE_STEPS[0].args, ["--frozen-lockfile"]);
  });
});
