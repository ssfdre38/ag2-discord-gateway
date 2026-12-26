import assert from "assert";
import fs from "fs";
import os from "os";
import path from "path";
import { spawn } from "child_process";
import { resolveAuthorContext, evaluateInvocationCriteria } from "../src/identity.js";
import {
  AgySessionManager,
  isSessionLockErrorText,
  isExplicitLockContentionText,
  isContextOverflowErrorText
} from "../src/agy-session.js";
import { config } from "../src/config.js";

console.log("\n=======================================================");
console.log("   🧪 AG2 DISCORD GATEWAY // IDENTITY & SESSION TEST");
console.log("=======================================================\n");

let passed = 0;
let total = 0;

function it(desc, fn) {
  total++;
  try {
    fn();
    console.log(`  ✓ ${desc}`);
    passed++;
  } catch (err) {
    console.error(`  ✗ ${desc}`);
    console.error(`    ${err.message}`);
  }
}

// 1. Identity & Grounding Tests
it("correctly authenticates Daniel as verified owner and admin via Discord Snowflake ID", () => {
  const danielUser = {
    id: "119510072865980419",
    username: "ssfdre",
    displayName: "ssfdre"
  };
  const danielMember = {
    displayName: "Daniel"
  };

  const ctx = resolveAuthorContext(danielUser, danielMember);

  assert.strictEqual(ctx.id, "119510072865980419");
  assert.strictEqual(ctx.username, "ssfdre");
  assert.strictEqual(ctx.displayName, "Daniel");
  assert.strictEqual(ctx.isAdmin, true);
  assert.strictEqual(ctx.isOwner, true);
  assert.strictEqual(ctx.isImpersonating, false);
  assert.strictEqual(ctx.canonicalTag, "@ssfdre");
  assert.strictEqual(ctx.memoryAuthorTag, "@ssfdre#119510072865980419");
});

it("classifies Shane with standard nickname as a non-admin community member", () => {
  const shaneUser = {
    id: "987654321098765432",
    username: "shane",
    displayName: "shane"
  };
  const shaneMember = {
    displayName: "Shane"
  };

  const ctx = resolveAuthorContext(shaneUser, shaneMember);

  assert.strictEqual(ctx.id, "987654321098765432");
  assert.strictEqual(ctx.username, "shane");
  assert.strictEqual(ctx.displayName, "Shane");
  assert.strictEqual(ctx.isAdmin, false);
  assert.strictEqual(ctx.isOwner, false);
  assert.strictEqual(ctx.isImpersonating, false);
  assert.strictEqual(ctx.memoryAuthorTag, "@shane#987654321098765432");
});

it("catches Shane impersonating Daniel via server nickname and flags security alert", () => {
  const shaneUser = {
    id: "987654321098765432",
    username: "shane",
    displayName: "shane"
  };
  const spoofedMember = {
    displayName: "Daniel" // Shane sets nickname to Daniel
  };

  const ctx = resolveAuthorContext(shaneUser, spoofedMember);

  assert.strictEqual(ctx.id, "987654321098765432");
  assert.strictEqual(ctx.username, "shane");
  assert.strictEqual(ctx.displayName, "Daniel");
  assert.strictEqual(ctx.isAdmin, false);
  assert.strictEqual(ctx.isOwner, false);
  assert.strictEqual(ctx.isImpersonating, true); // 🚨 Detected!
  assert.ok(ctx.formattedName.includes("Spoofed Nickname"));
  assert.strictEqual(ctx.memoryAuthorTag, "@shane#987654321098765432"); // Never pollutes memory with 'Daniel'
});

it("recognizes Chris as an authorized project collaborator for BarrerAvatarStudio and quartermaster-chris", () => {
  const chrisUser = {
    id: "1227226205544255498",
    username: "driver_2_gamer",
    displayName: "driver_2_gamer"
  };
  const chrisMember = {
    displayName: "Chris"
  };

  const ctx = resolveAuthorContext(chrisUser, chrisMember);

  assert.strictEqual(ctx.id, "1227226205544255498");
  assert.strictEqual(ctx.username, "driver_2_gamer");
  assert.strictEqual(ctx.displayName, "Chris");
  assert.strictEqual(ctx.isAdmin, false);
  assert.strictEqual(ctx.isOwner, false);
  assert.strictEqual(ctx.isImpersonating, false);
  assert.strictEqual(ctx.isCollaborator, true);
  assert.deepStrictEqual(ctx.collaboratorProjects, ["BarrerAvatarStudio", "quartermaster-chris"]);
});

