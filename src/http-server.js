/**
 * ══════════════════════════════════════════════════════════════════════
 * ⚡ AG2 DISCORD GATEWAY - LOCAL ACTUATION HTTP SERVER
 * Loopback API for outbound AG2 actuation, MCP bridge, and scripts.
 * ══════════════════════════════════════════════════════════════════════
 */

import http from "http";
import fs from "fs";
import path from "path";
import { getMediaPipeline } from "./media-pipeline.js";
import { getVoiceManager } from "./voice-manager.js";
import { getReactionEngine } from "./reaction-engine.js";
import { getPresenceManager } from "./presence-manager.js";
import { getImageGenerator } from "./image-generator.js";
import { getCognitiveHeartbeat } from "./cognitive-heartbeat.js";
import { registerSlashCommands } from "./interactions.js";
import { getSecurityGuard } from "./security-guard.js";
import { triggerSelfRestart } from "./process-manager.js";
import { getYouTubeService } from "./youtube-service.js";
import { DiscordAdminService } from "./discord-admin.js";
import { getReflexBridge, formatWakeMessage } from "./reflex-bridge.js";
import { getReflexWakeRunner } from "./reflex-wake-runner.js";

// Dynamic loader for private YouTube Music extension (Local Hook)
let getYouTubeMusicService = null;
try {
  const ytmMod = await import("./ytmusic-service.js").catch(() => null);
  if (ytmMod?.getYouTubeMusicService) {
    getYouTubeMusicService = ytmMod.getYouTubeMusicService;
  }
} catch {
  // Not installed or ignored
}

