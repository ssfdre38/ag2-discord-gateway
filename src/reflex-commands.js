/**
 * ══════════════════════════════════════════════════════════════════════
 * ⚡ AG2 DISCORD GATEWAY - ADMIN !reflex COMMAND SUITE
 * Instant phone/desktop control over ash-reflex: status, pause/resume
 * kill switch, wake ledger, armed predicates, and OS watchers.
 * ══════════════════════════════════════════════════════════════════════
 */

import { getReflexBridge } from "./reflex-bridge.js";
import { getReflexWakeRunner } from "./reflex-wake-runner.js";

export async function handleReflexCommand(message, rawText, { isAdmin, config, bridge = null, wakeRunner = null } = {}) {
  const clean = String(rawText || "").trim();
  const lower = clean.toLowerCase();
  if (lower !== "!reflex" && !lower.startsWith("!reflex ")) return false;

  if (!isAdmin) {
    await message.reply("⛔ **Permission Denied**: Only authorized administrators can control `ash-reflex`.");
    return true;
  }

  const reflex = bridge || getReflexBridge(config);
  const runner = wakeRunner || getReflexWakeRunner(config);
  const rest = clean.slice("!reflex".length).trim();
  const [subRaw = "status", ...args] = rest ? rest.split(/\s+/) : ["status"];
  const sub = subRaw.toLowerCase();

  if (sub === "pause") {
    const out = await reflex.pauseThalamus();
    await message.reply(out.ok
      ? "⏸️ **Reflex Paused**: Local thalamus kill switch is ON (wakes will log only, zero Discord pings or auto-turns)."
      : `⚠️ Could not pause \`ash-reflex\`: ${out.data?.error || out.statusCode}`);
    return true;
  }

  if (sub === "resume") {
    const out = await reflex.resumeThalamus();
    await message.reply(out.ok
      ? "▶️ **Reflex Resumed**: Thalamus gates and wake dispatch are back online."
      : `⚠️ Could not resume \`ash-reflex\`: ${out.data?.error || out.statusCode}`);
    return true;
  }

  if (sub === "waits" || sub === "list") {
    const out = await reflex.listWaits(args[0] === "all");
    if (!out.ok) {
      await message.reply(`⚠️ Failed listing predicates: ${out.data?.error || out.statusCode}`);
      return true;
    }
    const waits = out.data?.waits || [];
    if (waits.length === 0) {
      await message.reply("💤 No armed wait predicates right now — sleeping at 0% CPU.");
      return true;
    }
    const lines = waits.slice(0, 12).map((w) =>
      `• \`${w.id}\` **${w.name}** (${w.state}, \`${w.source_pattern}:${w.topic_pattern}\`${w.watch_process_name ? `, proc=${w.watch_process_name}, grace=${w.restart_grace_seconds ?? 5}s` : ""}${w.watch_pid ? `, pid=${w.watch_pid}` : ""}${w.watch_directory ? `, dir=${w.watch_directory}` : ""})`
    );
    await message.reply(`⚡ **Wait Predicates (${waits.length})**\n${lines.join("\n")}`);
    return true;
  }

  if (sub === "cancel" && args[0]) {
    const out = await reflex.cancelWait(args[0]);
    await message.reply(out.ok
      ? `🛑 Cancelled predicate \`${args[0]}\`.`
      : `⚠️ Could not cancel \`${args[0]}\`: ${out.data?.error || out.statusCode}`);
    return true;
  }

  if (sub === "digest") {
    const hours = Math.min(168, Math.max(1, parseInt(args[0] || "24", 10) || 24));
    const out = await reflex.getDigest(hours);
    if (!out.ok) {
      await message.reply(`⚠️ Failed building digest: ${out.data?.error || out.statusCode}`);
      return true;
    }
    const d = out.data?.digest || {};
    const w = d.watchers || {};
    const wk = d.wakes || {};
    const bd = wk.by_decision || {};
    const au = d.autonomy || {};
    const jn = d.journal || {};
    const latest = (jn.latest || []).map((x) => `  • **${x.title}** \`[${x.tag}]\``).join("\n");
    await message.reply(
      `📊 **Reflex Digest (last ${d.window_hours ?? hours}h)** — ${d.paused ? "PAUSED ⏸️" : "ACTIVE ⚡"}\n` +
      `• Watchers: \`${w.armed_count ?? 0}\` armed (\`${w.process_watchers ?? 0}\` proc / \`${w.directory_watchers ?? 0}\` dir)\n` +
      `• Wakes: \`${wk.total ?? 0}\` total, \`${wk.dispatched ?? 0}\` dispatched, \`${wk.fallbacks ?? 0}\` fallbacks (drop \`${bd.drop ?? 0}\` / log \`${bd.log ?? 0}\` / ping \`${bd.ping ?? 0}\` / esc \`${bd.escalate ?? 0}\`)\n` +
      `• Autonomy: \`${au.checks ?? 0}\` checks (\`${au.allowed ?? 0}\` allow / \`${au.blocked ?? 0}\` ask)\n` +
      `• Lessons: \`${jn.total_lessons ?? 0}\` saved${latest ? `\n${latest}` : ""}`
    );
    return true;
  }

  if (sub === "lessons" || sub === "lesson") {
    if ((args[0] || "").toLowerCase() === "add") {
      const payload = args.slice(1).join(" ");
      const sep = payload.indexOf("|");
      if (sep <= 0) {
        await message.reply("Usage: `!reflex lessons add <title> | <lesson>`");
        return true;
      }
      const title = payload.slice(0, sep).trim();
      const lesson = payload.slice(sep + 1).trim();
      const out = await reflex.addLesson({ title, lesson });
      await message.reply(out.ok
        ? `📝 Saved lesson \`${out.data?.entry?.id}\` (**${title}**${out.data?.created ? "" : ", already existed"}).`
        : `⚠️ Failed saving lesson: ${out.data?.error || out.statusCode}`);
      return true;
    }

    const limit = Math.min(15, Math.max(1, parseInt(args[0] || "8", 10) || 8));
    const out = await reflex.listLessons(limit);
    if (!out.ok) {
      await message.reply(`⚠️ Failed listing lessons: ${out.data?.error || out.statusCode}`);
      return true;
    }
    const entries = out.data?.entries || [];
    if (entries.length === 0) {
      await message.reply("📝 Operational lessons journal is empty.");
      return true;
    }
    const lines = entries.map((e) => `• \`${e.id}\` **[${e.tag}] ${e.title}**: ${e.lesson.slice(0, 120)}`);
    await message.reply(`📝 **Lessons Journal (${entries.length}/${out.data?.total ?? entries.length})**\n${lines.join("\n")}`.slice(0, 1950));
    return true;
  }

  if (sub === "autonomy") {
    const mode = (args[0] || "policy").toLowerCase();
    if (mode === "audit") {
      const limit = Math.min(15, Math.max(1, parseInt(args[1] || "8", 10) || 8));
      const out = await reflex.getAutonomyAudit(limit);
      if (!out.ok) {
        await message.reply(`⚠️ Failed reading autonomy audit: ${out.data?.error || out.statusCode}`);
        return true;
      }
      const entries = out.data?.entries || [];
      if (entries.length === 0) {
        await message.reply("🧾 Autonomy audit log is empty.");
        return true;
      }
      const lines = entries.map((e) =>
        `• \`${e.event_type}\` **${e.action}** → \`${e.tier}\` (${e.allowed ? "allow" : "ask"}) ${e.reason}${e.target ? ` \`[${e.target}]\`` : ""}`
      );
      await message.reply(`🧾 **Autonomy Audit (last ${entries.length})**\n${lines.join("\n")}`.slice(0, 1950));
      return true;
    }

    if (mode === "grant" && args[1]) {
      const out = await reflex.grantAutonomy(args[1]);
      await message.reply(out.ok
        ? `✅ Promoted \`${args[1]}\` to Tier 2 grant (${out.data?.added ? "added" : "already granted"}).`
        : `⛔ Could not grant \`${args[1]}\`: ${out.data?.error || out.statusCode}`);
      return true;
    }

    if (mode === "revoke" && args[1]) {
      const out = await reflex.revokeAutonomy(args[1]);
      await message.reply(out.ok
        ? `🛑 Revoked Tier 2 grant for \`${args[1]}\`.`
        : `⚠️ Could not revoke \`${args[1]}\`: ${out.data?.error || out.statusCode}`);
      return true;
    }

    const out = await reflex.getAutonomyPolicy();
    if (!out.ok) {
      await message.reply(`⚠️ Failed reading autonomy policy: ${out.data?.error || out.statusCode}`);
      return true;
    }
    const p = out.data?.policy || {};
    const grants = (p.granted_actions || []).length ? p.granted_actions.map((g) => `\`${g}\``).join(", ") : "none";
    const paths = (p.allowed_self_paths || []).length ? p.allowed_self_paths.map((x) => `\`${x}\``).join(", ") : "none";
    await message.reply(
      `🛡️ **Autonomy Policy** — ${p.paused ? "PAUSED (Tier 2 asks)" : "ACTIVE"}\n` +
      `• Tier 1: ${(p.tier1_actions || []).length} actions | Tier 2: ${(p.tier2_actions || []).length} actions | Hard-locked Tier 3: ${(p.tier3_hard_lock_actions || []).length}\n` +
      `• Self-lane: ${paths}\n` +
      `• Grants: ${grants} | Audit entries: \`${p.audit_count ?? 0}\`\n` +
      `• Use: \`!reflex autonomy [audit [n] | grant <action> | revoke <action>]\``
    );
    return true;
  }

  if (sub === "ledger") {
    const limit = Math.min(15, Math.max(1, parseInt(args[0] || "8", 10) || 8));
    const out = await reflex.getLedger(limit);
    if (!out.ok) {
      await message.reply(`⚠️ Failed reading wake ledger: ${out.data?.error || out.statusCode}`);
      return true;
    }
    const entries = out.data?.entries || [];
    if (entries.length === 0) {
      await message.reply("📒 Wake ledger is empty.");
      return true;
    }
    const lines = entries.map((e) => {
      const note = e.outcome_note ? ` — _${e.outcome_note.slice(0, 70)}_` : "";
      return `• \`${e.decision}\` (${e.salience}, ${e.triage_mode}) **${e.predicate_name}** \`[${e.source}:${e.topic}]\` ${e.reason}${note}`;
    });
    await message.reply(`📒 **Wake Ledger (last ${entries.length})**\n${lines.join("\n")}`.slice(0, 1950));
    return true;
  }

  if (sub === "watch-name" && args[0]) {
    const procName = args[0].replace(/\.exe$/i, "");
    const graceRaw = args[1] !== undefined ? parseInt(args[1], 10) : 8;
    const grace = Number.isFinite(graceRaw) ? Math.min(300, Math.max(0, graceRaw)) : 8;
    const name = args.slice(2).join(" ") || `watch-${procName}`;
    const out = await reflex.createWait({
      name,
      watch_process_name: procName,
      restart_grace_seconds: grace,
      source_pattern: "process",
      topic_pattern: "process.*",
      min_severity: "info",
      action_mode: "notify",
      delivery_channel: "webhook",
      delivery_target: message.channel.id,
      one_shot: true
    });
    await message.reply(out.ok
      ? `👁️ Armed durable watcher \`${out.data?.wait?.id}\` for \`${procName}\` (PID \`${out.data?.wait?.watch_pid ?? "?"}\`, grace \`${grace}s\`).`
      : `⚠️ Failed arming process-name watch: ${out.data?.error || out.statusCode}`);
    return true;
  }

  if (sub === "watch-pid" && args[0]) {
    const pid = parseInt(args[0], 10);
    const name = args.slice(1).join(" ") || `Watch PID ${pid}`;
    const out = await reflex.createWait({
      name,
      watch_pid: pid,
      action_mode: "notify",
      delivery_channel: "webhook",
      delivery_target: message.channel.id,
      one_shot: true
    });
    await message.reply(out.ok
      ? `👁️ Armed OS process-exit watcher \`${out.data?.wait?.id}\` for PID \`${pid}\` (**${name}**).`
      : `⚠️ Failed arming PID watch: ${out.data?.error || out.statusCode}`);
    return true;
  }

  if (sub === "watch-dir" && args[0]) {
    const dir = args[0];
    const name = args.slice(1).join(" ") || `Watch ${dir}`;
    const out = await reflex.createWait({
      name,
      watch_directory: dir,
      topic_pattern: "fs.*",
      action_mode: "notify",
      delivery_channel: "webhook",
      delivery_target: message.channel.id,
      one_shot: false,
      cooldown_seconds: 60
    });
    await message.reply(out.ok
      ? `📁 Armed OS filesystem watcher \`${out.data?.wait?.id}\` on \`${dir}\` (**${name}**).`
      : `⚠️ Failed arming dir watch: ${out.data?.error || out.statusCode}`);
    return true;
  }

  // Default: !reflex status
  const [busRes, thalRes] = await Promise.all([reflex.getStatus(), reflex.getThalamusStats()]);
  if (!busRes.ok) {
    await message.reply(`⚠️ \`ash-reflex\` unreachable: ${busRes.data?.error || busRes.statusCode}`);
    return true;
  }
  const s = busRes.data?.status || {};
  const t = thalRes.ok ? (thalRes.data?.stats || {}) : {};
  const rs = runner.getStats();
  const l = t.ledger || {};
  const stateLabel = t.paused ? "PAUSED ⏸️" : "ACTIVE ⚡";
  const llmLabel = t.local_llm_enabled ? `local LLM (${t.triage_url})` : "deterministic rules only";
  await message.reply(
    `⚡ **ash-reflex Status** — ${stateLabel}\n` +
    `• Bus: \`${s.armed_count ?? 0}\` armed, \`${s.fired_count ?? 0}\` fired, \`${s.active_directory_watchers ?? 0}\` dir / \`${s.active_process_watchers ?? 0}\` pid watchers\n` +
    `• Thalamus: ${llmLabel}, \`${l.dispatched_last_hour ?? 0}/${t.max_wakes_per_hour ?? 12}\` wakes/hr\n` +
    `• Auto-turns: ${rs.enabled ? `ON (${rs.used_last_24h}/${rs.max_per_24h} in 24h, model \`${rs.model}\`)` : "OFF (alerts only)"}\n` +
    `• Commands: \`!reflex pause | resume | waits | ledger | digest [h] | lessons | autonomy | cancel <id> | watch-name <proc> [grace_s] | watch-pid <pid> [name] | watch-dir <path> [name]\``
  );
  return true;
}
