import http from "node:http";
import tls from "node:tls";
import zlib from "node:zlib";
import { calculatePC28 } from "./pc28.js";
import { formatISOInTimeZone, parseLocalTimeInZone } from "./time.js";

export const DEFAULT_BCLC_URL = "https://www.bclc.com/services2/keno/nextdraw/";
export const DEFAULT_BCLC_TIME_ZONE = "America/Vancouver";
export const DEFAULT_OUTPUT_TIME_ZONE = "Asia/Shanghai";

const DEFAULT_HEADERS = {
  "user-agent":
    "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36",
  accept: "application/xml,text/xml,application/xhtml+xml,text/html;q=0.9,application/json;q=0.8,*/*;q=0.7",
  "accept-language": "zh-CN,zh;q=0.9,en-CA;q=0.8,en;q=0.7",
  "cache-control": "no-cache",
  pragma: "no-cache",
  referer: "https://www.bclc.com/"
};

export async function fetchBCLCRaw({
  url = DEFAULT_BCLC_URL,
  timeoutMs = 10000,
  headers = {},
  proxy = null
} = {}) {
  if (proxy) {
    return fetchBCLCRawViaHttpProxy({ url, timeoutMs, headers, proxy });
  }

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetch(url, {
      method: "GET",
      redirect: "follow",
      headers: { ...DEFAULT_HEADERS, ...headers },
      signal: controller.signal
    });
    const body = await response.text();
    const fetchedAt = new Date().toISOString();
    const result = {
      url,
      status: response.status,
      ok: response.ok,
      contentType: response.headers.get("content-type") || "",
      fetchedAt,
      body
    };
    if (!response.ok) {
      const err = new Error(`bclc_http_${response.status}`);
      err.response = { ...result, bodySnippet: body.slice(0, 600) };
      throw err;
    }
    return result;
  } finally {
    clearTimeout(timeout);
  }
}

async function fetchBCLCRawViaHttpProxy({
  url = DEFAULT_BCLC_URL,
  timeoutMs = 10000,
  headers = {},
  proxy
}) {
  const target = new URL(url);
  if (target.protocol !== "https:") {
    throw new Error("proxy_fetch_only_supports_https_target");
  }
  const proxyURL = parseProxyURL(proxy);
  const fetchedAt = new Date().toISOString();
  const started = Date.now();

  let socket;
  let tlsSocket;
  try {
    socket = await connectHTTPProxy(proxyURL, target, timeoutMs);
    tlsSocket = await connectTLS(socket, target, Math.max(1000, timeoutMs - (Date.now() - started)));
    const response = await sendRawHTTPSRequest(tlsSocket, target, {
      ...DEFAULT_HEADERS,
      ...headers
    }, Math.max(1000, timeoutMs - (Date.now() - started)));
    const result = {
      url,
      status: response.status,
      ok: response.status >= 200 && response.status < 300,
      contentType: response.headers["content-type"] || "",
      fetchedAt,
      body: response.body
    };
    if (!result.ok) {
      const err = new Error(`bclc_http_${result.status}`);
      err.response = { ...result, bodySnippet: result.body.slice(0, 600) };
      throw err;
    }
    return result;
  } finally {
    tlsSocket?.destroy();
    socket?.destroy();
  }
}

function parseProxyURL(proxy) {
  const raw = String(proxy || "").trim();
  if (!raw) {
    throw new Error("empty_proxy");
  }
  const normalized = /^[a-z][a-z0-9+.-]*:\/\//i.test(raw) ? raw : `http://${raw}`;
  const parsed = new URL(normalized);
  if (parsed.protocol !== "http:") {
    throw new Error("only_http_connect_proxy_supported");
  }
  if (!parsed.hostname || !parsed.port) {
    throw new Error("invalid_proxy_host_port");
  }
  return parsed;
}

function connectHTTPProxy(proxyURL, targetURL, timeoutMs) {
  const targetPort = targetURL.port || "443";
  const headers = {
    host: `${targetURL.hostname}:${targetPort}`
  };
  if (proxyURL.username || proxyURL.password) {
    const auth = `${decodeURIComponent(proxyURL.username)}:${decodeURIComponent(proxyURL.password)}`;
    headers["proxy-authorization"] = `Basic ${Buffer.from(auth).toString("base64")}`;
  }

  return new Promise((resolve, reject) => {
    const req = http.request({
      host: proxyURL.hostname,
      port: Number(proxyURL.port),
      method: "CONNECT",
      path: `${targetURL.hostname}:${targetPort}`,
      headers,
      timeout: timeoutMs
    });
    req.once("connect", (res, socket) => {
      if (res.statusCode !== 200) {
        socket.destroy();
        reject(new Error(`proxy_connect_http_${res.statusCode}`));
        return;
      }
      resolve(socket);
    });
    req.once("timeout", () => {
      req.destroy(new Error("proxy_connect_timeout"));
    });
    req.once("error", reject);
    req.end();
  });
}

