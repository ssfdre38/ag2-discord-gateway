/**
 * ══════════════════════════════════════════════════════════════════════
 * 🧪 GEMINI 4 MODEL ROUTING & ORCHESTRATOR TELEMETRY TEST SUITE
 * Validates role-tiered routing, quota shield, effort handling,
 * safe worker recycling, persistence, /model interaction, and tool telemetry.
 * ══════════════════════════════════════════════════════════════════════
 */

process.env.NODE_ENV = "test";

import assert from "assert";
import fs from "fs";
import path from "path";
import {
  AgySessionManager,
  DEFAULT_AGY_MODELS,
  formatModelDisplayName,
  formatOperationalStatus,
  isOrchestratorModel,
  normalizeModelId,
  parseAgyUsageOutput
} from "../src/agy-session.js";
import { handleInteraction } from "../src/interactions.js";
import { config } from "../src/config.js";

console.log("\n=======================================================");
console.log("   🧪 AG2 DISCORD GATEWAY // MODEL ROUTING TEST SUITE");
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

async function run() {
  // Pin baseline defaults so unit tests stay hermetic regardless of local .env overrides
  config.adminModel = "gemini-pro-orchestrator";
  config.collaboratorModel = "gemini-pro-orchestrator-argon";
  config.communityModel = "gemini-4-hydrogen-low";

  // 1. Role-tiered defaults
  it("resolves role-tiered Gemini 4 defaults (Admin -> Orchestrator Carbon, Collab -> Orchestrator Argon, Community -> Hydrogen Low)", () => {
    const agy = new AgySessionManager({ sessionsFilePath: null });

    const adminModel = agy.resolveModel({ id: "119510072865980419", isAdmin: true, isCollaborator: false });
    const collabModel = agy.resolveModel({ id: "1227226205544255498", isAdmin: false, isCollaborator: true });
    const communityModel = agy.resolveModel({ id: "999999", isAdmin: false, isCollaborator: false });

    assert.strictEqual(adminModel, config.adminModel);
    assert.strictEqual(adminModel, "gemini-pro-orchestrator");
    assert.strictEqual(collabModel, "gemini-pro-orchestrator-argon");
    assert.strictEqual(communityModel, "gemini-4-hydrogen-low");
  });

  // 2. Quota shield
  it("enforces community quota shield even when channel override is flagship Carbon", () => {
    const agy = new AgySessionManager({ sessionsFilePath: null });
    agy.setModel("chan-flagship-1", "carbon-high");

    const adminModel = agy.resolveModel({ isAdmin: true }, { channelId: "chan-flagship-1" });
    const collabModel = agy.resolveModel({ isAdmin: false, isCollaborator: true }, { channelId: "chan-flagship-1" });
    const communityModel = agy.resolveModel({ isAdmin: false, isCollaborator: false }, { channelId: "chan-flagship-1" });

    assert.strictEqual(adminModel, "gemini-4-carbon-high");
    assert.strictEqual(collabModel, "gemini-4-carbon-high");
    assert.strictEqual(communityModel, "gemini-4-hydrogen-low");
  });

  // 3. Alias normalization, display labels & Orchestrator dynamic effort omission
  it("normalizes model aliases and strips --effort on Orchestrator presets while honoring xhigh on Hydrogen", () => {
    assert.strictEqual(normalizeModelId("orchestrator"), "gemini-pro-orchestrator");
    assert.strictEqual(normalizeModelId("orch-argon"), "gemini-pro-orchestrator-argon");
    assert.strictEqual(normalizeModelId("hydro"), "gemini-4-hydrogen-medium");
    assert.strictEqual(normalizeModelId("hydro-xhigh"), "gemini-4-hydrogen-xhigh");
    assert.strictEqual(normalizeModelId("helium"), "gemini-helium-medium");
    assert.strictEqual(normalizeModelId("he-high"), "gemini-helium-high");
    assert.strictEqual(normalizeModelId("helium-xhigh"), "gemini-helium-xhigh");
    assert.strictEqual(normalizeModelId("gemini-4-helium-low"), "gemini-helium-low");
    assert.ok(DEFAULT_AGY_MODELS.some(m => m.id === "gemini-helium-high"));
    assert.strictEqual(formatModelDisplayName("gemini-helium-high"), "Gemini Helium (High)");
    assert.strictEqual(isOrchestratorModel("gemini-helium-xhigh"), false);
    assert.strictEqual(normalizeModelId("flash"), "gemini-4-hydrogen-high");
    assert.strictEqual(normalizeModelId("gemini-3.8-flash-medium"), "gemini-4-hydrogen-medium");
    assert.strictEqual(normalizeModelId("argon"), "gemini-4-carbon-medium");
    assert.strictEqual(normalizeModelId("gemini-4-argon-high"), "gemini-4-carbon-high");
    assert.strictEqual(normalizeModelId("gpt-oss-120b-medium"), "gemini-4-carbon-medium");
    assert.ok(!DEFAULT_AGY_MODELS.some(m => /gemini-4-argon|3\.8-flash|gpt-oss/.test(m.id)));
    assert.strictEqual(formatModelDisplayName("gemini-pro-orchestrator"), "Orchestrator (Carbon)");
    assert.strictEqual(isOrchestratorModel("gemini-pro-orchestrator"), true);
    assert.strictEqual(isOrchestratorModel("gemini-pro-orchestrator-argon"), true);
    assert.strictEqual(isOrchestratorModel("gemini-4-hydrogen-xhigh"), false);

    const agy = new AgySessionManager({ sessionsFilePath: null });
    assert.strictEqual(agy.resolveEffort("gemini-pro-orchestrator", { isAdmin: true }, { effort: "xhigh" }), null);
    assert.strictEqual(agy.resolveEffort("gemini-4-hydrogen-xhigh", { isAdmin: true }, { effort: "xhigh" }), "xhigh");
  });

  // 4. Hot-swap worker lifecycle (idle vs busy) & reset
  it("hot-swaps models cleanly, closing idle workers immediately and marking busy workers recycleAfterTurn while keeping session UUID", () => {
    const agy = new AgySessionManager({ sessionsFilePath: null });
    agy.adminConversationId = "sovereign-uuid-keep-me";

    let idleClosed = false;
    agy.workers.set("idle-admin-worker", {
      pid: 101,
      cwd: process.cwd(),
      isAdmin: true,
      isBusy: false,
      isClosed: false,
      recycleAfterTurn: false,
      close: () => { idleClosed = true; }
    });

    const swap1 = agy.setModel("admin", "hydro-xhigh", "xhigh");
    assert.strictEqual(swap1.modelId, "gemini-4-hydrogen-xhigh");
    assert.strictEqual(swap1.effort, "xhigh");
    assert.strictEqual(swap1.recycleState, "immediate");
    assert.strictEqual(idleClosed, true);
    assert.strictEqual(agy.workers.has("idle-admin-worker"), false);
    assert.strictEqual(agy.adminConversationId, "sovereign-uuid-keep-me");

    let busyClosed = false;
    const busyWorker = {
      pid: 202,
      cwd: process.cwd(),
      isAdmin: true,
      isBusy: true,
      isClosed: false,
      recycleAfterTurn: false,
      close: () => { busyClosed = true; }
    };
    agy.workers.set("busy-admin-worker", busyWorker);

    const swap2 = agy.setModel("admin", "orchestrator", "high");
    assert.strictEqual(swap2.modelId, "gemini-pro-orchestrator");
    assert.strictEqual(swap2.effort, null);
    assert.strictEqual(swap2.orchestratorDynamicEffort, true);
    assert.strictEqual(swap2.recycleState, "queued_after_turn");
    assert.strictEqual(busyClosed, false);
    assert.strictEqual(busyWorker.recycleAfterTurn, true);

    const resetRes = agy.setModel("admin", "reset");
    assert.strictEqual(resetRes.reset, true);
    assert.strictEqual(resetRes.modelId, "gemini-pro-orchestrator");
  });

  // 5. Persistence round-trip with temporary JSON file (cleaned up immediately)
  it("persists and reloads adminModelOverride, contextModels, and effortOverrides cleanly", () => {
    const tmpFile = path.join(process.cwd(), "data", `test_sessions_tmp_${Date.now()}.json`);
    try {
      const agy1 = new AgySessionManager({ sessionsFilePath: tmpFile });
      agy1.setModel("admin", "gemini-4-hydrogen-high", "xhigh");
      agy1.setModel("chan-test-9", "carbon-high");

      const agy2 = new AgySessionManager({ sessionsFilePath: tmpFile });
      assert.strictEqual(agy2.resolveModel({ isAdmin: true }), "gemini-4-hydrogen-high");
      assert.strictEqual(agy2.resolveEffort("gemini-4-hydrogen-high", { isAdmin: true }), "xhigh");
      assert.strictEqual(agy2.resolveModel({ isAdmin: true }, { channelId: "chan-test-9" }), "gemini-4-carbon-high");
    } finally {
      try {
        if (fs.existsSync(tmpFile)) fs.unlinkSync(tmpFile);
      } catch {}
    }
  });

  // 6. formatOperationalStatus modern Antigravity & Orchestrator tools
  it("formats operational statuses for Orchestrator handoff and modern file/swarm/search tools", () => {
    assert.strictEqual(
      formatOperationalStatus({ tool_name: "exit_plan_mode", tool_info: { parameters: {} } }),
      "⚡ Handing blueprint from Planner ➔ Fast Executor..."
    );
    assert.strictEqual(
      formatOperationalStatus({ tool_name: "write_file", tool_info: { parameters: { Path: "C:\\src\\foo.js" } } }),
      "Writing file `foo.js`..."
    );
    assert.strictEqual(
      formatOperationalStatus({ tool_name: "edit_file", tool_info: { parameters: { Path: "C:\\src\\bar.js" } } }),
      "Updating code in `bar.js`..."
    );
    assert.strictEqual(
      formatOperationalStatus({ tool_name: "read_file", tool_info: { parameters: { Path: "C:\\src\\baz.js" } } }),
      "Reading file `baz.js`..."
    );
    assert.strictEqual(
      formatOperationalStatus({ tool_name: "swarm", tool_info: { parameters: { action: "add" } } }),
      "Orchestrating agent swarm (add)..."
    );
    assert.strictEqual(
      formatOperationalStatus({ tool_name: "search_web", tool_info: { parameters: { query: "Gemini 4 Hydrogen specs" } } }),
      "Searching web for \"Gemini 4 Hydrogen specs\"..."
    );
    assert.strictEqual(
      formatOperationalStatus({ tool_name: "replace_file_content", tool_info: { parameters: { TargetFile: "legacy.js" } } }),
      "Updating code in `legacy.js`..."
    );
  });

  // 7. handleInteraction tests for /model inspect, admin swap, and non-admin guard
  await itAsync("handleInteraction executes /model inspection, admin hot-swap, and blocks non-admin switches", async () => {
    const agy = new AgySessionManager({ sessionsFilePath: null });
    agy.adminConversationId = "admin-sess-uuid";
    agy._cachedModels = [...DEFAULT_AGY_MODELS];
    agy._cachedModelsAt = Date.now();

    const makeMockInteraction = (user, member, opts = {}) => {
      let replyPayload = null;
      return {
        isButton: () => false,
        isModalSubmit: () => false,
        isChatInputCommand: () => true,
        isMessageContextMenuCommand: () => false,
        commandName: "model",
        channelId: "chan-model-test",
        guildId: "guild-1",
        user,
        member,
        options: {
          getString: (k) => opts[k] ?? null
        },
        reply: async (payload) => { replyPayload = payload; },
        getReply: () => replyPayload
      };
    };

    const dummyHmb = { getMemoryCount: () => 0 };
    const baseCtx = { agy, hmb: dummyHmb, client: { user: { tag: "Ash#0001", id: "1" } }, config };

    // Admin inspection
    const inspectInt = makeMockInteraction(
      { id: "119510072865980419", username: "ssfdre" },
      { displayName: "Daniel" }
    );
    await handleInteraction(inspectInt, baseCtx);
    assert.ok(inspectInt.getReply().content.includes("Orchestrator (Carbon)"));

    // Admin hot-swap
    const swapInt = makeMockInteraction(
      { id: "119510072865980419", username: "ssfdre" },
      { displayName: "Daniel" },
      { name: "gemini-4-hydrogen-xhigh", scope: "admin", effort: "xhigh" }
    );
    await handleInteraction(swapInt, baseCtx);
    assert.ok(swapInt.getReply().content.includes("Model Hot-Swapped"));
    assert.ok(swapInt.getReply().content.includes("gemini-4-hydrogen-xhigh"));
    assert.strictEqual(agy.resolveModel({ isAdmin: true }), "gemini-4-hydrogen-xhigh");

    // Non-admin blocked from switching
    const blockedInt = makeMockInteraction(
      { id: "987654321098765432", username: "shane" },
      { displayName: "Shane" },
      { name: "gemini-4-carbon-high" }
    );
    await handleInteraction(blockedInt, baseCtx);
    assert.ok(blockedInt.getReply().content.includes("Permission Denied"));
    assert.strictEqual(blockedInt.getReply().ephemeral, true);
  });

  // 8. /model autocomplete discovers Helium & arbitrary future models dynamically
  await itAsync("handleInteraction /model autocomplete filters dynamic CLI catalog including Helium and future drops", async () => {
    const agy = new AgySessionManager({ sessionsFilePath: null });
    agy._cachedModels = [
      ...DEFAULT_AGY_MODELS,
      { id: "gemini-5-krypton-xhigh", label: "Gemini 5 Krypton (XHigh)", tier: "catalog" }
    ];
    agy._cachedModelsAt = Date.now();

    let choices = null;
    await handleInteraction({
      isAutocomplete: () => true,
      isButton: () => false,
      isModalSubmit: () => false,
      isChatInputCommand: () => false,
      commandName: "model",
      user: { id: "119510072865980419", username: "ssfdre38" },
      member: { displayName: "Daniel" },
      options: { getFocused: () => "helium" },
      respond: async (c) => { choices = c; }
    }, { agy, hmb: { getMemoryCount: () => 0 }, config });

    assert.ok(Array.isArray(choices) && choices.length === 4);
    assert.ok(choices.some(c => c.value === "gemini-helium-xhigh"));

    let futureChoices = null;
    await handleInteraction({
      isAutocomplete: () => true,
      isButton: () => false,
      isModalSubmit: () => false,
      isChatInputCommand: () => false,
      commandName: "model",
      user: { id: "119510072865980419", username: "ssfdre38" },
      member: { displayName: "Daniel" },
      options: { getFocused: () => "krypton" },
      respond: async (c) => { futureChoices = c; }
    }, { agy, hmb: { getMemoryCount: () => 0 }, config });

    assert.ok(Array.isArray(futureChoices) && futureChoices.length === 1);
    assert.strictEqual(futureChoices[0].value, "gemini-5-krypton-xhigh");
  });

  // 9. Usage parsing (JSON envelope, TSV fallback, invalid)
  it("parseAgyUsageOutput parses JSON envelope, TSV fallback, and rejects empty/invalid payloads", () => {
    const sampleJson = JSON.stringify({
      command: {
        name: "usage",
        data: {
          description: "Quota summary",
          groups: [
            {
              name: "Gemini Models",
              buckets: [
                { id: "gemini-weekly", name: "Weekly Limit Remaining", window: "weekly", remaining_fraction: 0.2195, reset_time: "2026-12-19T22:04:57Z" },
                { id: "gemini-5h", name: "Five Hour Limit Remaining", window: "5h", remaining_fraction: 0.9737, reset_time: "2026-12-18T21:03:44Z" }
              ]
            },
            {
              name: "Claude and GPT models",
              buckets: [
                { id: "3p-weekly", name: "Weekly Limit Remaining", window: "weekly", remaining_fraction: 1 }
              ]
            }
          ]
        }
      }
    });
    const parsed = parseAgyUsageOutput(sampleJson, 12345);
    assert.strictEqual(parsed.ok, true);
    assert.strictEqual(parsed.groups.length, 2);
    assert.strictEqual(parsed.groups[0].buckets[0].remainingPercent, 22);
    assert.strictEqual(parsed.groups[0].buckets[1].remainingPercent, 97);
    assert.strictEqual(parsed.groups[1].buckets[0].remainingPercent, 100);

    const tsv = "Gemini Models\tWeekly Limit Remaining\t44%\t2026-12-20T00:00:00Z\nGemini Models\tFive Hour Limit Remaining\t88%\t";
    const parsedTsv = parseAgyUsageOutput(tsv, 54321);
    assert.strictEqual(parsedTsv.ok, true);
    assert.strictEqual(parsedTsv.groups[0].buckets[0].remainingPercent, 44);
    assert.strictEqual(parsedTsv.groups[0].buckets[1].window, "5h");

    assert.strictEqual(parseAgyUsageOutput("").ok, false);
    assert.strictEqual(parseAgyUsageOutput("not valid output").ok, false);
  });

  // 10. Latency metrics, caching, admin-only prompt injection, and /quota command
  await itAsync("tracks turn latency, caches quota non-blockingly, restricts prompt telemetry to admins, and handles /quota", async () => {
    let execCalls = 0;
    const sampleStdout = JSON.stringify({
      command: {
        data: {
          groups: [
            {
              name: "Gemini Models",
              buckets: [
                { id: "gemini-weekly", name: "Weekly Limit Remaining", window: "weekly", remaining_fraction: 0.22, reset_time: "2026-12-19T22:04:57Z" },
                { id: "gemini-5h", name: "Five Hour Limit Remaining", window: "5h", remaining_fraction: 0.97, reset_time: "2026-12-18T21:03:44Z" }
              ]
            }
          ]
        }
      }
    });

    const agy = new AgySessionManager({
      sessionsFilePath: null,
      execFileFn: (_cmd, _args, _opts, cb) => {
        execCalls++;
        setTimeout(() => cb(null, sampleStdout), 15);
      }
    });

    // Non-blocking first call returns null immediately and triggers one background fetch
    const immediate = await agy.getQuotaUsage({ wait: false });
    assert.strictEqual(immediate, null);

    // Concurrent waiting call shares the in-flight fetch (single-flight)
    const fetched = await agy.getQuotaUsage({ wait: true });
    assert.strictEqual(fetched.ok, true);
    assert.strictEqual(execCalls, 1);

    // Cached call does not re-spawn agy usage
    const cached = await agy.getQuotaUsage({ wait: true });
    assert.strictEqual(cached.ok, true);
    assert.strictEqual(execCalls, 1);

    // Rolling latency metrics & ring-buffer cap (25)
    for (let i = 0; i < 30; i++) {
      agy.recordTurnMetrics({
        model: "gemini-helium-xhigh",
        effort: "xhigh",
        durationMs: 2000 + i * 100,
        firstTokenMs: 500,
        toolCount: 1,
        usage: { total_tokens: 1000, thinking_tokens: 300 },
        isAdmin: true
      });
    }
    assert.strictEqual(agy.recentTurns.length, 25);
    const stats = agy.getLatencyStats();
    assert.strictEqual(stats.totalTurns, 25);
    assert.strictEqual(stats.byModel["gemini-helium-xhigh"].count, 25);
    assert.strictEqual(stats.byModel["gemini-helium-xhigh"].lastDurationMs, 4900);

    // Admin prompt gets live telemetry block; community prompt MUST NOT
    const adminPrompt = agy._buildGuardedPrompt("hello", { id: "119510072865980419", username: "ssfdre38", displayName: "Daniel", isAdmin: true, isCollaborator: false }, {}, null);
    const userPrompt = agy._buildGuardedPrompt("hello", { id: "999999", username: "bob", displayName: "Bob", isAdmin: false, isCollaborator: false }, {}, null);
    assert.ok(adminPrompt.includes("[LIVE RUNTIME TELEMETRY]"));
    assert.ok(adminPrompt.includes("97%"));
    assert.ok(adminPrompt.includes("22%"));
    assert.ok(!userPrompt.includes("[LIVE RUNTIME TELEMETRY]"));
    assert.ok(!userPrompt.includes("22%"));

    // /quota slash command: admin fast cached reply, force-refresh deferred reply, non-admin blocked
    const ctx = { agy, hmb: { getMemoryCount: () => 0 }, config };
    let adminReply = null;
    await handleInteraction({
      isAutocomplete: () => false,
      isButton: () => false,
      isModalSubmit: () => false,
      isChatInputCommand: () => true,
      commandName: "quota",
      channelId: "1476714141908599046",
      user: { id: "119510072865980419", username: "ssfdre38" },
      member: { displayName: "Daniel" },
      options: { getBoolean: () => false },
      reply: async (p) => { adminReply = p; }
    }, ctx);
    assert.ok(adminReply.content.includes("AG2 Runtime Telemetry & Quota"));
    assert.ok(adminReply.content.includes("97%"));

    let deferred = false;
    let editedReply = null;
    await handleInteraction({
      isAutocomplete: () => false,
      isButton: () => false,
      isModalSubmit: () => false,
      isChatInputCommand: () => true,
      commandName: "quota",
      channelId: "1476714141908599046",
      user: { id: "119510072865980419", username: "ssfdre38" },
      member: { displayName: "Daniel" },
      options: { getBoolean: () => true },
      deferReply: async () => { deferred = true; },
      editReply: async (p) => { editedReply = p; }
    }, ctx);
    assert.strictEqual(deferred, true);
    assert.strictEqual(execCalls, 2);
    assert.ok(editedReply.content.includes("22%"));

    let blockedReply = null;
    await handleInteraction({
      isAutocomplete: () => false,
      isButton: () => false,
      isModalSubmit: () => false,
      isChatInputCommand: () => true,
      commandName: "quota",
      channelId: "1476714141908599046",
      user: { id: "987654321098765432", username: "shane" },
      member: { displayName: "Shane" },
      options: { getBoolean: () => false },
      reply: async (p) => { blockedReply = p; }
    }, ctx);
    assert.ok(blockedReply.content.includes("Permission Denied"));
    assert.strictEqual(blockedReply.ephemeral, true);
  });

  // 11. /compact chunks summaries exceeding Discord's 2000-character limit
  await itAsync("handleInteraction /compact chunks >2000-char summaries across editReply and followUp", async () => {
    const longText = "Compact summary block.\n\n".repeat(120);
    const agy = {
      async *runTurn() {
        yield longText;
      }
    };
    const edits = [];
    const followUps = [];
    await handleInteraction({
      isAutocomplete: () => false,
      isButton: () => false,
      isModalSubmit: () => false,
      isChatInputCommand: () => true,
      commandName: "compact",
      channelId: "1476714141908599046",
      user: { id: "119510072865980419", username: "ssfdre38" },
      member: { displayName: "Daniel" },
      deferReply: async () => {},
      editReply: async (p) => { edits.push(typeof p === "string" ? p : p.content); },
      followUp: async (p) => { followUps.push(typeof p === "string" ? p : p.content); }
    }, { agy, hmb: null, config });

    assert.ok(edits.length >= 2);
    assert.ok(edits[edits.length - 1].length <= 2000);
    assert.ok(followUps.length >= 1);
    assert.ok(followUps.every(c => c.length <= 2000));
  });

  console.log("\n=======================================================");
  console.log(`   TEST RESULTS: ${passed}/${total} PASSED (${total - passed} FAILED)`);
  console.log("=======================================================\n");

  if (passed !== total) {
    process.exit(1);
  }
  process.exit(0);
}

run().catch(err => {
  console.error("Test runner failed:", err);
  process.exit(1);
});
