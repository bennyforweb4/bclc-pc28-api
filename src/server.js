import http from "node:http";
import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { fetchBCLCRaw, parseBCLCPayload, DEFAULT_BCLC_TIME_ZONE, DEFAULT_BCLC_URL, DEFAULT_OUTPUT_TIME_ZONE } from "./bclc.js";
import { calculatePC28, parseNumbersList } from "./pc28.js";
import {
  buildBCLCScheduleStatus,
  DEFAULT_DRAW_INTERVAL_MS,
  DEFAULT_MAINTENANCE_END,
  DEFAULT_MAINTENANCE_START
} from "./schedule.js";
import {
  DynamicProxyManager,
  DEFAULT_PROXY_API_URL,
  DEFAULT_PROXY_MODE,
  DEFAULT_PROXY_PROVIDER_URL
} from "./proxy.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, "..");

const config = {
  port: intEnv("PORT", 4310),
  bindAddr: process.env.BIND_ADDR || "127.0.0.1",
  bclcUrl: process.env.BCLC_URL || DEFAULT_BCLC_URL,
  bclcTimeZone: process.env.BCLC_TZ || DEFAULT_BCLC_TIME_ZONE,
  outputTimeZone: process.env.OUTPUT_TZ || DEFAULT_OUTPUT_TIME_ZONE,
  pollIntervalMs: intEnv("POLL_INTERVAL_MS", 30000),
  drawIntervalMs: intEnv("DRAW_INTERVAL_MS", DEFAULT_DRAW_INTERVAL_MS),
  staleAfterMs: intEnv("STALE_AFTER_MS", intEnv("DRAW_INTERVAL_MS", DEFAULT_DRAW_INTERVAL_MS) * 2),
  requestTimeoutMs: intEnv("REQUEST_TIMEOUT_MS", 10000),
  historyLimit: intEnv("HISTORY_LIMIT", 200),
  autoPoll: process.env.AUTO_POLL !== "0",
  skipMaintenanceFetch: process.env.SKIP_MAINTENANCE_FETCH !== "0",
  maintenanceStart: process.env.MAINTENANCE_START || DEFAULT_MAINTENANCE_START,
  maintenanceEnd: process.env.MAINTENANCE_END || DEFAULT_MAINTENANCE_END,
  proxyMode: process.env.PROXY_MODE || DEFAULT_PROXY_MODE,
  proxyApiUrl: process.env.PROXY_API_URL || process.env.DYNAMIC_PROXY_URL || DEFAULT_PROXY_API_URL,
  proxyProviderUrl: process.env.PROXY_PROVIDER_URL || DEFAULT_PROXY_PROVIDER_URL,
  staticProxy: process.env.STATIC_PROXY || process.env.BCLC_PROXY || "",
  proxyTtlMs: intEnv("PROXY_TTL_MS", 9 * 60 * 1000),
  proxyTimeoutMs: intEnv("PROXY_TIMEOUT_MS", 10000),
  proxyDirectFallback: process.env.PROXY_DIRECT_FALLBACK !== "0",
  dataFile: process.env.DATA_FILE || path.join(rootDir, "data", "draws.json")
};

const proxyManager = new DynamicProxyManager({
  mode: config.proxyMode,
  apiUrl: config.proxyApiUrl,
  providerUrl: config.proxyProviderUrl,
  staticProxy: config.staticProxy,
  ttlMs: config.proxyTtlMs,
  timeoutMs: config.proxyTimeoutMs
});

const state = {
  startedAt: new Date().toISOString(),
  latest: null,
  history: [],
  source: {
    url: config.bclcUrl,
    lastFetchAt: "",
    lastOkAt: "",
    lastError: "",
    lastStatus: 0
  }
};

let inFlightRefresh = null;

await loadState();

if (config.autoPoll) {
  refresh().catch(() => {});
  setInterval(() => refresh().catch(() => {}), config.pollIntervalMs).unref();
}

