/**
 * ══════════════════════════════════════════════════════════════════════
 * 🛡️ AG2 DISCORD GATEWAY - DISCORD SERVER ADMIN CONTROL ENGINE
 * Full guild, channel, thread, role, message, and member administration,
 * strictly locked to verified ADMIN_USERS (Daniel / @ssfdre38) and active
 * admin turn context with immutable audit logging.
 * ══════════════════════════════════════════════════════════════════════
 */

import fs from "fs";
import path from "path";
import { ChannelType, PermissionFlagsBits } from "discord.js";

const CHANNEL_TYPE_MAP = {
  text: ChannelType.GuildText,
  guildtext: ChannelType.GuildText,
  voice: ChannelType.GuildVoice,
  guildvoice: ChannelType.GuildVoice,
  category: ChannelType.GuildCategory,
  guildcategory: ChannelType.GuildCategory,
  announcement: ChannelType.GuildAnnouncement,
  news: ChannelType.GuildAnnouncement,
  guildannouncement: ChannelType.GuildAnnouncement,
  forum: ChannelType.GuildForum,
  guildforum: ChannelType.GuildForum,
  stage: ChannelType.GuildStageVoice,
  guildstagevoice: ChannelType.GuildStageVoice
};

const KEY_ADMIN_PERMISSIONS = [
  "Administrator",
  "ManageGuild",
  "ManageChannels",
  "ManageRoles",
  "ManageMessages",
  "PinMessages",
  "ManageThreads",
  "ManageNicknames",
  "KickMembers",
  "BanMembers",
  "ModerateMembers",
  "MoveMembers",
  "MuteMembers",
  "DeafenMembers",
  "CreateInstantInvite",
  "ViewAuditLog",
  "ManageWebhooks"
];

/**
 * Resolves string permission names or bitfield numbers to Discord PermissionFlagsBits keys/bigints.
 * @param {Array<string>|string|bigint|number} perms
 * @returns {Array<bigint|string>}
 */
export function resolvePermissionFlags(perms) {
  if (perms === undefined || perms === null) return [];
  const items = Array.isArray(perms)
    ? perms
    : typeof perms === "string"
      ? perms.split(",").map(s => s.trim()).filter(Boolean)
      : [perms];

  const resolved = [];
  for (const item of items) {
    if (typeof item === "bigint" || typeof item === "number") {
      resolved.push(BigInt(item));
      continue;
    }
    const str = String(item).trim();
    if (!str) continue;
    // Match exact or case-insensitive PermissionFlagsBits key
    if (str in PermissionFlagsBits) {
      resolved.push(PermissionFlagsBits[str]);
      continue;
    }
    const matchedKey = Object.keys(PermissionFlagsBits).find(
      k => k.toLowerCase() === str.toLowerCase().replace(/[\s_-]+/g, "")
    );
    if (!matchedKey) {
      throw new Error(`Unknown Discord permission flag: '${str}'`);
    }
    resolved.push(PermissionFlagsBits[matchedKey]);
  }
  return resolved;
}

/**
 * Formats permission bitfield object into a compact list of granted key admin permissions.
 * @param {import("discord.js").PermissionsBitField|null|undefined} perms
 * @returns {Record<string, boolean>}
 */
export function summarizePermissions(perms) {
  const summary = {};
  for (const key of KEY_ADMIN_PERMISSIONS) {
    const bit = PermissionFlagsBits[key];
    summary[key] = Boolean(bit !== undefined && perms?.has?.(bit));
  }
  return summary;
}

export class DiscordAdminService {
  /**
   * @param {Object} options
   * @param {import("discord.js").Client} options.client
   * @param {Object} options.config
   * @param {Object} [options.agy]
   * @param {Object} [options.securityGuard]
   * @param {string} [options.auditLogPath]
   */
  constructor(options = {}) {
    this.client = options.client;
    this.config = options.config || {};
    this.agy = options.agy || null;
    this.securityGuard = options.securityGuard || null;
    this.auditLogPath = options.auditLogPath !== undefined
      ? options.auditLogPath
      : (this.config.discordAdminAuditPath || path.join(process.cwd(), "data", "discord_admin_audit.jsonl"));
    this.auditBuffer = [];
    this.maxAuditBuffer = 200;
  }

  _getAdminUsers() {
    return (this.config?.adminUsers || [])
      .map(id => String(id).trim())
      .filter(Boolean);
  }