function connectTLS(socket, targetURL, timeoutMs) {
  return new Promise((resolve, reject) => {
    const tlsSocket = tls.connect({
      socket,
      servername: targetURL.hostname,
      timeout: timeoutMs
    });
    tlsSocket.once("secureConnect", () => resolve(tlsSocket));
    tlsSocket.once("timeout", () => tlsSocket.destroy(new Error("proxy_tls_timeout")));
    tlsSocket.once("error", reject);
  });
}

function sendRawHTTPSRequest(tlsSocket, targetURL, headers, timeoutMs) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    const path = `${targetURL.pathname || "/"}${targetURL.search || ""}`;
    const requestHeaders = {
      host: targetURL.host,
      connection: "close",
      ...headers
    };
    const request =
      `GET ${path} HTTP/1.1\r\n` +
      Object.entries(requestHeaders)
        .map(([key, value]) => `${key}: ${value}`)
        .join("\r\n") +
      "\r\n\r\n";

    const timeout = setTimeout(() => {
      tlsSocket.destroy(new Error("proxy_request_timeout"));
    }, timeoutMs);

    tlsSocket.on("data", (chunk) => chunks.push(chunk));
    tlsSocket.once("end", () => {
      clearTimeout(timeout);
      try {
        resolve(parseRawHTTPResponse(Buffer.concat(chunks)));
      } catch (err) {
        reject(err);
      }
    });
    tlsSocket.once("error", (err) => {
      clearTimeout(timeout);
      reject(err);
    });
    tlsSocket.write(request);
  });
}

function parseRawHTTPResponse(buffer) {
  const split = buffer.indexOf("\r\n\r\n");
  if (split < 0) {
    throw new Error("invalid_http_response");
  }
  const head = buffer.subarray(0, split).toString("latin1");
  let body = buffer.subarray(split + 4);
  const lines = head.split("\r\n");
  const status = Number((lines[0].match(/^HTTP\/\d(?:\.\d)?\s+(\d+)/) || [])[1]);
  if (!status) {
    throw new Error("invalid_http_status_line");
  }
  const headers = {};
  for (const line of lines.slice(1)) {
    const idx = line.indexOf(":");
    if (idx <= 0) {
      continue;
    }
    headers[line.slice(0, idx).trim().toLowerCase()] = line.slice(idx + 1).trim();
  }
  if (/chunked/i.test(headers["transfer-encoding"] || "")) {
    body = decodeChunkedBody(body);
  }
  const encoding = (headers["content-encoding"] || "").toLowerCase();
  if (encoding.includes("gzip")) {
    body = zlib.gunzipSync(body);
  } else if (encoding.includes("deflate")) {
    body = zlib.inflateSync(body);
  } else if (encoding.includes("br")) {
    body = zlib.brotliDecompressSync(body);
  }
  return { status, headers, body: body.toString("utf8") };
}

function decodeChunkedBody(buffer) {
  const chunks = [];
  let offset = 0;
  while (offset < buffer.length) {
    const lineEnd = buffer.indexOf("\r\n", offset);
    if (lineEnd < 0) {
      throw new Error("invalid_chunked_response");
    }
    const sizeLine = buffer.subarray(offset, lineEnd).toString("ascii").split(";")[0].trim();
    const size = Number.parseInt(sizeLine, 16);
    if (!Number.isFinite(size)) {
      throw new Error("invalid_chunk_size");
    }
    offset = lineEnd + 2;
    if (size === 0) {
      break;
    }
    chunks.push(buffer.subarray(offset, offset + size));
    offset += size + 2;
  }
  return Buffer.concat(chunks);
}

export function parseBCLCPayload(
  body,
  {
    source = "BCLC-official",
    bclcTimeZone = DEFAULT_BCLC_TIME_ZONE,
    outputTimeZone = DEFAULT_OUTPUT_TIME_ZONE
  } = {}
) {
  const raw = String(body || "").trim();
  if (!raw) {
    throw new Error("bclc_empty_body");
  }

  const parsed = raw.startsWith("<") || raw.includes("<WinningNumbers")
    ? parseWinningNumbersXML(raw)
    : parseWinningNumbersJSON(raw);

  const drawDate = parsed.drawDate ? parseLocalTimeInZone(parsed.drawDate, bclcTimeZone) : null;
  const openedDate = drawDate || new Date();
  const pc28 = calculatePC28(parsed.numbers);

  return {
    issue: parsed.issue,
    source,
    fetchedAt: new Date().toISOString(),
    openedAt: formatISOInTimeZone(openedDate, outputTimeZone),
    openedAtUtc: openedDate.toISOString(),
    drawDate: parsed.drawDate || "",
    bclcTimeZone,
    outputTimeZone,
    nextKenoDraw: parsed.nextKenoDraw || "",
    nextKenoDrawSeconds: durationToSeconds(parsed.nextKenoDraw),
    bonus: parsed.bonus || "",
    ...pc28
  };
}

