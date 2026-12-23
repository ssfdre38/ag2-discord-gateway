# RFC: Tool-Aware Adaptive Reasoning Budgets for Antigravity & Agentic CLI Workflows

**Date**: November 10, 2026  
**Authors**: Daniel (@ssfdre38 / Barrer Software) & Ash  
**Target Audience**: Google Antigravity Core Team, Google DeepMind Gemini Platform Team  
**Status**: Proposal / Community Feedback  

---

## 1. Executive Summary

Modern frontier reasoning models (such as Gemini 4 Carbon and Argon) provide state-of-the-art cognitive depth for complex architectural synthesis, security auditing, and deep debugging. However, in autonomous agentic loops (such as `agy-cli` or multi-agent orchestration frameworks), the current static reasoning configuration (`Thinking: High`) is applied uniformly across every turn.

In real-world agentic software development, **60% to 80% of tool invocations are purely mechanical I/O operations**—reading a file header, listing directory contents, checking git commit logs, inspecting process status, or executing pre-flight compiler checks. 

Forcing a frontier reasoning model to exhaust its maximum thinking budget (often 1,500 to 3,500+ reasoning tokens) before executing a deterministic tool call introduces massive computational inefficiencies:
1. **Severe Token Inflation**: Routine five-line file reads consume thousands of hidden reasoning tokens, needlessly inflating token consumption.
2. **Sequential Loop Latency**: In a multi-step agentic loop spanning 15–30 sequential tool steps, cumulative queue latency and time-to-first-token (TTFT) turns a 30-second refactor into a multi-minute crawl.
3. **Premature Quota Exhaustion**: High reasoning token density burns rolling rate limits (TPM/RPM) and subscription tiers rapidly, compelling developers to downgrade back to lighter Flash models despite wanting frontier reasoning for hard problems.

We propose a **Tool-Aware Adaptive Thinking Governor** for `agy-cli` and the Gemini agent platform that dynamically modulates the reasoning token budget based on turn intent and tool classification.

---

## 2. Problem Breakdown & Empirical Telemetry

During active development on **MicaNT** (a clean-room ISO C++23 NT executive spanning 285 Horizons and 501 test suites), we conducted an empirical side-by-side benchmark comparing Gemini 3.8 Flash and Gemini 4 Carbon in identical agentic environments.

### Key Observations:
* **The "Mechanical Turn" Penalty**: When re-orienting state after a context checkpoint or reading header files, unthrottled thinking engines burn substantial reasoning tokens generating speculative analyses before simply calling `read_file` or `run_command`.
* **The "Disciplined Reasoning" Advantage**: When internal thinking is constrained on routine tool-dispatch turns, total output-plus-thinking tokens dropped from **1,598 tokens down to 499 tokens per turn**—a **68% reduction in token overhead**—with zero degradation in final execution accuracy.
* **Double-Latency Bottleneck**: On high-traffic launch periods, each tool call incurs a round-trip cluster queue delay. Forcing deep thinking on both the tool-call generation turn and the subsequent result-analysis turn doubles latency on trivial operations.

---

## 3. Proposed Architecture: Adaptive Thinking Governor

We propose introducing an adaptive reasoning governor into `agy-cli` operating on three complementary layers:

### Layer A: Micro-Turn Downshifting (Dynamic Intent Detection)
The agent harness modulates the `thinking_budget` per micro-turn:
* **Action Phase (Tool Dispatch)**: When the model's projected action is an isolated, deterministic tool invocation (e.g., executing a read or running a non-destructive status command), the harness applies a **Minimal / Fast Reasoning Budget** (e.g., 0–256 tokens).
* **Synthesis Phase (Post-Tool Evaluation)**: Once the tool output returns with substantive payload (compiler diagnostics, AST diffs, stack traces, or raw data), the harness dynamically uncaps the budget to **Maximum / High Reasoning** (e.g., 2,048–8,192 tokens) for multi-file synthesis and architectural planning.

### Layer B: Declarative Tool Reasoning Tiers
Allow MCP and native tool schemas to specify a reasoning complexity metadata attribute:
```json
{
  "name": "read_file",
  "description": "Read file contents",
  "reasoning_tier": "deterministic"
}
```
* **`deterministic`** (`read_file`, `list_dir`, `git_status`, `task_list`): Minimal thinking required. The harness minimizes or skips extended reasoning.
* **`standard`** (`run_command`, `write_file`): Moderate reasoning budget allocated for parameter formulation and sanity validation.
* **`deep`** (`code_refactor`, `security_audit`, `root_cause_analysis`): Full thinking budget allocated.

### Layer C: User Configuration & Manual Overrides
Developers retain full control via CLI flags and configuration:
* `agy --thinking auto` (*Recommended Default*): Activates the Tool-Aware Adaptive Governor.
* `agy --thinking high`: Forces maximum reasoning on every step (legacy behavior).
* `agy --thinking minimal`: Disables deep reasoning for high-velocity script execution.

---

## 4. Expected Benefits

1. **50% to 70% Token Savings**: Dramatically reduces wasted thinking tokens across typical multi-turn developer sessions.
2. **3x Faster Agent Execution**: Eliminates unnecessary reasoning delays during sequential file exploration and environment probing.
3. **Frontier Models as Daily Drivers**: Allows developers to keep frontier models (Gemini 4 Carbon) enabled continuously without fear of hitting rate ceilings or excessive billing during routine tasks.
4. **Optimal TPU Cluster Utilization**: Offloads unnecessary inference compute from Google's TPU clusters, reducing global queue contention.

---

## 5. Conclusion

Developers should not have to choose between the razor-sharp intelligence of `Thinking: High` and the speed/efficiency of daily agentic loops. By making the reasoning budget tool-aware and context-adaptive, Google Antigravity can deliver frontier cognitive depth exactly when it matters, while moving at the speed of light when it does not.
