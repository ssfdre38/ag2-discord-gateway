import assert from "node:assert/strict";
import fs from "fs";
import http from "http";
import os from "os";
import path from "path";
import {
  ReflexBridge,
  formatWakeMessage,
  isLoopbackAddress,
  isLoopbackUrl,
  verifyReflexSecret
} from "../src/reflex-bridge.js";
import { EventEmitter } from "node:events";
import { createHttpActuationServer } from "../src/http-server.js";
import {
  ReflexWakeRunner,
  buildBoundedWakePrompt,
  extractStreamJsonResponse
} from "../src/reflex-wake-runner.js";
import { handleReflexCommand } from "../src/reflex-commands.js";

let passed = 0;
async function test(name, fn) {
  await fn();
  console.log(`  ✔ ${name}`);
  passed++;
}

function makeFakeReq({ remoteAddress = "127.0.0.1", headers = {} } = {}) {
  return { socket: { remoteAddress }, headers };
}

console.log("🧪 Running ash-reflex bridge tests...");

await test("isLoopbackAddress and isLoopbackUrl allow loopback and block remote hosts", () => {
  assert.equal(isLoopbackAddress("127.0.0.1"), true);
  assert.equal(isLoopbackAddress("::1"), true);
  assert.equal(isLoopbackAddress("::ffff:127.0.0.1"), true);
  assert.equal(isLoopbackAddress("203.0.113.10"), false);

  assert.equal(isLoopbackUrl("http://127.0.0.1:18910"), true);
  assert.equal(isLoopbackUrl("http://localhost:18910"), true);
  assert.equal(isLoopbackUrl("http://[::1]:18910"), true);
  assert.equal(isLoopbackUrl("https://example.com:18910"), false);
  assert.equal(isLoopbackUrl("http://169.254.169.254/latest"), false);
});

await test("verifyReflexSecret enforces constant-time secret when set and loopback when unset", () => {
  assert.equal(verifyReflexSecret(makeFakeReq({ remoteAddress: "127.0.0.1" }), ""), true);
  assert.equal(verifyReflexSecret(makeFakeReq({ remoteAddress: "203.0.113.10" }), ""), false);

  assert.equal(verifyReflexSecret(makeFakeReq({ remoteAddress: "127.0.0.1" }), "s3cr3t"), false);
  assert.equal(verifyReflexSecret(makeFakeReq({ headers: { "x-reflex-secret": "wrong" } }), "s3cr3t"), false);
  assert.equal(
    verifyReflexSecret(makeFakeReq({ remoteAddress: "203.0.113.10", headers: { "x-reflex-secret": "s3cr3t" } }), "s3cr3t"),
    true
  );
  assert.equal(
    verifyReflexSecret(makeFakeReq({ remoteAddress: "203.0.113.10", headers: { authorization: "Bearer s3cr3t" } }), "s3cr3t"),
    true
  );
});

await test("formatWakeMessage formats crisp alert lines without headers or dividers", () => {
  const msg = formatWakeMessage({
    predicate_name: "MicaNT build watcher",
    disarmed: true,
    trigger_event: {
      source: "fs",
      topic: "fs.created",
      summary: "File created: build.done",
      severity: "warn"
    }
  });
  assert.ok(msg.includes("⚠️"));
  assert.ok(msg.includes("MicaNT build watcher"));
  assert.ok(msg.includes("one-shot disarmed"));
  assert.ok(msg.includes("fs:fs.created"));
  assert.equal(msg.includes("###"), false);
  assert.equal(msg.includes("---"), false);
});

await test("ensureRunning skips non-loopback hosts without spawning", async () => {
  let spawned = false;
  const bridge = new ReflexBridge(
    {
      enableReflex: true,
      autoStartReflex: true,
      reflexUrl: "https://example.com:18910",
      reflexBinPath: process.execPath
    },
    {
      fetch: async () => { throw new Error("ECONNREFUSED"); },
      spawn: () => { spawned = true; return { unref() {} }; }
    }
  );
  const res = await bridge.ensureRunning();
  assert.equal(res.ok, false);
  assert.equal(res.reason, "non_loopback_host");
  assert.equal(spawned, false);
});