  /**
   * Appends an immutable audit entry in memory and to disk.
   * @private
   */
  _recordAudit(entry) {
    const record = {
      timestamp: new Date().toISOString(),
      ...entry
    };
    this.auditBuffer.push(record);
    if (this.auditBuffer.length > this.maxAuditBuffer) {
      this.auditBuffer.shift();
    }
    if (this.auditLogPath) {
      try {
        const dir = path.dirname(this.auditLogPath);
        if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
        fs.appendFileSync(this.auditLogPath, JSON.stringify(record) + "\n", "utf8");
      } catch (err) {
        console.warn(`[DiscordAdmin] Failed to write audit log: ${err.message}`);
      }
    }
    return record;
  }

  /**
   * Returns recent gateway-level Discord admin audit records.
   * @param {number} [limit=25]
   * @returns {Array<Object>}
   */
  getGatewayAuditLog(limit = 25) {
    const n = Math.max(1, Math.min(Number(limit) || 25, this.maxAuditBuffer));
    return this.auditBuffer.slice(-n).reverse();
  }

  /**
   * Enforces fail-closed authorization strictly locked to verified ADMIN_USERS.
   * Blocks execution if:
   *  - ADMIN_USERS is empty/unconfigured
   *  - Any currently active AGY turn belongs to a non-admin / collaborator user
   *  - Neither active verified admin turn nor matching `requestedBy` snowflake is verified
   * @param {Object} params
   * @returns {{ allowed: boolean, actorId?: string, error?: string, statusCode?: number }}
   */
  authorizeRequest({ req = null, body = {}, queryParams = null, action = "" } = {}) {
    if (this.config?.enableDiscordAdmin === false) {
      return {
        allowed: false,
        statusCode: 503,
        error: "Discord admin subsystem is disabled in gateway configuration."
      };
    }

    const adminUsers = this._getAdminUsers();
    if (adminUsers.length === 0) {
      return {
        allowed: false,
        statusCode: 403,
        error: "Forbidden: ADMIN_USERS is not configured. Discord admin control fails closed."
      };
    }

    // 1. Runtime Active-Turn Guard: reject if ANY in-flight AG2 turn belongs to a non-admin user.
    const activeRuns = this.agy?.activeRuns ? Array.from(this.agy.activeRuns.values()) : [];
    for (const run of activeRuns) {
      const runAuthorId = run?.author?.id ? String(run.author.id) : "";
      if (!run?.author?.isAdmin || !adminUsers.includes(runAuthorId)) {
        return {
          allowed: false,
          statusCode: 403,
          error: "Forbidden: Discord admin control is locked while a non-admin or collaborator turn is executing."
        };
      }
    }

    // 2. Verify explicit requester snowflake (if supplied) or active admin turn author.
    const explicitRequester = String(
      body?.requestedBy ||
      body?.actorId ||
      queryParams?.get?.("requestedBy") ||
      queryParams?.get?.("actorId") ||
      req?.headers?.["x-admin-user-id"] ||
      ""
    ).trim();

    if (explicitRequester && !adminUsers.includes(explicitRequester)) {
      return {
        allowed: false,
        statusCode: 403,
        error: `Forbidden: User '${explicitRequester}' is not an authorized Discord administrator.`
      };
    }

    const activeAdminRun = activeRuns.find(r => r?.author?.isAdmin && adminUsers.includes(String(r.author.id)));
    const verifiedActor = explicitRequester || (activeAdminRun ? String(activeAdminRun.author.id) : "");

    if (!verifiedActor) {
      return {
        allowed: false,
        statusCode: 403,
        error: "Forbidden: 'requestedBy' admin Discord user ID (Daniel) or active verified admin turn is required."
      };
    }

    return { allowed: true, actorId: verifiedActor, action };
  }

  /**
   * Resolves target guild unambiguously from guildId, channelId, or single-guild fallback.
   * @private
   */
  async _resolveGuild(guildId = null, channelId = null) {
    if (guildId) {
      const cached = this.client.guilds?.cache?.get?.(String(guildId));
      if (cached) return cached;
      if (typeof this.client.guilds?.fetch === "function") {
        const fetched = await this.client.guilds.fetch(String(guildId)).catch(() => null);
        if (fetched) return fetched;
      }
      throw new Error(`Guild not found: ${guildId}`);
    }

    if (channelId) {
      const ch = await this._resolveChannel(channelId);
      if (ch?.guild) return ch.guild;
    }

    const guilds = Array.from(this.client.guilds?.cache?.values?.() || []);
    if (guilds.length === 1) return guilds[0];
    if (guilds.length === 0) throw new Error("Bot is not connected to any Discord guilds.");

    const choices = guilds.map(g => `${g.name} (${g.id})`).join(", ");
    throw new Error(`Multiple guilds connected (${choices}). Specify 'guildId' (or 'channelId') explicitly.`);
  }