const server = http.createServer(async (req, res) => {
  const requestURL = new URL(req.url || "/", `http://${req.headers.host || "localhost"}`);
  setCommonHeaders(res);

  if (req.method === "OPTIONS") {
    res.writeHead(204);
    res.end();
    return;
  }

  try {
    if (req.method !== "GET") {
      return sendJSON(res, 405, { error: "method_not_allowed" });
    }

    if (requestURL.pathname === "/" || requestURL.pathname === "/api") {
      return sendJSON(res, 200, apiIndex());
    }

    if (requestURL.pathname === "/health") {
      const schedule = scheduleStatus();
      return sendJSON(res, 200, {
        ok: true,
        collecting: schedule.status === "active",
        startedAt: state.startedAt,
        latestIssue: state.latest?.issue || "",
        schedule,
        proxy: proxyManager.status(),
        source: state.source
      });
    }

    if (requestURL.pathname === "/api/latest" || requestURL.pathname === "/api/pc28/latest") {
      if (requestURL.searchParams.get("refresh") === "1" || !state.latest) {
        await refresh({ force: requestURL.searchParams.get("force") === "1" });
      }
      return sendJSON(res, 200, { latest: state.latest, schedule: scheduleStatus(), proxy: proxyManager.status(), source: state.source });
    }

    if (requestURL.pathname === "/api/result" || requestURL.pathname === "/api/pc28/result") {
      if (requestURL.searchParams.get("refresh") === "1" || !state.latest) {
        await refresh({ force: requestURL.searchParams.get("force") === "1" });
      }
      return sendJSON(res, 200, simpleResult(state.latest));
    }

    if (requestURL.pathname === "/api/history" || requestURL.pathname === "/api/pc28/history") {
      const limit = Math.min(Math.max(Number(requestURL.searchParams.get("limit") || 50), 1), config.historyLimit);
      return sendJSON(res, 200, {
        count: Math.min(limit, state.history.length),
        history: [...state.history].slice(-limit).reverse(),
        schedule: scheduleStatus(),
        proxy: proxyManager.status(),
        source: state.source
      });
    }

    if (requestURL.pathname === "/api/status" || requestURL.pathname === "/api/pc28/status") {
      return sendJSON(res, 200, {
        latest: state.latest,
        schedule: scheduleStatus(),
        proxy: proxyManager.status(),
        source: state.source
      });
    }

    if (requestURL.pathname === "/api/refresh" || requestURL.pathname === "/api/pc28/refresh") {
      const refreshed = await refresh({ force: requestURL.searchParams.get("force") === "1" });
      return sendJSON(res, 200, { latest: refreshed.latest, skipped: refreshed.skipped, schedule: scheduleStatus(), proxy: proxyManager.status(), source: state.source });
    }

    if (requestURL.pathname === "/api/raw" || requestURL.pathname === "/api/bclc/raw") {
      const raw = await fetchBCLCRawWithProxy();
      res.writeHead(200, {
        "content-type": raw.contentType || "text/plain; charset=utf-8",
        "cache-control": "no-store"
      });
      res.end(raw.body);
      return;
    }

    if (requestURL.pathname === "/api/calc" || requestURL.pathname === "/api/pc28/calc") {
      const numbers = parseNumbersList(requestURL.searchParams.get("numbers"));
      const pc28 = calculatePC28(numbers);
      return sendJSON(res, 200, {
        issue: requestURL.searchParams.get("issue") || "",
        source: "local-calc",
        calculatedAt: new Date().toISOString(),
        ...pc28
      });
    }

    return sendJSON(res, 404, { error: "not_found" });
  } catch (err) {
    return sendJSON(res, routeStatus(err), errorBody(err));
  }
});

server.listen(config.port, config.bindAddr, () => {
  console.log(`BCLC PC28 API listening on http://${config.bindAddr}:${config.port}`);
  console.log(`BCLC_URL=${config.bclcUrl}`);
});

