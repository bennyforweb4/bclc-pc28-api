export const DEFAULT_PROXY_MODE = "dynamic";
export const DEFAULT_PROXY_API_URL =
  "https://white.novproxy.com/white/api?region=US&num=1&time=10&format=1&type=txt";
export const DEFAULT_PROXY_PROVIDER_URL = "https://m.novproxy.com/invite/11v567cvj";

export class DynamicProxyManager {
  constructor({
    mode = DEFAULT_PROXY_MODE,
    apiUrl = DEFAULT_PROXY_API_URL,
    providerUrl = DEFAULT_PROXY_PROVIDER_URL,
    staticProxy = "",
    ttlMs = 9 * 60 * 1000,
    timeoutMs = 10000
  } = {}) {
    this.mode = normalizeMode(mode);
    this.apiUrl = apiUrl;
    this.providerUrl = providerUrl;
    this.staticProxy = normalizeProxyAddress(staticProxy);
    this.ttlMs = ttlMs;
    this.timeoutMs = timeoutMs;
    this.currentProxy = "";
    this.expiresAt = 0;
    this.lastFetchAt = "";
    this.lastOkAt = "";
    this.lastError = "";
  }

  async getProxy({ force = false } = {}) {
    if (this.mode === "direct") {
      return "";
    }
    if (this.mode === "static") {
      if (!this.staticProxy) {
        throw new Error("static_proxy_not_configured");
      }
      this.currentProxy = this.staticProxy;
      this.expiresAt = 0;
      return this.currentProxy;
    }
    if (!force && this.currentProxy && Date.now() < this.expiresAt) {
      return this.currentProxy;
    }

    this.lastFetchAt = new Date().toISOString();
    try {
      const proxy = await fetchDynamicProxy(this.apiUrl, this.timeoutMs);
      this.currentProxy = proxy;
      this.expiresAt = Date.now() + this.ttlMs;
      this.lastOkAt = new Date().toISOString();
      this.lastError = "";
      return this.currentProxy;
    } catch (err) {
      this.lastError = err.message || String(err);
      throw err;
    }
  }

  clear(reason = "") {
    this.currentProxy = "";
    this.expiresAt = 0;
    if (reason) {
      this.lastError = reason;
    }
  }

  status() {
    return {
      mode: this.mode,
      apiUrl: this.mode === "dynamic" ? this.apiUrl : "",
      providerUrl: this.mode === "dynamic" ? this.providerUrl : "",
      staticProxy: this.mode === "static" ? maskProxy(this.staticProxy) : "",
      currentProxy: maskProxy(this.currentProxy),
      expiresAt: this.expiresAt ? new Date(this.expiresAt).toISOString() : "",
      lastFetchAt: this.lastFetchAt,
      lastOkAt: this.lastOkAt,
      lastError: this.lastError
    };
  }
}

export async function fetchDynamicProxy(apiUrl = DEFAULT_PROXY_API_URL, timeoutMs = 10000) {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetch(apiUrl, {
      method: "GET",
      headers: {
        accept: "text/plain,*/*;q=0.8",
        "user-agent": "bclc-pc28-api/1.0"
      },
      signal: controller.signal
    });
    const body = await response.text();
    if (!response.ok) {
      throw new Error(`proxy_api_http_${response.status}:${body.slice(0, 160).trim()}`);
    }
    if (/not\s+added\s+to\s+whitelist|白名单|whitelist/i.test(body) && !/^\s*(?:https?:\/\/)?[^\s:]+:\d+\s*$/m.test(body)) {
      throw new Error(`proxy_api_whitelist_required:${body.slice(0, 160).trim()}`);
    }
    const proxy = normalizeProxyAddress(body);
    if (!proxy) {
      throw new Error(`proxy_api_no_proxy:${body.slice(0, 160).trim()}`);
    }
    return proxy;
  } finally {
    clearTimeout(timeout);
  }
}

export function normalizeProxyAddress(value) {
  const raw = String(value || "").trim();
  if (!raw) {
    return "";
  }
  const line = raw
    .split(/\r?\n/)
    .map((item) => item.trim())
    .find((item) => item && !/^(\{|<|\[)/.test(item));
  if (!line) {
    return "";
  }
  const compact = line.replace(/\s+/g, ":");
  const withScheme = /^[a-z][a-z0-9+.-]*:\/\//i.test(compact) ? compact : `http://${compact}`;
  try {
    const parsed = new URL(withScheme);
    if (!parsed.hostname || !parsed.port) {
      return "";
    }
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
      return "";
    }
    const auth = parsed.username
      ? `${encodeURIComponent(decodeURIComponent(parsed.username))}:${encodeURIComponent(decodeURIComponent(parsed.password))}@`
      : "";
    return `${parsed.protocol}//${auth}${parsed.hostname}:${parsed.port}`;
  } catch {
    return "";
  }
}

export function maskProxy(proxy) {
  if (!proxy) {
    return "";
  }
  try {
    const parsed = new URL(proxy);
    const host = parsed.hostname;
    const maskedHost = host.includes(":")
      ? host
      : host.replace(/^(\d+\.\d+)\.\d+\.(\d+)$/, "$1.*.$2");
    const auth = parsed.username ? "***:***@" : "";
    return `${parsed.protocol}//${auth}${maskedHost}:${parsed.port}`;
  } catch {
    return "***";
  }
}

function normalizeMode(mode) {
  const value = String(mode || "").trim().toLowerCase();
  if (["direct", "none", "off", "0", "false"].includes(value)) {
    return "direct";
  }
  if (["static", "fixed"].includes(value)) {
    return "static";
  }
  return "dynamic";
}