  /**
   * Resolves a guild channel or thread by ID.
   * @private
   */
  async _resolveChannel(channelId) {
    if (!channelId) throw new Error("Field 'channelId' is required.");
    const id = String(channelId).trim();
    const ch = this.client.channels?.cache?.get?.(id) ||
      (typeof this.client.channels?.fetch === "function" ? await this.client.channels.fetch(id).catch(() => null) : null);
    if (!ch) throw new Error(`Discord channel not found: ${id}`);
    return ch;
  }

  /**
   * Resolves a GuildMember safely via cache or REST fetch.
   * @private
   */
  async _resolveMember(guild, userId) {
    if (!userId) throw new Error("Field 'userId' is required.");
    const id = String(userId).trim();
    const cached = guild.members?.cache?.get?.(id);
    if (cached) return cached;
    if (typeof guild.members?.fetch === "function") {
      const member = await guild.members.fetch(id).catch(() => null);
      if (member) return member;
    }
    throw new Error(`Member '${id}' not found in guild '${guild.name}'.`);
  }

  /**
   * Guards Daniel (ADMIN_USERS) and the bot itself from destructive moderation actions.
   * @private
   */
  _assertTargetModerable(userId, actionName) {
    const id = String(userId).trim();
    if (this.client?.user?.id && id === String(this.client.user.id)) {
      throw new Error(`Safety guard: cannot execute '${actionName}' against the bot itself.`);
    }
    if (this._getAdminUsers().includes(id)) {
      throw new Error(`Protected owner guard: cannot execute '${actionName}' against authorized administrator (${id}).`);
    }
  }

  /**
   * Returns guild status, bot permissions matrix, and readiness across connected guilds.
   */
  async getAdminStatus(guildId = null) {
    const guilds = guildId
      ? [await this._resolveGuild(guildId)]
      : Array.from(this.client.guilds?.cache?.values?.() || []);

    const items = [];
    for (const guild of guilds) {
      let me = guild.members?.me || null;
      if (!me && this.client.user?.id && typeof guild.members?.fetch === "function") {
        me = await guild.members.fetch(this.client.user.id).catch(() => null);
      }
      const perms = me?.permissions || null;
      const summary = summarizePermissions(perms);
      items.push({
        guildId: guild.id,
        guildName: guild.name,
        ownerId: guild.ownerId || null,
        memberCount: guild.memberCount ?? null,
        highestRole: me?.roles?.highest
          ? { id: me.roles.highest.id, name: me.roles.highest.name, position: me.roles.highest.position }
          : null,
        isAdministrator: Boolean(summary.Administrator),
        permissions: summary
      });
    }

    return {
      ok: true,
      adminUsers: this._getAdminUsers(),
      guilds: items,
      recentAuditCount: this.auditBuffer.length
    };
  }