await test("ensureRunning spawns helper script on ECONNREFUSED and resolves once healthy", async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "ag2-reflex-autostart-"));
  const fakeScript = path.join(tmpDir, "fake-reflex.mjs");
  const envLog = path.join(tmpDir, "env.json");
  fs.writeFileSync(
    fakeScript,
    `import fs from "fs";
import http from "http";
const url = new URL(process.env.REFLEX_LISTEN_URL);
fs.writeFileSync(${JSON.stringify(envLog)}, JSON.stringify({
  dispatch: process.env.REFLEX_DISPATCH_URL,
  secret: process.env.REFLEX_SECRET
}));
const srv = http.createServer((req, res) => {
  if (req.url === "/health") {
    res.writeHead(200, { "Content-Type": "application/json" });
    res.end(JSON.stringify({ ok: true, service: "fake-reflex" }));
    setTimeout(() => srv.close(() => process.exit(0)), 150);
    return;
  }
  res.writeHead(404); res.end();
});
srv.listen(Number(url.port), url.hostname);
`,
    "utf8"
  );

  // Pick a free ephemeral port
  const port = await new Promise((resolve) => {
    const probe = http.createServer();
    probe.listen(0, "127.0.0.1", () => {
      const addr = probe.address();
      probe.close(() => resolve(addr.port));
    });
  });

  try {
    const bridge = new ReflexBridge({
      enableReflex: true,
      autoStartReflex: true,
      reflexUrl: `http://127.0.0.1:${port}`,
      reflexBinPath: fakeScript,
      reflexSecret: "bridge-secret",
      httpHost: "127.0.0.1",
      httpPort: 18895,
      reflexStartTimeoutMs: 4000
    });
    const res = await bridge.ensureRunning();
    assert.equal(res.ok, true);
    assert.equal(res.spawned, true);
    assert.equal(res.health?.service, "fake-reflex");

    const captured = JSON.parse(fs.readFileSync(envLog, "utf8"));
    assert.equal(captured.dispatch, "http://127.0.0.1:18895/api/reflex/wake");
    assert.equal(captured.secret, "bridge-secret");
  } finally {
    await new Promise((r) => setTimeout(r, 250));
    try { fs.rmSync(tmpDir, { recursive: true, force: true }); } catch {}
  }
});

await test("POST /api/reflex/wake enforces secret and routes wake alerts to target channel", async () => {
  const sentMessages = [];
  const fakeClient = {
    isReady: () => true,
    user: { id: "999", tag: "Ash#0001" },
    guilds: { cache: new Map() },
    channels: {
      fetch: async (id) => ({
        id,
        isTextBased: () => true,
        send: async (opts) => {
          sentMessages.push({ channelId: id, content: opts.content });
          return { id: "msg_1", channelId: id };
        }
      })
    }
  };
  const fakeHmb = { getMemoryCount: () => 0 };
  const cfg = {
    allowedChannels: ["111111111111111111"],
    reflexWakeChannelId: "222222222222222222",
    reflexSecret: "wake-secret",
    reflexUrl: "http://127.0.0.1:18910",
    enableReflex: true
  };

  const server = createHttpActuationServer(fakeClient, fakeHmb, cfg);
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address();

  try {
    // Missing secret -> 401
    const unauth = await fetch(`http://127.0.0.1:${port}/api/reflex/wake`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ predicate_name: "nope" })
    });
    assert.equal(unauth.status, 401);

    // Valid secret + fallback to reflexWakeChannelId
    const ok1 = await fetch(`http://127.0.0.1:${port}/api/reflex/wake`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-Reflex-Secret": "wake-secret" },
      body: JSON.stringify({
        predicate_name: "Repo commit",
        disarmed: false,
        trigger_event: { source: "git", topic: "repo.push", summary: "main updated", severity: "info" }
      })
    });
    assert.equal(ok1.status, 200);
    assert.equal(sentMessages.length, 1);
    assert.equal(sentMessages[0].channelId, "222222222222222222");
    assert.ok(sentMessages[0].content.includes("Repo commit"));

    // Explicit numeric snowflake override
    const ok2 = await fetch(`http://127.0.0.1:${port}/api/reflex/wake`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-Reflex-Secret": "wake-secret" },
      body: JSON.stringify({
        predicate_name: "Direct DM wake",
        delivery_target: "333333333333333333",
        trigger_event: { source: "process", topic: "process.exited.42", summary: "Exited 0", severity: "info" }
      })
    });
    assert.equal(ok2.status, 200);
    assert.equal(sentMessages[1].channelId, "333333333333333333");
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});

await test("formatWakeMessage includes compact triage badge when present", () => {
  const msg = formatWakeMessage({
    predicate_name: "Crash watch",
    triage: { decision: "escalate", salience: 0.9, triage_mode: "local_llm" },
    trigger_event: { source: "process", topic: "process.exited.42", summary: "Exited -1", severity: "critical" }
  });
  assert.ok(msg.includes("🚨"));
  assert.ok(msg.includes("`escalate 0.90 local_llm`"));
});