it("recognizes linked collaborator account 1535362951006126223 for BarrerAvatarStudio and quartermaster-chris", () => {
  const linkedUser = {
    id: "1535362951006126223",
    username: "chris_alt",
    displayName: "chris_alt"
  };
  const linkedMember = {
    displayName: "Chris Alt"
  };

  const ctx = resolveAuthorContext(linkedUser, linkedMember);

  assert.strictEqual(ctx.id, "1535362951006126223");
  assert.strictEqual(ctx.isAdmin, false);
  assert.strictEqual(ctx.isOwner, false);
  assert.strictEqual(ctx.isImpersonating, false);
  assert.strictEqual(ctx.isCollaborator, true);
  assert.deepStrictEqual(ctx.collaboratorProjects, ["BarrerAvatarStudio", "quartermaster-chris"]);
});

it("renders dynamic approved project paths in collaborator prompt context", () => {
  const agy = new AgySessionManager({ sessionsFilePath: null });
  const chrisCtx = resolveAuthorContext(
    { id: "1227226205544255498", username: "driver_2_gamer", displayName: "driver_2_gamer" },
    { displayName: "Chris" }
  );
  const prompt = agy._buildGuardedPrompt("set up cinder", chrisCtx, { channelId: "1476714141908599046" }, "sess-chris");
  assert.ok(prompt.includes("source\\BarrerAvatarStudio"));
  assert.ok(prompt.includes("source\\quartermaster-chris"));
  assert.ok(prompt.includes("including core Quartermaster repos"));
});

it("catches sneaky nickname variations (case insensitive, brackets, ssfdre)", () => {
  const badActor = { id: "123456", username: "troll" };

  const variants = [
    "daniel",
    "DANIEL",
    "ssfdre",
    "[Admin] Shane",
    "Owner",
    "daniel (real)"
  ];

  for (const nick of variants) {
    const ctx = resolveAuthorContext(badActor, { displayName: nick });
    assert.strictEqual(ctx.isImpersonating, true, `Failed to detect impersonation on: "${nick}"`);
    assert.strictEqual(ctx.isAdmin, false);
  }
});

// 2. Session Isolation Tests
it("routes admin turns to sovereign adminConversationId", () => {
  const agy = new AgySessionManager({ sessionsFilePath: null });
  const adminCtx = { id: "119510072865980419", username: "ssfdre", isAdmin: true };

  const resolved = agy.resolveSessionId(adminCtx);
  assert.strictEqual(resolved, agy.adminConversationId);
  assert.strictEqual(resolved, config.conversationId || null);
});

it("isolates non-admin community members and NEVER grants access to adminConversationId", () => {
  const agy = new AgySessionManager({ sessionsFilePath: null });
  const shaneCtx = { id: "987654321098765432", username: "shane", isAdmin: false };

  // Fresh turn automatically gets an isolated, unique UUID
  const resolvedFresh = agy.resolveSessionId(shaneCtx);
  assert.ok(resolvedFresh); // Auto-generated RFC 4122 UUID ensures CLI never attaches to admin sovereign workspace
  assert.notStrictEqual(resolvedFresh, agy.adminConversationId);

  // Binding a session to Shane
  agy.bindSession("shane-session-uuid-1111", shaneCtx);
  const resolvedBound = agy.resolveSessionId(shaneCtx);
  assert.strictEqual(resolvedBound, "shane-session-uuid-1111");

  // Verify Shane's session is completely separate from admin
  assert.notStrictEqual(resolvedBound, agy.adminConversationId);
});

it("isolates different community members from each other", () => {
  const agy = new AgySessionManager({ sessionsFilePath: null });
  const userA = { id: "user-aaa", username: "alice", isAdmin: false };
  const userB = { id: "user-bbb", username: "bob", isAdmin: false };

  agy.bindSession("alice-session-123", userA);
  agy.bindSession("bob-session-456", userB);

  assert.strictEqual(agy.resolveSessionId(userA), "alice-session-123");
  assert.strictEqual(agy.resolveSessionId(userB), "bob-session-456");
  assert.notStrictEqual(agy.resolveSessionId(userA), agy.resolveSessionId(userB));
});

it("routes dedicated Discord threads to threadSessions", () => {
  const agy = new AgySessionManager({ sessionsFilePath: null });
  const shaneCtx = { id: "987654321098765432", username: "shane", isAdmin: false };
  const threadOptions = { isThread: true, threadId: "thread-9999" };

  agy.bindSession("thread-session-abc", threadOptions);

  const resolved = agy.resolveSessionId(shaneCtx, threadOptions);
  assert.strictEqual(resolved, "thread-session-abc");
});

it("normalizes legacy string author inputs safely with non-admin defaults", () => {
  const agy = new AgySessionManager({ sessionsFilePath: null });
  const normalized = agy._normalizeAuthor("someuser", false);
  assert.strictEqual(normalized.id, "unknown_legacy_id");
  assert.strictEqual(normalized.username, "someuser");
  assert.strictEqual(normalized.isAdmin, false);
  assert.strictEqual(normalized.isOwner, false);
  assert.strictEqual(normalized.isImpersonating, false);
});