  /**
   * Unified dispatcher for all Discord administrative inspections and mutations.
   * @param {string} action
   * @param {Object} [params]
   * @param {Object} [authCtx]
   */
  async executeAction(action, params = {}, authCtx = {}) {
    const act = String(action || "").trim().toLowerCase();
    if (!act) throw new Error("Field 'action' is required.");

    const auditReason = params.reason
      ? `[Admin:${authCtx.actorId || "admin"}] ${params.reason}`
      : `[Admin:${authCtx.actorId || "admin"}] Requested by @ssfdre38`;

    const handlers = {
      status: () => this.getAdminStatus(params.guildId || null),
      permissions: () => this.getAdminStatus(params.guildId || null),
      gateway_audit: async () => ({ ok: true, entries: this.getGatewayAuditLog(params.limit || 25) }),

      channels: async () => this._listChannels(params),
      list_channels: async () => this._listChannels(params),
      create_channel: async () => this._createChannel(params, auditReason),
      edit_channel: async () => this._editChannel(params, auditReason),
      delete_channel: async () => this._deleteChannel(params, auditReason),
      set_channel_permissions: async () => this._setChannelPermissions(params, auditReason),

      create_thread: async () => this._createThread(params, auditReason),
      edit_thread: async () => this._editThread(params, auditReason),

      pin_message: async () => this._pinMessage(params, true, auditReason),
      unpin_message: async () => this._pinMessage(params, false, auditReason),
      delete_message: async () => this._deleteMessage(params, auditReason),
      purge_messages: async () => this._purgeMessages(params, auditReason),

      roles: async () => this._listRoles(params),
      list_roles: async () => this._listRoles(params),
      create_role: async () => this._createRole(params, auditReason),
      edit_role: async () => this._editRole(params, auditReason),
      delete_role: async () => this._deleteRole(params, auditReason),
      assign_role: async () => this._updateMemberRole(params, true, auditReason),
      remove_role: async () => this._updateMemberRole(params, false, auditReason),

      members: async () => this._listMembers(params),
      list_members: async () => this._listMembers(params),
      set_nickname: async () => this._setNickname(params, auditReason),
      timeout_member: async () => this._timeoutMember(params, auditReason),
      kick_member: async () => this._kickMember(params, auditReason),
      ban_member: async () => this._banMember(params, auditReason),
      unban_member: async () => this._unbanMember(params, auditReason),
      move_voice_member: async () => this._moveVoiceMember(params, auditReason),

      edit_guild: async () => this._editGuild(params, auditReason),
      create_invite: async () => this._createInvite(params, auditReason),
      audit_logs: async () => this._getDiscordAuditLogs(params),
      get_audit_logs: async () => this._getDiscordAuditLogs(params)
    };

    const handler = handlers[act];
    if (!handler) {
      throw new Error(`Unsupported Discord admin action: '${action}'. Supported actions: ${Object.keys(handlers).join(", ")}`);
    }

    const result = await handler();
    const isReadOnly = ["status", "permissions", "gateway_audit", "channels", "list_channels", "roles", "list_roles", "members", "list_members", "audit_logs", "get_audit_logs"].includes(act);
    if (!isReadOnly) {
      this._recordAudit({
        action: act,
        actorId: authCtx.actorId || "unknown",
        guildId: result?.guildId || params.guildId || null,
        channelId: params.channelId || result?.channelId || null,
        targetId: params.userId || params.roleId || params.messageId || params.targetId || null,
        reason: params.reason || null,
        ok: true
      });
    }

    return result;
  }

  async _listChannels(params) {
    const guild = await this._resolveGuild(params.guildId || null, params.channelId || null);
    const channels = Array.from(guild.channels?.cache?.values?.() || []).map(ch => ({
      id: ch.id,
      name: ch.name,
      type: ChannelType[ch.type] || String(ch.type),
      parentId: ch.parentId || null,
      position: ch.rawPosition ?? ch.position ?? 0,
      topic: ch.topic || null,
      nsfw: Boolean(ch.nsfw),
      rateLimitPerUser: ch.rateLimitPerUser ?? 0
    }));
    channels.sort((a, b) => a.position - b.position);
    return { ok: true, guildId: guild.id, guildName: guild.name, count: channels.length, channels };
  }

  async _createChannel(params, reason) {
    if (!params.name || !String(params.name).trim()) throw new Error("Field 'name' is required.");
    const guild = await this._resolveGuild(params.guildId || null, params.parentId || null);
    const typeKey = String(params.type || "text").toLowerCase().replace(/[^a-z]/g, "");
    const resolvedType = CHANNEL_TYPE_MAP[typeKey] ?? ChannelType.GuildText;

    const opts = {
      name: String(params.name).trim(),
      type: resolvedType,
      reason
    };
    if (params.parentId) opts.parent = String(params.parentId);
    if (params.topic !== undefined) opts.topic = String(params.topic);
    if (typeof params.nsfw === "boolean") opts.nsfw = params.nsfw;
    if (typeof params.slowmodeSeconds === "number") opts.rateLimitPerUser = params.slowmodeSeconds;
    else if (typeof params.rateLimitPerUser === "number") opts.rateLimitPerUser = params.rateLimitPerUser;
    if (typeof params.position === "number") opts.position = params.position;

    const created = await guild.channels.create(opts);
    return {
      ok: true,
      guildId: guild.id,
      guildName: guild.name,
      channel: {
        id: created.id,
        name: created.name,
        type: ChannelType[created.type] || String(created.type),
        parentId: created.parentId || null
      }
    };
  }

