/**
 * ══════════════════════════════════════════════════════════════════════
 * ⚡ AG2 DISCORD GATEWAY - BOUNDED REFLEX WAKE RUNNER (LAYER 3)
 * Spawns a separate, single-flight, read-only agy wake turn when
 * ash-reflex escalates a high-salience interrupt:
 * - Yields immediately if an admin/user turn is already active
 * - Enforces a rolling 24h auto-turn budget (protects weekly quota)
 * - Records self-action fingerprints to prevent watcher loops
 * - Writes concise outcome notes back into ash-reflex's wake ledger
 * ══════════════════════════════════════════════════════════════════════
 */

import { spawn } from "child_process";

export function buildBoundedWakePrompt(payload = {}, lessons = []) {
  const name = String(payload.predicate_name || payload.predicateName || "Unnamed predicate").trim();
  const ev = payload.trigger_event || payload.triggerEvent || {};
  const triage = payload.triage || {};
  const source = String(ev.source || "reflex").trim();
  const topic = String(ev.topic || "event").trim();
  const severity = String(ev.severity || "warn").trim();
  const summary = String(ev.summary || "").trim();
  const dataJson = ev.data ? JSON.stringify(ev.data) : "{}";

  const lines = [
    "[AUTONOMOUS REFLEX WAKE — BOUNDED READ-ONLY INVESTIGATION]",
    "An event-driven interrupt cleared ash-reflex's local thalamus and escalated to you.",
    "STRICT GUARDRAILS:",
    "- READ-ONLY ONLY: Inspect logs, health endpoints, processes, or git status as needed. Do NOT edit files, commit, push, kill/restart daemons, or touch secrets.",
    "- PRIVACY: Never output tokens, API keys, or private locations.",
    "- CONCISE: Reply in 1 to 2 crisp natural paragraphs (under 1,000 chars) explaining what you verified, whether anything actually needs Daniel's attention, and the single best next step. No markdown headers or dividers.",
    "",
    `Predicate : ${name} (${payload.predicate_id || payload.predicateId || "unknown"})`,
    `Event     : [${source}:${topic}] severity=${severity}`,
    `Summary   : ${summary}`,
    `Triage    : mode=${triage.triage_mode || triage.triageMode || "rules"} salience=${triage.salience ?? "n/a"} reason=${triage.reason || "escalate"}`,
    `Data      : ${dataJson}`
  ];

  const validLessons = Array.isArray(lessons) ? lessons.slice(0, 3).filter((l) => l && (l.title || l.lesson)) : [];
  if (validLessons.length > 0) {
    lines.push("", "Known Operational Lessons:");
    for (const l of validLessons) {
      const tag = l.tag ? `[${l.tag}] ` : "";
      const title = String(l.title || "Lesson").trim().slice(0, 60);
      const body = String(l.lesson || "").replace(/\s+/g, " ").trim().slice(0, 140);
      lines.push(`- ${tag}${title}: ${body}`);
    }
  }

  return lines.join("\n");
}

export function extractStreamJsonResponse(stdout = "") {
  let finalText = "";
  let streamed = "";

  for (const rawLine of String(stdout || "").split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || !line.startsWith("{")) continue;
    try {
      const evt = JSON.parse(line);
      if (evt.event === "result" || evt.type === "result") {
        const candidate = evt.result?.response || evt.response || evt.text || "";
        if (typeof candidate === "string" && candidate.trim()) {
          finalText = candidate.trim();
        }
      } else if (typeof evt.delta === "string") {
        streamed += evt.delta;
      } else if (typeof evt.text === "string" && (evt.type === "assistant" || evt.role === "assistant")) {
        streamed += evt.text;
      } else if (typeof evt.message?.content === "string" && evt.role === "assistant") {
        finalText = evt.message.content.trim();
      }
    } catch {
      // Ignore non-JSON log lines
    }
  }

  return (finalText || streamed).trim();
}

export class ReflexWakeRunner {
  constructor(config = {}, deps = {}) {
    this.config = config;
    this.enabled = config.reflexEnableAutoTurn === true;
    this.agyPath = config.agyPath || "agy";
    this.model = config.reflexWakeModel || config.communityModel || "";
    this.timeoutMs = Math.max(15000, config.reflexWakeTimeoutMs || 90000);
    this.maxAutoTurnsPerDay = Math.max(0, config.reflexMaxAutoTurnsPerDay ?? 6);
    this.cwd = config.defaultWorkspaceDir || process.cwd();
    this.bridge = deps.bridge || null;
    this.isHumanBusyFn = deps.isHumanBusyFn || (() => false);
    this.spawnFn = deps.spawn || spawn;
    this.nowFn = deps.now || (() => Date.now());

    this.inFlight = false;
    this.turnTimestamps = [];
  }

  _pruneTimestamps(now) {
    const cutoff = now - 24 * 60 * 60 * 1000;
    this.turnTimestamps = this.turnTimestamps.filter((ts) => ts >= cutoff);
  }

  getStats() {
    this._pruneTimestamps(this.nowFn());
    return {
      enabled: this.enabled,
      in_flight: this.inFlight,
      model: this.model || "cli_default",
      used_last_24h: this.turnTimestamps.length,
      max_per_24h: this.maxAutoTurnsPerDay,
      timeout_ms: this.timeoutMs
    };
  }

