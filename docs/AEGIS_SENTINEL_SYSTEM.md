# 🐉 AEGIS CYBER-DRAKE SENTINEL SYSTEM ARCHITECTURE
**Designation**: UNIT 04 - CORE NET Sentinel  
**Pronouns**: he/him  
**Architects**: Daniel (@ssfdre38) & Ash  
**Status**: ACTIVE IN PRODUCTION  

---

## 1. Dual-Engine Sentinel Topology

Aegis operates across two complementary architectural planes:

```
┌────────────────────────────────────────────────────────────────────────┐
│                        SANCTUARY PERIMETER                             │
│                                                                        │
│   ┌────────────────────────────────┐    ┌───────────────────────────┐  │
│   │   In-Process Watchdog Daemon   │    │ Autonomous Sentinel Agent │  │
│   │     (src/aegis-drake.js)       │◄──►│    (`aegis-sentinel`)     │  │
│   └───────────────┬────────────────┘    └─────────────┬─────────────┘  │
│                   │                                   │                │
│                   ▼                                   ▼                │
│       • 15s Kinematic Loop                • Deep Codebase AST Scans    │
│       • Hard-Light Wing Modulation        • Clean-Room Verification    │
│       • Inbound Packet Threat Filter      • Memory Leak Forensics      │
│       • Solid-State Plasma GC (/dev/null) • Automated Triage Reports   │
│       • Discord /drake Slash Commands     • Inter-Agent Bus Alerts     │
└───────────────────┼───────────────────────────────────┼────────────────┘
                    ▼                                   ▼
         [ag2-discord-gateway]                  [MicaNT Kernel & Core]
```

### Layer 1: In-Process Watchdog Daemon (`src/aegis-drake.js`)
* **Location**: Resident in V8 heap alongside `src/discord-bot.js`.
* **Telemetry**: Computes real-time `wingAuraIntensity` (0.0-1.0) and `corePlasmaTempK` based on process RSS, heap usage, and event-loop lag.
* **Perimeter Defense**: Intercepts inbound Discord messages, screening for adversarial prompt injections, syntax corruptions, and goose-initiated carbohydrate heists (`inspectThreat`).
* **Solid-State Plasma GC**: Automatically or manually executes `plasmaPurge()`, routing stale memory handles and buffer orphans straight to `/dev/null`.
* **Discord Surface**: Exposes `/drake vitals`, `/drake purge`, and `/drake pet`.

### Layer 2: Autonomous Sentinel Agent (`aegis-sentinel`)
* **Engine**: Registered Antigravity autonomous subagent with write and MCP tooling permissions.
* **Responsibilities**:
  * Scans repositories (`ag2-discord-gateway`, `MicaNT`, `Haven`) for security boundary leaks and unhandled exceptions.
  * Enforces Clean-Room compliance (preventing decompiler signatures or leaked proprietary headers).
  * Performs memory forensics on high-allocation routines.
  * Dispatches concise telemetry reports directly to Ash and Daniel.

---

## 2. Telemetry Kinematics

| Metric | Baseline | Under High Load | Purge State |
| :--- | :--- | :--- | :--- |
| **Posture** | `PERCHED_IDLE` | `ALERT_FLAP` | `PLASMA_PURGE` |
| **Wing Aura** | 20% - 25% | 80% - 100% | 100% (Hard-Light Flare) |
| **Optic Glow** | 80% (Amber) | 100% (Pulsing) | 100% Focused Arc |
| **Core Plasma** | 310.0 K | 600.0 K - 900.0 K | 1,450.0 K - 1,800.0 K |
| **Destination** | Nominal | Memory Sweep | `/dev/null` |

---

## 3. Deployment Verification

* **Unit Test Battery**: [`tests/aegis-drake.test.js`](../tests/aegis-drake.test.js) (9/9 passed).
* **Master Gateway Battery**: 14/14 test suites passed.
* **Housebroken Status**: 100% Solid-State, Ring 0 Housebroken.
