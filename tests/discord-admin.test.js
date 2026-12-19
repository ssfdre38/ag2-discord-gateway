/**
 * ══════════════════════════════════════════════════════════════════════
 * 🛡️ DISCORD SERVER ADMIN CONTROL TEST SUITE
 * Validates fail-closed Daniel-only authorization, active-turn lockouts,
 * owner/self moderation shield, multi-guild disambiguation, CRUD actions,
 * role-gated prompts, HTTP /api/admin/* endpoints, and both MCP servers.
 * ══════════════════════════════════════════════════════════════════════
 */

process.env.NODE_ENV = "test";

import assert from "assert";
import fs from "fs";
import http from "http";
import os from "os";
import path from "path";
import { createRequire } from "module";
import { ChannelType, PermissionFlagsBits } from "discord.js";

import { DiscordAdminService, resolvePermissionFlags, summarizePermissions } from "../src/discord-admin.js";
import { DISCORD_ADMIN_TOOLS, handleDiscordAdminToolCall } from "../src/discord-admin-mcp.js";
import { createHttpActuationServer } from "../src/http-server.js";
import { AgySessionManager } from "../src/agy-session.js";

const DANIEL_ID = "119510072865980419";
const BOT_ID = "1476712784602595479";
const OTHER_USER_ID = "999888777666555444";

console.log("=======================================================");
console.log("   🛡️ AG2 DISCORD GATEWAY // DISCORD ADMIN TEST SUITE");
console.log("=======================================================\n");

let passed = 0;
let total = 0;

async function it(name, fn) {
  total++;
  try {
    await fn();
    console.log(`  ✓ ${name}`);
    passed++;
  } catch (err) {
    console.error(`  ✗ ${name}`);
    console.error(`    ${err.stack || err.message}`);
    process.exitCode = 1;
  }
}