  async _editChannel(params, reason) {
    const channel = await this._resolveChannel(params.channelId);
    const patch = { reason };
    if (params.name !== undefined) patch.name = String(params.name).trim();
    if (params.topic !== undefined) patch.topic = String(params.topic);
    if (params.parentId !== undefined) patch.parent = params.parentId || null;
    if (typeof params.nsfw === "boolean") patch.nsfw = params.nsfw;
    if (typeof params.position === "number") patch.position = params.position;
    if (typeof params.slowmodeSeconds === "number") patch.rateLimitPerUser = params.slowmodeSeconds;
    else if (typeof params.rateLimitPerUser === "number") patch.rateLimitPerUser = params.rateLimitPerUser;

    const updated = await channel.edit(patch);
    return {
      ok: true,
      guildId: updated.guild?.id || null,
      channel: {
        id: updated.id,
        name: updated.name,
        topic: updated.topic ?? null,
        parentId: updated.parentId ?? null,
        rateLimitPerUser: updated.rateLimitPerUser ?? 0
      }
    };
  }

  async _deleteChannel(params, reason) {
    const channel = await this._resolveChannel(params.channelId);
    const summary = {
      id: channel.id,
      name: channel.name,
      guildId: channel.guild?.id || null
    };
    await channel.delete(reason);
    return { ok: true, guildId: summary.guildId, deletedChannel: summary };
  }

  async _setChannelPermissions(params, reason) {
    const targetId = params.targetId || params.roleId || params.userId;
    if (!targetId) throw new Error("Field 'targetId' (or 'roleId' / 'userId') is required.");
    const channel = await this._resolveChannel(params.channelId);
    if (!channel.permissionOverwrites?.edit) {
      throw new Error("Target channel does not support permission overwrites.");
    }

    if (params.clear === true || params.remove === true) {
      await channel.permissionOverwrites.delete(String(targetId), reason);
      return { ok: true, guildId: channel.guild?.id || null, channelId: channel.id, targetId: String(targetId), cleared: true };
    }

    // Preserve string names mapping cleanly for discord.js permissionOverwrites.edit
    const namedOverwrite = {};
    if (params.allow) {
      for (const permName of (Array.isArray(params.allow) ? params.allow : String(params.allow).split(","))) {
        const key = this._resolvePermKeyName(permName);
        if (key) namedOverwrite[key] = true;
      }
    }
    if (params.deny) {
      for (const permName of (Array.isArray(params.deny) ? params.deny : String(params.deny).split(","))) {
        const key = this._resolvePermKeyName(permName);
        if (key) namedOverwrite[key] = false;
      }
    }
    if (Object.keys(namedOverwrite).length === 0) {
      throw new Error("Provide 'allow', 'deny', or 'clear: true'.");
    }

    await channel.permissionOverwrites.edit(String(targetId), namedOverwrite, { reason });
    return { ok: true, guildId: channel.guild?.id || null, channelId: channel.id, targetId: String(targetId), overwrites: namedOverwrite };
  }

  _resolvePermKeyName(raw) {
    const str = String(raw || "").trim();
    if (!str) return null;
    if (str in PermissionFlagsBits) return str;
    const matchedKey = Object.keys(PermissionFlagsBits).find(
      k => k.toLowerCase() === str.toLowerCase().replace(/[\s_-]+/g, "")
    );
    if (!matchedKey) throw new Error(`Unknown Discord permission flag: '${str}'`);
    return matchedKey;
  }

  async _createThread(params, reason) {
    const channel = await this._resolveChannel(params.channelId);
    if (!params.name || !String(params.name).trim()) throw new Error("Field 'name' is required.");
    const isPrivate = String(params.type || "").toLowerCase() === "private";
    const opts = {
      name: String(params.name).trim(),
      autoArchiveDuration: params.autoArchiveDuration || 1440,
      type: isPrivate ? ChannelType.PrivateThread : ChannelType.PublicThread,
      reason
    };
    if (params.messageId && typeof channel.messages?.fetch === "function") {
      const msg = await channel.messages.fetch(String(params.messageId));
      const thread = await msg.startThread({ name: opts.name, autoArchiveDuration: opts.autoArchiveDuration, reason });
      return { ok: true, guildId: thread.guild?.id || null, thread: { id: thread.id, name: thread.name, parentId: thread.parentId } };
    }
    const thread = await channel.threads.create(opts);
    return { ok: true, guildId: thread.guild?.id || null, thread: { id: thread.id, name: thread.name, parentId: thread.parentId } };
  }