export function createHttpActuationServer(
  client,
  hmb,
  config,
  voiceManager = null,
  reactionEngine = null,
  agy = null,
  presenceManager = null,
  imageGenerator = null,
  heartbeat = null,
  securityGuard = null
) {
  const security = securityGuard || getSecurityGuard(config);
  const discordAdmin = new DiscordAdminService({ client, config, agy, securityGuard: security });
  const reflex = getReflexBridge(config);
  const wakeRunner = getReflexWakeRunner(config, {
    bridge: reflex,
    isHumanBusyFn: () => (agy?.activeRuns?.size || 0) > 0
  });
  const parseJsonBody = (req) => {
    return new Promise((resolve, reject) => {
      let body = "";
      req.on("data", chunk => {
        body += chunk;
        if (body.length > 1e6) {
          req.destroy();
          reject(new Error("Request payload too large (max 1MB)"));
        }
      });
      req.on("end", () => {
        try {
          resolve(body ? JSON.parse(body) : {});
        } catch (err) {
          reject(new Error("Invalid JSON: " + err.message));
        }
      });
      req.on("error", reject);
    });
  };

  const allowedHosts = new Set([
    "127.0.0.1",
    "localhost",
    "::1",
    ...(config.httpHost && config.httpHost !== "0.0.0.0" ? [String(config.httpHost).toLowerCase()] : [])
  ]);

  const isTrustedHost = (hostHeader = "") => {
    const raw = String(hostHeader || "").trim().toLowerCase();
    if (!raw) return false;
    const hostname = raw.startsWith("[")
      ? raw.slice(1, raw.indexOf("]"))
      : raw.split(":")[0];
    return allowedHosts.has(hostname);
  };

  const isTrustedOrigin = (origin = "") => {
    if (!origin) return true; // Non-browser local caller
    try {
      const u = new URL(origin);
      return allowedHosts.has(u.hostname.toLowerCase());
    } catch {
      return false;
    }
  };

  const corsHeadersFor = (origin = "") => {
    const headers = { "X-Content-Type-Options": "nosniff" };
    if (origin && isTrustedOrigin(origin)) {
      headers["Access-Control-Allow-Origin"] = origin;
      headers["Vary"] = "Origin";
      headers["Access-Control-Allow-Methods"] = "GET, POST, OPTIONS";
      headers["Access-Control-Allow-Headers"] = "Content-Type, Authorization, X-API-Key, X-Reflex-Secret";
    }
    return headers;
  };

  const sendJson = (res, statusCode, data, origin = "") => {
    const effOrigin = origin || res.req?.headers?.origin || "";
    res.writeHead(statusCode, {
      "Content-Type": "application/json; charset=utf-8",
      ...corsHeadersFor(effOrigin)
    });
    res.end(JSON.stringify(data, null, 2));
  };

  const resolveChannel = async (channelId) => {
    let targetId = channelId;
    if (!targetId && config.allowedChannels.length > 0) {
      targetId = config.allowedChannels[0];
    }

    if (targetId) {
      try {
        const chan = await client.channels.fetch(targetId);
        if (chan && chan.isTextBased()) return chan;
      } catch {}
    }

    // Fallback: first accessible text channel in cache
    for (const guild of client.guilds.cache.values()) {
      for (const chan of guild.channels.cache.values()) {
        if (chan.isTextBased() && chan.permissionsFor(client.user)?.has("SendMessages")) {
          return chan;
        }
      }
    }

    return null;
  };

  const server = http.createServer(async (req, res) => {
    const origin = req.headers.origin || "";
    if (!isTrustedHost(req.headers.host)) {
      sendJson(res, 403, { ok: false, error: "Forbidden host." });
      return;
    }
    if (origin && !isTrustedOrigin(origin)) {
      sendJson(res, 403, { ok: false, error: "Forbidden origin." });
      return;
    }

    if (req.method === "OPTIONS") {
      res.writeHead(204, corsHeadersFor(origin));
      res.end();
      return;
    }

    const fullUrl = new URL(req.url, `http://${req.headers.host || "127.0.0.1"}`);
    const pathname = fullUrl.pathname;
    const searchParams = fullUrl.searchParams;

    // Verify bearer auth if configured (reflex wake authenticates with X-Reflex-Secret when set)
    const isReflexWake = req.method === "POST" && pathname === "/api/reflex/wake";
    if (isReflexWake && reflex.reflexSecret) {
      if (!reflex.verifyReflexRequest(req)) {
        sendJson(res, 401, { ok: false, error: "Unauthorized: Invalid or missing X-Reflex-Secret." });
        return;
      }
    } else if (!security.verifyHttpAuth(req)) {
      sendJson(res, 401, { ok: false, error: "Unauthorized: Invalid or missing API key." });
      return;
    }

    try {
      // 1. Status & Health
      if (req.method === "GET" && (pathname === "/api/status" || pathname === "/health")) {
        const guildList = Array.from(client.guilds.cache.values()).map(g => ({
          id: g.id,
          name: g.name,
          memberCount: g.memberCount
        }));

        sendJson(res, 200, {
          ok: true,
          status: client.isReady() ? "online" : "initializing",
          botTag: client.user?.tag || null,
          botId: client.user?.id || null,
          guilds: guildList,
          allowedChannels: config.allowedChannels,
          hmbAnchors: hmb.getMemoryCount(),
          vaultPath: config.hmbVaultPath
        });
        return;
      }

      if (req.method === "POST" && pathname === "/api/restart") {
        const body = await parseJsonBody(req).catch(() => ({}));
        const reason = body.reason || "Autonomous self-restart via /api/restart";
        const delayMs = typeof body.delayMs === "number" ? body.delayMs : 1000;

        sendJson(res, 200, {
          ok: true,
          message: "Gateway autonomous self-restart sequence initiated.",
          pid: process.pid,
          reason,
          delayMs
        });

        triggerSelfRestart({
          client,
          hmb,
          voiceManager,
          agySession: agy,
          delayMs,
          reason
        });
        return;
      }

      if (req.method === "POST" && pathname === "/api/commands/sync") {
        try {
          await registerSlashCommands(client);
          sendJson(res, 200, { ok: true, message: "Slash commands synced to guilds and globally with User App contexts." });
        } catch (err) {
          sendJson(res, 500, { ok: false, error: err.message });
        }
        return;
      }

      // 2. Channel List
      if (req.method === "GET" && pathname === "/api/channels") {
        const channels = [];
        for (const guild of client.guilds.cache.values()) {
          for (const chan of guild.channels.cache.values()) {
            if (chan.isTextBased() && chan.permissionsFor(client.user)?.has("SendMessages")) {
              channels.push({
                id: chan.id,
                name: chan.name,
                guildId: guild.id,
                guildName: guild.name
              });
            }
          }
        }
        sendJson(res, 200, { ok: true, channels });
        return;
      }

      // 3. Outbound Message Send
      if (req.method === "POST" && pathname === "/api/send") {
        const body = await parseJsonBody(req);
        if (!body.content || typeof body.content !== "string" || !body.content.trim()) {
          sendJson(res, 400, { ok: false, error: "Field 'content' is required and must be non-empty." });
          return;
        }

        const channel = await resolveChannel(body.channelId);
        if (!channel) {
          sendJson(res, 404, { ok: false, error: "Could not resolve a valid target Discord text channel." });
          return;
        }

        const sendOptions = { content: body.content };
        if (body.replyToId) {
          sendOptions.reply = { messageReference: body.replyToId };
        }

        const mediaPipeline = getMediaPipeline();
        const filesToSend = [];
        if (Array.isArray(body.files)) {
          for (const f of body.files) {
            if (typeof f === "string") {
              const cleanF = path.normalize(f.trim().replace(/^file:\/\/\/?/i, ""));
              if (fs.existsSync(cleanF)) filesToSend.push(cleanF);
            }
          }
        }
        if (body.filePath && typeof body.filePath === "string") {
          const cleanP = path.normalize(body.filePath.trim().replace(/^file:\/\/\/?/i, ""));
          if (fs.existsSync(cleanP)) filesToSend.push(cleanP);
        }
        if (body.imagePath && typeof body.imagePath === "string") {
          const cleanI = path.normalize(body.imagePath.trim().replace(/^file:\/\/\/?/i, ""));
          if (fs.existsSync(cleanI)) filesToSend.push(cleanI);
        }
        if (body.imageUrl && typeof body.imageUrl === "string") {
          const dlPath = await mediaPipeline.downloadMedia(body.imageUrl);
          if (dlPath) filesToSend.push(dlPath);
        }

        if (filesToSend.length > 0) {
          sendOptions.files = filesToSend;
        }

        const sent = await channel.send(sendOptions);
        sendJson(res, 200, {
          ok: true,
          messageId: sent.id,
          channelId: sent.channelId,
          channelName: channel.name,
          timestamp: sent.createdTimestamp
        });
        return;
      }

      // 3b. Direct File Upload Actuation
      if (req.method === "POST" && pathname === "/api/upload") {
        const body = await parseJsonBody(req);
        if (!body.filePath || typeof body.filePath !== "string") {
          sendJson(res, 400, { ok: false, error: "Field 'filePath' is required." });
          return;
        }

        let cleanPath = body.filePath.trim().replace(/^file:\/\/\/?/i, "");
        cleanPath = path.normalize(cleanPath);

        if (!fs.existsSync(cleanPath)) {
          sendJson(res, 404, { ok: false, error: `File not found on disk: ${cleanPath}` });
          return;
        }

        const stats = fs.statSync(cleanPath);
        const maxSizeBytes = (parseInt(process.env.MAX_ATTACHMENT_SIZE_MB || "25", 10) * 1024 * 1024);
        if (stats.size > maxSizeBytes) {
          sendJson(res, 400, {
            ok: false,
            error: `File exceeds maximum upload size of ${maxSizeBytes / 1024 / 1024} MB (actual: ${(stats.size / 1024 / 1024).toFixed(1)} MB)`
          });
          return;
        }

        const channel = await resolveChannel(body.channelId);
        if (!channel) {
          sendJson(res, 404, { ok: false, error: "Could not resolve a valid target Discord text channel." });
          return;
        }

        const sendOptions = {
          content: body.message || body.content || `📎 **Attached**: \`${path.basename(cleanPath)}\` (${(stats.size / 1024 / 1024).toFixed(2)} MB)`,
          files: [cleanPath]
        };

        const sent = await channel.send(sendOptions);
        sendJson(res, 200, {
          ok: true,
          messageId: sent.id,
          channelId: sent.channelId,
          channelName: channel.name,
          filename: path.basename(cleanPath),
          sizeBytes: stats.size
        });
        return;
      }

      // 3c. Interrupt Active Turn Execution
      if (req.method === "POST" && pathname === "/api/interrupt") {
        if (!agy) {
          sendJson(res, 503, { ok: false, error: "AgySessionManager not attached to HTTP server." });
          return;
        }
        const body = await parseJsonBody(req);
        const target = body.target || body.channelId || body.sessionId || null;
        const result = agy.interrupt(target);
        sendJson(res, result.success ? 200 : 404, result);
        return;
      }

      // 3d. Workspace Inspection & Switch
      if (req.method === "GET" && pathname === "/api/workspace") {
        if (!agy) {
          sendJson(res, 200, { ok: true, current: process.cwd(), workspaces: {} });
          return;
        }
        const channelId = searchParams.get("channelId");
        sendJson(res, 200, {
          ok: true,
          current: agy.getWorkspace(channelId),
          workspaces: Object.fromEntries(agy.workspaceMap)
        });
        return;
      }

      if (req.method === "POST" && pathname === "/api/workspace") {
        if (!agy) {
          sendJson(res, 503, { ok: false, error: "AgySessionManager not attached." });
          return;
        }
        const body = await parseJsonBody(req);
        try {
          const resObj = agy.setWorkspace(body.channelId || "default", body.path);
          sendJson(res, 200, { ok: true, ...resObj });
        } catch (err) {
          sendJson(res, 400, { ok: false, error: err.message });
        }
        return;
      }

      // 3d-2. Live Model Inspection & Zero-Restart Hot-Swap
      if (req.method === "GET" && pathname === "/api/model") {
        if (!agy) {
          sendJson(res, 503, { ok: false, error: "AgySessionManager not attached." });
          return;
        }
        const channelId = searchParams.get("channelId") || undefined;
        sendJson(res, 200, {
          ok: true,
          admin: agy.getModelSummary({ isAdmin: true }, { channelId }),
          collaborator: agy.getModelSummary({ isAdmin: false, isCollaborator: true }, { channelId }),
          community: agy.getModelSummary({ isAdmin: false, isCollaborator: false }, { channelId })
        });
        return;
      }

      if (req.method === "POST" && pathname === "/api/model") {
        if (!agy) {
          sendJson(res, 503, { ok: false, error: "AgySessionManager not attached." });
          return;
        }
        const body = await parseJsonBody(req);
        try {
          const resObj = agy.setModel(body.scope || "admin", body.model || null, body.effort || null);
          sendJson(res, 200, { ok: true, ...resObj });
        } catch (err) {
          sendJson(res, 400, { ok: false, error: err.message });
        }
        return;
      }

      // 3d-3. Runtime Wall-Clock Latency & Antigravity Quota Telemetry
      if (req.method === "GET" && (pathname === "/api/telemetry" || pathname === "/api/quota")) {
        if (!agy) {
          sendJson(res, 503, { ok: false, error: "AgySessionManager not attached." });
          return;
        }
        const forceRefresh = ["1", "true", "yes"].includes(String(searchParams.get("refresh") || "").toLowerCase());
        const channelId = searchParams.get("channelId") || undefined;
        if (pathname === "/api/quota") {
          const quota = await agy.getQuotaUsage({ forceRefresh, wait: true });
          sendJson(res, quota.ok ? 200 : 502, { ok: quota.ok, quota });
          return;
        }
        const summary = await agy.getTelemetrySummary({ forceRefresh, wait: true, channelId });
        sendJson(res, 200, { ok: true, ...summary });
        return;
      }

      // 3e. Artifacts Listing
      if (req.method === "GET" && pathname === "/api/artifacts") {
        const artifactsDir = path.resolve(config.artifactDir || path.join(process.cwd(), "data", "artifacts"));
        const list = [];
        if (fs.existsSync(artifactsDir)) {
          const files = fs.readdirSync(artifactsDir);
          for (const f of files) {
            const p = path.join(artifactsDir, f);
            try {
              const stat = fs.statSync(p);
              if (stat.isFile()) {
                list.push({
                  name: f,
                  sizeBytes: stat.size,
                  modifiedAt: stat.mtime.toISOString(),
                  url: `http://${config.httpHost || "127.0.0.1"}:${config.httpPort || 18895}/artifacts/${encodeURIComponent(f)}`
                });
              }
            } catch {}
          }
        }
        sendJson(res, 200, { ok: true, artifacts: list });
        return;
      }

      // 3f. Artifact Static Viewer / File Serving
      if (req.method === "GET" && pathname.startsWith("/artifacts")) {
        const rawSubPath = decodeURIComponent(pathname.replace(/^\/artifacts\/?/, ""));
        if (!rawSubPath) {
          sendJson(res, 400, { ok: false, error: "Artifact filename required." });
          return;
        }

        const allowedRoots = [
          path.resolve(config.artifactDir || path.join(process.cwd(), "data", "artifacts")),
          path.resolve(process.cwd(), "data", "artifacts"),
          path.resolve(process.env.USERPROFILE || "", ".gemini", "antigravity", "brain")
        ];

        let targetFile = null;
        for (const root of allowedRoots) {
          const candidate = path.resolve(root, rawSubPath);
          if (candidate.startsWith(root) && fs.existsSync(candidate) && fs.statSync(candidate).isFile()) {
            targetFile = candidate;
            break;
          }
        }

        if (!targetFile) {
          sendJson(res, 404, { ok: false, error: `Artifact not found: ${rawSubPath}` });
          return;
        }

        const ext = path.extname(targetFile).toLowerCase();
        const isDownload = searchParams.get("download") === "true";
        const acceptHeader = req.headers["accept"] || "";

        // If markdown and viewed in browser, render styled HTML viewer
        if (ext === ".md" && !isDownload && acceptHeader.includes("text/html")) {
          const content = fs.readFileSync(targetFile, "utf8");
          const html = renderArtifactHtml(path.basename(targetFile), content);
          res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
          res.end(html);
          return;
        }

        const mimeTypes = {
          ".html": "text/html; charset=utf-8",
          ".htm": "text/html; charset=utf-8",
          ".md": "text/markdown; charset=utf-8",
          ".txt": "text/plain; charset=utf-8",
          ".json": "application/json; charset=utf-8",
          ".png": "image/png",
          ".jpg": "image/jpeg",
          ".jpeg": "image/jpeg",
          ".webp": "image/webp",
          ".gif": "image/gif",
          ".svg": "image/svg+xml",
          ".mp4": "video/mp4",
          ".webm": "video/webm",
          ".wav": "audio/wav",
          ".mp3": "audio/mpeg",
          ".pdf": "application/pdf",
          ".docx": "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
          ".zip": "application/zip"
        };

        const contentType = mimeTypes[ext] || "application/octet-stream";
        res.writeHead(200, {
          "Content-Type": contentType,
          "Content-Length": fs.statSync(targetFile).size,
          ...(isDownload ? { "Content-Disposition": `attachment; filename="${path.basename(targetFile)}"` } : {})
        });
        fs.createReadStream(targetFile).pipe(res);
        return;
      }

      // 4. Inbound History Inspection
      if (req.method === "GET" && pathname === "/api/history") {
        const channelId = searchParams.get("channelId");
        const limit = Math.min(parseInt(searchParams.get("limit") || "10", 10), 50);

        const channel = await resolveChannel(channelId);
        if (!channel) {
          sendJson(res, 404, { ok: false, error: "Could not resolve target Discord text channel." });
          return;
        }

        const fetched = await channel.messages.fetch({ limit });
        const messages = Array.from(fetched.values()).map(m => ({
          id: m.id,
          author: m.author.tag,
          authorId: m.author.id,
          authorName: m.member?.displayName || m.author.username,
          content: m.content,
          timestamp: m.createdTimestamp,
          isBot: m.author.bot,
          attachments: m.attachments.map(a => a.url)
        }));

        sendJson(res, 200, {
          ok: true,
          channelId: channel.id,
          channelName: channel.name,
          messages
        });
        return;
      }

      // 5. Commit Memory Anchor to HMB (idempotent + placeholder-guarded)
      if (req.method === "POST" && pathname === "/api/remember") {
        const body = await parseJsonBody(req);
        if (!body.concept || !body.content) {
          sendJson(res, 400, { ok: false, error: "Fields 'concept' and 'content' are required." });
          return;
        }
        const reqCategory = body.category || "EPISODIC";
        if (typeof hmb.isPlaceholderAnchor === "function" && hmb.isPlaceholderAnchor(reqCategory, body.concept, body.content)) {
          sendJson(res, 400, { ok: false, error: "Rejected placeholder memory anchor." });
          return;
        }
        const existing = typeof hmb.findDuplicateAnchor === "function"
          ? hmb.findDuplicateAnchor(reqCategory, body.concept, body.content)
          : null;
        if (existing) {
          sendJson(res, 200, {
            ok: true,
            deduplicated: true,
            anchor: {
              id: existing.id.toString(),
              concept: existing.concept_name,
              content: existing.text_content,
              category: existing.category,
              weight: existing.weight
            },
            totalAnchors: hmb.getMemoryCount()
          });
          return;
        }

        const anchor = hmb.addMemory({
          concept_name: body.concept,
          text_content: body.content,
          category: reqCategory,
          weight: typeof body.weight === "number" ? body.weight : 1.0,
          emotional_salience: typeof body.emotionalSalience === "number" ? body.emotionalSalience : 0.95
        });

        hmb.saveToHmb(config.hmbVaultPath);

        sendJson(res, 200, {
          ok: true,
          deduplicated: false,
          anchor: {
            id: anchor.id.toString(),
            concept: anchor.concept_name,
            content: anchor.text_content,
            category: anchor.category,
            weight: anchor.weight
          },
          totalAnchors: hmb.getMemoryCount()
        });
        return;
      }

      // 6. Semantic Cosine Recall from HMB (supports category partition filtering)
      if ((req.method === "GET" || req.method === "POST") && pathname === "/api/recall") {
        let body = {};
        if (req.method === "POST") {
          try { body = await readJsonBody(req); } catch {}
        }
        const query = searchParams.get("query") || body.query;
        if (!query) {
          sendJson(res, 400, { ok: false, error: "Query parameter 'query' is required." });
          return;
        }
        const k = parseInt(searchParams.get("k") || body.k || body.topK || "3", 10);
        const category = searchParams.get("category") || body.category;
        const results = hmb.searchTopK(query, k, 0.10, { category }).map(r => ({
          id: r.anchor.id.toString(),
          concept: r.anchor.concept_name,
          content: r.anchor.text_content,
          category: r.anchor.category,
          score: r.score,
          similarity: r.similarity
        }));

        sendJson(res, 200, { ok: true, query, category, results });
        return;
      }

      // 7. Expressive Reaction Actuation
      if (req.method === "POST" && pathname === "/api/react") {
        const body = await parseJsonBody(req);
        if (!body.messageId || !body.emoji) {
          sendJson(res, 400, { ok: false, error: "Fields 'messageId' and 'emoji' are required." });
          return;
        }

        const channel = await resolveChannel(body.channelId);
        if (!channel) {
          sendJson(res, 404, { ok: false, error: "Target Discord channel could not be resolved." });
          return;
        }

        let targetMsg;
        try {
          targetMsg = await channel.messages.fetch(body.messageId);
        } catch {
          sendJson(res, 404, { ok: false, error: `Message with ID ${body.messageId} not found in channel.` });
          return;
        }

        const engine = reactionEngine || getReactionEngine(client);
        const success = await engine.reactToMessage(targetMsg, body.emoji);

        sendJson(res, 200, {
          ok: success,
          messageId: body.messageId,
          emoji: body.emoji,
          channelId: channel.id
        });
        return;
      }

      // 7b. Dynamic Rich Presence Management
      if (req.method === "POST" && pathname === "/api/presence") {
        const body = await parseJsonBody(req);
        if (!body.activity && !body.status) {
          sendJson(res, 400, { ok: false, error: "Field 'activity' or 'status' is required." });
          return;
        }

        const pm = presenceManager || getPresenceManager(client);
        if (!pm) {
          sendJson(res, 503, { ok: false, error: "PresenceManager not initialized." });
          return;
        }

        const success = pm.setPresence(body.activity, body.status || "online", body.type || "playing");
        sendJson(res, 200, {
          ok: success,
          presence: pm.getPresence()
        });
        return;
      }

      if (req.method === "GET" && pathname === "/api/presence") {
        const pm = presenceManager || getPresenceManager(client);
        sendJson(res, 200, {
          ok: true,
          presence: pm ? pm.getPresence() : null
        });
        return;
      }

      // 7c. Autonomous Image Generation & Routing Egress
      if (req.method === "POST" && pathname === "/api/image/generate") {
        const body = await parseJsonBody(req);
        if (!body.prompt || typeof body.prompt !== "string") {
          sendJson(res, 400, { ok: false, error: "Field 'prompt' is required and must be non-empty." });
          return;
        }

        const imgGen = imageGenerator || getImageGenerator();
        try {
          const genResult = await imgGen.generateImage(body.prompt, {
            engine: body.engine,
            preset: body.preset,
            quality: body.quality,
            model: body.model,
            width: body.width,
            height: body.height,
            steps: body.steps,
            cfgScale: body.cfgScale ?? body.cfg_scale,
            samplingMethod: body.samplingMethod ?? body.sampling_method,
            scheduler: body.scheduler,
            negativePrompt: body.negativePrompt ?? body.negative_prompt,
            seed: body.seed,
            lora: body.lora ?? body.loras,
            loraWeight: body.loraWeight ?? body.lora_weight,
            initImage: body.initImage ?? body.init_image,
            strength: body.strength ?? body.denoisingStrength ?? body.denoising_strength,
            progressive: Boolean(body.progressive),
            style: body.style,
            title: body.title,
            format: body.format
          });

          let sentMessage = null;
          if (body.channelId) {
            const channel = await resolveChannel(body.channelId);
            if (channel) {
              const engineLabel = genResult.engine === "sd" ? `Haven SD [${genResult.model || "RealVisXL Lightning"}] ⚡` : genResult.engine === "google" ? "Google Nano Banana 🍌" : "Visual Card 🎨";
              const attachMsg = body.message || `🖼️ **Generated Visual**: \`${genResult.filename}\` (${engineLabel}${genResult.routedFrom ? " - failover from " + genResult.routedFrom : ""})`;
              sentMessage = await channel.send({
                content: attachMsg,
                files: [genResult.imagePath]
              });
            }
          }

          sendJson(res, 200, {
            ok: true,
            ...genResult,
            messageId: sentMessage?.id || null,
            channelId: sentMessage?.channelId || null,
            url: `http://${config.httpHost || "127.0.0.1"}:${config.httpPort || 18895}/artifacts/images/${encodeURIComponent(genResult.filename)}`
          });
          return;
        } catch (genErr) {
          sendJson(res, 500, { ok: false, error: genErr.message });
          return;
        }
      }

      // 7c-2. Image Engine & Routing Status Inspection
      if (req.method === "GET" && pathname === "/api/image/status") {
        const imgGen = imageGenerator || getImageGenerator();
        const status = imgGen.getEngineStatus();
        sendJson(res, 200, { ok: true, ...status });
        return;
      }

      // 7d. Custom Emojis & Stickers Introspection
      if (req.method === "GET" && pathname === "/api/emojis") {
        const guildId = searchParams.get("guildId");
        let targetGuild = null;
        if (guildId) {
          try { targetGuild = await client.guilds.fetch(guildId); } catch {}
        }
        if (!targetGuild) {
          targetGuild = client.guilds?.cache?.first?.() || Array.from(client.guilds?.cache?.values?.() || [])[0];
        }

        const engine = reactionEngine || getReactionEngine(client);
        const emojis = engine.getGuildEmojiList(targetGuild);
        sendJson(res, 200, { ok: true, count: emojis.length, emojis });
        return;
      }

      if (req.method === "GET" && pathname === "/api/stickers") {
        const guildId = searchParams.get("guildId");
        let targetGuild = null;
        if (guildId) {
          try { targetGuild = await client.guilds.fetch(guildId); } catch {}
        }
        if (!targetGuild) {
          targetGuild = client.guilds?.cache?.first?.() || Array.from(client.guilds?.cache?.values?.() || [])[0];
        }

        const engine = reactionEngine || getReactionEngine(client);
        const stickers = engine.getGuildStickerList(targetGuild);
        sendJson(res, 200, { ok: true, count: stickers.length, stickers });
        return;
      }

      // 8. Voice Channel Presence & Speech Synthesis
      if (req.method === "POST" && pathname === "/api/voice/join") {
        const body = await parseJsonBody(req);
        if (!body.channelId) {
          sendJson(res, 400, { ok: false, error: "Field 'channelId' is required." });
          return;
        }

        let targetChan;
        try {
          targetChan = await client.channels.fetch(body.channelId);
        } catch {}

        if (!targetChan) {
          sendJson(res, 404, { ok: false, error: `Channel ${body.channelId} not found.` });
          return;
        }

        const vm = voiceManager || getVoiceManager();
        const result = await vm.join(targetChan);
        sendJson(res, 200, { ok: true, ...result });
        return;
      }

      if (req.method === "POST" && pathname === "/api/voice/leave") {
        const body = await parseJsonBody(req);
        const guildId = body.guildId || Array.from(client.guilds.cache.keys())[0];
        if (!guildId) {
          sendJson(res, 400, { ok: false, error: "Field 'guildId' is required or could not be determined." });
          return;
        }

        const vm = voiceManager || getVoiceManager();
        const result = vm.leave(guildId);
        sendJson(res, 200, { ok: true, ...result });
        return;
      }

      if (req.method === "POST" && pathname === "/api/voice/speak") {
        const body = await parseJsonBody(req);
        if (!body.text || typeof body.text !== "string") {
          sendJson(res, 400, { ok: false, error: "Field 'text' is required and must be non-empty." });
          return;
        }

        const guildId = body.guildId || Array.from(client.guilds.cache.keys())[0];
        if (!guildId) {
          sendJson(res, 400, { ok: false, error: "Field 'guildId' could not be resolved." });
          return;
        }

        const vm = voiceManager || getVoiceManager();
        const result = await vm.speakText(guildId, body.text, {
          voice: body.voice,
          rate: body.rate,
          volume: body.volume
        });
        sendJson(res, 200, { ok: true, ...result });
        return;
      }

      if (req.method === "POST" && pathname === "/api/voice/play") {
        const body = await parseJsonBody(req);
        if (!body.filePath || typeof body.filePath !== "string") {
          sendJson(res, 400, { ok: false, error: "Field 'filePath' is required." });
          return;
        }

        const guildId = body.guildId || Array.from(client.guilds.cache.keys())[0];
        if (!guildId) {
          sendJson(res, 400, { ok: false, error: "Field 'guildId' could not be resolved." });
          return;
        }

        const vm = voiceManager || getVoiceManager();
        const result = await vm.playAudioFile(guildId, body.filePath);
        sendJson(res, 200, { ok: true, ...result });
        return;
      }

      if (req.method === "GET" && pathname === "/api/voice/status") {
        const guildId = searchParams.get("guildId") || Array.from(client.guilds.cache.keys())[0];
        const vm = voiceManager || getVoiceManager();
        const status = vm.getStatus(guildId);
        sendJson(res, 200, { ok: true, guildId, ...status });
        return;
      }

      // ─── Cognitive Heartbeat & Consciousness Pulse ────────────────────────────
      if (req.method === "GET" && pathname === "/api/heartbeat/status") {
        const hb = heartbeat || getCognitiveHeartbeat();
        const status = hb.getStatus();
        sendJson(res, 200, { ok: true, ...status });
        return;
      }

      if (req.method === "POST" && pathname === "/api/heartbeat/trigger") {
        const hb = heartbeat || getCognitiveHeartbeat();
        const pulseReport = await hb.pulse();
        sendJson(res, 200, { ok: true, report: pulseReport });
        return;
      }

      if (req.method === "POST" && pathname === "/api/heartbeat/toggle") {
        const body = await parseJsonBody(req);
        const hb = heartbeat || getCognitiveHeartbeat();
        if (body.enabled === false) {
          hb.stop();
        } else {
          hb.start();
        }
        sendJson(res, 200, { ok: true, enabled: hb.enabled });
        return;
      }

      // ─── YouTube Music Account & Discovery Routes ─────────────────────────────
      if (pathname.startsWith("/api/ytmusic/")) {
        if (!getYouTubeMusicService) {
          sendJson(res, 501, { ok: false, error: "YouTube Music extension is not installed or enabled in this gateway build." });
          return;
        }
      }

      if (req.method === "GET" && pathname === "/api/ytmusic/status") {
        const ytm = getYouTubeMusicService();
        const status = await ytm.getStatus();
        sendJson(res, 200, { ok: true, ...status });
        return;
      }

      if (req.method === "GET" && pathname === "/api/ytmusic/search") {
        const query = searchParams.get("q") || searchParams.get("query") || "";
        if (!query) {
          sendJson(res, 400, { ok: false, error: "Query parameter 'q' or 'query' is required." });
          return;
        }
        const filter = searchParams.get("filter") || "songs";
        const limit = parseInt(searchParams.get("limit") || "10", 10);
        const ytm = getYouTubeMusicService();
        const results = await ytm.search(query, { filter, limit });
        sendJson(res, 200, { ok: true, ...results });
        return;
      }

      if (req.method === "GET" && pathname === "/api/ytmusic/liked") {
        const limit = parseInt(searchParams.get("limit") || "25", 10);
        const ytm = getYouTubeMusicService();
        const liked = await ytm.getLikedSongs(limit);
        sendJson(res, 200, { ok: true, ...liked });
        return;
      }

      if (req.method === "GET" && pathname === "/api/ytmusic/playlists") {
        const limit = parseInt(searchParams.get("limit") || "25", 10);
        const ytm = getYouTubeMusicService();
        const playlists = await ytm.getPlaylists(limit);
        sendJson(res, 200, { ok: true, ...playlists });
        return;
      }

      if (req.method === "GET" && pathname === "/api/ytmusic/playlist") {
        const playlistId = searchParams.get("id") || searchParams.get("playlistId");
        if (!playlistId) {
          sendJson(res, 400, { ok: false, error: "Query parameter 'id' or 'playlistId' is required." });
          return;
        }
        const limit = parseInt(searchParams.get("limit") || "50", 10);
        const ytm = getYouTubeMusicService();
        const playlist = await ytm.getPlaylistDetails(playlistId, limit);
        sendJson(res, 200, { ok: true, ...playlist });
        return;
      }

      if (req.method === "POST" && pathname === "/api/ytmusic/playlist/create") {
        const body = await parseJsonBody(req);
        if (!body.title) {
          sendJson(res, 400, { ok: false, error: "Field 'title' is required." });
          return;
        }
        const ytm = getYouTubeMusicService();
        const result = await ytm.createPlaylist(body.title, body);
        sendJson(res, 200, { ok: true, ...result });
        return;
      }

      if (req.method === "POST" && pathname === "/api/ytmusic/playlist/add") {
        const body = await parseJsonBody(req);
        if (!body.playlistId || !body.videoIds) {
          sendJson(res, 400, { ok: false, error: "Fields 'playlistId' and 'videoIds' are required." });
          return;
        }
        const ytm = getYouTubeMusicService();
        const result = await ytm.addToPlaylist(body.playlistId, body.videoIds);
        sendJson(res, 200, { ok: true, ...result });
        return;
      }

      if (req.method === "GET" && pathname === "/api/ytmusic/history") {
        const limit = parseInt(searchParams.get("limit") || "20", 10);
        const ytm = getYouTubeMusicService();
        const history = await ytm.getHistory(limit);
        sendJson(res, 200, { ok: true, ...history });
        return;
      }

      if (req.method === "POST" && pathname === "/api/ytmusic/rate") {
        const body = await parseJsonBody(req);
        if (!body.videoId) {
          sendJson(res, 400, { ok: false, error: "Field 'videoId' is required." });
          return;
        }
        const ytm = getYouTubeMusicService();
        const result = await ytm.rateSong(body.videoId, body.rating || "LIKE");
        sendJson(res, 200, { ok: true, ...result });
        return;
      }

      if (req.method === "GET" && pathname === "/api/ytmusic/song") {
        const videoId = searchParams.get("videoId") || searchParams.get("id");
        if (!videoId) {
          sendJson(res, 400, { ok: false, error: "Query parameter 'videoId' is required." });
          return;
        }
        const ytm = getYouTubeMusicService();
        const info = await ytm.getSongInfo(videoId);
        sendJson(res, 200, { ok: true, ...info });
        return;
      }

      if (req.method === "GET" && pathname === "/api/ytmusic/lyrics") {
        const videoId = searchParams.get("videoId") || searchParams.get("id");
        if (!videoId) {
          sendJson(res, 400, { ok: false, error: "Query parameter 'videoId' is required." });
          return;
        }
        const ytm = getYouTubeMusicService();
        const lyrics = await ytm.getLyrics(videoId);
        sendJson(res, 200, { ok: true, ...lyrics });
        return;
      }

      if (req.method === "GET" && pathname === "/api/ytmusic/recommendations") {
        const videoId = searchParams.get("videoId") || searchParams.get("id");
        if (!videoId) {
          sendJson(res, 400, { ok: false, error: "Query parameter 'videoId' is required." });
          return;
        }
        const limit = parseInt(searchParams.get("limit") || "10", 10);
        const ytm = getYouTubeMusicService();
        const recs = await ytm.getRecommendations(videoId, limit);
        sendJson(res, 200, { ok: true, ...recs });
        return;
      }

      if (req.method === "POST" && pathname === "/api/ytmusic/setup") {
        const body = await parseJsonBody(req);
        if (!body.headers) {
          sendJson(res, 400, { ok: false, error: "Field 'headers' (raw headers string or JSON) is required." });
          return;
        }
        const ytm = getYouTubeMusicService();
        const result = await ytm.setupHeaders(body.headers);
        sendJson(res, 200, { ok: true, ...result });
        return;
      }

      // ─── General YouTube Discovery & Metadata Routes ──────────────────────────
      if (pathname.startsWith("/api/youtube/")) {
        if (config?.enableYouTube === false) {
          sendJson(res, 503, { ok: false, error: "YouTube API integration is disabled in gateway config." });
          return;
        }

        const yt = config?.youtubeService || getYouTubeService({
          apiKey: config?.youtubeApiKey,
          hl: config?.youtubeLanguage || "en",
          gl: config?.youtubeRegion || "US"
        });

        if (req.method === "GET" && pathname === "/api/youtube/status") {
          sendJson(res, 200, yt.getStatus());
          return;
        }

        const ytActionRoutes = {
          "/api/youtube/search": async () => {
            const q = searchParams.get("q") || searchParams.get("query") || "";
            if (!q) return { status: 400, payload: { ok: false, error: "Query parameter 'q' or 'query' is required." } };
            const resData = await yt.search(q, {
              type: searchParams.get("type") || "all",
              limit: parseInt(searchParams.get("limit") || "10", 10)
            });
            return { status: resData.ok ? 200 : 400, payload: resData };
          },
          "/api/youtube/video": async () => {
            const id = searchParams.get("id") || searchParams.get("videoId") || searchParams.get("url") || "";
            if (!id) return { status: 400, payload: { ok: false, error: "Query parameter 'id' or 'videoId' is required." } };
            const resData = await yt.getVideoDetails(id, {
              relatedLimit: parseInt(searchParams.get("relatedLimit") || "8", 10)
            });
            return { status: resData.ok ? 200 : 400, payload: resData };
          },
          "/api/youtube/channel": async () => {
            const id = searchParams.get("id") || searchParams.get("handle") || searchParams.get("url") || "";
            if (!id) return { status: 400, payload: { ok: false, error: "Query parameter 'id' or 'handle' is required." } };
            const resData = await yt.getChannel(id, {
              limit: parseInt(searchParams.get("limit") || "10", 10)
            });
            return { status: resData.ok ? 200 : 400, payload: resData };
          },
          "/api/youtube/playlist": async () => {
            const id = searchParams.get("id") || searchParams.get("playlistId") || searchParams.get("url") || "";
            if (!id) return { status: 400, payload: { ok: false, error: "Query parameter 'id' or 'playlistId' is required." } };
            const resData = await yt.getPlaylist(id, {
              limit: parseInt(searchParams.get("limit") || "25", 10)
            });
            return { status: resData.ok ? 200 : 400, payload: resData };
          },
          "/api/youtube/recommendations": async () => {
            const id = searchParams.get("id") || searchParams.get("videoId") || searchParams.get("url") || "";
            if (!id) return { status: 400, payload: { ok: false, error: "Query parameter 'id' or 'videoId' is required." } };
            const resData = await yt.getRecommendations(id, {
              limit: parseInt(searchParams.get("limit") || "10", 10)
            });
            return { status: resData.ok ? 200 : 400, payload: resData };
          }
        };

        if (req.method === "GET" && ytActionRoutes[pathname]) {
          const out = await ytActionRoutes[pathname]();
          sendJson(res, out.status, out.payload);
          return;
        }
      }

      // ─── Discord Server Admin Control API (Strictly Locked to ADMIN_USERS) ───
      if (pathname.startsWith("/api/admin/")) {
        const body = req.method === "POST" ? await parseJsonBody(req) : {};
        const actionName = pathname === "/api/admin/execute"
          ? String(body?.action || "").trim()
          : pathname.replace("/api/admin/", "").replace(/-/g, "_");

        const auth = discordAdmin.authorizeRequest({
          req,
          body,
          queryParams: searchParams,
          action: actionName
        });
        if (!auth.allowed) {
          sendJson(res, auth.statusCode || 403, { ok: false, error: auth.error });
          return;
        }

        const mapAdminErrorStatus = (err) => {
          const msg = String(err?.message || "");
          if (err?.code === 50013 || /guard:|Missing Permissions/i.test(msg)) return 403;
          if (/not found/i.test(msg)) return 404;
          if (/required|Unsupported|must be|Provide|Multiple guilds|Unknown Discord permission/i.test(msg)) return 400;
          return 500;
        };

        try {
          if (req.method === "GET" && pathname === "/api/admin/status") {
            const result = await discordAdmin.getAdminStatus(searchParams.get("guildId") || null);
            sendJson(res, 200, result);
            return;
          }

          if (req.method === "GET" && pathname === "/api/admin/audit") {
            const limit = searchParams.get("limit") ? parseInt(searchParams.get("limit"), 10) : 25;
            sendJson(res, 200, { ok: true, entries: discordAdmin.getGatewayAuditLog(limit) });
            return;
          }

          if (req.method === "GET" && (
            pathname === "/api/admin/channels" ||
            pathname === "/api/admin/roles" ||
            pathname === "/api/admin/members" ||
            pathname === "/api/admin/audit-logs"
          )) {
            const getActionMap = {
              "/api/admin/channels": "channels",
              "/api/admin/roles": "roles",
              "/api/admin/members": "members",
              "/api/admin/audit-logs": "audit_logs"
            };
            const params = {
              guildId: searchParams.get("guildId") || undefined,
              channelId: searchParams.get("channelId") || undefined,
              query: searchParams.get("query") || undefined,
              limit: searchParams.get("limit") !== null ? Number(searchParams.get("limit")) : undefined,
              actionType: searchParams.get("actionType") !== null ? Number(searchParams.get("actionType")) : undefined
            };
            const result = await discordAdmin.executeAction(getActionMap[pathname], params, auth);
            sendJson(res, 200, result);
            return;
          }

          if (req.method === "POST" && pathname === "/api/admin/execute") {
            if (!body.action || typeof body.action !== "string") {
              sendJson(res, 400, { ok: false, error: "Field 'action' is required." });
              return;
            }
            const result = await discordAdmin.executeAction(body.action, body, auth);
            sendJson(res, 200, result);
            return;
          }
        } catch (adminErr) {
          sendJson(res, mapAdminErrorStatus(adminErr), { ok: false, error: adminErr.message });
          return;
        }
      }

      // ─── ash-reflex Interrupt Bus Bridge (Loopback / X-Reflex-Secret) ───
      if (pathname.startsWith("/api/reflex/")) {
        if (isReflexWake) {
          if (!reflex.verifyReflexRequest(req)) {
            sendJson(res, 401, { ok: false, error: "Unauthorized: Loopback caller or valid X-Reflex-Secret required." });
            return;
          }
          const body = await parseJsonBody(req);
          if (!body || (!body.predicate_name && !body.predicateName && !body.trigger_event && !body.triggerEvent)) {
            sendJson(res, 400, { ok: false, error: "Valid InterruptFiredEvent payload required." });
            return;
          }
          const targetChannelId = reflex.resolveWakeChannelId(body);
          const channel = await resolveChannel(targetChannelId);
          if (!channel) {
            sendJson(res, 404, { ok: false, error: "Could not resolve a target Discord channel for reflex wake." });
            return;
          }
          const content = formatWakeMessage(body);
          const sent = await channel.send({ content });
          const willEscalate = body.triage?.decision === "escalate" && wakeRunner.enabled;
          if (willEscalate) {
            wakeRunner.runEscalateWake(body, channel).catch((err) => {
              console.warn(`[Reflex WakeRunner] ${err.message}`);
            });
          }
          sendJson(res, 200, { ok: true, messageId: sent.id, channelId: sent.channelId, escalated: willEscalate });
          return;
        }

        if (req.method === "GET" && pathname === "/api/reflex/thalamus/stats") {
          const out = await reflex.getThalamusStats();
          sendJson(res, out.statusCode, { ...out.data, wake_runner: wakeRunner.getStats() });
          return;
        }

        if (req.method === "GET" && pathname === "/api/reflex/thalamus/policy") {
          const out = await reflex.getThalamusPolicy();
          sendJson(res, out.statusCode, out.data);
          return;
        }

        if (req.method === "PUT" && pathname === "/api/reflex/thalamus/policy") {
          const body = await parseJsonBody(req);
          const out = await reflex.updateThalamusPolicy(body);
          sendJson(res, out.statusCode, out.data);
          return;
        }

        if (req.method === "POST" && pathname === "/api/reflex/thalamus/pause") {
          const out = await reflex.pauseThalamus();
          sendJson(res, out.statusCode, out.data);
          return;
        }

        if (req.method === "POST" && pathname === "/api/reflex/thalamus/resume") {
          const out = await reflex.resumeThalamus();
          sendJson(res, out.statusCode, out.data);
          return;
        }

        if (req.method === "POST" && pathname === "/api/reflex/thalamus/self-action") {
          const body = await parseJsonBody(req);
          const out = await reflex.recordSelfAction(body?.fingerprint || "");
          sendJson(res, out.statusCode, out.data);
          return;
        }

        if (req.method === "GET" && pathname === "/api/reflex/thalamus/ledger") {
          const limit = parseInt(searchParams.get("limit") || "20", 10) || 20;
          const out = await reflex.getLedger(limit, searchParams.get("decision") || "", searchParams.get("predicate_id") || "");
          sendJson(res, out.statusCode, out.data);
          return;
        }

        if (req.method === "POST" && pathname.startsWith("/api/reflex/thalamus/ledger/") && pathname.endsWith("/note")) {
          const id = pathname.slice("/api/reflex/thalamus/ledger/".length, -"/note".length).trim();
          const body = await parseJsonBody(req);
          const out = await reflex.annotateLedger(id, body?.note || "");
          sendJson(res, out.statusCode, out.data);
          return;
        }

        if (req.method === "GET" && pathname === "/api/reflex/autonomy/policy") {
          const out = await reflex.getAutonomyPolicy();
          sendJson(res, out.statusCode, out.data);
          return;
        }

        if (req.method === "POST" && pathname === "/api/reflex/autonomy/check") {
          const body = await parseJsonBody(req);
          const out = await reflex.checkAutonomy(body?.action || "", body?.target);
          sendJson(res, out.statusCode, out.data);
          return;
        }

        if (req.method === "POST" && pathname === "/api/reflex/autonomy/grant") {
          const body = await parseJsonBody(req);
          const out = await reflex.grantAutonomy(body?.action || "");
          sendJson(res, out.statusCode, out.data);
          return;
        }

        if (req.method === "DELETE" && pathname.startsWith("/api/reflex/autonomy/grants/")) {
          const action = decodeURIComponent(pathname.slice("/api/reflex/autonomy/grants/".length).trim());
          const out = await reflex.revokeAutonomy(action);
          sendJson(res, out.statusCode, out.data);
          return;
        }

        if (req.method === "GET" && pathname === "/api/reflex/autonomy/audit") {
          const limit = parseInt(searchParams.get("limit") || "20", 10) || 20;
          const out = await reflex.getAutonomyAudit(limit);
          sendJson(res, out.statusCode, out.data);
          return;
        }

        if (req.method === "GET" && pathname === "/api/reflex/digest") {
          const hours = parseInt(searchParams.get("hours") || "24", 10) || 24;
          const out = await reflex.getDigest(hours);
          sendJson(res, out.statusCode, out.data);
          return;
        }

        if (req.method === "GET" && pathname === "/api/reflex/journal/lessons") {
          const limit = parseInt(searchParams.get("limit") || "20", 10) || 20;
          const out = await reflex.listLessons(limit, searchParams.get("tag") || "");
          sendJson(res, out.statusCode, out.data);
          return;
        }

        if (req.method === "POST" && pathname === "/api/reflex/journal/lessons") {
          const body = await parseJsonBody(req);
          const out = await reflex.addLesson(body || {});
          sendJson(res, out.statusCode, out.data);
          return;
        }

        if (req.method === "DELETE" && pathname.startsWith("/api/reflex/journal/lessons/")) {
          const id = decodeURIComponent(pathname.slice("/api/reflex/journal/lessons/".length).trim());
          const out = await reflex.deleteLesson(id);
          sendJson(res, out.statusCode, out.data);
          return;
        }

        if (req.method === "GET" && pathname === "/api/reflex/status") {
          const out = await reflex.getStatus();
          sendJson(res, out.statusCode, out.data);
          return;
        }

        if (req.method === "GET" && pathname === "/api/reflex/waits") {
          const includeInactive = searchParams.get("include_inactive") === "true";
          const out = await reflex.listWaits(includeInactive);
          sendJson(res, out.statusCode, out.data);
          return;
        }

        if (req.method === "POST" && pathname === "/api/reflex/waits") {
          const body = await parseJsonBody(req);
          const out = await reflex.createWait(body);
          sendJson(res, out.statusCode, out.data);
          return;
        }

        if (req.method === "DELETE" && pathname.startsWith("/api/reflex/waits/")) {
          const id = pathname.slice("/api/reflex/waits/".length).trim();
          const out = await reflex.cancelWait(id);
          sendJson(res, out.statusCode, out.data);
          return;
        }

        if (req.method === "POST" && pathname === "/api/reflex/emit") {
          const body = await parseJsonBody(req);
          const out = await reflex.emitEvent(body);
          sendJson(res, out.statusCode || 200, out.data || out);
          return;
        }
      }

      // 404 Route Not Found
      sendJson(res, 404, { ok: false, error: `Route '${pathname}' not found.` });
    } catch (err) {
      console.error(`[Actuation HTTP Error] ${err.message}`);
      sendJson(res, 500, { ok: false, error: err.message });
    }
  });

  return server;
}