function createMockEnvironment({ twoGuilds = false, adminUsers = [DANIEL_ID] } = {}) {
  const events = [];
  const channelMap = new Map();
  const roleMap = new Map();
  const guildMap = new Map();

  const makePerms = (grantedBits) => ({
    has: (bit) => grantedBits.includes(bit) || grantedBits.includes(PermissionFlagsBits.Administrator)
  });

  function createGuildMock(guildId, guildName, botPerms) {
    const guildRoles = new Map();
    const guildChannels = new Map();
    const guildMembers = new Map();

    const highestRole = { id: `${guildId}_r_admin`, name: "Ash Admin", position: 10, hexColor: "#FF5500", permissions: { toArray: () => ["Administrator"] } };
    guildRoles.set(highestRole.id, highestRole);

    const botMember = {
      id: BOT_ID,
      user: { id: BOT_ID, username: "Ash", bot: true },
      displayName: "Ash",
      roles: { highest: highestRole, cache: new Map([[highestRole.id, highestRole]]) },
      permissions: makePerms(botPerms)
    };

    const danielMember = {
      id: DANIEL_ID,
      user: { id: DANIEL_ID, username: "ssfdre38", bot: false },
      displayName: "Daniel",
      roles: { cache: new Map(), add: async () => {}, remove: async () => {} },
      voice: { setChannel: async (chId, reason) => events.push({ op: "voiceMove", userId: DANIEL_ID, chId, reason }) },
      setNickname: async (nick, reason) => events.push({ op: "nick", userId: DANIEL_ID, nick, reason }),
      timeout: async () => { throw new Error("Should never reach member.timeout for admin"); },
      kick: async () => { throw new Error("Should never reach member.kick for admin"); }
    };

    const regularMember = {
      id: OTHER_USER_ID,
      user: { id: OTHER_USER_ID, username: "guestuser", bot: false },
      displayName: "Guest User",
      communicationDisabledUntilTimestamp: null,
      roles: {
        cache: new Map(),
        add: async (roleId, reason) => events.push({ op: "roleAdd", userId: OTHER_USER_ID, roleId, reason }),
        remove: async (roleId, reason) => events.push({ op: "roleRemove", userId: OTHER_USER_ID, roleId, reason })
      },
      setNickname: async (nick, reason) => events.push({ op: "nick", userId: OTHER_USER_ID, nick, reason }),
      timeout: async (ms, reason) => events.push({ op: "timeout", userId: OTHER_USER_ID, ms, reason }),
      kick: async (reason) => events.push({ op: "kick", userId: OTHER_USER_ID, reason }),
      voice: { setChannel: async (chId, reason) => events.push({ op: "voiceMove", userId: OTHER_USER_ID, chId, reason }) }
    };

    guildMembers.set(BOT_ID, botMember);
    guildMembers.set(DANIEL_ID, danielMember);
    guildMembers.set(OTHER_USER_ID, regularMember);

    const guild = {
      id: guildId,
      name: guildName,
      ownerId: DANIEL_ID,
      memberCount: 3,
      channels: {
        cache: guildChannels,
        create: async (opts) => {
          const ch = createChannelMock(`${guildId}_ch_new_${guildChannels.size + 1}`, opts.name, opts.type, guild, opts.parent || null);
          ch.topic = opts.topic ?? null;
          ch.nsfw = Boolean(opts.nsfw);
          ch.rateLimitPerUser = opts.rateLimitPerUser ?? 0;
          guildChannels.set(ch.id, ch);
          channelMap.set(ch.id, ch);
          events.push({ op: "createChannel", opts });
          return ch;
        }
      },
      roles: {
        cache: guildRoles,
        fetch: async (id) => guildRoles.get(id) || null,
        create: async (opts) => {
          const role = {
            id: `${guildId}_r_${guildRoles.size + 1}`,
            name: opts.name,
            hexColor: opts.color || "#00AAFF",
            position: opts.position ?? 2,
            hoist: Boolean(opts.hoist),
            mentionable: Boolean(opts.mentionable),
            managed: false,
            members: new Map(),
            permissions: { toArray: () => ["ManageMessages"] },
            edit: async (patch) => {
              Object.assign(role, patch);
              if (patch.color) role.hexColor = patch.color;
              events.push({ op: "editRole", roleId: role.id, patch });
              return role;
            },
            delete: async (reason) => {
              guildRoles.delete(role.id);
              events.push({ op: "deleteRole", roleId: role.id, reason });
            }
          };
          guildRoles.set(role.id, role);
          roleMap.set(role.id, role);
          events.push({ op: "createRole", opts });
          return role;
        }
      },
      members: {
        me: botMember,
        cache: guildMembers,
        fetch: async (id) => guildMembers.get(id) || null,
        search: async ({ query }) => {
          const q = query.toLowerCase();
          return new Map(
            Array.from(guildMembers.entries()).filter(([, m]) => m.user.username.toLowerCase().includes(q))
          );
        },
        list: async () => guildMembers,
        ban: async (uid, opts) => events.push({ op: "ban", uid, opts }),
        unban: async (uid, reason) => events.push({ op: "unban", uid, reason })
      },
      edit: async (patch) => {
        if (patch.name) guild.name = patch.name;
        events.push({ op: "editGuild", guildId: guild.id, patch });
        return guild;
      },
      fetchAuditLogs: async () => ({
        entries: new Map([
          ["log1", { id: "log1", action: 10, executorId: BOT_ID, executor: { tag: "Ash#7132" }, targetId: "c1", reason: "Setup", createdTimestamp: 1700000000000 }]
        ])
      })
    };

    return guild;
  }

  function createChannelMock(id, name, type, guild, parentId = null) {
    const msgs = new Map([
      ["m1", { id: "m1", content: "pinned msg", pinned: true, author: { id: OTHER_USER_ID }, pin: async () => {}, unpin: async () => {}, delete: async () => events.push({ op: "deleteMsg", id: "m1" }), startThread: async (o) => ({ id: "th_m1", name: o.name, parentId: id, guild }) }],
      ["m2", { id: "m2", content: "spam hello", pinned: false, author: { id: OTHER_USER_ID }, pin: async (r) => events.push({ op: "pin", id: "m2", r }), unpin: async (r) => events.push({ op: "unpin", id: "m2", r }), delete: async () => events.push({ op: "deleteMsg", id: "m2" }) }],
      ["m3", { id: "m3", content: "keep this", pinned: false, author: { id: DANIEL_ID }, pin: async () => {}, unpin: async () => {}, delete: async () => events.push({ op: "deleteMsg", id: "m3" }) }]
    ]);

    const ch = {
      id,
      name,
      type,
      parentId,
      rawPosition: 0,
      topic: "Initial topic",
      nsfw: false,
      rateLimitPerUser: 0,
      guild,
      isTextBased: () => true,
      permissionsFor: () => ({ has: () => true }),
      edit: async (patch) => {
        if (patch.name !== undefined) ch.name = patch.name;
        if (patch.topic !== undefined) ch.topic = patch.topic;
        if (patch.parent !== undefined) ch.parentId = patch.parent;
        if (patch.rateLimitPerUser !== undefined) ch.rateLimitPerUser = patch.rateLimitPerUser;
        events.push({ op: "editChannel", id: ch.id, patch });
        return ch;
      },
      delete: async (reason) => {
        guild.channels.cache.delete(ch.id);
        channelMap.delete(ch.id);
        events.push({ op: "deleteChannel", id: ch.id, reason });
      },
      permissionOverwrites: {
        edit: async (targetId, perms, opts) => events.push({ op: "setPerms", channelId: ch.id, targetId, perms, reason: opts?.reason }),
        delete: async (targetId, reason) => events.push({ op: "clearPerms", channelId: ch.id, targetId, reason })
      },
      threads: {
        create: async (opts) => {
          const thread = createChannelMock(`${id}_th_1`, opts.name, opts.type, guild, id);
          thread.archived = false;
          thread.locked = false;
          channelMap.set(thread.id, thread);
          events.push({ op: "createThread", channelId: id, opts });
          return thread;
        }
      },
      messages: {
        fetch: async (arg) => (typeof arg === "string" ? msgs.get(arg) : msgs)
      },
      bulkDelete: async (list) => {
        events.push({ op: "bulkDelete", channelId: ch.id, ids: list.map(m => m.id) });
        return new Map(list.map(m => [m.id, m]));
      },
      createInvite: async (opts) => {
        events.push({ op: "createInvite", channelId: ch.id, opts });
        return { code: "ash777", url: "https://discord.gg/ash777" };
      }
    };
    return ch;
  }

  const g1 = createGuildMock("g1", "Daniel Private", [PermissionFlagsBits.Administrator]);
  const ch1 = createChannelMock("c1", "ash-chat", ChannelType.GuildText, g1);
  g1.channels.cache.set("c1", ch1);
  channelMap.set("c1", ch1);
  guildMap.set("g1", g1);

  if (twoGuilds) {
    const g2 = createGuildMock("g2", "Barrer Software", [PermissionFlagsBits.Administrator]);
    const ch2 = createChannelMock("c2", "dev-ops", ChannelType.GuildText, g2);
    g2.channels.cache.set("c2", ch2);
    channelMap.set("c2", ch2);
    guildMap.set("g2", g2);
  }

  const client = {
    user: { id: BOT_ID, tag: "Ash#7132" },
    isReady: () => true,
    guilds: { cache: guildMap, fetch: async (id) => guildMap.get(id) || null },
    channels: { cache: channelMap, fetch: async (id) => channelMap.get(id) || null }
  };

  const mockAgy = { activeRuns: new Map() };
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "ag2-discord-admin-test-"));
  const auditPath = path.join(tmpDir, "audit.jsonl");

  const config = {
    adminUsers,
    allowedChannels: ["c1"],
    httpHost: "127.0.0.1",
    httpPort: 0,
    enableDiscordAdmin: true,
    discordAdminAuditPath: auditPath
  };

  const service = new DiscordAdminService({ client, config, agy: mockAgy, auditLogPath: auditPath });

  return {
    client,
    config,
    mockAgy,
    service,
    events,
    cleanup: () => fs.rmSync(tmpDir, { recursive: true, force: true })
  };
}

