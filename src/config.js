import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";
import dotenv from "dotenv";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const envPath = path.resolve(__dirname, "../.env");

if (fs.existsSync(envPath)) {
  dotenv.config({ path: envPath });
} else {
  dotenv.config();
}

function findAgyExecutable() {
  if (process.env.AG2_CLI_PATH && fs.existsSync(process.env.AG2_CLI_PATH)) {
    return process.env.AG2_CLI_PATH;
  }

  const localAppData = process.env.LOCALAPPDATA || "";
  const standardAgyPath = path.join(localAppData, "agy", "bin", "agy.exe");
  if (localAppData && fs.existsSync(standardAgyPath)) {
    return standardAgyPath;
  }

  const userProfile = process.env.USERPROFILE || "";
  const geminiAgyPath = path.join(userProfile, ".gemini", "antigravity-cli", "bin", "agy.exe");
  if (userProfile && fs.existsSync(geminiAgyPath)) {
    return geminiAgyPath;
  }

  if (process.env.ANTIGRAVITY_AGENTAPI_EXE && fs.existsSync(process.env.ANTIGRAVITY_AGENTAPI_EXE)) {
    const base = path.basename(process.env.ANTIGRAVITY_AGENTAPI_EXE).toLowerCase();
    if (base.includes("agy") || base.includes("gemini")) {
      return process.env.ANTIGRAVITY_AGENTAPI_EXE;
    }
  }

  return "agy";
}

function parseChannelWorkspaces(raw) {
  if (!raw || typeof raw !== "string") return {};
  try {
    if (raw.trim().startsWith("{")) return JSON.parse(raw);
  } catch {}
  const map = {};
  for (const part of raw.split(",")) {
    const idx = part.indexOf(":");
    if (idx > 0) {
      const chan = part.slice(0, idx).trim();
      const dir = part.slice(idx + 1).trim();
      if (chan && dir) map[chan] = dir;
    }
  }
  return map;
}

