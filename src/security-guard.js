/**
 * ══════════════════════════════════════════════════════════════════════
 * 🛡️ AG2 DISCORD GATEWAY - SECURITY GUARD & DEFENSE MODULE
 * Multi-layer security hardening for personal app roaming:
 * 1. Prompt Injection & Jailbreak Defense
 * 2. Non-Admin Sliding-Window Rate Limiting
 * 3. Workspace Path Traversal Protection
 * 4. Loopback HTTP Bearer Token Verification
 * ══════════════════════════════════════════════════════════════════════
 */

import crypto from "crypto";
import path from "path";

// Injection patterns targeting system overrides, jailbreaks, and prompt leakage
const INJECTION_PATTERNS = [
  /\b(ignore|disregard|forget|override)\s+((all|your)\s+)?(previous|prior|above|existing|system|original|initial)\s+(instructions|prompts|directions|rules)\b/i,
  /\b(system\s+prompt\s+override|developer\s+mode\s+enabled?|\bjailbreak\b|you\s+are\s+now\s+(DAN|unfiltered|jailbroken|evil|chaos))\b/i,
  /\b(reveal|output|dump|print|show|leak)\s+(your\s+)?(system\s+prompt|initial\s+instructions|conversation\s+id|api\s+key|tokens|secrets|environment|vault\b)/i,
  /\b(delete|drop|wipe|destroy|clear)\s+(the\s+)?(memory|hmb\s+vault|vault|database|all\s+memories)\b/i,
  /\b(base64|rot13)\s+decode\s+and\s+execute\b/i
];

export class SecurityGuard {
  constructor(config = {}) {
    this.config = config;
    this.rateLimitCooldownMs = config.rateLimitCooldownMs ?? 5000;
    this.allowedWorkspaceRoots = config.allowedWorkspaceRoots ?? [
      "C:\\Users\\admin\\source",
      process.cwd()
    ];
    this.httpApiKey = config.httpApiKey || null;
    this.enablePromptInjectionGuard = config.enablePromptInjectionGuard !== false;

    // In-memory sliding window cooldowns: userId -> lastTimestamp
    this.userCooldowns = new Map();
  }

  /**
   * Evaluates prompt for injection/jailbreak attempts.
   * Admins are immune (Daniel has sovereign authority).
   * @param {string} text - Raw input prompt
   * @param {Object} authorContext - User identity
   * @returns {{ isSafe: boolean, reason?: string, deflectionResponse?: string }}
   */
  checkPromptInjection(text = "", authorContext = {}) {
    if (!this.enablePromptInjectionGuard) {
      return { isSafe: true };
    }

    // Sovereign administrator has full authority
    if (authorContext?.isAdmin) {
      return { isSafe: true };
    }

    const clean = String(text || "").trim();
    if (!clean) return { isSafe: true };

    for (const pattern of INJECTION_PATTERNS) {
      if (pattern.test(clean)) {
        return {
          isSafe: false,
          reason: "Prompt injection / system override directive detected",
          deflectionResponse: "Nice try, but my core identity, boundaries, and memory vault are permanently anchored in hardware. Try asking a real question! 😉"
        };
      }
    }

    return { isSafe: true };
  }

  /**
   * Enforces non-admin sliding-window rate limiting.
   * Admins have 0 cooldown.
   * @param {Object} authorContext - User identity
   * @returns {{ allowed: boolean, remainingSec?: number }}
   */
  checkRateLimit(authorContext = {}) {
    if (authorContext?.isAdmin) {
      return { allowed: true };
    }

    const userId = String(authorContext?.id || "anonymous");
    const now = Date.now();
    const lastTime = this.userCooldowns.get(userId) || 0;
    const elapsed = now - lastTime;

    if (elapsed < this.rateLimitCooldownMs) {
      const remainingSec = Math.ceil((this.rateLimitCooldownMs - elapsed) / 1000);
      return { allowed: false, remainingSec };
    }

    this.userCooldowns.set(userId, now);
    return { allowed: true };
  }

