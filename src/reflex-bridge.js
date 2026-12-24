/**
 * ══════════════════════════════════════════════════════════════════════
 * ⚡ AG2 DISCORD GATEWAY - ASH-REFLEX INTERRUPT BUS BRIDGE
 * Bidirectional loopback bridge between ag2-discord-gateway and ash-reflex:
 * - Auto-starts ash-reflex.exe detached when loopback /health is unreachable
 * - Verifies inbound /api/reflex/wake callbacks (constant-time secret or loopback)
 * - Proxies /api/reflex/{status,waits,emit} and offers non-blocking emitEvent()
 * ══════════════════════════════════════════════════════════════════════
 */

import crypto from "crypto";
import fs from "fs";
import path from "path";
import { spawn } from "child_process";

export function isLoopbackAddress(rawAddr = "") {
  const addr = String(rawAddr || "").trim().toLowerCase();
  if (!addr) return false;
  if (addr === "::1" || addr === "127.0.0.1" || addr === "localhost") return true;
  if (addr.startsWith("127.")) return true;
  if (addr.startsWith("::ffff:127.")) return true;
  return false;
}

export function isLoopbackUrl(rawUrl = "") {
  try {
    const parsed = new URL(String(rawUrl || "").trim());
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return false;
    const host = parsed.hostname.replace(/^\[|\]$/g, "").toLowerCase();
    return host === "localhost" || isLoopbackAddress(host);
  } catch {
    return false;
  }
}

export function verifyReflexSecret(req, configuredSecret = "") {
  const secret = String(configuredSecret || "");
  if (secret.length > 0) {
    let provided = String(req?.headers?.["x-reflex-secret"] || "");
    if (!provided) {
      const auth = String(req?.headers?.authorization || "");
      if (auth.toLowerCase().startsWith("bearer ")) {
        provided = auth.slice(7).trim();
      }
    }
    if (!provided) return false;
    const a = Buffer.from(secret, "utf8");
    const b = Buffer.from(provided, "utf8");
    return a.length === b.length && crypto.timingSafeEqual(a, b);
  }

  return isLoopbackAddress(req?.socket?.remoteAddress || req?.connection?.remoteAddress || "");
}

export function formatWakeMessage(payload = {}) {
  const name = String(payload.predicate_name || payload.predicateName || "Unnamed predicate").trim();
  const ev = payload.trigger_event || payload.triggerEvent || {};
  const severity = String(ev.severity || "info").toLowerCase();
  const icon = severity === "critical" ? "🚨" : severity === "warn" ? "⚠️" : "⚡";
  const source = String(ev.source || "reflex").trim();
  const topic = String(ev.topic || "event").trim();
  const summary = String(ev.summary || `${source}/${topic}`).trim();
  const disarmedTag = payload.disarmed ? " _(one-shot disarmed)_" : "";
  const triage = payload.triage || null;
  const triageTag = triage?.decision
    ? ` · \`${triage.decision} ${typeof triage.salience === "number" ? triage.salience.toFixed(2) : ""} ${triage.triage_mode || triage.triageMode || "rules"}\``.replace(/\s+/g, " ")
    : "";
  const raw = `${icon} **Reflex Wake — ${name}**${disarmedTag}${triageTag}\n${summary} \`[${source}:${topic}]\``;
  return raw.length > 1900 ? `${raw.slice(0, 1897)}...` : raw;
}

export class ReflexBridge {
  constructor(config = {}, deps = {}) {
    this.config = config;
    this.enableReflex = config.enableReflex !== false;
    this.autoStartReflex = config.autoStartReflex !== false;
    this.reflexUrl = String(config.reflexUrl || "http://127.0.0.1:18910").replace(/\/+$/, "");
    this.reflexBinPath = config.reflexBinPath || "C:\\Users\\admin\\source\\ash-reflex\\bin\\Release\\net10.0\\ash-reflex.exe";
    this.reflexSecret = config.reflexSecret || "";
    this.httpHost = config.httpHost || "127.0.0.1";
    this.httpPort = config.httpPort || 18895;
    this.wakeChannelId = config.reflexWakeChannelId || "";
    this.startTimeoutMs = config.reflexStartTimeoutMs || 6000;
    this.fetchFn = deps.fetch || globalThis.fetch;
    this.spawnFn = deps.spawn || spawn;
    this.startPromise = null;
  }

  verifyReflexRequest(req) {
    return verifyReflexSecret(req, this.reflexSecret);
  }