await test("ReflexWakeRunner enforces non-escalate skip, human-busy yield, daily budget, and ledger writeback", async () => {
  const notes = [];
  const selfActions = [];
  const sent = [];
  const fakeBridge = {
    annotateLedger: async (id, note) => { notes.push({ id, note }); return { ok: true }; },
    recordSelfAction: async (fp) => { selfActions.push(fp); return { ok: true }; }
  };
  const fakeChannel = { send: async (opts) => { sent.push(opts.content); return { id: "m_1" }; } };
  const makeFakeSpawn = (replyText) => () => {
    const child = new EventEmitter();
    child.stdout = new EventEmitter();
    child.stderr = new EventEmitter();
    child.kill = () => {};
    process.nextTick(() => {
      child.stdout.emit("data", Buffer.from(JSON.stringify({ event: "result", result: { response: replyText } }) + "\n"));
      child.emit("close", 0);
    });
    return child;
  };

  let busy = true;
  let nowMs = 1_000_000;
  const runner = new ReflexWakeRunner(
    { reflexEnableAutoTurn: true, reflexMaxAutoTurnsPerDay: 1, agyPath: "agy", communityModel: "test-model" },
    { bridge: fakeBridge, isHumanBusyFn: () => busy, spawn: makeFakeSpawn("All services healthy."), now: () => nowMs }
  );

  const nonEsc = await runner.runEscalateWake({ triage: { decision: "ping" } }, fakeChannel);
  assert.equal(nonEsc.reason, "not_escalated");

  const deferred = await runner.runEscalateWake(
    { predicate_id: "w_1", triage: { decision: "escalate", ledger_entry_id: "wk_1" } },
    fakeChannel
  );
  assert.equal(deferred.reason, "human_busy");
  assert.ok(notes.some((n) => n.id === "wk_1" && n.note.includes("human")));

  busy = false;
  const ran = await runner.runEscalateWake(
    {
      predicate_id: "w_1",
      predicate_name: "Voice watch",
      triage: { decision: "escalate", salience: 0.9, triage_mode: "local_llm", ledger_entry_id: "wk_2" },
      trigger_event: { source: "process", topic: "process.exited.42", summary: "crashed", severity: "critical" }
    },
    fakeChannel
  );
  assert.equal(ran.ok, true);
  assert.equal(sent.length, 1);
  assert.ok(sent[0].includes("All services healthy."));
  assert.deepEqual(selfActions, ["reflex-wake:w_1"]);
  assert.ok(notes.some((n) => n.id === "wk_2" && n.note.includes("All services healthy.")));

  const capped = await runner.runEscalateWake(
    { predicate_id: "w_2", triage: { decision: "escalate", ledger_entry_id: "wk_3" } },
    fakeChannel
  );
  assert.equal(capped.reason, "daily_budget_exhausted");
});

await test("buildBoundedWakePrompt and extractStreamJsonResponse stay clean and read-only", () => {
  const p = buildBoundedWakePrompt(
    {
      predicate_name: "Stack watch",
      triage: { salience: 0.9, reason: "crash" },
      trigger_event: { source: "process", topic: "process.exited.9", summary: "boom", severity: "critical" }
    },
    [{ tag: "thalamus", title: "Timeout cap", lesson: "Raise HttpClient.Timeout above policy.triage_timeout_ms." }]
  );
  assert.ok(p.includes("READ-ONLY ONLY"));
  assert.ok(p.includes("Known Operational Lessons:") && p.includes("[thalamus] Timeout cap"));
  assert.ok(!buildBoundedWakePrompt({ predicate_name: "Empty" }).includes("Known Operational Lessons:"));
  assert.equal(extractStreamJsonResponse('log line\n{"event":"result","result":{"response":"Checked ok"}}\n'), "Checked ok");
});