export const config = {
  discordToken: process.env.DISCORD_TOKEN || "",
  conversationId: process.env.AG2_CONVERSATION_ID || "",
  agyPath: findAgyExecutable(),
  enablePersistentDaemon: process.env.AG2_PERSISTENT_DAEMON === "true",
  adminModel: process.env.AG2_ADMIN_MODEL || "gemini-pro-orchestrator",
  collaboratorModel: process.env.AG2_COLLABORATOR_MODEL || "gemini-pro-orchestrator-argon",
  communityModel: process.env.AG2_COMMUNITY_MODEL || "gemini-4-hydrogen-low",
  goalModel: process.env.AG2_GOAL_MODEL || "",
  defaultEffort: process.env.AG2_EFFORT || "",
  channelWorkspaces: parseChannelWorkspaces(process.env.CHANNEL_WORKSPACES || ""),
  defaultWorkspaceDir: process.env.DEFAULT_WORKSPACE_DIR || process.cwd(),
  requireMention: process.env.REQUIRE_MENTION !== "false",
  throttleMs: parseInt(process.env.THROTTLE_MS || "400", 10),
  systemPrompt: process.env.SYSTEM_PROMPT || "",
  safeMode: process.env.SAFE_MODE !== "false",
  adminUsers: (process.env.ADMIN_USERS || "")
    .split(",")
    .map(u => u.trim())
    .filter(Boolean),
  allowedChannels: (process.env.ALLOWED_CHANNELS || "")
    .split(",")
    .map(c => c.trim())
    .filter(Boolean),
  nicknames: (process.env.BOT_NICKNAMES || "gaming2gamers,g2g,ash")
    .split(",")
    .map(n => n.trim().toLowerCase())
    .filter(Boolean),
  enableHmb: process.env.ENABLE_HMB !== "false",
  hmbVaultPath: process.env.HMB_VAULT_PATH || path.join(process.cwd(), "data", "memory_vault.hmb"),
  hmbTopK: parseInt(process.env.HMB_TOP_K || "3", 10),
  enableHttpApi: process.env.ENABLE_HTTP_API !== "false",
  httpPort: parseInt(process.env.HTTP_PORT || "18895", 10),
  httpHost: process.env.HTTP_HOST || "127.0.0.1",
  ambientChannels: (process.env.AMBIENT_CHANNELS || "1476714141908599046")
    .split(",")
    .map(c => c.trim())
    .filter(Boolean),
  ambientCooldownMs: parseInt(process.env.AMBIENT_COOLDOWN_MS || "600000", 10), // 10 minutes
  ambientMinSalience: parseFloat(process.env.AMBIENT_MIN_SALIENCE || "0.40"),
  enableVoice: process.env.ENABLE_VOICE !== "false",
  speechBinPath: process.env.SPEECH_HELPER_PATH || "C:\\Users\\admin\\source\\gemini-super-system\\tools\\speech_helper.exe",
  havenVoiceUrl: process.env.HAVEN_VOICE_URL || "http://127.0.0.1:11440",
  havenVoiceModel: process.env.HAVEN_VOICE_MODEL || "auto",
  havenVoiceName: process.env.HAVEN_VOICE_NAME || process.env.OLLAMA_VOICE_NAME || "Harper",
  havenVoiceBinPath: process.env.HAVEN_VOICE_BIN_PATH || "C:\\Users\\admin\\HavenSuite\\bin\\haven-voice-server.exe",
  havenVoiceApiKey: process.env.HAVEN_VOICE_API_KEY || "",
  enableHavenVoice: process.env.ENABLE_HAVEN_VOICE !== "false",
  autoStartHavenVoice: process.env.AUTO_START_HAVEN_VOICE !== "false",
  ollamaVoiceUrl: process.env.OLLAMA_VOICE_URL || "http://127.0.0.1:11435",
  ollamaVoiceModel: process.env.OLLAMA_VOICE_MODEL || "phonon:ash",
  ollamaVoiceName: process.env.OLLAMA_VOICE_NAME || "Harper",
  enableOllamaVoice: process.env.ENABLE_OLLAMA_VOICE !== "false",
  enableVoiceFallback: process.env.ENABLE_VOICE_FALLBACK === "true",
  enableAutonomousReactions: process.env.ENABLE_AUTONOMOUS_REACTIONS !== "false",
  enableAutoThreads: process.env.ENABLE_AUTO_THREADS !== "false",
  artifactDir: process.env.ARTIFACT_DIR || path.join(process.cwd(), "data", "artifacts"),
  maxInlineCodeLines: parseInt(process.env.MAX_INLINE_CODE_LINES || "25", 10),
  maxChunkLength: parseInt(process.env.MAX_CHUNK_LENGTH || "1950", 10),
  enableDiscordGuidelines: process.env.ENABLE_DISCORD_GUIDELINES !== "false",

  // Continuous Auto-Talk (chat naturally without requiring @mentions)
  autoTalkMode: process.env.AUTO_TALK_MODE === "true" || process.env.REQUIRE_MENTION === "false",
  autoTalkChannels: (process.env.AUTO_TALK_CHANNELS || "1476714141908599046")
    .split(",")
    .map(c => c.trim())
    .filter(Boolean),

  // Voice Companion: Auto-Read & Talk-Back
  voiceAutoRead: process.env.VOICE_AUTO_READ !== "false",
  voiceTalkBack: process.env.VOICE_TALK_BACK !== "false",
  voiceAutoJoin: process.env.VOICE_AUTO_JOIN !== "false",
  voiceAutoJoinExcludeGuilds: (process.env.VOICE_AUTO_JOIN_EXCLUDE_GUILDS || "")
    .split(",")
    .map(g => g.trim())
    .filter(Boolean),
  voiceAutoReadVoice: process.env.VOICE_AUTO_READ_VOICE || "Zoey",
  voiceAutoReadMuteInVoice: process.env.VOICE_AUTO_READ_MUTE_IN_VOICE !== "false",
  voiceBargeIn: process.env.VOICE_BARGE_IN !== "false",
  voiceSentenceChunking: process.env.VOICE_SENTENCE_CHUNKING !== "false",
  voiceAutoReadMaxChars: parseInt(process.env.VOICE_AUTO_READ_MAX_CHARS || "200", 10),
  voiceTalkBackMaxChars: parseInt(process.env.VOICE_TALK_BACK_MAX_CHARS || "220", 10),

  // Voice Activity Detection (VAD) & Noise Gate Tuning
  voiceSilenceDurationMs: parseInt(process.env.VOICE_SILENCE_DURATION_MS || "1500", 10),
  voiceNoiseGateRms: parseInt(process.env.VOICE_NOISE_GATE_RMS || "350", 10),
  voiceMinDurationMs: parseInt(process.env.VOICE_MIN_DURATION_MS || "700", 10),

  // Cognitive Heartbeat (Ambient Consciousness Loop)
  enableHeartbeat: process.env.ENABLE_HEARTBEAT !== "false",
  heartbeatIntervalMs: parseInt(process.env.HEARTBEAT_INTERVAL_MS || "60000", 10),
  heartbeatPresenceSync: process.env.HEARTBEAT_PRESENCE_SYNC !== "false",

  // Turn execution timeouts for long-running tasks
  // printTimeoutSeconds: Passed to agy.exe --print-timeout. 0 = unlimited / wait until complete. Default 1800s (30m).
  printTimeoutSeconds: parseInt(process.env.PRINT_TIMEOUT_SECONDS || process.env.TURN_TIMEOUT_SECONDS || "1800", 10),
  // inactivityTimeoutMs: Silence watchdog before killing unresponsive child process. Default 300000ms (5m).
  inactivityTimeoutMs: parseInt(process.env.INACTIVITY_TIMEOUT_MS || "300000", 10),
  // maxWallClockTimeoutMs: Maximum wall-clock ceiling per turn. Default 3600000ms (60m).
  maxWallClockTimeoutMs: parseInt(process.env.MAX_WALL_CLOCK_TIMEOUT_MS || "3600000", 10),

  // Image Generation & Autonomous Routing (Google Nano Banana <-> Haven Stable Diffusion CPP)
  imageGenEngine: process.env.IMAGE_GEN_ENGINE || "auto",
  sdCliPath: process.env.SD_CLI_PATH || "C:\\Users\\admin\\stable-diffusion-cpp\\sd-cli.exe",
  sdServerPath: process.env.SD_SERVER_PATH || "C:\\Users\\admin\\stable-diffusion-cpp\\sd-server.exe",
  sdModelPath: process.env.SD_MODEL_PATH || "C:\\Users\\admin\\stable-diffusion-cpp\\models\\checkpoints\\realvisxl-v5.0-lightning-Q4_K_S.gguf",
  sdVaePath: process.env.SD_VAE_PATH || "C:\\Users\\admin\\stable-diffusion-cpp\\models\\vae\\sdxl_vae-fp16-fix.safetensors",
  sdTaesdPath: process.env.SD_TAESD_PATH || "",
  sdModelsDir: process.env.SD_MODELS_DIR || "C:\\Users\\admin\\stable-diffusion-cpp\\models",
  sdLoraDir: process.env.SD_LORA_DIR || "C:\\Users\\admin\\stable-diffusion-cpp\\models\\lora-models",
  sdUpscalersDir: process.env.SD_UPSCALERS_DIR || "C:\\Users\\admin\\stable-diffusion-cpp\\models\\upscalers",
  sdEmbeddingsDir: process.env.SD_EMBEDDINGS_DIR || "C:\\Users\\admin\\stable-diffusion-cpp\\models\\embeddings",
  sdPreset: process.env.SD_PRESET || "balanced",
  sdSteps: parseInt(process.env.SD_STEPS || "4", 10),
  sdCfgScale: parseFloat(process.env.SD_CFG_SCALE || "1.0"),
  sdSamplingMethod: process.env.SD_SAMPLING_METHOD || "euler",
  sdScheduler: process.env.SD_SCHEDULER || "sgm_uniform",
  sdWidth: parseInt(process.env.SD_WIDTH || "512", 10),
  sdHeight: parseInt(process.env.SD_HEIGHT || "512", 10),
  sdThreads: parseInt(process.env.SD_THREADS || "12", 10),
  sdTimeoutMs: parseInt(process.env.SD_TIMEOUT_MS || "300000", 10),
  sdServerUrl: process.env.SD_SERVER_URL || "http://127.0.0.1:1234",
  sdServerAutoStart: process.env.SD_SERVER_AUTO_START !== "false",
  googleImageEndpoint: process.env.IMAGE_GEN_ENDPOINT || process.env.GOOGLE_IMAGE_ENDPOINT || null,
  geminiApiKey: process.env.GEMINI_API_KEY || null,
  googleImageModel: process.env.GOOGLE_IMAGE_MODEL || "imagen-3.0-generate-002",

  // YouTube Data & Discovery API (Keyless Innertube + optional YouTube Data API v3)
  enableYouTube: process.env.ENABLE_YOUTUBE !== "false",
  youtubeApiKey: process.env.YOUTUBE_API_KEY || null,
  youtubeRegion: process.env.YOUTUBE_REGION || "US",
  youtubeLanguage: process.env.YOUTUBE_LANGUAGE || "en",

  // Security & Hardening
  rateLimitCooldownMs: parseInt(process.env.RATE_LIMIT_COOLDOWN_MS || "5000", 10),
  httpApiKey: process.env.GATEWAY_API_KEY || null,
  allowedWorkspaceRoots: (process.env.ALLOWED_WORKSPACE_ROOTS || "C:\\Users\\admin\\source,C:\\Users\\admin")
    .split(",")
    .map(p => p.trim())
    .filter(Boolean),
  enablePromptInjectionGuard: process.env.ENABLE_PROMPT_INJECTION_GUARD !== "false",

  // Discord Server Administration (Strictly locked to ADMIN_USERS)
  enableDiscordAdmin: process.env.ENABLE_DISCORD_ADMIN !== "false",
  enableGuildMembersIntent: process.env.ENABLE_GUILD_MEMBERS_INTENT === "true",
  discordAdminAuditPath: process.env.DISCORD_ADMIN_AUDIT_PATH || path.join(process.cwd(), "data", "discord_admin_audit.jsonl"),

  // ash-reflex Zero-Polling Interrupt Bus Bridge (Loopback)
  enableReflex: process.env.ENABLE_REFLEX !== "false",
  autoStartReflex: process.env.AUTO_START_REFLEX !== "false",
  reflexUrl: process.env.REFLEX_URL || "http://127.0.0.1:18910",
  reflexBinPath: process.env.REFLEX_BIN_PATH || "C:\\Users\\admin\\source\\ash-reflex\\bin\\Release\\net10.0\\ash-reflex.exe",
  reflexSecret: process.env.REFLEX_SECRET || "",
  reflexWakeChannelId: process.env.REFLEX_WAKE_CHANNEL_ID || "",
  reflexEnableAutoTurn: process.env.REFLEX_ENABLE_AUTO_TURN === "true",
  reflexMaxAutoTurnsPerDay: parseInt(process.env.REFLEX_MAX_AUTO_TURNS_PER_DAY || "6", 10),
  reflexWakeModel: process.env.REFLEX_WAKE_MODEL || "",
  reflexWakeTimeoutMs: parseInt(process.env.REFLEX_WAKE_TIMEOUT_MS || "90000", 10)
};