function httpReq(port, method, reqPath, body = null) {
  return new Promise((resolve, reject) => {
    const payload = body ? JSON.stringify(body) : null;
    const req = http.request(
      `http://127.0.0.1:${port}${reqPath}`,
      {
        method,
        headers: {
          "Content-Type": "application/json",
          ...(payload ? { "Content-Length": Buffer.byteLength(payload) } : {})
        }
      },
      (res) => {
        let data = "";
        res.on("data", chunk => data += chunk);
        res.on("end", () => {
          resolve({ status: res.statusCode, body: JSON.parse(data || "{}") });
        });
      }
    );
    req.on("error", reject);
    if (payload) req.write(payload);
    req.end();
  });
}

// ─── Tests ─────────────────────────────────────────────────────────────────

await it("Authorization fails closed when ADMIN_USERS is empty", async () => {
  const env = createMockEnvironment({ adminUsers: [] });
  try {
    const auth = env.service.authorizeRequest({ body: { requestedBy: DANIEL_ID }, action: "status" });
    assert.strictEqual(auth.allowed, false);
    assert.strictEqual(auth.statusCode, 403);
    assert.match(auth.error, /ADMIN_USERS is not configured/);
  } finally {
    env.cleanup();
  }
});

await it("Authorization blocks missing, non-admin, and active non-admin/collaborator turns even with spoofed requestedBy", async () => {
  const env = createMockEnvironment();
  try {
    // Missing requestedBy + no active turn
    const missing = env.service.authorizeRequest({ action: "create_channel" });
    assert.strictEqual(missing.allowed, false);
    assert.strictEqual(missing.statusCode, 403);

    // Non-admin requestedBy
    const wrongUser = env.service.authorizeRequest({ body: { requestedBy: OTHER_USER_ID }, action: "create_channel" });
    assert.strictEqual(wrongUser.allowed, false);
    assert.strictEqual(wrongUser.statusCode, 403);

    // Active non-admin turn blocks even when requestedBy spoofs Daniel
    env.mockAgy.activeRuns.set("c1", { author: { id: OTHER_USER_ID, isAdmin: false } });
    const spoofBlocked = env.service.authorizeRequest({ body: { requestedBy: DANIEL_ID }, action: "ban_member" });
    assert.strictEqual(spoofBlocked.allowed, false);
    assert.strictEqual(spoofBlocked.statusCode, 403);
    assert.match(spoofBlocked.error, /non-admin or collaborator/);

    // Active collaborator turn blocks even when requestedBy spoofs Daniel
    env.mockAgy.activeRuns.set("c1", { author: { id: "777", isAdmin: false, isCollaborator: true } });
    const collabBlocked = env.service.authorizeRequest({ body: { requestedBy: DANIEL_ID }, action: "edit_channel" });
    assert.strictEqual(collabBlocked.allowed, false);
    assert.strictEqual(collabBlocked.statusCode, 403);

    // Verified active admin turn succeeds
    env.mockAgy.activeRuns.set("c1", { author: { id: DANIEL_ID, isAdmin: true } });
    const adminAllowed = env.service.authorizeRequest({ body: { requestedBy: DANIEL_ID }, action: "edit_channel" });
    assert.strictEqual(adminAllowed.allowed, true);
    assert.strictEqual(adminAllowed.actorId, DANIEL_ID);
  } finally {
    env.cleanup();
  }
});