  async _safeAnnotate(ledgerId, note) {
    if (!ledgerId || !this.bridge?.annotateLedger) return;
    try {
      await this.bridge.annotateLedger(ledgerId, note);
    } catch {}
  }

  async runEscalateWake(payload = {}, channel = null) {
    const decision = String(payload.triage?.decision || "").toLowerCase();
    const ledgerId = payload.triage?.ledger_entry_id || payload.triage?.ledgerEntryId || null;
    const predicateId = String(payload.predicate_id || payload.predicateId || "unknown");

    if (!this.enabled) {
      return { ok: false, skipped: true, reason: "auto_turn_disabled" };
    }
    if (decision !== "escalate") {
      return { ok: false, skipped: true, reason: "not_escalated" };
    }
    if (this.inFlight) {
      await this._safeAnnotate(ledgerId, "deferred: another autonomous wake turn is in flight");
      return { ok: false, skipped: true, reason: "already_in_flight" };
    }
    if (this.isHumanBusyFn()) {
      await this._safeAnnotate(ledgerId, "deferred: active human chat turn takes priority");
      return { ok: false, skipped: true, reason: "human_busy" };
    }

    const now = this.nowFn();
    this._pruneTimestamps(now);
    if (this.turnTimestamps.length >= this.maxAutoTurnsPerDay) {
      await this._safeAnnotate(ledgerId, `skipped: daily auto-turn budget reached (${this.maxAutoTurnsPerDay}/24h)`);
      return { ok: false, skipped: true, reason: "daily_budget_exhausted" };
    }

    if (this.bridge?.checkAutonomy) {
      const check = await this.bridge.checkAutonomy("inspect_logs", `reflex-wake:${predicateId}`).catch(() => ({ ok: false }));
      if (!check?.ok) {
        await this._safeAnnotate(ledgerId, "deferred: autonomy policy gate unreachable");
        return { ok: false, skipped: true, reason: "autonomy_unreachable" };
      }
      const decision = check.data?.decision || {};
      if (decision.allowed !== true || decision.requires_approval === true) {
        const why = decision.reason || "policy_denied";
        await this._safeAnnotate(ledgerId, `blocked by autonomy gate: ${why}`);
        return { ok: false, skipped: true, reason: `autonomy_blocked:${why}` };
      }
    }

    this.inFlight = true;
    this.turnTimestamps.push(now);

    try {
      if (this.bridge?.recordSelfAction) {
        this.bridge.recordSelfAction(`reflex-wake:${predicateId}`).catch(() => {});
      }

      let lessons = [];
      if (this.bridge?.listLessons) {
        try {
          const lr = await this.bridge.listLessons(3);
          if (lr?.ok && Array.isArray(lr.data?.entries)) {
            lessons = lr.data.entries.slice(0, 3);
          }
        } catch {}
      }

      const prompt = buildBoundedWakePrompt(payload, lessons);
      const result = await this._invokeAgy(prompt);
      const summary = result.text || (result.timedOut ? "Auto-triage timed out." : `Auto-triage exited (${result.code ?? "err"}).`);
      const trimmed = summary.length > 1400 ? `${summary.slice(0, 1397)}...` : summary;

      await this._safeAnnotate(ledgerId, trimmed.slice(0, 300));

      if (channel?.send) {
        await channel.send({
          content: `🤖 **Reflex Follow-Up (${payload.predicate_name || predicateId})**\n${trimmed}`
        });
      }

      return { ok: result.code === 0 && !result.timedOut, text: trimmed, timedOut: result.timedOut };
    } catch (err) {
      await this._safeAnnotate(ledgerId, `auto-turn error: ${err.message}`);
      return { ok: false, error: err.message };
    } finally {
      this.inFlight = false;
    }
  }

  _invokeAgy(prompt) {
    return new Promise((resolve) => {
      const timeoutSec = Math.max(15, Math.floor(this.timeoutMs / 1000));
      const args = [
        "--print", prompt,
        "--output-format", "stream-json",
        "--print-timeout", `${timeoutSec}s`
      ];
      if (this.model) {
        args.push("--model", this.model);
      }

      let stdout = "";
      let stderr = "";
      let timedOut = false;
      let finished = false;

      const child = this.spawnFn(this.agyPath, args, {
        cwd: this.cwd,
        stdio: ["ignore", "pipe", "pipe"],
        windowsHide: true
      });

      const timer = setTimeout(() => {
        if (finished) return;
        timedOut = true;
        try { child.kill(); } catch {}
      }, this.timeoutMs + 5000);

      child.stdout?.on("data", (chunk) => {
        if (stdout.length < 512000) stdout += chunk.toString("utf8");
      });
      child.stderr?.on("data", (chunk) => {
        if (stderr.length < 64000) stderr += chunk.toString("utf8");
      });
      child.on("error", (err) => {
        if (finished) return;
        finished = true;
        clearTimeout(timer);
        resolve({ code: -1, timedOut: false, text: "", error: err.message });
      });
      child.on("close", (code) => {
        if (finished) return;
        finished = true;
        clearTimeout(timer);
        const text = extractStreamJsonResponse(stdout);
        resolve({ code, timedOut, text, stderr });
      });
    });
  }
}

let defaultWakeRunner = null;

export function getReflexWakeRunner(config = null, deps = null) {
  if (!defaultWakeRunner || deps) {
    defaultWakeRunner = new ReflexWakeRunner(config || {}, deps || {});
  }
  return defaultWakeRunner;
}