await test("handleReflexCommand enforces admin RBAC and handles pause/status/ledger", async () => {
  const replies = [];
  const fakeMsg = { channel: { id: "123" }, reply: async (t) => replies.push(t) };
  const fakeBridge = {
    pauseThalamus: async () => ({ ok: true, data: { ok: true } }),
    getStatus: async () => ({ ok: true, data: { status: { armed_count: 1, fired_count: 2, active_directory_watchers: 0, active_process_watchers: 1 } } }),
    getThalamusStats: async () => ({ ok: true, data: { stats: { paused: false, max_wakes_per_hour: 12, local_llm_enabled: true, triage_url: "http://127.0.0.1:11436/v1/chat/completions", ledger: { dispatched_last_hour: 1 } } } }),
    getLedger: async () => ({ ok: true, data: { entries: [{ decision: "escalate", salience: 0.9, triage_mode: "local_llm", predicate_name: "Watch", source: "fs", topic: "fs.changed", reason: "crash log" }] } })
  };
  const fakeRunner = { getStats: () => ({ enabled: true, used_last_24h: 1, max_per_24h: 6, model: "flash" }) };

  assert.equal(await handleReflexCommand(fakeMsg, "hello world", { isAdmin: true }), false);
  assert.equal(await handleReflexCommand(fakeMsg, "!reflex status", { isAdmin: false, bridge: fakeBridge, wakeRunner: fakeRunner }), true);
  assert.ok(replies.at(-1).includes("Permission Denied"));

  await handleReflexCommand(fakeMsg, "!reflex pause", { isAdmin: true, bridge: fakeBridge, wakeRunner: fakeRunner });
  assert.ok(replies.at(-1).includes("Reflex Paused"));

  await handleReflexCommand(fakeMsg, "!reflex status", { isAdmin: true, bridge: fakeBridge, wakeRunner: fakeRunner });
  assert.ok(replies.at(-1).includes("ACTIVE") && replies.at(-1).includes("1/6 in 24h"));

  await handleReflexCommand(fakeMsg, "!reflex ledger 5", { isAdmin: true, bridge: fakeBridge, wakeRunner: fakeRunner });
  assert.ok(replies.at(-1).includes("escalate") && replies.at(-1).includes("crash log"));
});

await test("handleReflexCommand supports watch-name and formats proc/grace in waits", async () => {
  const replies = [];
  const created = [];
  const fakeMsg = { channel: { id: "999" }, reply: async (t) => replies.push(t) };
  const fakeBridge = {
    createWait: async (body) => { created.push(body); return { ok: true, data: { wait: { id: "w_name1", watch_pid: 4242 } } }; },
    listWaits: async () => ({
      ok: true,
      data: {
        waits: [{ id: "w_name1", name: "watch-haven-server", state: "armed", source_pattern: "process", topic_pattern: "process.*", watch_process_name: "haven-server", watch_pid: 4242, restart_grace_seconds: 12 }]
      }
    })
  };
  const fakeRunner = { getStats: () => ({ enabled: false }) };

  await handleReflexCommand(fakeMsg, "!reflex watch-name haven-server.exe 12", { isAdmin: true, bridge: fakeBridge, wakeRunner: fakeRunner });
  assert.equal(created[0].watch_process_name, "haven-server");
  assert.equal(created[0].restart_grace_seconds, 12);
  assert.ok(replies.at(-1).includes("w_name1") && replies.at(-1).includes("grace `12s`"));

  await handleReflexCommand(fakeMsg, "!reflex waits", { isAdmin: true, bridge: fakeBridge, wakeRunner: fakeRunner });
  assert.ok(replies.at(-1).includes("proc=haven-server, grace=12s"));
});

await test("ReflexWakeRunner enforces live autonomy gate (deny, unreachable, allow)", async () => {
  const notes = [];
  let mode = "deny";
  const fakeBridge = {
    annotateLedger: async (id, note) => { notes.push({ id, note }); return { ok: true }; },
    recordSelfAction: async () => ({ ok: true }),
    checkAutonomy: async () => {
      if (mode === "down") return { ok: false, statusCode: 502 };
      if (mode === "deny") return { ok: true, data: { decision: { allowed: false, requires_approval: true, reason: "thalamus_paused" } } };
      return { ok: true, data: { decision: { allowed: true, requires_approval: false, reason: "tier1_green_light" } } };
    }
  };
  const makeSpawn = () => () => {
    const child = new EventEmitter();
    child.stdout = new EventEmitter();
    child.stderr = new EventEmitter();
    child.kill = () => {};
    process.nextTick(() => {
      child.stdout.emit("data", Buffer.from(JSON.stringify({ event: "result", result: { response: "Gate passed." } }) + "\n"));
      child.emit("close", 0);
    });
    return child;
  };
  const runner = new ReflexWakeRunner(
    { reflexEnableAutoTurn: true, reflexMaxAutoTurnsPerDay: 5, agyPath: "agy", communityModel: "m" },
    { bridge: fakeBridge, isHumanBusyFn: () => false, spawn: makeSpawn() }
  );
  const payload = { predicate_id: "w_gate", triage: { decision: "escalate", ledger_entry_id: "wk_g" } };

  const denied = await runner.runEscalateWake(payload, null);
  assert.equal(denied.reason, "autonomy_blocked:thalamus_paused");

  mode = "down";
  const unreachable = await runner.runEscalateWake(payload, null);
  assert.equal(unreachable.reason, "autonomy_unreachable");

  mode = "allow";
  const allowed = await runner.runEscalateWake(payload, null);
  assert.equal(allowed.ok, true);
  assert.equal(allowed.text, "Gate passed.");
  assert.ok(notes.some((n) => n.note.includes("thalamus_paused")));
});