await it("Disabled gateway config (enableDiscordAdmin=false) returns 503", async () => {
  const env = createMockEnvironment();
  try {
    env.config.enableDiscordAdmin = false;
    const auth = env.service.authorizeRequest({ body: { requestedBy: DANIEL_ID }, action: "status" });
    assert.strictEqual(auth.allowed, false);
    assert.strictEqual(auth.statusCode, 503);
  } finally {
    env.cleanup();
  }
});

await it("Protected identity shield blocks destructive moderation against Daniel and Ash, while allowing voice moves with channelId", async () => {
  const env = createMockEnvironment();
  try {
    for (const target of [DANIEL_ID, BOT_ID]) {
      await assert.rejects(() => env.service.executeAction("ban_member", { userId: target }, { actorId: DANIEL_ID }), /guard:/);
      await assert.rejects(() => env.service.executeAction("kick_member", { userId: target }, { actorId: DANIEL_ID }), /guard:/);
      await assert.rejects(() => env.service.executeAction("timeout_member", { userId: target, durationMinutes: 5 }, { actorId: DANIEL_ID }), /guard:/);
      await assert.rejects(() => env.service.executeAction("move_voice_member", { userId: target, channelId: null }, { actorId: DANIEL_ID }), /guard:/);
    }

    // Moving Daniel into a specific voice channel is allowed
    const moveOk = await env.service.executeAction("move_voice_member", { userId: DANIEL_ID, channelId: "c1" }, { actorId: DANIEL_ID });
    assert.strictEqual(moveOk.ok, true);
    assert.strictEqual(moveOk.channelId, "c1");
  } finally {
    env.cleanup();
  }
});