  buildHeaders(extra = {}) {
    const headers = { ...extra };
    if (this.reflexSecret) {
      headers["X-Reflex-Secret"] = this.reflexSecret;
    }
    return headers;
  }

  resolveWakeChannelId(payload = {}) {
    const target = String(payload.delivery_target || payload.deliveryTarget || "").trim();
    if (/^\d{15,22}$/.test(target)) return target;
    if (this.wakeChannelId) return this.wakeChannelId;
    if (Array.isArray(this.config.allowedChannels) && this.config.allowedChannels.length > 0) {
      return this.config.allowedChannels[0];
    }
    return null;
  }

  async checkHealth(timeoutMs = 1500) {
    try {
      const resp = await this.fetchFn(`${this.reflexUrl}/health`, {
        method: "GET",
        signal: AbortSignal.timeout(timeoutMs)
      });
      if (!resp.ok) return { ok: false, status: resp.status };
      const data = await resp.json().catch(() => ({}));
      return { ok: true, status: resp.status, data };
    } catch (err) {
      return { ok: false, error: err.message };
    }
  }

  async ensureRunning() {
    if (!this.enableReflex) {
      return { ok: false, skipped: true, reason: "disabled" };
    }
    if (this.startPromise) return this.startPromise;

    this.startPromise = (async () => {
      const probe = await this.checkHealth(1200);
      if (probe.ok) {
        return { ok: true, alreadyRunning: true, health: probe.data };
      }

      if (!this.autoStartReflex) {
        return { ok: false, skipped: true, reason: "autostart_disabled" };
      }
      if (!isLoopbackUrl(this.reflexUrl)) {
        return { ok: false, skipped: true, reason: "non_loopback_host" };
      }
      if (!this.reflexBinPath || !fs.existsSync(this.reflexBinPath)) {
        return { ok: false, skipped: true, reason: "binary_missing" };
      }

      const cwd = path.resolve(path.dirname(this.reflexBinPath), "..", "..", "..");
      const effectiveCwd = fs.existsSync(path.join(cwd, "appsettings.json"))
        ? cwd
        : path.dirname(this.reflexBinPath);
      const dataDir = path.join(effectiveCwd, "data");
      fs.mkdirSync(dataDir, { recursive: true });

      const dispatchHost = isLoopbackAddress(this.httpHost) ? this.httpHost : "127.0.0.1";
      const dispatchHostFormatted = dispatchHost.includes(":") ? `[${dispatchHost}]` : dispatchHost;
      const dispatchUrl = `http://${dispatchHostFormatted}:${this.httpPort}/api/reflex/wake`;

      const env = {
        ...process.env,
        REFLEX_LISTEN_URL: this.reflexUrl,
        REFLEX_DATA_DIR: dataDir,
        REFLEX_DISPATCH_URL: dispatchUrl
      };
      if (this.reflexSecret) {
        env.REFLEX_SECRET = this.reflexSecret;
      }

      const outFd = fs.openSync(path.join(dataDir, "stdout.log"), "a");
      const errFd = fs.openSync(path.join(dataDir, "stderr.log"), "a");
      let child;
      try {
        const isJs = /\.(mjs|cjs|js)$/i.test(this.reflexBinPath);
        const cmd = isJs ? process.execPath : this.reflexBinPath;
        const args = isJs ? [this.reflexBinPath] : [];
        child = this.spawnFn(cmd, args, {
          cwd: effectiveCwd,
          env,
          detached: true,
          stdio: ["ignore", outFd, errFd],
          windowsHide: true
        });
        child.unref?.();
      } finally {
        try { fs.closeSync(outFd); } catch {}
        try { fs.closeSync(errFd); } catch {}
      }

      const deadline = Date.now() + this.startTimeoutMs;
      while (Date.now() < deadline) {
        await new Promise((r) => setTimeout(r, 250));
        const up = await this.checkHealth(1000);
        if (up.ok) {
          return { ok: true, spawned: true, pid: child?.pid || null, health: up.data };
        }
      }

      return { ok: false, spawned: true, pid: child?.pid || null, reason: "startup_timeout" };
    })().finally(() => {
      this.startPromise = null;
    });

    return this.startPromise;
  }