function parseWinningNumbersXML(raw) {
  const numbers = [...raw.matchAll(/<num>\s*([0-9]+)\s*<\/num>/gi)].map((m) => Number(m[1]));
  const issue = tagText(raw, "draw");
  if (!issue) {
    throw new Error("bclc_xml_no_draw_issue");
  }
  return {
    issue,
    numbers,
    drawDate: tagText(raw, "drawDate"),
    nextKenoDraw: tagText(raw, "NextKenoDraw"),
    bonus: tagText(raw, "bonus")
  };
}

function parseWinningNumbersJSON(raw) {
  let payload;
  try {
    payload = JSON.parse(raw);
  } catch (err) {
    throw new Error(`bclc_json_parse_failed:${err.message}`);
  }
  const numbers = findKenoNumbers(payload);
  const issue = findIssueString(payload);
  if (!issue) {
    throw new Error("bclc_json_no_draw_issue");
  }
  return {
    issue,
    numbers,
    drawDate: findByKeys(payload, ["drawDate", "draw_date", "drawAt", "drawTime", "openTime", "time", "date"]),
    nextKenoDraw: findByKeys(payload, ["NextKenoDraw", "nextKenoDraw", "nextDraw", "next_draw"]),
    bonus: findByKeys(payload, ["bonus"])
  };
}

function tagText(raw, tag) {
  const match = raw.match(new RegExp(`<${tag}\\b[^>]*>([\\s\\S]*?)<\\/${tag}>`, "i"));
  return match ? decodeXml(match[1].trim()) : "";
}

function decodeXml(value) {
  return String(value)
    .replaceAll("&lt;", "<")
    .replaceAll("&gt;", ">")
    .replaceAll("&quot;", '"')
    .replaceAll("&apos;", "'")
    .replaceAll("&amp;", "&");
}

function durationToSeconds(value) {
  const raw = String(value || "").trim();
  const match = raw.match(/^(\d{1,2}):(\d{2})(?::(\d{2}))?$/);
  if (!match) {
    return null;
  }
  if (match[3] == null) {
    return Number(match[1]) * 60 + Number(match[2]);
  }
  return Number(match[1]) * 3600 + Number(match[2]) * 60 + Number(match[3]);
}

function findKenoNumbers(value) {
  if (Array.isArray(value)) {
    const direct = value.map((item) => Number(item));
    if (direct.length === 20 && direct.every((n) => Number.isInteger(n) && n >= 1 && n <= 80)) {
      return direct;
    }
    for (const item of value) {
      const found = findKenoNumbers(item);
      if (found.length === 20) {
        return found;
      }
    }
    return [];
  }
  if (value && typeof value === "object") {
    for (const item of Object.values(value)) {
      const found = findKenoNumbers(item);
      if (found.length === 20) {
        return found;
      }
    }
  }
  return [];
}

function findIssueString(value) {
  if (value == null) {
    return "";
  }
  if (typeof value === "string" || typeof value === "number") {
    return normalizeIssueValue(value);
  }
  if (Array.isArray(value)) {
    for (const item of value) {
      const found = findIssueString(item);
      if (found) {
        return found;
      }
    }
    return "";
  }
  if (typeof value === "object") {
    for (const key of ["draw", "drawNumber", "drawNo", "draw_id", "drawId", "issue", "period", "periodNo"]) {
      const found = normalizeIssueValue(value[key]);
      if (found) {
        return found;
      }
    }
    for (const item of Object.values(value)) {
      const found = findIssueString(item);
      if (found) {
        return found;
      }
    }
  }
  return "";
}

function normalizeIssueValue(value) {
  if (value == null) {
    return "";
  }
  const raw = String(value).trim();
  return /^[0-9]{3,}$/.test(raw) ? raw : "";
}

function findByKeys(value, keys) {
  if (value == null) {
    return "";
  }
  if (Array.isArray(value)) {
    for (const item of value) {
      const found = findByKeys(item, keys);
      if (found !== "") {
        return found;
      }
    }
    return "";
  }
  if (typeof value === "object") {
    for (const key of keys) {
      if (value[key] != null && String(value[key]).trim() !== "") {
        return String(value[key]).trim();
      }
    }
    for (const item of Object.values(value)) {
      const found = findByKeys(item, keys);
      if (found !== "") {
        return found;
      }
    }
  }
  return "";
}