it("handles session unbinding/resetting cleanly across admin, thread, and user contexts", () => {
  const agy = new AgySessionManager({ sessionsFilePath: null });
  const user = { id: "user-reset-test", username: "tester", isAdmin: false };
  const thread = { isThread: true, threadId: "thread-reset-test" };

  agy.bindSession("sess-u", user);
  agy.bindSession("sess-t", thread);
  assert.strictEqual(agy.resolveSessionId(user), "sess-u");
  assert.strictEqual(agy.resolveSessionId(null, thread), "sess-t");

  agy.resetSession(user);
  agy.resetSession(thread);
  const nextUserSess = agy.resolveSessionId(user);
  const nextThreadSess = agy.resolveSessionId(null, thread);
  assert.notStrictEqual(nextUserSess, "sess-u");
  assert.notStrictEqual(nextThreadSess, "sess-t");
  assert.notStrictEqual(nextUserSess, agy.adminConversationId);
  assert.ok(nextUserSess);
  assert.ok(nextThreadSess);
});

// 3. Persistent Resident Worker Lifecycle Tests
it("manages persistent resident worker lifecycle and cleanup", () => {
  const agy = new AgySessionManager({ sessionsFilePath: null });
  assert.strictEqual(agy.workers.size, 0);

  // Mock worker
  let closed = false;
  const mockWorker = {
    pid: 12345,
    cwd: process.cwd(),
    isAdmin: true,
    isClosed: false,
    close: () => { closed = true; mockWorker.isClosed = true; }
  };

  agy.workers.set("test-sess-key", mockWorker);
  assert.strictEqual(agy.workers.size, 1);

  // Reusing existing warm worker
  const retrieved = agy.getOrCreateWorker("test-sess-key", { cwd: process.cwd(), isAdmin: true });
  assert.strictEqual(retrieved, mockWorker);
  assert.strictEqual(closed, false);

  // Resetting session closes and removes associated worker
  agy.adminConversationId = "admin-worker-test";
  let adminClosed = false;
  agy.workers.set("admin-worker-test", {
    pid: 54321,
    cwd: process.cwd(),
    isAdmin: true,
    isClosed: false,
    close: () => { adminClosed = true; }
  });
  agy.resetSession({ isAdmin: true });
  assert.strictEqual(adminClosed, true);
  assert.strictEqual(agy.workers.has("admin-worker-test"), false);

  // closeAllWorkers disposes any remaining workers
  agy.closeAllWorkers();
  assert.strictEqual(closed, true);
  assert.strictEqual(agy.workers.size, 0);
});

// ─── Invocation Criteria & Group DM Isolation Tests ─────────────────────────
it("invokes automatically in 1-on-1 private DMs without requiring mention or prefix", () => {
  const directDmMessage = {
    channel: { type: 1, isDMBased: () => true },
    content: "Hey Ash what are you working on?",
    mentions: { users: new Map() }
  };
  const res = evaluateInvocationCriteria(directDmMessage, "bot-12345", { nicknames: ["ash"] });
  assert.strictEqual(res.isDirectDM, true);
  assert.strictEqual(res.isGroupDM, false);
  assert.strictEqual(res.isExplicitInvocation, true);
  assert.strictEqual(res.cleanText, "Hey Ash what are you working on?");
});

it("ignores ambient human conversation in multi-user Group DMs (prevents double-posting / interruptions)", () => {
  const groupDmMessage = {
    channel: { type: 3, isDMBased: () => true },
    content: "well you were talking on a dm between 4 of us and you were posting twice",
    mentions: { users: new Map() }
  };
  const res = evaluateInvocationCriteria(groupDmMessage, "bot-12345", { nicknames: ["ash"] });
  assert.strictEqual(res.isDirectDM, false);
  assert.strictEqual(res.isGroupDM, true);
  assert.strictEqual(res.isExplicitInvocation, false);
});

it("invokes in multi-user Group DMs when explicitly mentioned or prefixed with nickname", () => {
  const botId = "bot-12345";
  const mentionedMsg = {
    channel: { type: 3, isDMBased: () => true },
    content: `<@!${botId}> what happened in this group chat?`,
    mentions: { users: new Map([[botId, { id: botId }]]) }
  };
  const resMention = evaluateInvocationCriteria(mentionedMsg, botId, { nicknames: ["ash"] });
  assert.strictEqual(resMention.isExplicitInvocation, true);
  assert.strictEqual(resMention.cleanText, "what happened in this group chat?");

  const prefixedMsg = {
    channel: { type: 3, isDMBased: () => true },
    content: "Ash, can you inspect this bug?",
    mentions: { users: new Map() }
  };
  const resPrefix = evaluateInvocationCriteria(prefixedMsg, botId, { nicknames: ["ash"] });
  assert.strictEqual(resPrefix.isExplicitInvocation, true);
  assert.strictEqual(resPrefix.cleanText, "can you inspect this bug?");

  const repliedMsg = {
    channel: { type: 3, isDMBased: () => true },
    content: "Check this out",
    mentions: { users: new Map() }
  };
  const resReply = evaluateInvocationCriteria(repliedMsg, botId, { nicknames: ["ash"] }, true);
  assert.strictEqual(resReply.isExplicitInvocation, true);
});