function renderArtifactHtml(title, content) {
  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>${title} - AG2 Artifact Viewer</title>
  <script src="https://cdn.jsdelivr.net/npm/marked/marked.min.js"></script>
  <link rel="stylesheet" href="https://cdnjs.cloudflare.com/ajax/libs/github-markdown-css/5.5.0/github-markdown-dark.min.css">
  <style>
    body { background-color: #0d1117; color: #c9d1d9; font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif; margin: 0; padding: 24px; display: flex; justify-content: center; }
    .container { width: 100%; max-width: 900px; background: #161b22; border: 1px solid #30363d; border-radius: 8px; padding: 32px; box-shadow: 0 8px 24px rgba(0,0,0,0.5); }
    .header { display: flex; justify-content: space-between; align-items: center; border-bottom: 1px solid #30363d; padding-bottom: 16px; margin-bottom: 24px; }
    .header h1 { margin: 0; font-size: 20px; color: #58a6ff; }
    .download-btn { background: #238636; color: #ffffff; border: none; padding: 8px 16px; border-radius: 6px; font-size: 13px; cursor: pointer; text-decoration: none; font-weight: 600; }
    .download-btn:hover { background: #2ea043; }
  </style>
</head>
<body>
  <div class="container">
    <div class="header">
      <h1>📄 ${title}</h1>
      <a class="download-btn" href="?download=true">⬇️ Download File</a>
    </div>
    <div id="content" class="markdown-body"></div>
  </div>
  <script>
    const raw = ${JSON.stringify(content)};
    document.getElementById('content').innerHTML = marked.parse(raw);
  </script>
</body>
</html>`;
}