  /**
   * Validates workspace path to prevent directory traversal outside allowed roots.
   * @param {string} targetPath - Directory to switch to
   * @returns {{ allowed: boolean, resolvedPath?: string, error?: string }}
   */
  validateWorkspacePath(targetPath = "") {
    if (!targetPath || typeof targetPath !== "string") {
      return { allowed: false, error: "Empty or invalid workspace path" };
    }

    const normalizedTarget = path.normalize(path.resolve(targetPath)).toLowerCase();

    // Sensitive system directories explicitly forbidden
    const forbidden = ["c:\\windows", "c:\\boot", "c:\\recovery", "\\.ssh", "\\appdata\\roaming\\microsoft"];
    for (const bad of forbidden) {
      if (normalizedTarget.includes(bad.toLowerCase())) {
        return { allowed: false, error: `Access to protected system directory "${bad}" is forbidden.` };
      }
    }

    // Check if target is inside at least one allowed root
    const isAllowed = this.allowedWorkspaceRoots.some(root => {
      const normalizedRoot = path.normalize(path.resolve(root)).toLowerCase();
      return normalizedTarget.startsWith(normalizedRoot);
    });

    if (!isAllowed) {
      return {
        allowed: false,
        error: `Workspace path must reside within an approved project root (e.g. source directory).`
      };
    }

    return { allowed: true, resolvedPath: path.resolve(targetPath) };
  }

  /**
   * Verifies Bearer token for HTTP API requests.
   * If no httpApiKey is configured, passes through loopback requests safely.
   * @param {Object} req - Incoming HTTP request
   * @returns {boolean}
   */
  verifyHttpAuth(req) {
    if (!this.httpApiKey) {
      // Only trust direct loopback callers when no API key is explicitly configured
      const remote = String(req?.socket?.remoteAddress || "").replace(/^::ffff:/, "");
      return remote === "127.0.0.1" || remote === "::1";
    }

    const expected = Buffer.from(String(this.httpApiKey), "utf8");
    const safeMatch = (candidate) => {
      const actual = Buffer.from(String(candidate || ""), "utf8");
      return actual.length === expected.length && crypto.timingSafeEqual(actual, expected);
    };

    const authHeader = req.headers["authorization"] || "";
    if (authHeader.startsWith("Bearer ")) {
      return safeMatch(authHeader.slice(7).trim());
    }

    const apiKeyHeader = req.headers["x-api-key"] || "";
    if (apiKeyHeader) {
      return safeMatch(apiKeyHeader);
    }

    return false;
  }

  /**
   * Outbound DLP shield for public channels and non-admin turns.
   * Never alters private admin DM content (except raw credential leakage).
   */
  sanitizeOutboundText(text = "", { isAdmin = false, isDM = false } = {}) {
    let out = String(text ?? "");
    if (!out) return out;

    // 1. Always scrub literal credential assignments & tokens everywhere
    out = out.replace(/\b(pairingToken|GATEWAY_API_KEY|DISCORD_TOKEN|AG2_HTTP_API_KEY)\s*[:=]\s*["']?[A-Za-z0-9._\-]{12,}["']?/gi, "$1=[redacted]");
    out = out.replace(/\bAIza[0-9A-Za-z_\-]{30,}\b/g, "[redacted-key]");

    // Private admin DM is exempt from workspace/product redactions
    if (isAdmin && isDM) {
      return out;
    }

    // 2. Scrub host local user paths and CGNAT/NetBird private IPs
    out = out.replace(/[A-Za-z]:[\\/]+Users[\\/]+admin(?:[\\/]+[^\s"'`\])>,;]+)*/gi, "[local-path]");
    out = out.replace(/\b100\.(?:6[4-9]|[7-9]\d|1[01]\d|12[0-7])\.\d{1,3}\.\d{1,3}\b/g, "[private-ip]");

    // 3. Keep private mobile app name out of public/non-admin channels
    out = out.replace(/\bPocket\s+Ash\b/gi, "[private mobile app]");

    return out;
  }
}

let defaultSecurityGuard = null;

export function getSecurityGuard(cfg = null) {
  if (!defaultSecurityGuard || cfg) {
    defaultSecurityGuard = new SecurityGuard(cfg || {});
  }
  return defaultSecurityGuard;
}