  async _editThread(params, reason) {
    const thread = await this._resolveChannel(params.threadId || params.channelId);
    const patch = { reason };
    if (params.name !== undefined) patch.name = String(params.name).trim();
    if (typeof params.archived === "boolean") patch.archived = params.archived;
    if (typeof params.locked === "boolean") patch.locked = params.locked;
    if (typeof params.slowmodeSeconds === "number") patch.rateLimitPerUser = params.slowmodeSeconds;
    const updated = await thread.edit(patch);
    return {
      ok: true,
      guildId: updated.guild?.id || null,
      thread: { id: updated.id, name: updated.name, archived: updated.archived, locked: updated.locked }
    };
  }

  async _pinMessage(params, pinState, reason) {
    if (!params.messageId) throw new Error("Field 'messageId' is required.");
    const channel = await this._resolveChannel(params.channelId);
    const msg = await channel.messages.fetch(String(params.messageId));
    if (pinState) await msg.pin(reason);
    else await msg.unpin(reason);
    return { ok: true, guildId: channel.guild?.id || null, channelId: channel.id, messageId: msg.id, pinned: pinState };
  }

  async _deleteMessage(params, reason) {
    if (!params.messageId) throw new Error("Field 'messageId' is required.");
    const channel = await this._resolveChannel(params.channelId);
    const msg = await channel.messages.fetch(String(params.messageId));
    await msg.delete();
    return { ok: true, guildId: channel.guild?.id || null, channelId: channel.id, deletedMessageId: msg.id, reason };
  }

  async _purgeMessages(params, reason) {
    const channel = await this._resolveChannel(params.channelId);
    const limit = Math.max(1, Math.min(parseInt(params.limit || "10", 10), 100));
    const fetched = await channel.messages.fetch({ limit });
    const includePinned = Boolean(params.includePinned);
    const filterUserId = params.filterUserId ? String(params.filterUserId).trim() : null;
    const filterContains = params.filterContains ? String(params.filterContains).toLowerCase() : null;

    const toDelete = Array.from(fetched.values()).filter(m => {
      if (!includePinned && m.pinned) return false;
      if (filterUserId && String(m.author?.id) !== filterUserId) return false;
      if (filterContains && !(m.content || "").toLowerCase().includes(filterContains)) return false;
      return true;
    });

    if (toDelete.length === 0) {
      return { ok: true, guildId: channel.guild?.id || null, channelId: channel.id, deletedCount: 0, note: "No matching messages to purge." };
    }

    let deletedCount = 0;
    if (typeof channel.bulkDelete === "function") {
      const deleted = await channel.bulkDelete(toDelete, true);
      deletedCount = deleted?.size ?? toDelete.length;
    } else {
      for (const m of toDelete) {
        await m.delete();
        deletedCount++;
      }
    }

    return { ok: true, guildId: channel.guild?.id || null, channelId: channel.id, deletedCount, requested: limit, reason };
  }

  async _listRoles(params) {
    const guild = await this._resolveGuild(params.guildId || null, params.channelId || null);
    const roles = Array.from(guild.roles?.cache?.values?.() || []).map(r => ({
      id: r.id,
      name: r.name,
      color: r.hexColor || "#000000",
      position: r.position,
      hoist: Boolean(r.hoist),
      mentionable: Boolean(r.mentionable),
      managed: Boolean(r.managed),
      memberCount: r.members?.size ?? null,
      permissions: r.permissions?.toArray?.() || []
    }));
    roles.sort((a, b) => b.position - a.position);
    return { ok: true, guildId: guild.id, guildName: guild.name, count: roles.length, roles };
  }

  async _createRole(params, reason) {
    if (!params.name || !String(params.name).trim()) throw new Error("Field 'name' is required.");
    const guild = await this._resolveGuild(params.guildId || null);
    const opts = {
      name: String(params.name).trim(),
      reason
    };
    if (params.color !== undefined) opts.color = params.color;
    if (typeof params.hoist === "boolean") opts.hoist = params.hoist;
    if (typeof params.mentionable === "boolean") opts.mentionable = params.mentionable;
    if (params.permissions !== undefined) opts.permissions = resolvePermissionFlags(params.permissions);
    if (typeof params.position === "number") opts.position = params.position;

    const role = await guild.roles.create(opts);
    return {
      ok: true,
      guildId: guild.id,
      guildName: guild.name,
      role: { id: role.id, name: role.name, color: role.hexColor, position: role.position }
    };
  }

