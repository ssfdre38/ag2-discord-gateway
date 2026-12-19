/**
 * discord-admin-mcp.js
 * MCP tool definitions and dispatcher for Discord Server Administration.
 * All requests are forwarded to the gateway's fail-closed /api/admin/* endpoints
 * which enforce Daniel-only authorization and active-turn safety guards.
 */

export const DISCORD_ADMIN_TOOLS = [
  {
    name: "ash_discord_admin_inspect",
    description:
      "Read-only Discord server administration inspector (server/permission status, channels, roles, members, Discord audit logs, or gateway admin audit log). Strictly locked to authorized ADMIN_USERS.",
    inputSchema: {
      type: "object",
      properties: {
        requestedBy: {
          type: "string",
          description: "Discord User ID of the authorized administrator (e.g., Daniel's snowflake ID)."
        },
        action: {
          type: "string",
          enum: ["status", "channels", "roles", "members", "audit_logs", "gateway_audit"],
          default: "status",
          description: "Inspection target to query."
        },
        guildId: {
          type: "string",
          description: "Target Discord Guild ID (optional if only one guild is connected)."
        },
        channelId: {
          type: "string",
          description: "Optional Channel ID used to disambiguate the target guild."
        },
        query: {
          type: "string",
          description: "Search query for filtering members (when action='members')."
        },
        limit: {
          type: "number",
          description: "Maximum entries to return for members, audit_logs, or gateway_audit."
        },
        actionType: {
          type: "number",
          description: "Optional Discord AuditLogEvent numeric filter (when action='audit_logs')."
        }
      },
      required: ["requestedBy"]
    }
  },
  {
    name: "ash_discord_admin",
    description:
      "Execute full Discord server administration and moderation actions (channels, categories, threads, channel permission overwrites, pin/unpin/delete/purge messages, roles create/edit/delete/assign/remove, member nickname/timeout/kick/ban/unban/voice move, guild settings, invites). Strictly locked to Daniel (ADMIN_USERS) and blocked if any non-admin turn is active.",
    inputSchema: {
      type: "object",
      properties: {
        requestedBy: {
          type: "string",
          description: "Discord User ID of the authorized administrator requesting this change."
        },
        action: {
          type: "string",
          enum: [
            "create_channel",
            "edit_channel",
            "delete_channel",
            "set_channel_permissions",
            "create_thread",
            "edit_thread",
            "pin_message",
            "unpin_message",
            "delete_message",
            "purge_messages",
            "create_role",
            "edit_role",
            "delete_role",
            "assign_role",
            "remove_role",
            "set_nickname",
            "timeout_member",
            "kick_member",
            "ban_member",
            "unban_member",
            "move_voice_member",
            "edit_guild",
            "create_invite",
            "status",
            "channels",
            "roles",
            "members",
            "audit_logs",
            "gateway_audit"
          ],
          description: "Administrative operation to execute."
        },
        guildId: { type: "string", description: "Target Discord Guild ID." },
        channelId: { type: "string", description: "Target Discord Channel or Thread ID." },
        parentId: { type: "string", description: "Category Channel ID for creating/moving channels." },
        threadId: { type: "string", description: "Target Thread ID for edit_thread." },
        messageId: { type: "string", description: "Target Message ID (pin, unpin, delete, start thread)." },
        roleId: { type: "string", description: "Target Role ID." },
        userId: { type: "string", description: "Target Member/User ID." },
        targetId: { type: "string", description: "Role or User ID for set_channel_permissions." },
        name: { type: "string", description: "Name for channel, thread, role, or server." },
        type: {
          type: "string",
          description: "Channel type (text, voice, category, announcement, stage, forum) or thread type (public, private)."
        },
        topic: { type: "string", description: "Channel topic text." },
        description: { type: "string", description: "Server description for edit_guild." },
        reason: { type: "string", description: "Audit log reason recorded in Discord and gateway logs." },
        color: { type: "string", description: "Hex color code for roles (e.g., '#5865F2')." },
        allow: {
          type: "array",
          items: { type: "string" },
          description: "Discord PermissionFlagsBits names to allow (e.g., ['ViewChannel', 'SendMessages'])."
        },
        deny: {
          type: "array",
          items: { type: "string" },
          description: "Discord PermissionFlagsBits names to deny."
        },
        clear: {
          type: "boolean",
          description: "When true in set_channel_permissions, deletes overwrites for targetId."
        },
        permissions: {
          type: "array",
          items: { type: "string" },
          description: "PermissionFlagsBits names granted to a created/edited role."
        },
        hoist: { type: "boolean", description: "Display role separately in sidebar." },
        mentionable: { type: "boolean", description: "Allow role to be mentioned by everyone." },
        nsfw: { type: "boolean", description: "Mark channel NSFW." },
        archived: { type: "boolean", description: "Archive or unarchive a thread." },
        locked: { type: "boolean", description: "Lock or unlock a thread." },
        position: { type: "number", description: "Sort position for channel or role." },
        slowmodeSeconds: { type: "number", description: "Per-user slowmode cooldown in seconds (0 to disable)." },
        autoArchiveDuration: { type: "number", description: "Thread auto-archive minutes (60, 1440, 4320, 10080)." },
        limit: { type: "number", description: "Message fetch/purge limit (1-100) or query limit." },
        includePinned: { type: "boolean", description: "Allow purge_messages to also delete pinned messages (default false)." },
        filterUserId: { type: "string", description: "Only purge messages authored by this user ID." },
        filterContains: { type: "string", description: "Only purge messages containing this substring." },
        nickname: { type: "string", description: "New server nickname (empty string clears nickname)." },
        durationMinutes: { type: "number", description: "Timeout duration in minutes (0 clears timeout; max 40320)." },
        deleteMessageSeconds: { type: "number", description: "Seconds of message history to delete on ban (0-604800)." },
        maxAgeSeconds: { type: "number", description: "Invite expiration in seconds (0 = never)." },
        maxUses: { type: "number", description: "Maximum invite uses (0 = unlimited)." },
        temporary: { type: "boolean", description: "Grant temporary membership for invite." }
      },
      required: ["requestedBy", "action"]
    }
  }
];

