import fs from "fs";
import path from "path";
import { config } from "./config.js";
import { createDiscordBot } from "./discord-bot.js";

const dataDir = path.join(process.cwd(), "data");
if (!fs.existsSync(dataDir)) {
  fs.mkdirSync(dataDir, { recursive: true });
}

// ─── Single-Instance PID Lock Guard ──────────────────────────────────────────
const pidFile = path.join(dataDir, "gateway.pid");
if (fs.existsSync(pidFile)) {
  try {
    const rawPid = fs.readFileSync(pidFile, "utf8").trim();
    const existingPid = parseInt(rawPid, 10);
    if (!isNaN(existingPid) && existingPid !== process.pid) {
      let isAlive = false;
      try {
        process.kill(existingPid, 0);
        isAlive = true;
      } catch (err) {
        isAlive = err.code === "EPERM";
      }

      if (isAlive) {
        console.warn(`⚠️ [Gateway Singleton] Another instance is already running (PID: ${existingPid}).`);
        console.warn(`Exiting duplicate process (PID: ${process.pid}) to prevent double-posting & duplicate Discord sessions.`);
        process.exit(0);
      }
    }
  } catch (err) {
    console.warn(`[Gateway Singleton] Could not verify existing lockfile: ${err.message}`);
  }
}

fs.writeFileSync(pidFile, String(process.pid), "utf8");

function cleanupPidFile() {
  try {
    if (fs.existsSync(pidFile)) {
      const recorded = parseInt(fs.readFileSync(pidFile, "utf8").trim(), 10);
      if (recorded === process.pid) {
        fs.unlinkSync(pidFile);
      }
    }
  } catch {}
}

process.on("exit", cleanupPidFile);
process.on("SIGINT", () => { cleanupPidFile(); process.exit(0); });
process.on("SIGTERM", () => { cleanupPidFile(); process.exit(0); });

function appendCrashLog(kind, detail) {
  try {
    const line = `[${new Date().toISOString()}] [${kind}] (PID ${process.pid}): ${detail}\n`;
    fs.appendFileSync(path.join(dataDir, "crash.log"), line, "utf8");
  } catch {}
}

// Process Guard: Prevent unexpected voice socket drops or unhandled rejections from crashing the bot
process.on("unhandledRejection", (reason, promise) => {
  const detail = reason?.stack || reason?.message || String(reason);
  console.warn("[Process Guard] Caught unhandledRejection:", reason?.message || reason);
  appendCrashLog("unhandledRejection", detail);
});

process.on("uncaughtException", (err) => {
  const detail = err?.stack || err?.message || String(err);
  console.error("[Process Guard] Caught uncaughtException:", detail);
  appendCrashLog("uncaughtException", detail);
});

if (!config.discordToken) {
  console.error("❌ ERROR: DISCORD_TOKEN is missing!");
  console.error("Please copy example.env (or .env.example) to .env and provide your Discord Bot Token.");
  process.exit(1);
}

const bot = createDiscordBot();

bot.login(config.discordToken).catch((err) => {
  console.error(`❌ Failed to login to Discord: ${err.message}`);
  cleanupPidFile();
  process.exit(1);
});
