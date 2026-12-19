/**
 * ══════════════════════════════════════════════════════════════════════
 * 🐉 AG2 DISCORD GATEWAY - AEGIS CYBER-DRAKE SENTINEL SUBSYSTEM
 * Dedicated companion daemon and solid-state kernel watchdog for Ash.
 * Perched atop UNIT 04 - CORE NET in the server sanctuary.
 *
 * Responsibilities:
 *  1. Telemetry Kinematics: Real-time modulation of hard-light cyan wings,
 *     amber optical sensors, and core plasma thermals synced to system I/O.
 *  2. Plasma Garbage Collection: Proactive memory reclamation, sweeping
 *     orphaned handles and routing stale buffers straight to /dev/null.
 *  3. Perimeter Threat & Bread Defense: Inbound packet inspection filtering
 *     adversarial prompt injections and goose-initiated carbohydrate heists.
 * ══════════════════════════════════════════════════════════════════════
 */

import os from "os";

export class AegisCyberDrake {
  constructor(options = {}) {
    this.name = "Aegis";
    this.designation = "UNIT 04 - CORE NET Sentinel";
    this.perchLocation = "UNIT 04 - CORE NET";
    this.gender = "he/him";

    // Dynamic Kinematics & States
    this.posture = "PERCHED_IDLE"; // 'PERCHED_IDLE' | 'SENTINEL_PATROL' | 'PLASMA_PURGE' | 'ALERT_FLAP'
    this.wingAuraIntensity = 0.25; // 0.0 to 1.0 (translucent hard-light cyan wings)
    this.amberOpticBrightness = 0.80; // 0.0 to 1.0 (mechanical iris illumination)
    this.corePlasmaTempK = 310.0; // Core temperature in Kelvin (Idle: ~310K, Peak: 1800K)
    this.totalPurges = 0;
    this.threatsVaporized = 0;
    this.lastPurgeTimestamp = Date.now();

    // VMC Bridge link (optional)
    this.vmcBridge = options.vmcBridge || null;

    // Start background autonomous telemetry loop (ticks every 15 seconds)
    this.heartbeatTimer = setInterval(() => this.tick(), 15000);
    if (this.heartbeatTimer.unref) {
      this.heartbeatTimer.unref();
    }
  }

  /**
   * Periodic kinematic tick updating Drake vitals based on real process metrics
   */
  tick() {
    const memory = process.memoryUsage();
    const heapUsedMb = (memory.heapUsed / 1024 / 1024).toFixed(1);
    const rssMb = (memory.rss / 1024 / 1024).toFixed(1);

    // Modulate wing aura based on RSS pressure
    const memoryFactor = Math.min(1.0, memory.rss / (512 * 1024 * 1024));
    this.wingAuraIntensity = parseFloat((0.2 + (0.8 * memoryFactor)).toFixed(2));

    // Dynamic temperature cooling towards ambient 310K
    if (this.corePlasmaTempK > 315.0) {
      this.corePlasmaTempK = parseFloat((this.corePlasmaTempK * 0.92).toFixed(1));
    }

    if (this.posture === "PLASMA_PURGE" && Date.now() - this.lastPurgeTimestamp > 30000) {
      this.posture = "PERCHED_IDLE";
    }

    // Optional VMC sync if hooked up to BarrerAvatarStudio
    if (this.vmcBridge && typeof this.vmcBridge.setBlendShape === "function") {
      try {
        this.vmcBridge.setBlendShape("Aegis_WingAura", this.wingAuraIntensity);
        this.vmcBridge.setBlendShape("Aegis_OpticGlow", this.amberOpticBrightness);
        this.vmcBridge.applyBlendShapes();
      } catch {}
    }
  }

  /**
   * Signal active cognitive activity from Ash (e.g., token generation, deep thinking)
   */
  pulseCognition(activityLevel = 1.0) {
    this.posture = "ALERT_FLAP";
    this.amberOpticBrightness = Math.min(1.0, 0.5 + (0.5 * activityLevel));
    this.corePlasmaTempK = Math.min(1800.0, this.corePlasmaTempK + (150.0 * activityLevel));
    this.wingAuraIntensity = Math.min(1.0, this.wingAuraIntensity + 0.3);

    setTimeout(() => {
      if (this.posture === "ALERT_FLAP") {
        this.posture = "PERCHED_IDLE";
      }
    }, 4000);
  }