  async _editRole(params, reason) {
    if (!params.roleId) throw new Error("Field 'roleId' is required.");
    const guild = await this._resolveGuild(params.guildId || null);
    const role = guild.roles?.cache?.get?.(String(params.roleId)) ||
      (await guild.roles?.fetch?.(String(params.roleId)).catch(() => null));
    if (!role) throw new Error(`Role not found: ${params.roleId}`);

    const patch = { reason };
    if (params.name !== undefined) patch.name = String(params.name).trim();
    if (params.color !== undefined) patch.color = params.color;
    if (typeof params.hoist === "boolean") patch.hoist = params.hoist;
    if (typeof params.mentionable === "boolean") patch.mentionable = params.mentionable;
    if (params.permissions !== undefined) patch.permissions = resolvePermissionFlags(params.permissions);
    if (typeof params.position === "number") patch.position = params.position;

    const updated = await role.edit(patch);
    return {
      ok: true,
      guildId: guild.id,
      role: { id: updated.id, name: updated.name, color: updated.hexColor, position: updated.position }
    };
  }

  async _deleteRole(params, reason) {
    if (!params.roleId) throw new Error("Field 'roleId' is required.");
    const guild = await this._resolveGuild(params.guildId || null);
    const role = guild.roles?.cache?.get?.(String(params.roleId)) ||
      (await guild.roles?.fetch?.(String(params.roleId)).catch(() => null));
    if (!role) throw new Error(`Role not found: ${params.roleId}`);
    const summary = { id: role.id, name: role.name };
    await role.delete(reason);
    return { ok: true, guildId: guild.id, deletedRole: summary };
  }

  async _updateMemberRole(params, addState, reason) {
    if (!params.roleId) throw new Error("Field 'roleId' is required.");
    const guild = await this._resolveGuild(params.guildId || null);
    const member = await this._resolveMember(guild, params.userId);
    if (addState) await member.roles.add(String(params.roleId), reason);
    else await member.roles.remove(String(params.roleId), reason);
    return {
      ok: true,
      guildId: guild.id,
      userId: member.id,
      roleId: String(params.roleId),
      action: addState ? "assigned" : "removed"
    };
  }

  async _listMembers(params) {
    const guild = await this._resolveGuild(params.guildId || null, params.channelId || null);
    const limit = Math.max(1, Math.min(parseInt(params.limit || "50", 10), 200));
    const query = params.query ? String(params.query).trim() : "";

    let collection = null;
    if (query && typeof guild.members?.search === "function") {
      collection = await guild.members.search({ query, limit }).catch(() => null);
    }
    if (!collection && typeof guild.members?.list === "function") {
      collection = await guild.members.list({ limit }).catch(() => null);
    }
    if (!collection) {
      collection = guild.members?.cache || new Map();
    }

    const qLower = query.toLowerCase();
    const members = Array.from(collection.values())
      .filter(m => {
        if (!qLower) return true;
        const uname = (m.user?.username || "").toLowerCase();
        const dname = (m.displayName || "").toLowerCase();
        return uname.includes(qLower) || dname.includes(qLower) || String(m.id) === query;
      })
      .slice(0, limit)
      .map(m => ({
        id: m.id,
        username: m.user?.username || "unknown",
        displayName: m.displayName || m.user?.username || "unknown",
        bot: Boolean(m.user?.bot),
        roles: m.roles?.cache ? Array.from(m.roles.cache.values()).filter(r => r.id !== guild.id).map(r => ({ id: r.id, name: r.name })) : [],
        timedOutUntil: m.communicationDisabledUntilTimestamp || null
      }));

    return { ok: true, guildId: guild.id, guildName: guild.name, count: members.length, members };
  }

  async _setNickname(params, reason) {
    const guild = await this._resolveGuild(params.guildId || null);
    const member = await this._resolveMember(guild, params.userId);
    const nick = params.nickname === null || params.nickname === "" ? null : String(params.nickname);
    await member.setNickname(nick, reason);
    return { ok: true, guildId: guild.id, userId: member.id, nickname: nick };
  }