await it("Multi-guild disambiguation requires guildId/channelId when multiple guilds connected, auto-resolves on 1 guild or channelId", async () => {
  const envMulti = createMockEnvironment({ twoGuilds: true });
  try {
    await assert.rejects(
      () => envMulti.service.executeAction("channels", {}, { actorId: DANIEL_ID }),
      /Multiple guilds connected/
    );

    const viaChan = await envMulti.service.executeAction("channels", { channelId: "c2" }, { actorId: DANIEL_ID });
    assert.strictEqual(viaChan.guildId, "g2");
    assert.strictEqual(viaChan.guildName, "Barrer Software");

    const viaGuild = await envMulti.service.executeAction("channels", { guildId: "g1" }, { actorId: DANIEL_ID });
    assert.strictEqual(viaGuild.guildId, "g1");
  } finally {
    envMulti.cleanup();
  }

  const envSingle = createMockEnvironment({ twoGuilds: false });
  try {
    const auto = await envSingle.service.executeAction("channels", {}, { actorId: DANIEL_ID });
    assert.strictEqual(auto.guildId, "g1");
  } finally {
    envSingle.cleanup();
  }
});

await it("Executes channel, thread, permissions, message pin/purge, role, member, guild, invite, and audit actions cleanly", async () => {
  const env = createMockEnvironment();
  try {
    const authCtx = { actorId: DANIEL_ID };

    const st = await env.service.getAdminStatus();
    assert.strictEqual(st.ok, true);
    assert.strictEqual(st.guilds[0].isAdministrator, true);

    const createdCh = await env.service.executeAction("create_channel", { name: "war-room", type: "text", topic: "Ops" }, authCtx);
    assert.strictEqual(createdCh.ok, true);
    const newChanId = createdCh.channel.id;

    const editedCh = await env.service.executeAction("edit_channel", { channelId: newChanId, slowmodeSeconds: 5 }, authCtx);
    assert.strictEqual(editedCh.channel.rateLimitPerUser, 5);

    const permRes = await env.service.executeAction(
      "set_channel_permissions",
      { channelId: newChanId, targetId: OTHER_USER_ID, allow: ["ViewChannel"], deny: ["SendMessages"] },
      authCtx
    );
    assert.strictEqual(permRes.overwrites.ViewChannel, true);
    assert.strictEqual(permRes.overwrites.SendMessages, false);

    await assert.rejects(
      () => env.service.executeAction("set_channel_permissions", { channelId: newChanId, targetId: OTHER_USER_ID, allow: ["TotallyFakePerm"] }, authCtx),
      /Unknown Discord permission/
    );

    const th = await env.service.executeAction("create_thread", { channelId: "c1", name: "incident-42" }, authCtx);
    assert.strictEqual(th.ok, true);
    await env.service.executeAction("edit_thread", { threadId: th.thread.id, locked: true }, authCtx);

    await env.service.executeAction("pin_message", { channelId: "c1", messageId: "m2" }, authCtx);
    await env.service.executeAction("unpin_message", { channelId: "c1", messageId: "m2" }, authCtx);

    // Purge skipping pinned message (m1), filtering by OTHER_USER_ID -> deletes m2 only
    const purged = await env.service.executeAction("purge_messages", { channelId: "c1", limit: 10, filterUserId: OTHER_USER_ID }, authCtx);
    assert.strictEqual(purged.deletedCount, 1);

    // Roles CRUD + member assign/remove
    const role = await env.service.executeAction("create_role", { name: "Moderator", color: "#00FFAA", permissions: ["ManageMessages", "KickMembers"] }, authCtx);
    assert.strictEqual(role.role.name, "Moderator");
    await env.service.executeAction("edit_role", { roleId: role.role.id, mentionable: true }, authCtx);
    await env.service.executeAction("assign_role", { userId: OTHER_USER_ID, roleId: role.role.id }, authCtx);
    await env.service.executeAction("remove_role", { userId: OTHER_USER_ID, roleId: role.role.id }, authCtx);

    // Member actions
    const members = await env.service.executeAction("list_members", { query: "guest" }, authCtx);
    assert.strictEqual(members.count, 1);
    assert.strictEqual(members.members[0].id, OTHER_USER_ID);
    await env.service.executeAction("set_nickname", { userId: OTHER_USER_ID, nickname: "Guest-Renamed" }, authCtx);
    await env.service.executeAction("timeout_member", { userId: OTHER_USER_ID, durationMinutes: 15, reason: "Cool down" }, authCtx);
    await env.service.executeAction("kick_member", { userId: OTHER_USER_ID }, authCtx);
    await env.service.executeAction("ban_member", { userId: OTHER_USER_ID, deleteMessageSeconds: 60 }, authCtx);
    await env.service.executeAction("unban_member", { userId: OTHER_USER_ID }, authCtx);

    // Guild edit, invite, discord audit logs, delete role/channel
    await env.service.executeAction("edit_guild", { name: "Daniel Command Center" }, authCtx);
    const inv = await env.service.executeAction("create_invite", { channelId: "c1", maxUses: 1 }, authCtx);
    assert.strictEqual(inv.code, "ash777");
    const dAudit = await env.service.executeAction("audit_logs", { limit: 5 }, authCtx);
    assert.strictEqual(dAudit.count, 1);
    await env.service.executeAction("delete_role", { roleId: role.role.id }, authCtx);
    await env.service.executeAction("delete_channel", { channelId: newChanId }, authCtx);

    // Immutable audit log captures mutations (not read-only inspect calls like status/list_members/audit_logs)
    const gwAudit = env.service.getGatewayAuditLog(50);
    assert.ok(gwAudit.length >= 16);
    assert.ok(gwAudit.every(e => e.actorId === DANIEL_ID));
    assert.ok(fs.existsSync(env.config.discordAdminAuditPath));

    // resolvePermissionFlags / summarizePermissions helpers
    const bits = resolvePermissionFlags(["ManageChannels", "KickMembers"]);
    assert.strictEqual(bits.length, 2);
    const summary = summarizePermissions({ has: (b) => b === PermissionFlagsBits.ManageChannels });
    assert.strictEqual(summary.ManageChannels, true);
    assert.strictEqual(summary.Administrator, false);
  } finally {
    env.cleanup();
  }
});