function formatInspectResult(action, res) {
  if (action === "status") {
    const guilds = res.guilds || [];
    const lines = [`🛡️ **Discord Admin Status** (Admins: ${res.adminUsers?.join(", ") || "none"})`];
    for (const g of guilds) {
      const enabledPerms = Object.entries(g.permissions || {})
        .filter(([, v]) => v)
        .map(([k]) => k);
      lines.push(
        `• **${g.guildName}** (\`${g.guildId}\`) — Administrator: ${g.isAdministrator ? "YES" : "NO"}, Top Role: ${g.highestRole?.name || "none"}`
      );
      lines.push(`  Active Permissions: ${enabledPerms.join(", ") || "none"}`);
    }
    lines.push(`• Recent gateway admin audit records: ${res.recentAuditCount ?? 0}`);
    return lines.join("\n");
  }

  if (action === "channels") {
    const channels = res.channels || [];
    const lines = [`📁 **Channels in ${res.guildName}** (${channels.length} total):`];
    for (const ch of channels) {
      lines.push(
        `• \`${ch.id}\` | #${ch.name} (${ch.type})${ch.parentId ? ` [parent: \`${ch.parentId}\`]` : ""}`
      );
    }
    return lines.join("\n");
  }

  if (action === "roles") {
    const roles = res.roles || [];
    const lines = [`🎭 **Roles in ${res.guildName}** (${roles.length} total):`];
    for (const r of roles) {
      lines.push(
        `• \`${r.id}\` | **${r.name}** (pos: ${r.position}, color: ${r.color}, members: ${r.memberCount ?? "?"})`
      );
    }
    return lines.join("\n");
  }

  if (action === "members") {
    const members = res.members || [];
    const lines = [`👥 **Members in ${res.guildName}** (${members.length} shown):`];
    for (const m of members) {
      const roleNames = (m.roles || []).map(r => r.name).join(", ") || "none";
      lines.push(`• \`${m.id}\` | ${m.displayName} (@${m.username})${m.bot ? " [BOT]" : ""} — Roles: ${roleNames}`);
    }
    return lines.join("\n");
  }

  if (action === "audit_logs") {
    const entries = res.entries || [];
    const lines = [`📜 **Discord Audit Logs for ${res.guildName}** (${entries.length} entries):`];
    for (const e of entries) {
      lines.push(
        `• \`${e.id}\` | Action ${e.action} by ${e.executorTag || e.executorId || "unknown"} -> target \`${e.targetId || "-"}\`${e.reason ? ` (${e.reason})` : ""}`
      );
    }
    return lines.join("\n");
  }

  if (action === "gateway_audit") {
    const entries = res.entries || [];
    if (entries.length === 0) return "📜 No gateway Discord admin mutations recorded yet.";
    const lines = [`📜 **Gateway Admin Audit Log** (${entries.length} entries):`];
    for (const e of entries) {
      lines.push(
        `• ${e.timestamp} | **${e.action}** by \`${e.actorId}\` (guild: \`${e.guildId || "-"}\`, target: \`${e.targetId || "-"}\`)${e.reason ? ` — ${e.reason}` : ""}`
      );
    }
    return lines.join("\n");
  }

  return JSON.stringify(res, null, 2);
}