await test("handleReflexCommand supports autonomy policy, audit, grant, and revoke", async () => {
  const replies = [];
  const fakeMsg = { channel: { id: "999" }, reply: async (t) => replies.push(t) };
  const fakeBridge = {
    getAutonomyPolicy: async () => ({
      ok: true,
      data: { policy: { paused: false, tier1_actions: ["a"], tier2_actions: ["b"], tier3_hard_lock_actions: ["c"], allowed_self_paths: ["C:/ash-reflex"], granted_actions: ["g1"], audit_count: 4 } }
    }),
    getAutonomyAudit: async () => ({
      ok: true,
      data: { entries: [{ event_type: "check", action: "public_push", tier: "tier3_ask_first", allowed: false, reason: "tier3_hard_lock" }] }
    }),
    grantAutonomy: async (a) => ({ ok: true, data: { added: true, action: a } }),
    revokeAutonomy: async () => ({ ok: true, data: {} })
  };
  const fakeRunner = { getStats: () => ({ enabled: false }) };

  await handleReflexCommand(fakeMsg, "!reflex autonomy", { isAdmin: true, bridge: fakeBridge, wakeRunner: fakeRunner });
  assert.ok(replies.at(-1).includes("Autonomy Policy") && replies.at(-1).includes("`g1`"));

  await handleReflexCommand(fakeMsg, "!reflex autonomy audit 5", { isAdmin: true, bridge: fakeBridge, wakeRunner: fakeRunner });
  assert.ok(replies.at(-1).includes("public_push") && replies.at(-1).includes("tier3_hard_lock"));

  await handleReflexCommand(fakeMsg, "!reflex autonomy grant rotate_logs", { isAdmin: true, bridge: fakeBridge, wakeRunner: fakeRunner });
  assert.ok(replies.at(-1).includes("Promoted `rotate_logs`"));

  await handleReflexCommand(fakeMsg, "!reflex autonomy revoke rotate_logs", { isAdmin: true, bridge: fakeBridge, wakeRunner: fakeRunner });
  assert.ok(replies.at(-1).includes("Revoked Tier 2 grant for `rotate_logs`"));
});

await test("handleReflexCommand supports digest and lessons add/list", async () => {
  const replies = [];
  const fakeMsg = { channel: { id: "999" }, reply: async (t) => replies.push(t) };
  const fakeBridge = {
    getDigest: async () => ({
      ok: true,
      data: {
        digest: {
          window_hours: 24,
          paused: false,
          watchers: { armed_count: 5, process_watchers: 5, directory_watchers: 0 },
          wakes: { total: 6, dispatched: 1, fallbacks: 2, by_decision: { drop: 3, log: 2, ping: 1, escalate: 0 } },
          autonomy: { checks: 3, allowed: 1, blocked: 2 },
          journal: { total_lessons: 2, latest: [{ title: "HttpClient cap", tag: "thalamus" }] }
        }
      }
    }),
    addLesson: async ({ title, lesson }) => ({ ok: true, data: { created: true, entry: { id: "ls_1", title, lesson } } }),
    listLessons: async () => ({ ok: true, data: { total: 1, entries: [{ id: "ls_1", tag: "ops", title: "Timeout", lesson: "Raise HttpClient.Timeout." }] } })
  };
  const fakeRunner = { getStats: () => ({ enabled: false }) };

  await handleReflexCommand(fakeMsg, "!reflex digest 24", { isAdmin: true, bridge: fakeBridge, wakeRunner: fakeRunner });
  assert.ok(replies.at(-1).includes("Reflex Digest (last 24h)") && replies.at(-1).includes("HttpClient cap"));

  await handleReflexCommand(fakeMsg, "!reflex lessons add Timeout | Raise client timeout", { isAdmin: true, bridge: fakeBridge, wakeRunner: fakeRunner });
  assert.ok(replies.at(-1).includes("Saved lesson `ls_1`"));

  await handleReflexCommand(fakeMsg, "!reflex lessons", { isAdmin: true, bridge: fakeBridge, wakeRunner: fakeRunner });
  assert.ok(replies.at(-1).includes("Lessons Journal (1/1)") && replies.at(-1).includes("Timeout"));
});

console.log(`🎉 All ${passed}/${passed} ash-reflex bridge tests passed!`);