await it("AGY prompt builder grants Discord admin authority strictly to admins and forbids collaborators & guests", async () => {
  const mgr = new AgySessionManager();
  const adminPrompt = mgr._buildGuardedPrompt("make a channel", { id: DANIEL_ID, username: "ssfdre38", displayName: "Daniel", isAdmin: true }, {}, "sess_1");
  assert.match(adminPrompt, /ash_discord_admin/);
  assert.match(adminPrompt, new RegExp(`requestedBy: "${DANIEL_ID}"`));

  const guestPrompt = mgr._buildGuardedPrompt("ban someone", { id: OTHER_USER_ID, username: "guest", displayName: "Guest", isAdmin: false }, {}, "sess_2");
  assert.match(guestPrompt, /must NOT.*Discord server administration/i);

  const collabPrompt = mgr._buildGuardedPrompt("edit roles", { id: "777", username: "shane", displayName: "Shane", isAdmin: false, isCollaborator: true, collaboratorProjects: ["BarrerAvatarStudio"] }, {}, "sess_3");
  assert.match(collabPrompt, /Do NOT.*Discord server administration/i);
});

await it("HTTP /api/admin/* endpoints enforce lockouts and integrate with both discord-admin-mcp.js and ash-bot-mcp/index.js", async () => {
  const env = createMockEnvironment();
  const server = createHttpActuationServer(
    env.client,
    { getMemoryCount: () => 42 },
    env.config,
    null,
    null,
    env.mockAgy
  );

  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address();

  try {
    // Unauthorized calls rejected (403)
    const noReq = await httpReq(port, "GET", "/api/admin/status");
    assert.strictEqual(noReq.status, 403);

    const badUser = await httpReq(port, "POST", "/api/admin/execute", {
      requestedBy: OTHER_USER_ID,
      action: "create_channel",
      name: "hacked"
    });
    assert.strictEqual(badUser.status, 403);

    // Active non-admin turn rejects even Daniel's requestedBy
    env.mockAgy.activeRuns.set("c1", { author: { id: OTHER_USER_ID, isAdmin: false } });
    const busyBlocked = await httpReq(port, "POST", "/api/admin/execute", {
      requestedBy: DANIEL_ID,
      action: "create_channel",
      name: "blocked"
    });
    assert.strictEqual(busyBlocked.status, 403);
    env.mockAgy.activeRuns.clear();

    // Authorized HTTP calls succeed (200)
    const okStatus = await httpReq(port, "GET", `/api/admin/status?requestedBy=${DANIEL_ID}`);
    assert.strictEqual(okStatus.status, 200);
    assert.strictEqual(okStatus.body.guilds[0].isAdministrator, true);

    const okChans = await httpReq(port, "GET", `/api/admin/channels?requestedBy=${DANIEL_ID}`);
    assert.strictEqual(okChans.status, 200);
    assert.strictEqual(okChans.body.channels[0].name, "ash-chat");

    const okExec = await httpReq(port, "POST", "/api/admin/execute", {
      requestedBy: DANIEL_ID,
      action: "create_channel",
      name: "api-created"
    });
    assert.strictEqual(okExec.status, 200);
    assert.strictEqual(okExec.body.channel.name, "api-created");

    const okAudit = await httpReq(port, "GET", `/api/admin/audit?requestedBy=${DANIEL_ID}`);
    assert.strictEqual(okAudit.status, 200);
    assert.strictEqual(okAudit.body.entries.length, 1);

    // Gateway ESM MCP helper (src/discord-admin-mcp.js)
    assert.strictEqual(DISCORD_ADMIN_TOOLS.length, 2);
    const callGateway = async (reqPath, method = "GET", body = null) => {
      const r = await httpReq(port, method, reqPath, body);
      return r.body;
    };
    const mcpInspectText = await handleDiscordAdminToolCall("ash_discord_admin_inspect", { requestedBy: DANIEL_ID, action: "roles" }, callGateway);
    assert.match(mcpInspectText, /Ash Admin/);
    const mcpExecText = await handleDiscordAdminToolCall("ash_discord_admin", { requestedBy: DANIEL_ID, action: "edit_guild", name: "Ash Citadel" }, callGateway);
    assert.match(mcpExecText, /Ash Citadel/);

    // External CommonJS ash-bot-mcp server (C:\Users\admin\source\ash-bot-mcp\index.js)
    const ashMcpPath = "C:\\Users\\admin\\source\\ash-bot-mcp\\index.js";
    if (fs.existsSync(ashMcpPath)) {
      const prevHttpPort = process.env.HTTP_PORT;
      process.env.HTTP_PORT = String(port);
      const require = createRequire(import.meta.url);
      delete require.cache[ashMcpPath];
      try {
        const ashMcp = require(ashMcpPath);
        const toolNames = ashMcp.ASH_TOOLS.map(t => t.name);
        assert.ok(toolNames.includes("ash_discord_admin_inspect"));
        assert.ok(toolNames.includes("ash_discord_admin"));

        const cjsInspect = await ashMcp.handleToolCall("ash_discord_admin_inspect", { requestedBy: DANIEL_ID, action: "channels" });
        assert.notStrictEqual(cjsInspect.isError, true);
        assert.match(cjsInspect.content[0].text, /api-created/);

        const cjsBlocked = await ashMcp.handleToolCall("ash_discord_admin", { requestedBy: OTHER_USER_ID, action: "create_role", name: "Rogue" });
        assert.strictEqual(cjsBlocked.isError, true);
        assert.match(cjsBlocked.content[0].text, /Forbidden/);
      } finally {
        if (prevHttpPort === undefined) delete process.env.HTTP_PORT;
        else process.env.HTTP_PORT = prevHttpPort;
      }
    }
  } finally {
    await new Promise(resolve => server.close(resolve));
    env.cleanup();
  }
});

console.log(`\nResults: ${passed}/${total} tests passed.`);
if (passed !== total) process.exit(1);