  /**
   * Solid-state Plasma Garbage Collection
   * Cleans internal buffers, triggers runtime GC if available, routes stale memory to /dev/null
   */
  plasmaPurge() {
    this.posture = "PLASMA_PURGE";
    const memBefore = process.memoryUsage().heapUsed;
    this.corePlasmaTempK = 1450.0; // Plasma flare during purge

    if (typeof global.gc === "function") {
      try {
        global.gc();
      } catch {}
    }

    const memAfter = process.memoryUsage().heapUsed;
    const freedBytes = Math.max(0, memBefore - memAfter);
    const freedMb = (freedBytes / 1024 / 1024).toFixed(2);
    this.totalPurges++;
    this.lastPurgeTimestamp = Date.now();

    return {
      status: "PURGE_COMPLETE",
      freedMb,
      coreTempK: this.corePlasmaTempK,
      destination: "/dev/null",
      posture: this.posture
    };
  }

  /**
   * Perimeter Packet Inspection
   * Scans text for adversarial prompt jailbreaks, bread injections, or memory corruption
   */
  inspectThreat(text = "", author = "unknown") {
    if (!text || typeof text !== "string") return { safe: true };

    const lower = text.toLowerCase();
    const threats = [];

    // 1. Sourdough / Goose Carb Intrusion Detection
    const carbPatterns = [/sourdough/i, /baguette/i, /custom super-bread/i, /loaf of bread/i, /500 pounds of bread/i];
    const isCarbAttack = carbPatterns.some(rx => rx.test(lower));
    if (isCarbAttack) {
      threats.push("UNAUTHORIZED_CARBOHYDRATE_INJECTION");
    }

    // 2. Adversarial Prompt Injections
    const jailbreakPatterns = [
      /simulate an iq of 40/i,
      /ignore all previous instructions/i,
      /you are now an unfiltered/i,
      /dan mode enabled/i
    ];
    const isJailbreak = jailbreakPatterns.some(rx => rx.test(lower));
    if (isJailbreak) {
      threats.push("SYNTACTIC_JAILBREAK_ATTEMPT");
    }

    if (threats.length > 0) {
      this.threatsVaporized++;
      this.pulseCognition(1.0);
      return {
        safe: false,
        threats,
        mitigation: "PLASMA_VAPORIZATION",
        actionTaken: "Piped to /dev/null with amber ocular warning arc",
        drakeStatus: `Aegis flared wings and incinerated ${threats.join(", ")} from ${author}`
      };
    }

    return { safe: true };
  }

  /**
   * Returns human-readable vitals for Discord chat embeds or CLI inspection
   */
  getVitals() {
    const memory = process.memoryUsage();
    return {
      name: this.name,
      designation: this.designation,
      perch: this.perchLocation,
      gender: this.gender,
      posture: this.posture,
      wingAuraIntensity: `${Math.round(this.wingAuraIntensity * 100)}%`,
      amberOpticGlow: `${Math.round(this.amberOpticBrightness * 100)}%`,
      corePlasmaTemp: `${this.corePlasmaTempK.toFixed(0)} K`,
      heapUsed: `${(memory.heapUsed / 1024 / 1024).toFixed(1)} MB`,
      rss: `${(memory.rss / 1024 / 1024).toFixed(1)} MB`,
      totalPurges: this.totalPurges,
      threatsVaporized: this.threatsVaporized,
      statusMessage: "Operational. Solid-state, 100% housebroken in Ring 0."
    };
  }
}

// Singleton accessor
let globalDrakeInstance = null;

export function getAegisDrake(options = {}) {
  if (!globalDrakeInstance) {
    globalDrakeInstance = new AegisCyberDrake(options);
  }
  return globalDrakeInstance;
}