  async _timeoutMember(params, reason) {
    this._assertTargetModerable(params.userId, "timeout_member");
    const guild = await this._resolveGuild(params.guildId || null);
    const member = await this._resolveMember(guild, params.userId);
    const minutes = Number(params.durationMinutes ?? 10);
    if (Number.isNaN(minutes) || minutes < 0 || minutes > 40320) {
      throw new Error("Field 'durationMinutes' must be between 0 (clear timeout) and 40320 (28 days).");
    }
    const ms = minutes === 0 ? null : Math.round(minutes * 60 * 1000);
    await member.timeout(ms, reason);
    return { ok: true, guildId: guild.id, userId: member.id, durationMinutes: minutes, cleared: minutes === 0 };
  }

  async _kickMember(params, reason) {
    this._assertTargetModerable(params.userId, "kick_member");
    const guild = await this._resolveGuild(params.guildId || null);
    const member = await this._resolveMember(guild, params.userId);
    await member.kick(reason);
    return { ok: true, guildId: guild.id, kickedUserId: member.id, username: member.user?.username || null };
  }

  async _banMember(params, reason) {
    this._assertTargetModerable(params.userId, "ban_member");
    const guild = await this._resolveGuild(params.guildId || null);
    const uid = String(params.userId).trim();
    const deleteMessageSeconds = Math.max(0, Math.min(parseInt(params.deleteMessageSeconds || "0", 10), 604800));
    await guild.members.ban(uid, { deleteMessageSeconds, reason });
    return { ok: true, guildId: guild.id, bannedUserId: uid, deleteMessageSeconds };
  }

  async _unbanMember(params, reason) {
    if (!params.userId) throw new Error("Field 'userId' is required.");
    const guild = await this._resolveGuild(params.guildId || null);
    const uid = String(params.userId).trim();
    await guild.members.unban(uid, reason);
    return { ok: true, guildId: guild.id, unbannedUserId: uid };
  }

  async _moveVoiceMember(params, reason) {
    const guild = await this._resolveGuild(params.guildId || null);
    const member = await this._resolveMember(guild, params.userId);
    const targetChan = params.channelId ? String(params.channelId).trim() : null;
    if (!targetChan) {
      this._assertTargetModerable(params.userId, "disconnect_voice_member");
    }
    await member.voice.setChannel(targetChan, reason);
    return { ok: true, guildId: guild.id, userId: member.id, channelId: targetChan };
  }

  async _editGuild(params, reason) {
    const guild = await this._resolveGuild(params.guildId || null);
    const patch = { reason };
    if (params.name !== undefined) patch.name = String(params.name).trim();
    if (params.description !== undefined) patch.description = String(params.description);
    if (typeof params.verificationLevel === "number") patch.verificationLevel = params.verificationLevel;
    if (typeof params.afkTimeout === "number") patch.afkTimeout = params.afkTimeout;
    const updated = await guild.edit(patch);
    return { ok: true, guildId: updated.id, guildName: updated.name };
  }

  async _createInvite(params, reason) {
    const channel = await this._resolveChannel(params.channelId);
    if (typeof channel.createInvite !== "function") {
      throw new Error("Target channel does not support invite creation.");
    }
    const invite = await channel.createInvite({
      maxAge: typeof params.maxAgeSeconds === "number" ? params.maxAgeSeconds : 86400,
      maxUses: typeof params.maxUses === "number" ? params.maxUses : 0,
      temporary: Boolean(params.temporary),
      reason
    });
    return { ok: true, guildId: channel.guild?.id || null, channelId: channel.id, code: invite.code, url: invite.url || `https://discord.gg/${invite.code}` };
  }

  async _getDiscordAuditLogs(params) {
    const guild = await this._resolveGuild(params.guildId || null);
    const limit = Math.max(1, Math.min(parseInt(params.limit || "15", 10), 50));
    const opts = { limit };
    if (params.actionType !== undefined) opts.type = params.actionType;
    const logs = await guild.fetchAuditLogs(opts);
    const entries = Array.from(logs.entries?.values?.() || []).map(e => ({
      id: e.id,
      action: e.action,
      executorId: e.executorId || e.executor?.id || null,
      executorTag: e.executor?.tag || null,
      targetId: e.targetId || e.target?.id || null,
      reason: e.reason || null,
      createdTimestamp: e.createdTimestamp
    }));
    return { ok: true, guildId: guild.id, guildName: guild.name, count: entries.length, entries };
  }
}

let defaultDiscordAdminService = null;

export function getDiscordAdminService(options = null) {
  if (!defaultDiscordAdminService || options) {
    defaultDiscordAdminService = new DiscordAdminService(options || {});
  }
  return defaultDiscordAdminService;
}