async function refresh({ force = false } = {}) {
  if (inFlightRefresh) {
    return inFlightRefresh;
  }
  inFlightRefresh = (async () => {
    const schedule = scheduleStatus();
    if (!force && config.skipMaintenanceFetch && schedule.status === "maintenance") {
      state.source.lastSkippedAt = new Date().toISOString();
      state.source.lastSkipReason = "scheduled_bclc_maintenance";
      state.source.lastError = "";
      await saveState().catch(() => {});
      return { latest: state.latest, skipped: true, schedule };
    }

    state.source.lastFetchAt = new Date().toISOString();
    state.source.url = config.bclcUrl;
    state.source.lastSkipReason = "";
    try {
      const raw = await fetchBCLCRawWithProxy();
      state.source.lastStatus = raw.status;
      const draw = parseBCLCPayload(raw.body, {
        bclcTimeZone: config.bclcTimeZone,
        outputTimeZone: config.outputTimeZone
      });
      draw.fetchedAt = raw.fetchedAt;
      upsertDraw(draw);
      state.source.lastOkAt = raw.fetchedAt;
      state.source.lastError = "";
      await saveState();
      return { latest: draw, skipped: false, schedule: scheduleStatus() };
    } catch (err) {
      state.source.lastStatus = err.response?.status || 0;
      state.source.lastError = err.message || String(err);
      await saveState().catch(() => {});
      throw err;
    } finally {
      inFlightRefresh = null;
    }
  })();
  return inFlightRefresh;
}

async function fetchBCLCRawWithProxy() {
  const mode = proxyManager.status().mode;
  state.source.lastProxyMode = mode;
  state.source.lastProxy = "";
  state.source.lastProxyFallback = "";

  if (mode === "direct") {
    return fetchBCLCRaw({ url: config.bclcUrl, timeoutMs: config.requestTimeoutMs });
  }

  let firstProxy = "";
  try {
    firstProxy = await proxyManager.getProxy();
    state.source.lastProxy = proxyManager.status().currentProxy;
    return await fetchBCLCRaw({
      url: config.bclcUrl,
      timeoutMs: config.requestTimeoutMs,
      proxy: firstProxy
    });
  } catch (firstErr) {
    if (firstProxy && mode === "dynamic") {
      proxyManager.clear(`proxy_failed:${firstErr.message || String(firstErr)}`);
      try {
        const secondProxy = await proxyManager.getProxy({ force: true });
        state.source.lastProxy = proxyManager.status().currentProxy;
        return await fetchBCLCRaw({
          url: config.bclcUrl,
          timeoutMs: config.requestTimeoutMs,
          proxy: secondProxy
        });
      } catch (secondErr) {
        if (!config.proxyDirectFallback) {
          throw secondErr;
        }
        state.source.lastProxyFallback = `direct_after_proxy_retry_failed:${secondErr.message || String(secondErr)}`;
      }
    } else if (!config.proxyDirectFallback) {
      throw firstErr;
    } else {
      state.source.lastProxyFallback = `direct_after_proxy_failed:${firstErr.message || String(firstErr)}`;
    }

    return fetchBCLCRaw({ url: config.bclcUrl, timeoutMs: config.requestTimeoutMs });
  }
}

function upsertDraw(draw) {
  const index = state.history.findIndex((item) => item.issue === draw.issue);
  if (index >= 0) {
    state.history[index] = draw;
  } else {
    state.history.push(draw);
  }
  state.history.sort((a, b) => {
    const at = Date.parse(a.openedAtUtc || a.openedAt || 0);
    const bt = Date.parse(b.openedAtUtc || b.openedAt || 0);
    if (Number.isFinite(at) && Number.isFinite(bt) && at !== bt) {
      return at - bt;
    }
    return Number(a.issue) - Number(b.issue);
  });
  state.history = state.history.slice(-config.historyLimit);
  state.latest = state.history[state.history.length - 1] || draw;
}

async function loadState() {
  try {
    const raw = await fs.readFile(config.dataFile, "utf8");
    const saved = JSON.parse(raw);
    if (Array.isArray(saved.history)) {
      state.history = saved.history.slice(-config.historyLimit);
      state.latest = saved.latest || state.history[state.history.length - 1] || null;
    }
    if (saved.source && typeof saved.source === "object") {
      state.source = { ...state.source, ...saved.source, url: config.bclcUrl };
    }
  } catch (err) {
    if (err.code !== "ENOENT") {
      console.warn(`load state failed: ${err.message}`);
    }
  }
}