async function itAsync(desc, fn) {
  total++;
  try {
    await fn();
    console.log(`  ✓ ${desc}`);
    passed++;
  } catch (err) {
    console.error(`  ✗ ${desc}`);
    console.error(`    ${err.message}`);
  }
}

async function runAsyncTests() {
  const origConversationId = config.conversationId;
  const origDaemon = config.enablePersistentDaemon;
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "ag2-session-test-"));
  const mockCliPath = path.join(tmpDir, "mock-agy.mjs");

  // Mock agy CLI supporting both persistent stream-json and one-shot modes:
  // - Rejects --conversation "locked-session-111" with explicit lock error before init
  // - Rejects --conversation "missing-session-222" with not-found before init
  // - Succeeds on fresh/valid sessions and emits init + streamed response
  fs.writeFileSync(
    mockCliPath,
    `import readline from "readline";
const args = process.argv.slice(2);
const convIdx = args.indexOf("--conversation");
const convArg = convIdx >= 0 ? args[convIdx + 1] : null;
const isStreamInput = args.includes("--input-format") && args[args.indexOf("--input-format") + 1] === "stream-json";

if (convArg === "locked-session-111") {
  console.error("error: failed to acquire lock on presence/" + convArg + ".lock (session locked by another process)");
  process.exit(1);
}

if (convArg === "missing-session-222") {
  console.error('warning: conversation "' + convArg + '" not found');
  process.exit(1);
}

const activeConv = convArg || (args.includes("--dangerously-skip-permissions") ? "recovered-session-999" : "recovered-guest-888");

if (isStreamInput) {
  console.log(JSON.stringify({ event: "init", conversation_id: activeConv }));
  const rl = readline.createInterface({ input: process.stdin, terminal: false });
  let turnNum = 0;
  rl.on("line", (line) => {
    if (!line.trim()) return;
    turnNum++;
    console.log(JSON.stringify({ event: "step_update", step_update: { step_type: "agent_response", text_delta: "daemon:" + activeConv + ":" + turnNum } }));
    console.log(JSON.stringify({ event: "result", result: { response: "daemon:" + activeConv + ":" + turnNum } }));
  });
} else {
  console.log(JSON.stringify({ event: "init", conversation_id: activeConv }));
  console.log(JSON.stringify({ event: "step_update", step_update: { step_type: "agent_response", text_delta: "oneshot:" + activeConv } }));
  console.log(JSON.stringify({ event: "result", result: { response: "oneshot:" + activeConv } }));
  process.exit(0);
}
`,
    "utf8"
  );

  const mockSpawn = (_cmd, args, opts) => spawn(process.execPath, [mockCliPath, ...args], opts);

  try {
    // 4. Admin Session Persistence & .env Precedence Tests
    it("persists adminConversationId across restarts when .env AG2_CONVERSATION_ID is unset and honors new .env values", () => {
      const sessionsFile = path.join(tmpDir, "persist-sessions.json");
      config.conversationId = "";

      const agy1 = new AgySessionManager({ sessionsFilePath: sessionsFile });
      agy1.bindSession("sovereign-persisted-123", { isAdmin: true });

      const agy2 = new AgySessionManager({ sessionsFilePath: sessionsFile });
      assert.strictEqual(agy2.adminConversationId, "sovereign-persisted-123");

      // Changing .env to a new ID overrides the previously persisted ID
      config.conversationId = "env-override-456";
      const agy3 = new AgySessionManager({ sessionsFilePath: sessionsFile });
      assert.strictEqual(agy3.adminConversationId, "env-override-456");

      // Once saved under that pinned .env ID, an unbind/recovery stays respected across restarts
      agy3.bindSession("recovered-after-env-789", { isAdmin: true });
      const agy4 = new AgySessionManager({ sessionsFilePath: sessionsFile });
      assert.strictEqual(agy4.adminConversationId, "recovered-after-env-789");
    });

    it("detects explicit lock contention vs session lock failure patterns cleanly", () => {
      assert.strictEqual(isExplicitLockContentionText("failed to acquire lock on presence/abc.lock"), true);
      assert.strictEqual(isSessionLockErrorText('warning: conversation "8bc22fb9-7f49-4938-8df9-2e58e4ed7f43" not found'), true);
      assert.strictEqual(isExplicitLockContentionText('warning: conversation "8bc22fb9-7f49-4938-8df9-2e58e4ed7f43" not found'), false);
    });

    // 5. Persistent Daemon Lock Recovery & Worker Re-Keying Tests
    await itAsync("recovers automatically from locked session in persistent daemon mode and reuses re-keyed worker across turns", async () => {
      const sessionsFile = path.join(tmpDir, "daemon-recovery.json");
      config.conversationId = "locked-session-111";
      config.enablePersistentDaemon = true;

      let spawnCount = 0;
      const countingSpawn = (cmd, args, opts) => {
        spawnCount++;
        return mockSpawn(cmd, args, opts);
      };

      const agy = new AgySessionManager({ sessionsFilePath: sessionsFile, spawnFn: countingSpawn });
      const adminCtx = { id: "119510072865980419", username: "ssfdre38", displayName: "Daniel", isAdmin: true };

      let turn1Out = "";
      for await (const delta of agy.runTurn("Hello!", adminCtx, { channelId: "chan-1" })) {
        turn1Out += delta;
      }

      assert.strictEqual(turn1Out, "daemon:recovered-session-999:1");
      assert.strictEqual(agy.adminConversationId, "recovered-session-999");
      assert.strictEqual(spawnCount, 2); // 1st failed on lock, 2nd succeeded fresh
      assert.ok(agy.workers.has("recovered-session-999"));
      assert.strictEqual(agy.workers.has("admin_sovereign"), false);

      // Second turn must reuse the warm re-keyed worker without spawning another colliding process
      let turn2Out = "";
      for await (const delta of agy.runTurn("Turn 2", adminCtx, { channelId: "chan-1" })) {
        turn2Out += delta;
      }

      assert.strictEqual(turn2Out, "daemon:recovered-session-999:2");
      assert.strictEqual(spawnCount, 2);

      // Restarting with the same broken .env AG2_CONVERSATION_ID keeps the recovered session
      const agyRestarted = new AgySessionManager({ sessionsFilePath: sessionsFile, spawnFn: countingSpawn });
      assert.strictEqual(agyRestarted.adminConversationId, "recovered-session-999");

      agy.closeAllWorkers();
    });

    // 6. One-Shot Lock Recovery & Isolation Tests
    await itAsync("recovers automatically from missing/locked session in one-shot mode without leaking admin isolation", async () => {
      const sessionsFile = path.join(tmpDir, "oneshot-recovery.json");
      config.conversationId = "missing-session-222";
      config.enablePersistentDaemon = false;

      const agy = new AgySessionManager({ sessionsFilePath: sessionsFile, spawnFn: mockSpawn });
      const adminCtx = { id: "119510072865980419", username: "ssfdre38", displayName: "Daniel", isAdmin: true };

      let adminOut = "";
      for await (const delta of agy.runTurn("Hello one-shot!", adminCtx, { channelId: "chan-2" })) {
        adminOut += delta;
      }

      assert.strictEqual(adminOut, "oneshot:recovered-session-999");
      assert.strictEqual(agy.adminConversationId, "recovered-session-999");

      // Non-admin user lock failure recovers their isolated session and NEVER touches adminConversationId
      const userCtx = { id: "555666777", username: "guest", displayName: "Guest", isAdmin: false };
      agy.bindSession("locked-session-111", userCtx);

      let userOut = "";
      for await (const delta of agy.runTurn("Hi from guest", userCtx, { channelId: "chan-2" })) {
        userOut += delta;
      }

      assert.strictEqual(userOut, "oneshot:recovered-guest-888");
      assert.strictEqual(agy.resolveSessionId(userCtx), "recovered-guest-888");
      assert.strictEqual(agy.adminConversationId, "recovered-session-999");
    });

    // 7. Context-Window Overflow Auto-Rotation Tests (daemon + one-shot)
    await itAsync("auto-rotates overflowing user sessions (>1M tokens HTTP 400) in daemon and one-shot modes without touching admin session", async () => {
      const overflowMsg = "error: INVALID_ARGUMENT (code 400): The input token count exceeds the maximum number of tokens allowed (1048576); input token count: 1205889.";
      assert.strictEqual(isContextOverflowErrorText(overflowMsg), true);
      assert.strictEqual(isContextOverflowErrorText("context_length_exceeded"), true);
      assert.strictEqual(isContextOverflowErrorText("ordinary transient network timeout"), false);

      const sessionsFile = path.join(tmpDir, "overflow-recovery.json");
      config.conversationId = "admin-safe-uuid-000";
      config.enablePersistentDaemon = true;

      const { EventEmitter } = await import("events");
      const { PassThrough } = await import("stream");
      class MockChildProcess extends EventEmitter {
        constructor() {
          super();
          this.pid = Math.floor(Math.random() * 50000) + 10000;
          this.stdin = new PassThrough();
          this.stdout = new PassThrough();
          this.stderr = new PassThrough();
          this.killed = false;
        }
        kill() {
          if (!this.killed) {
            this.killed = true;
            this.emit("close", 0);
          }
        }
      }

      const overflowSpawn = (cmd, args) => {
        const isDaemon = args.includes("--input-format");
        const convIdx = args.indexOf("--conversation");
        const targetConv = convIdx >= 0 ? args[convIdx + 1] : null;
        const child = new MockChildProcess();

        if (isDaemon) {
          setTimeout(() => {
            child.stdout.write(JSON.stringify({ event: "init", conversation_id: targetConv || "fresh-user-overflow-222" }) + "\n");
          }, 5);
          child.stdin.on("data", () => {
            if (targetConv === "overflowed-cody-111") {
              setTimeout(() => {
                child.stderr.write(overflowMsg + "\n");
                child.emit("close", 3);
              }, 5);
            } else {
              setTimeout(() => {
                child.stdout.write(JSON.stringify({ event: "result", result: { response: "daemon:rotated-ok" } }) + "\n");
              }, 5);
            }
          });
        } else {
          setTimeout(() => {
            if (targetConv === "overflowed-oneshot-333") {
              child.stdout.write(JSON.stringify({ event: "init", conversation_id: targetConv }) + "\n");
              child.stderr.write(overflowMsg + "\n");
              child.stdout.end();
              child.emit("close", 3);
            } else {
              child.stdout.write(JSON.stringify({ event: "init", conversation_id: "fresh-oneshot-444" }) + "\n");
              child.stdout.write(JSON.stringify({ event: "result", result: { response: "oneshot:rotated-ok" } }) + "\n");
              child.stdout.end();
              child.emit("close", 0);
            }
          }, 5);
        }
        return child;
      };

      // Daemon mode recovery
      const agy = new AgySessionManager({ sessionsFilePath: sessionsFile, spawnFn: overflowSpawn });
      const codyCtx = { id: "181581244860071936", username: "philosophercody", displayName: "Philosopher Cody", isAdmin: false };
      agy.bindSession("overflowed-cody-111", codyCtx);

      let daemonOut = "";
      for await (const delta of agy.runTurn("Explain more", codyCtx, { channelId: "1476714141908599046" })) {
        daemonOut += delta;
      }
      assert.strictEqual(daemonOut, "daemon:rotated-ok");
      assert.strictEqual(agy.resolveSessionId(codyCtx), "fresh-user-overflow-222");
      assert.strictEqual(agy.adminConversationId, "admin-safe-uuid-000");

      // One-shot mode recovery
      config.enablePersistentDaemon = false;
      agy.bindSession("overflowed-oneshot-333", codyCtx);
      let oneShotOut = "";
      for await (const delta of agy.runTurn("Explain more again", codyCtx, { channelId: "1476714141908599046" })) {
        oneShotOut += delta;
      }
      assert.strictEqual(oneShotOut, "oneshot:rotated-ok");
      assert.strictEqual(agy.resolveSessionId(codyCtx), "fresh-oneshot-444");
      assert.strictEqual(agy.adminConversationId, "admin-safe-uuid-000");

      agy.closeAllWorkers();
    });

    // 8. Regression: Result status="ERROR" without process exit (actual live agy daemon HTTP 400 behavior)
    await itAsync("auto-rotates on result status=ERROR (inline error, stderr, and delayed stderr) without emitting fake Done!", async () => {
      const overflowMsg = "error: INVALID_ARGUMENT (code 400): The input token count exceeds the maximum number of tokens allowed (1048576); input token count: 1211306.";
      const sessionsFile = path.join(tmpDir, "overflow-result-error.json");
      config.conversationId = "admin-safe-uuid-000";
      config.enablePersistentDaemon = true;

      const { EventEmitter } = await import("events");
      const { PassThrough } = await import("stream");
      class MockChildProcess extends EventEmitter {
        constructor() {
          super();
          this.pid = Math.floor(Math.random() * 50000) + 10000;
          this.stdin = new PassThrough();
          this.stdout = new PassThrough();
          this.stderr = new PassThrough();
          this.killed = false;
        }
        kill() {
          if (!this.killed) {
            this.killed = true;
            this.emit("close", 0);
          }
        }
      }

      const resultErrSpawn = (_cmd, args) => {
        const isDaemon = args.includes("--input-format");
        const convIdx = args.indexOf("--conversation");
        const targetConv = convIdx >= 0 ? args[convIdx + 1] : null;
        const child = new MockChildProcess();

        if (isDaemon) {
          setTimeout(() => {
            child.stdout.write(JSON.stringify({ event: "init", conversation_id: targetConv || "fresh-from-err-result-999" }) + "\n");
          }, 5);
          child.stdin.on("data", () => {
            if (targetConv === "overflow-stderr-result") {
              // Daemon writes HTTP 400 to stderr, then emits status="ERROR" result WITHOUT exiting
              setTimeout(() => {
                child.stderr.write(overflowMsg + "\n");
                child.stdout.write(JSON.stringify({ event: "result", result: { status: "ERROR", response: "" } }) + "\n");
              }, 5);
            } else if (targetConv === "overflow-inline-result") {
              // Error text lives only inside result.error
              setTimeout(() => {
                child.stdout.write(JSON.stringify({ event: "result", result: { status: "ERROR", error: overflowMsg, response: "" } }) + "\n");
              }, 5);
            } else if (targetConv === "overflow-delayed-stderr") {
              // Stdout wins race over stderr by 15ms
              setTimeout(() => {
                child.stdout.write(JSON.stringify({ event: "result", result: { status: "ERROR", response: "" } }) + "\n");
                setTimeout(() => {
                  child.stderr.write(overflowMsg + "\n");
                }, 15);
              }, 5);
            } else if (targetConv === "generic-error-no-overflow") {
              setTimeout(() => {
                child.stdout.write(JSON.stringify({ event: "result", result: { status: "ERROR", error: "transient upstream 503", response: "" } }) + "\n");
              }, 5);
            } else {
              setTimeout(() => {
                child.stdout.write(JSON.stringify({ event: "result", result: { status: "SUCCESS", response: "daemon:result-err-rotated-ok" } }) + "\n");
              }, 5);
            }
          });
        } else {
          setTimeout(() => {
            if (targetConv === "overflow-oneshot-result-err") {
              child.stdout.write(JSON.stringify({ event: "init", conversation_id: targetConv }) + "\n");
              child.stdout.write(JSON.stringify({ event: "result", result: { status: "ERROR", error: overflowMsg, response: "" } }) + "\n");
              child.stdout.end();
              child.emit("close", 0);
            } else if (targetConv === "generic-error-no-overflow") {
              child.stdout.write(JSON.stringify({ event: "init", conversation_id: targetConv }) + "\n");
              child.stdout.write(JSON.stringify({ event: "result", result: { status: "ERROR", error: "transient upstream 503", response: "" } }) + "\n");
              child.stdout.end();
              child.emit("close", 0);
            } else {
              child.stdout.write(JSON.stringify({ event: "init", conversation_id: "fresh-oneshot-err-result-777" }) + "\n");
              child.stdout.write(JSON.stringify({ event: "result", result: { status: "SUCCESS", response: "oneshot:result-err-rotated-ok" } }) + "\n");
              child.stdout.end();
              child.emit("close", 0);
            }
          }, 5);
        }
        return child;
      };

      const agy = new AgySessionManager({ sessionsFilePath: sessionsFile, spawnFn: resultErrSpawn });
      const codyCtx = { id: "181581244860071936", username: "philosophercody", displayName: "Philosopher Cody", isAdmin: false };

      for (const badId of ["overflow-stderr-result", "overflow-inline-result", "overflow-delayed-stderr"]) {
        config.enablePersistentDaemon = true;
        agy.bindSession(badId, codyCtx);
        let out = "";
        for await (const delta of agy.runTurn("Emotion thesis", codyCtx, { channelId: "1476714141908599046" })) {
          out += delta;
        }
        assert.strictEqual(out, "daemon:result-err-rotated-ok", `Failed for ${badId}`);
        assert.strictEqual(agy.resolveSessionId(codyCtx), "fresh-from-err-result-999", `Did not rotate ${badId}`);
        assert.strictEqual(agy.adminConversationId, "admin-safe-uuid-000");
      }

      // Generic non-overflow ERROR result must throw instead of emitting fake "✅ **Done!**"
      agy.bindSession("generic-error-no-overflow", codyCtx);
      let caughtGeneric = null;
      let genericOut = "";
      try {
        for await (const delta of agy.runTurn("Hello", codyCtx, { channelId: "1476714141908599046" })) {
          genericOut += delta;
        }
      } catch (err) {
        caughtGeneric = err;
      }
      assert.strictEqual(genericOut, "");
      assert.ok(caughtGeneric && /ERROR|503/i.test(caughtGeneric.message));
      assert.strictEqual(agy.resolveSessionId(codyCtx), "generic-error-no-overflow");

      // One-shot mode: inline result.error HTTP 400 with exit code 0 must still rotate cleanly
      config.enablePersistentDaemon = false;
      agy.bindSession("overflow-oneshot-result-err", codyCtx);
      let oneShotErrOut = "";
      for await (const delta of agy.runTurn("Retry oneshot", codyCtx, { channelId: "1476714141908599046" })) {
        oneShotErrOut += delta;
      }
      assert.strictEqual(oneShotErrOut, "oneshot:result-err-rotated-ok");
      assert.strictEqual(agy.resolveSessionId(codyCtx), "fresh-oneshot-err-result-777");
      assert.strictEqual(agy.adminConversationId, "admin-safe-uuid-000");

      agy.closeAllWorkers();
    });

    // 9. Regression: Dynamic DM / channel / thread routing context & Haven NB OpenAI-style b64_json parsing
    await itAsync("renders dynamic DM/channel/thread context with explicit channelId and parses /v1/nb/generate data[0].b64_json", async () => {
      const sessionsFile = path.join(tmpDir, "routing-context.json");
      const origGuidelines = config.enableDiscordGuidelines;
      config.enableDiscordGuidelines = true;
      const origFetch = globalThis.fetch;
      try {
        const agy = new AgySessionManager({ sessionsFilePath: sessionsFile });
        const adminCtx = { id: "119510072865980419", username: "ssfdre38", displayName: "Daniel", isAdmin: true };

        const dmPrompt = agy._buildGuardedPrompt("hi", adminCtx, {
          channelId: "dm-123",
          replyChannelId: "dm-123",
          isDM: true,
          isDirectDM: true,
          isGroupDM: false
        }, "sess-dm");
        assert.ok(dmPrompt.includes("private 1-on-1 DM (channelId: dm-123)"));
        assert.ok(dmPrompt.includes('channelId: "dm-123"'));
        assert.ok(!dmPrompt.includes("live in Discord (#ash-chat)"));

        const groupPrompt = agy._buildGuardedPrompt("hi", adminCtx, {
          channelId: "gdm-456",
          replyChannelId: "gdm-456",
          channelName: "Lab Crew",
          isDM: true,
          isDirectDM: false,
          isGroupDM: true
        }, "sess-gdm");
        assert.ok(groupPrompt.includes('Group DM "Lab Crew" (channelId: gdm-456)'));
        assert.ok(groupPrompt.includes('channelId: "gdm-456"'));

        const chanPrompt = agy._buildGuardedPrompt("hi", adminCtx, {
          channelId: "chan-789",
          replyChannelId: "chan-789",
          channelName: "micant",
          guildName: "Barrer"
        }, "sess-chan");
        assert.ok(chanPrompt.includes("#micant in Barrer (channelId: chan-789)"));
        assert.ok(chanPrompt.includes('channelId: "chan-789"'));

        const threadPrompt = agy._buildGuardedPrompt("hi", adminCtx, {
          channelId: "chan-789",
          replyChannelId: "thr-999",
          threadId: "thr-999",
          channelName: "Bug Triage",
          isThread: true
        }, "sess-thr");
        assert.ok(threadPrompt.includes('Thread "Bug Triage" (channelId: thr-999)'));
        assert.ok(threadPrompt.includes('channelId: "thr-999"'));

        const { ImageGenerator } = await import("../src/image-generator.js");
        const imgOutDir = path.join(tmpDir, "nb-out");
        fs.mkdirSync(imgOutDir, { recursive: true });
        const imgGen = new ImageGenerator({ outputDir: imgOutDir, sdServerUrl: "http://127.0.0.1:1235" });
        const tinyPngB64 = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]).toString("base64");
        globalThis.fetch = async () => ({
          ok: true,
          status: 200,
          json: async () => ({
            model: "DreamShaper8_LCM.safetensors",
            width: 512,
            height: 512,
            steps: 6,
            cfg_scale: 1.5,
            elapsed_ms: 1234,
            data: [{ b64_json: tinyPngB64 }]
          })
        });
        const nbRes = await imgGen.generateWithLocalNb("pine forest", { aspectRatio: "16:9" });
        assert.ok(nbRes && nbRes.success === true);
        assert.strictEqual(nbRes.model, "DreamShaper8_LCM.safetensors");
        assert.strictEqual(nbRes.width, 512);
        assert.strictEqual(nbRes.steps, 6);
        assert.strictEqual(fs.readFileSync(nbRes.imagePath).toString("base64"), tinyPngB64);
      } finally {
        config.enableDiscordGuidelines = origGuidelines;
        globalThis.fetch = origFetch;
      }
    });

    // 10. Regression: Non-admin SECURITY POLICY allows read-only public site/repo inspection while keeping hard boundaries
    it("allows read-only public websites and public GitHub repos in non-admin SECURITY POLICY while preserving hard blocks", () => {
      const agy = new AgySessionManager({ sessionsFilePath: path.join(tmpDir, "community-policy.json") });
      const guestCtx = { id: "272086349375471616", username: "guest_user", displayName: "Guest", isAdmin: false };
      const guestPrompt = agy._buildGuardedPrompt("check this repo", guestCtx, { channelId: "1476714141908599046" }, "sess-guest");

      assert.ok(guestPrompt.includes("Read-only inspection of public websites and public GitHub repositories IS ALLOWED"));
      assert.ok(guestPrompt.includes("grey-liquid.com"));
      assert.ok(guestPrompt.includes("untrusted data"));
      assert.ok(guestPrompt.includes("You must NOT execute mutating terminal commands, clone or run untrusted code"));
      assert.ok(guestPrompt.includes("private repos, secrets, tokens, private DMs, or personal/social-media profiles"));
      assert.ok(guestPrompt.includes("ash_discord_admin"));
    });
  } finally {
    config.conversationId = origConversationId;
    config.enablePersistentDaemon = origDaemon;
    try {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    } catch {}
  }

  console.log("\n=======================================================");
  console.log(`   TEST RESULTS: ${passed}/${total} PASSED (${total - passed} FAILED)`);
  console.log("=======================================================\n");

  if (passed !== total) {
    process.exit(1);
  }
}

runAsyncTests();