/**
 * Dispatcher compatible with src/mcp-server.js extensionDispatchers.
 * @param {string} name
 * @param {Object} args
 * @param {(path: string, method?: string, body?: Object) => Promise<Object>} callGateway
 * @returns {Promise<string>}
 */
export async function handleDiscordAdminToolCall(name, args = {}, callGateway) {
  if (!args.requestedBy) {
    throw new Error("Field 'requestedBy' (verified admin Discord User ID) is required.");
  }

  if (name === "ash_discord_admin_inspect") {
    const action = String(args.action || "status").trim().toLowerCase();
    const qs = new URLSearchParams({ requestedBy: String(args.requestedBy) });
    if (args.guildId) qs.append("guildId", String(args.guildId));
    if (args.channelId) qs.append("channelId", String(args.channelId));
    if (args.query) qs.append("query", String(args.query));
    if (args.limit !== undefined) qs.append("limit", String(args.limit));
    if (args.actionType !== undefined) qs.append("actionType", String(args.actionType));

    const routeMap = {
      status: "/api/admin/status",
      permissions: "/api/admin/status",
      channels: "/api/admin/channels",
      roles: "/api/admin/roles",
      members: "/api/admin/members",
      audit_logs: "/api/admin/audit-logs",
      gateway_audit: "/api/admin/audit"
    };

    const route = routeMap[action];
    if (!route) {
      throw new Error(`Unsupported inspect action '${action}'.`);
    }

    const res = await callGateway(`${route}?${qs.toString()}`);
    if (!res.ok) throw new Error(res.error || `Discord admin inspect '${action}' failed.`);
    return formatInspectResult(action === "permissions" ? "status" : action, res);
  }

  if (name === "ash_discord_admin") {
    if (!args.action) throw new Error("Field 'action' is required.");
    const res = await callGateway("/api/admin/execute", "POST", args);
    if (!res.ok) throw new Error(res.error || `Discord admin action '${args.action}' failed.`);
    return `✅ **Discord Admin Action Complete (\`${args.action}\`)**\n\`\`\`json\n${JSON.stringify(res, null, 2)}\n\`\`\``;
  }

  throw new Error(`Unknown Discord admin MCP tool: ${name}`);
}