async function saveState() {
  await fs.mkdir(path.dirname(config.dataFile), { recursive: true });
  const tmp = `${config.dataFile}.tmp`;
  await fs.writeFile(
    tmp,
    JSON.stringify(
      {
        latest: state.latest,
        history: state.history,
        source: state.source,
        savedAt: new Date().toISOString()
      },
      null,
      2
    )
  );
  await fs.rename(tmp, config.dataFile);
}

function apiIndex() {
  const schedule = scheduleStatus();
  return {
    name: "bclc-pc28-api",
    description: "独立 JS API：采集 BCLC Keno nextdraw 并按加拿大 PC28 算法计算三球和值。",
    config: {
      bclcUrl: config.bclcUrl,
      bclcTimeZone: config.bclcTimeZone,
      outputTimeZone: config.outputTimeZone,
      autoPoll: config.autoPoll,
      pollIntervalMs: config.pollIntervalMs,
      drawIntervalMs: config.drawIntervalMs,
      staleAfterMs: config.staleAfterMs,
      skipMaintenanceFetch: config.skipMaintenanceFetch,
      maintenanceStart: config.maintenanceStart,
      maintenanceEnd: config.maintenanceEnd,
      proxyMode: proxyManager.status().mode,
      proxyApiUrl: proxyManager.status().apiUrl,
      proxyProviderUrl: proxyManager.status().providerUrl,
      proxyTtlMs: config.proxyTtlMs,
      proxyDirectFallback: config.proxyDirectFallback
    },
    endpoints: {
      result: "/api/result",
      latest: "/api/latest?refresh=1",
      history: "/api/history?limit=50",
      refresh: "/api/refresh",
      status: "/api/status",
      raw: "/api/raw",
      calc: "/api/calc?numbers=48,1,72,44,22,63,32,6,16,54,68,57,30,33,67,13,41,75,76,38"
    },
    schedule,
    proxy: proxyManager.status(),
    algorithm: {
      sort: "20 个 BCLC Keno 号码升序排序",
      ball1: "第 2/5/8/11/14/17 位相加，取个位",
      ball2: "第 3/6/9/12/15/18 位相加，取个位",
      ball3: "第 4/7/10/13/16/19 位相加，取个位",
      sum: "三球相加，范围 0-27"
    }
  };
}

function scheduleStatus(now = new Date()) {
  return buildBCLCScheduleStatus({
    now,
    latest: state.latest,
    bclcTimeZone: config.bclcTimeZone,
    outputTimeZone: config.outputTimeZone,
    maintenanceStart: config.maintenanceStart,
    maintenanceEnd: config.maintenanceEnd,
    staleAfterMs: config.staleAfterMs
  });
}

function simpleResult(latest) {
  if (!latest || !latest.issue || !Array.isArray(latest.digits) || latest.digits.length !== 3) {
    return {
      issue: "",
      num1: null,
      num2: null,
      num3: null,
      sum: null
    };
  }
  return {
    issue: latest.issue,
    num1: latest.digits[0],
    num2: latest.digits[1],
    num3: latest.digits[2],
    sum: latest.sum
  };
}

function setCommonHeaders(res) {
  res.setHeader("access-control-allow-origin", "*");
  res.setHeader("access-control-allow-methods", "GET, OPTIONS");
  res.setHeader("access-control-allow-headers", "content-type");
}

function sendJSON(res, status, body) {
  res.writeHead(status, {
    "content-type": "application/json; charset=utf-8",
    "cache-control": "no-store"
  });
  res.end(JSON.stringify(body, null, 2));
}

function routeStatus(err) {
  if (err.response?.status) {
    return 502;
  }
  if (/proxy_|bclc_http_|connect|timeout/i.test(err.message || "")) {
    return 502;
  }
  if (/missing_numbers|keno_|invalid_/.test(err.message || "")) {
    return 400;
  }
  return 500;
}

function errorBody(err) {
  return {
    error: err.message || String(err),
    source: state.source,
    upstream: err.response
      ? {
          status: err.response.status,
          contentType: err.response.contentType,
          bodySnippet: err.response.bodySnippet
        }
      : undefined
  };
}

function intEnv(name, fallback) {
  const value = Number(process.env[name]);
  return Number.isFinite(value) && value > 0 ? value : fallback;
}
