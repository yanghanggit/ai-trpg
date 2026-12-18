/** 部署预检的纯判定（无 I/O）。 */

export function parseMinNodeMajor(spec) {
  if (typeof spec !== "string") {
    return null;
  }
  const match = spec.match(/(\d+)/);
  return match ? Number(match[1]) : null;
}

export function checkNodeVersion(current, minMajor) {
  const match = String(current ?? "").match(/^v?(\d+)/);
  if (!match) {
    return { ok: false, major: null, minMajor };
  }
  const major = Number(match[1]);
  return { ok: major >= minMajor, major, minMajor };
}

export function parseDotEnvContent(content) {
  const result = {};
  for (const line of String(content ?? "").split(/\r?\n/)) {
    const trimmed = line.trim();
    if (trimmed === "" || trimmed.startsWith("#")) {
      continue;
    }
    const body = trimmed.startsWith("export ") ? trimmed.slice(7).trim() : trimmed;
    const separator = body.indexOf("=");
    if (separator === -1) {
      continue;
    }
    const key = body.slice(0, separator).trim();
    if (key === "") {
      continue;
    }
    const raw = body.slice(separator + 1).trim();
    result[key] = raw.replace(/^["']|["']$/g, "");
  }
  return result;
}

export function isPlaceholderValue(value) {
  return typeof value === "string" && /<[^<>\s]+>/.test(value);
}

export function parseSharedPorts(source) {
  const ports = {};
  for (const match of String(source ?? "").matchAll(/DEFAULT_(\w+)_PORT\s*=\s*(\d+)/g)) {
    ports[match[1].toLowerCase()] = Number(match[2]);
  }
  return ports;
}

export function resolveServicePorts(env, sharedPorts = {}) {
  const specs = [
    { name: "服务端", envKey: "PORT", fallback: sharedPorts.server },
    { name: "embedding 服务", envKey: "EMBEDDING_PORT", fallback: sharedPorts.embedding },
  ];
  const ports = [];
  const errors = [];
  for (const spec of specs) {
    const rawEnv = env?.[spec.envKey];
    const raw = typeof rawEnv === "string" && rawEnv.trim() !== "" ? rawEnv.trim() : spec.fallback;
    if (raw === undefined || raw === null || raw === "") {
      continue;
    }
    const value = typeof raw === "number" ? raw : Number(raw);
    if (!Number.isInteger(value) || value < 1 || value > 65535) {
      errors.push(`${spec.envKey} 不是合法端口：${raw}`);
      continue;
    }
    ports.push({ name: spec.name, envKey: spec.envKey, port: value });
  }
  return { ports, errors };
}

export function classifyDbCheckFailure(message) {
  const text = String(message ?? "");
  if (
    /relation .* does not exist|type "vector" does not exist|schema "drizzle" does not exist|app_meta|vector_documents/i.test(
      text,
    )
  ) {
    return "数据库尚未迁移或 pgvector 未就绪：确认已安装与 PostgreSQL 主版本匹配的 pgvector，再运行 pnpm db:migrate（或 pnpm deploy:prepare）";
  }
  if (
    /ECONNREFUSED|ENOTFOUND|ETIMEDOUT|timeout|password authentication|authentication failed|database .* does not exist/i.test(
      text,
    )
  ) {
    return "检查 DATABASE_URL 与 PostgreSQL 是否已启动；数据库账号需能连接目标库";
  }
  return "检查 DATABASE_URL、PostgreSQL 与 pgvector；首次部署先运行 pnpm deploy:prepare";
}

export function classifyEmbeddingCheckFailure() {
  return "模型缓存不完整：运行 pnpm embedding:download（或 pnpm deploy:prepare）；缓存目录可用 EMBEDDING_CACHE_DIR 指向持久位置";
}

export function evaluateBaseFindings({
  env = {},
  envFileExists = false,
  nodeVersion = process.versions.node,
  enginesNode,
  sharedPorts = {},
  totalMemoryBytes,
  occupiedPorts = {},
} = {}) {
  const findings = [];
  const push = (status, name, message, hint) => {
    findings.push({ status, name, message, ...(hint ? { hint } : {}) });
  };

  const minMajor = parseMinNodeMajor(enginesNode);
  if (minMajor === null) {
    push(
      "warn",
      "Node.js",
      `无法从 package.json 的 engines.node（${enginesNode ?? "未声明"}）读取最低版本，跳过检查`,
    );
  } else {
    const version = checkNodeVersion(nodeVersion, minMajor);
    if (version.ok) {
      push("ok", "Node.js", `${nodeVersion}（要求 >= ${minMajor}）`);
    } else {
      push(
        "fail",
        "Node.js",
        `${nodeVersion ?? "未知"}（要求 >= ${minMajor}）`,
        `升级 Node.js 到 >= ${minMajor}`,
      );
    }
  }

  const dbUrl = typeof env.DATABASE_URL === "string" ? env.DATABASE_URL.trim() : "";
  if (envFileExists) {
    push("ok", "根目录 .env", "已读取");
  } else if (dbUrl !== "") {
    push(
      "warn",
      "根目录 .env",
      "未找到，使用进程环境变量",
      "本机部署可 cp .env.example .env；生产可用进程环境覆盖",
    );
  }

  if (dbUrl === "") {
    push(
      "fail",
      "DATABASE_URL",
      "未配置",
      envFileExists
        ? "在根目录 .env 或进程环境中填写 DATABASE_URL"
        : "复制模板并填写：cp .env.example .env",
    );
  } else if (isPlaceholderValue(dbUrl)) {
    push("fail", "DATABASE_URL", "仍是占位值", "把 .env 里的 <user> 等占位符换成实际数据库账号");
  } else {
    push("ok", "DATABASE_URL", "已配置");
  }

  const resolvedPorts = resolveServicePorts(env, sharedPorts);
  for (const error of resolvedPorts.errors) {
    push("fail", "端口配置", error, "PORT / EMBEDDING_PORT 必须是 1–65535 的整数");
  }
  for (const item of resolvedPorts.ports) {
    if (occupiedPorts[item.port]) {
      push(
        "warn",
        `${item.name}端口`,
        `${item.port} 已被占用`,
        `若服务已在运行可忽略；否则释放端口或修改 .env 的 ${item.envKey}`,
      );
    }
  }

  const hasKey = (value) => typeof value === "string" && value.trim() !== "";
  if (!hasKey(env.DEEPSEEK_API_KEY)) {
    push("warn", "DEEPSEEK_API_KEY", "未配置", "真实回合无法推进；服务仍可启动");
  }
  if (!hasKey(env.ADMIN_TOKEN)) {
    push(
      "warn",
      "ADMIN_TOKEN",
      "未配置",
      "管理后台不要暴露到局域网或公网；需要时与 VITE_ADMIN_TOKEN 配成同一个值",
    );
  } else if (env.VITE_ADMIN_TOKEN?.trim() !== env.ADMIN_TOKEN.trim()) {
    push(
      "warn",
      "VITE_ADMIN_TOKEN",
      "与服务端 ADMIN_TOKEN 不一致或为空",
      "两者填同一个值，否则管理后台请求会 401",
    );
  }

  const cors = typeof env.CORS_ORIGINS === "string" ? env.CORS_ORIGINS.trim() : "";
  if (cors === "" || cors === "*") {
    push(
      "warn",
      "CORS_ORIGINS",
      cors === "*" ? "为 *" : "未配置（默认 *）",
      "生产环境应填具体来源（协议 + 主机 + 端口）",
    );
  }

  if (typeof totalMemoryBytes === "number" && totalMemoryBytes > 0) {
    const gb = totalMemoryBytes / 1024 ** 3;
    if (gb < 4) {
      push(
        "warn",
        "系统内存",
        `约 ${gb.toFixed(1)}GB`,
        "embedding 与 rerank 模型按档位预留常驻内存，整机建议 ≥4GB",
      );
    }
  }

  return findings;
}

export function summarizeFindings(findings) {
  let errors = 0;
  let warnings = 0;
  let oks = 0;
  for (const finding of findings) {
    if (finding.status === "fail") {
      errors += 1;
    } else if (finding.status === "warn") {
      warnings += 1;
    } else {
      oks += 1;
    }
  }
  return { errors, warnings, oks };
}