  async proxyRequest(method, apiPath, body = undefined, timeoutMs = 5000, allowAutoStart = true) {
    try {
      const opts = {
        method,
        headers: this.buildHeaders(body !== undefined ? { "Content-Type": "application/json" } : {}),
        signal: AbortSignal.timeout(timeoutMs)
      };
      if (body !== undefined) {
        opts.body = JSON.stringify(body);
      }
      const resp = await this.fetchFn(`${this.reflexUrl}${apiPath}`, opts);
      const data = await resp.json().catch(() => ({}));
      return { ok: resp.ok, statusCode: resp.status, data };
    } catch (err) {
      if (allowAutoStart && this.enableReflex && this.autoStartReflex && isLoopbackUrl(this.reflexUrl)) {
        const started = await this.ensureRunning().catch(() => ({ ok: false }));
        if (started?.ok) {
          return this.proxyRequest(method, apiPath, body, timeoutMs, false);
        }
      }
      return { ok: false, statusCode: 502, data: { ok: false, error: `ash-reflex unreachable: ${err.message}` } };
    }
  }

  getStatus() {
    return this.proxyRequest("GET", "/api/interrupts/status");
  }

  listWaits(includeInactive = false) {
    const qs = includeInactive ? "?include_inactive=true" : "";
    return this.proxyRequest("GET", `/api/interrupts/waits${qs}`);
  }

  createWait(body) {
    return this.proxyRequest("POST", "/api/interrupts/waits", body);
  }

  cancelWait(id) {
    return this.proxyRequest("DELETE", `/api/interrupts/waits/${encodeURIComponent(id)}`);
  }

  getThalamusStats() {
    return this.proxyRequest("GET", "/api/thalamus/stats");
  }

  getThalamusPolicy() {
    return this.proxyRequest("GET", "/api/thalamus/policy");
  }

  updateThalamusPolicy(body) {
    return this.proxyRequest("PUT", "/api/thalamus/policy", body);
  }

  pauseThalamus() {
    return this.proxyRequest("POST", "/api/thalamus/pause", {});
  }

  resumeThalamus() {
    return this.proxyRequest("POST", "/api/thalamus/resume", {});
  }

  recordSelfAction(fingerprint) {
    return this.proxyRequest("POST", "/api/thalamus/self-action", { fingerprint });
  }

  getLedger(limit = 20, decision = "", predicateId = "") {
    const params = new URLSearchParams({ limit: String(limit) });
    if (decision) params.set("decision", decision);
    if (predicateId) params.set("predicate_id", predicateId);
    return this.proxyRequest("GET", `/api/thalamus/ledger?${params.toString()}`);
  }

  annotateLedger(id, note) {
    return this.proxyRequest("POST", `/api/thalamus/ledger/${encodeURIComponent(id)}/note`, { note });
  }

  getAutonomyPolicy() {
    return this.proxyRequest("GET", "/api/autonomy/policy");
  }

  checkAutonomy(action, target = undefined) {
    const body = target ? { action, target } : { action };
    return this.proxyRequest("POST", "/api/autonomy/check", body);
  }

  grantAutonomy(action) {
    return this.proxyRequest("POST", "/api/autonomy/grant", { action });
  }

  revokeAutonomy(action) {
    return this.proxyRequest("DELETE", `/api/autonomy/grants/${encodeURIComponent(action)}`);
  }

  getAutonomyAudit(limit = 20) {
    const params = new URLSearchParams({ limit: String(limit) });
    return this.proxyRequest("GET", `/api/autonomy/audit?${params.toString()}`);
  }

  getDigest(hours = 24) {
    const params = new URLSearchParams({ hours: String(hours) });
    return this.proxyRequest("GET", `/api/digest?${params.toString()}`);
  }

  listLessons(limit = 20, tag = "") {
    const params = new URLSearchParams({ limit: String(limit) });
    if (tag) params.set("tag", tag);
    return this.proxyRequest("GET", `/api/journal/lessons?${params.toString()}`);
  }

  addLesson({ title, lesson, tag = "ops" }) {
    return this.proxyRequest("POST", "/api/journal/lessons", { title, lesson, tag });
  }

  deleteLesson(id) {
    return this.proxyRequest("DELETE", `/api/journal/lessons/${encodeURIComponent(id)}`);
  }

  async emitEvent({ source = "gateway", topic, summary, severity = "info", data = undefined }) {
    if (!this.enableReflex || !topic) {
      return { ok: false, skipped: true };
    }
    return this.proxyRequest(
      "POST",
      "/api/interrupts/emit",
      { source, topic, summary: summary || topic, severity, data },
      2500
    );
  }
}

let defaultReflexBridge = null;

export function getReflexBridge(config = null) {
  if (!defaultReflexBridge || config) {
    defaultReflexBridge = new ReflexBridge(config || {});
  }
  return defaultReflexBridge;
}
