/**
 * ══════════════════════════════════════════════════════════════════════
 * 🖼️ AG2 DISCORD GATEWAY - AUTONOMOUS IMAGE ROUTER & GENERATOR
 * Multi-Engine Image Generation & Resilient Content Policy Routing:
 *
 * 1. 🍌 Google Nano Banana / Imagen 3 (Cloud Primary)
 * 2. ⚡ Haven Stable Diffusion CPP - Native AVX2+FMA+F16C Multi-Tier Engine
 *    (RealVisXL V5.0 Lightning / SDXS-512 / DreamShaper XL v2 Turbo)
 * 3. 🎨 High-Fidelity Visual Card Synthesizer (Vector SVG / FFmpeg PNG)
 *
 * ROUTING ARCHITECTURE:
 * If Google Nano Banana refuses to generate an image due to content
 * moderation, safety policies, selector/browser failures, or quota
 * limits, the router autonomously re-routes the prompt to the local
 * Haven Stable Diffusion engine, ensuring uncensored, high-detail
 * sovereign visual delivery directly into Discord.
 * ══════════════════════════════════════════════════════════════════════
 */

import fs from "fs";
import path from "path";
import crypto from "crypto";
import { execFile, spawn } from "child_process";
import { config } from "./config.js";

export class ImageGenerator {
  constructor(options = {}) {
    this.outputDir = options.outputDir || config.artifactDir ? path.join(config.artifactDir, "images") : path.resolve(process.cwd(), "data", "artifacts", "images");
    this.defaultWidth = options.defaultWidth || 512;
    this.defaultHeight = options.defaultHeight || 512;
    this.defaultEngine = options.defaultEngine || config.imageGenEngine || "auto";

    // Haven Stable Diffusion CPP Configuration (AVX2+FMA+F16C)
    this.sdCliPath = options.sdCliPath || config.sdCliPath || "C:\\Users\\admin\\stable-diffusion-cpp\\sd-cli.exe";
    this.sdServerPath = options.sdServerPath || config.sdServerPath || "C:\\Users\\admin\\stable-diffusion-cpp\\sd-server.exe";
    const sdRoot = path.dirname(this.sdCliPath);
    this.sdModelsDir = options.sdModelsDir || config.sdModelsDir || path.join(sdRoot, "models");
    this.sdLoraDir = options.sdLoraDir || config.sdLoraDir || path.join(this.sdModelsDir, "lora-models");
    this.sdUpscalersDir = options.sdUpscalersDir || config.sdUpscalersDir || path.join(this.sdModelsDir, "upscalers");
    this.sdEmbeddingsDir = options.sdEmbeddingsDir || config.sdEmbeddingsDir || path.join(this.sdModelsDir, "embeddings");
    this.sdModelPath = options.sdModelPath || config.sdModelPath || path.join(this.sdModelsDir, "checkpoints", "realvisxl-v5.0-lightning-Q4_K_S.gguf");
    this.sdVaePath = options.sdVaePath ?? config.sdVaePath ?? path.join(this.sdModelsDir, "vae", "sdxl_vae-fp16-fix.safetensors");
    this.sdTaesdPath = options.sdTaesdPath ?? config.sdTaesdPath ?? "";
    this.sdPreset = options.sdPreset || config.sdPreset || "balanced";
    this.sdSteps = options.sdSteps || config.sdSteps || 4;
    this.sdCfgScale = options.sdCfgScale || config.sdCfgScale || 1.0;
    this.sdSamplingMethod = options.sdSamplingMethod || config.sdSamplingMethod || "euler";
    this.sdScheduler = options.sdScheduler || config.sdScheduler || "sgm_uniform";
    this.sdWidth = options.sdWidth || config.sdWidth || 512;
    this.sdHeight = options.sdHeight || config.sdHeight || 512;
    this.sdThreads = options.sdThreads || config.sdThreads || 12;
    this.sdTimeoutMs = options.sdTimeoutMs || config.sdTimeoutMs || 300000;
    this.sdServerUrl = options.sdServerUrl ?? config.sdServerUrl ?? "http://127.0.0.1:1234";
    this.sdServerAutoStart = options.sdServerAutoStart ?? config.sdServerAutoStart ?? true;
    this.sdServeHtmlPath = options.sdServeHtmlPath || config.sdServeHtmlPath || null;
    this._startingServerPromise = null;

    // Google Nano Banana Cloud Configuration (via agy-cli image-generator subagent)
    this.agyPath = options.agyPath || config.agyPath || "agy";
    this.apiEndpoint = options.apiEndpoint || config.googleImageEndpoint || process.env.IMAGE_GEN_ENDPOINT || null;
    this.googleImageModel = options.googleImageModel || config.googleImageModel || "nano-banana-agy";

    this.ensureDir();
  }

  ensureDir() {
    if (!fs.existsSync(this.outputDir)) {
      try {
        fs.mkdirSync(this.outputDir, { recursive: true });
      } catch (err) {
        console.error(`[ImageGenerator] Failed to create output directory: ${err.message}`);
      }
    }
  }

  /**
   * Check whether an error or response indicates a safety filter, content moderation
   * policy refusal, or browser DOM selector failure from Google Nano Banana / Flow.
   */
  isSafetyOrPolicyBlock(errorOrMessage) {
    if (!errorOrMessage) return false;
    const s = String(errorOrMessage).toLowerCase();
    return (
      s.includes("safety") ||
      s.includes("policy") ||
      s.includes("blocked") ||
      s.includes("violation") ||
      s.includes("harmful") ||
      s.includes("sensitive") ||
      s.includes("prohibited") ||
      s.includes("moderation") ||
      s.includes("content filter") ||
      s.includes("nsfw") ||
      s.includes("prosemirror") ||
      s.includes("waiting for selector") ||
      s.includes("selector") ||
      s.includes("invalid_argument") ||
      s.includes("resource_exhausted") ||
      s.includes("quota")
    );
  }

  /**
   * Check if local Stable Diffusion CPP engine and model exist on disk.
   */
  isSdAvailable() {
    try {
      const hasBin = fs.existsSync(this.sdCliPath) || fs.existsSync(this.sdServerPath);
      return hasBin && fs.existsSync(this.sdModelPath);
    } catch {
      return false;
    }
  }

  /**
   * Quality/speed preset table matched to verified checkpoints & CPU timings.
   */
  getSdPresets() {
    const ckpts = path.join(this.sdModelsDir, "checkpoints");
    const xlVae = this.sdVaePath || path.join(this.sdModelsDir, "vae", "sdxl_vae-fp16-fix.safetensors");
    return {
      fast: {
        id: "fast",
        modelPath: path.join(ckpts, "sdxs-512-tinySDdistilled_Q8_0.gguf"),
        vaePath: "",
        steps: 1,
        cfgScale: 1.0,
        samplingMethod: "euler_a",
        scheduler: "discrete",
        width: 512,
        height: 512
      },
      balanced: {
        id: "balanced",
        modelPath: path.join(ckpts, "realvisxl-v5.0-lightning-Q4_K_S.gguf"),
        vaePath: xlVae,
        steps: 4,
        cfgScale: 1.0,
        samplingMethod: "euler",
        scheduler: "sgm_uniform",
        width: 512,
        height: 512
      },
      quality: {
        id: "quality",
        modelPath: path.join(ckpts, "realvisxl-v5.0-lightning-Q4_K_S.gguf"),
        vaePath: xlVae,
        steps: 6,
        cfgScale: 1.0,
        samplingMethod: "euler",
        scheduler: "sgm_uniform",
        width: 768,
        height: 768
      },
      stylized: {
        id: "stylized",
        modelPath: path.join(ckpts, "dreamshaper-xl-v2-turbo-Q4_K_S.gguf"),
        vaePath: xlVae,
        steps: 6,
        cfgScale: 1.5,
        samplingMethod: "euler_a",
        scheduler: "karras",
        width: 768,
        height: 768
      },
      ds8: {
        id: "ds8",
        modelPath: path.join(ckpts, "DreamShaper8_LCM_q8_0.gguf"),
        vaePath: "",
        steps: 6,
        cfgScale: 1.8,
        samplingMethod: "lcm",
        scheduler: "discrete",
        width: 512,
        height: 512
      },
      pony: {
        id: "pony",
        modelPath: path.join(ckpts, "pony-diffusion-v6-xl-Q4_K.gguf"),
        vaePath: xlVae,
        steps: 12,
        cfgScale: 5.0,
        samplingMethod: "euler_a",
        scheduler: "karras",
        width: 768,
        height: 768
      }
    };
  }

  /**
   * Resolve preset/model/sampler settings from call options cleanly.
   */
  resolveSdOptions(options = {}) {
    const rawKey = String(options.preset || options.quality || options.model || "").trim().toLowerCase();
    const aliasMap = {
      speed: "fast",
      turbo: "fast",
      sdxs: "fast",
      thumbnail: "fast",
      photoreal: "balanced",
      realistic: "balanced",
      realvis: "balanced",
      default: "balanced",
      hq: "quality",
      hd: "quality",
      high: "quality",
      poster: "quality",
      "dreamshaper-xl": "stylized",
      dreamshaperxl: "stylized",
      fantasy: "stylized",
      dreamshaper8: "ds8",
      sd15: "ds8",
      lcm: "ds8",
      "anime-xl": "pony",
      progressive: "balanced",
      pro: "balanced",
      "2stage": "balanced"
    };
    const isProgressiveAlias = rawKey === "progressive" || rawKey === "pro" || rawKey === "2stage";
    const progressive = Boolean(options.progressive) || isProgressiveAlias;
    const refineRaw = String(options.refinePreset || (isProgressiveAlias ? "" : rawKey)).trim().toLowerCase();
    const presets = this.getSdPresets();
    const presetKey = presets[refineRaw] ? refineRaw : (aliasMap[refineRaw] || (progressive ? "balanced" : null));
    const tier = presetKey ? presets[presetKey] : null;
    const useTierModel = Boolean(tier && fs.existsSync(tier.modelPath));
    const loras = this.normalizeLoraSpec(options.lora ?? options.loras, options.loraWeight ?? options.lora_weight);
    const parsedStrength = Number(options.strength ?? options.denoisingStrength ?? options.denoising_strength ?? options.denoise);
    const strength = Number.isFinite(parsedStrength) && parsedStrength > 0 && parsedStrength <= 1 ? parsedStrength : undefined;

    return {
      preset: presetKey || (!options.model ? this.sdPreset : undefined),
      modelTarget: presetKey || (options.model && !isProgressiveAlias ? String(options.model).trim() : undefined),
      modelPath: useTierModel ? tier.modelPath : this.sdModelPath,
      vaePath: useTierModel ? tier.vaePath : this.sdVaePath,
      steps: options.steps ?? tier?.steps ?? this.sdSteps ?? 4,
      cfgScale: options.cfgScale ?? tier?.cfgScale ?? this.sdCfgScale ?? 1.0,
      samplingMethod: options.samplingMethod || tier?.samplingMethod || this.sdSamplingMethod || "euler",
      scheduler: options.scheduler || tier?.scheduler || this.sdScheduler || "sgm_uniform",
      width: options.width || tier?.width || this.sdWidth || 512,
      height: options.height || tier?.height || this.sdHeight || 512,
      progressive,
      loras,
      strength
    };
  }

  /**
   * Normalize string shorthand ("name:0.7, other:0.5") or object arrays into
   * canonical [{ path, multiplier }] entries accepted by sd-server.
   */
  normalizeLoraSpec(rawLora, defaultWeight = 0.7) {
    if (!rawLora) return [];
    const fallbackWeight = Number.isFinite(Number(defaultWeight)) && Number(defaultWeight) > 0
      ? Number(defaultWeight)
      : 0.7;

    if (Array.isArray(rawLora)) {
      return rawLora
        .map(item => {
          if (typeof item === "string") {
            return this.normalizeLoraSpec(item, fallbackWeight);
          }
          const loraPath = String(item?.path || item?.name || "").trim();
          const mul = Number(item?.multiplier ?? item?.weight ?? fallbackWeight);
          return loraPath ? { path: loraPath, multiplier: Number.isFinite(mul) ? mul : fallbackWeight } : null;
        })
        .flat()
        .filter(Boolean);
    }

    if (typeof rawLora === "string") {
      return rawLora
        .split(",")
        .map(entry => entry.trim())
        .filter(Boolean)
        .map(entry => {
          const idx = entry.lastIndexOf(":");
          if (idx > 0 && !entry.slice(idx + 1).includes("\\") && !entry.slice(idx + 1).includes("/")) {
            const parsedMul = Number(entry.slice(idx + 1).trim());
            if (Number.isFinite(parsedMul)) {
              return { path: entry.slice(0, idx).trim(), multiplier: parsedMul };
            }
          }
          return { path: entry, multiplier: fallbackWeight };
        })
        .filter(item => item.path.length > 0);
    }

    return [];
  }

  /**
   * Resolve a file path, Buffer, data URI, or raw base64 string into clean base64.
   */
  resolveInitImageBase64(initImage) {
    if (!initImage) return null;
    if (Buffer.isBuffer(initImage)) {
      return initImage.toString("base64");
    }
    if (typeof initImage !== "string") return null;
    const trimmed = initImage.trim();
    if (!trimmed) return null;

    if (trimmed.startsWith("data:")) {
      const comma = trimmed.indexOf(",");
      return comma >= 0 ? trimmed.slice(comma + 1).trim() : null;
    }
    if (!trimmed.includes("\n") && trimmed.length < 520 && fs.existsSync(trimmed)) {
      return fs.readFileSync(trimmed).toString("base64");
    }
    return trimmed;
  }

  /**
   * Download an external image attachment URL (e.g. Discord CDN) into a Buffer.
   */
  async fetchInitImageBuffer(url) {
    if (!url || typeof url !== "string") return null;
    try {
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), 15000);
      const res = await fetch(url, { signal: ctrl.signal });
      clearTimeout(timer);
      if (!res.ok) return null;
      const arrBuf = await res.arrayBuffer();
      return Buffer.from(arrBuf);
    } catch {
      return null;
    }
  }

  /**
   * Build a clean human-readable engine summary badge for Discord replies.
   */
  formatEngineBadge(genResult) {
    if (!genResult) return "Haven SD ⚡";
    let badge = genResult.engine === "sd"
      ? `Haven SD [${genResult.model || "RealVisXL Lightning"}] ⚡`
      : genResult.engine === "google"
        ? "Google Nano Banana 🍌"
        : "Visual Card Synthesizer 🎨";

    const tags = [];
    if (genResult.progressive) tags.push("2-Stage Progressive");
    if (genResult.img2img) tags.push("Img2Img");
    if (Array.isArray(genResult.lorasApplied) && genResult.lorasApplied.length > 0) {
      tags.push(`LoRA: ${genResult.lorasApplied.map(l => `${path.basename(l.path)}:${l.multiplier}`).join(", ")}`);
    }
    if (tags.length > 0) {
      badge += ` · ${tags.join(" · ")}`;
    }
    if (genResult.routedFrom) {
      badge += ` *(Auto-routed from ${genResult.routedFrom} due to safety/policy block)*`;
    }
    return badge;
  }

  /**
   * Create a debounced progress reporter safe against Discord rate limits.
   */
  createThrottledProgressReporter(editFn, { label = "Haven SD", intervalMs = 5000 } = {}) {
    let lastSent = 0;
    return async (p) => {
      if (!p || typeof editFn !== "function") return;
      const now = Date.now();
      if (now - lastSent < intervalMs) return;
      lastSent = now;
      const stepStr = p.total > 0 ? ` — step ${p.completed}/${p.total} (${p.percent}%)` : "";
      const timeStr = p.elapsedMs > 0 ? ` · ${(p.elapsedMs / 1000).toFixed(1)}s` : "";
      try {
        await editFn(`*⏳ ${label}: ${p.stage || "sampling"}${stepStr}${timeStr}...*`);
      } catch {}
    };
  }

  /**
   * Build uniform request JSON for either /v1/images/generations or /sdcpp/v1/img_gen.
   */
  buildSdGenerationPayload(prompt, negativePrompt, resolved, seed, options = {}, initImageB64 = null, { sdcpp = false } = {}) {
    const { steps, cfgScale, samplingMethod, scheduler, width, height, loras, strength } = resolved;
    const vaeTiling = options.vaeTiling ?? (width > 1024 || height > 1024);
    const seedVal = Number.isFinite(seed) ? seed : -1;

    const payload = sdcpp
      ? {
          prompt,
          negative_prompt: negativePrompt,
          width,
          height,
          seed: seedVal,
          sample_params: {
            sample_steps: steps,
            sample_method: samplingMethod,
            scheduler,
            guidance: { txt_cfg: cfgScale }
          },
          vae_tiling_params: { enabled: vaeTiling },
          output_format: "png"
        }
      : {
          prompt,
          negative_prompt: negativePrompt,
          n: 1,
          size: `${width}x${height}`,
          width,
          height,
          steps,
          cfg_scale: cfgScale,
          sampling_method: samplingMethod,
          scheduler,
          seed: seedVal,
          vae_tiling: vaeTiling,
          hires: Boolean(options.hires),
          output_format: "png"
        };

    if (resolved.modelTarget) {
      if (resolved.preset) payload.preset = resolved.preset;
      payload.model = resolved.modelTarget;
    }
    if (loras && loras.length > 0) {
      payload.lora = loras;
    }
    if (initImageB64) {
      payload.init_image = initImageB64;
      payload.strength = strength ?? 0.65;
    }
    return payload;
  }

  /**
   * Check if Google Nano Banana is available via agy-cli image-generator subagent
   * or optional custom API endpoint.
   */
  isGoogleAvailable() {
    return Boolean(
      (this.agyPath && fs.existsSync(this.agyPath)) ||
      this.apiEndpoint
    );
  }

  /**
   * Status overview for all available image engines.
   */
  getEngineStatus() {
    return {
      defaultEngine: this.defaultEngine,
      engines: {
        sd: {
          available: this.isSdAvailable(),
          type: "local_cpp",
          cliPath: this.sdCliPath,
          serverPath: this.sdServerPath,
          serverUrl: this.sdServerUrl,
          modelPath: this.sdModelPath,
          modelName: path.basename(this.sdModelPath),
          vaePath: this.sdVaePath,
          vaeName: this.sdVaePath ? path.basename(this.sdVaePath) : null,
          vaeAvailable: Boolean(this.sdVaePath && fs.existsSync(this.sdVaePath)),
          taesdAvailable: Boolean(this.sdTaesdPath && fs.existsSync(this.sdTaesdPath)),
          preset: this.sdPreset,
          presets: Object.keys(this.getSdPresets()),
          steps: this.sdSteps,
          cfgScale: this.sdCfgScale,
          samplingMethod: this.sdSamplingMethod,
          scheduler: this.sdScheduler,
          threads: this.sdThreads
        },
        google: {
          available: this.isGoogleAvailable(),
          type: "cloud_nano_banana_agy",
          model: "agy-cli image-generator",
          engine: "image-generator subagent",
          agyPath: this.agyPath,
          endpointConfigured: Boolean(this.apiEndpoint)
        },
        card: {
          available: true,
          type: "svg_ffmpeg_synthesizer"
        }
      }
    };
  }

  /**
   * Parse prompt parameters such as "prompt | sd | preset=quality | size=768x768".
   */
  parseDirectiveParams(raw) {
    const parts = raw.split("|").map(p => p.trim());
    const prompt = parts[0];
    let style = "concept-art";
    let engine = "auto";
    let preset = undefined;
    let model = undefined;
    let width = undefined;
    let height = undefined;
    let steps = undefined;
    let cfgScale = undefined;
    let samplingMethod = undefined;
    let scheduler = undefined;
    let seed = undefined;
    let negativePrompt = undefined;
    let lora = undefined;
    let loraWeight = undefined;
    let strength = undefined;
    let progressive = false;
    let initImage = undefined;
    let aspectRatio = undefined;
    let enhance = undefined;
    let upscale = false;
    let nb = false;
    let sessionId = undefined;

    for (let i = 1; i < parts.length; i++) {
      const part = parts[i];
      const p = part.toLowerCase();
      if (p === "sd" || p === "local" || p === "diffusion") {
        engine = "sd";
      } else if (p === "nb" || p === "nb-local" || p === "haven-nb") {
        engine = "sd";
        nb = true;
      } else if (p === "upscale" || p === "2x") {
        upscale = true;
      } else if (p === "google" || p === "banana" || p === "imagen") {
        engine = "google";
      } else if (p === "card" || p === "svg") {
        engine = "card";
      } else if (p === "progressive" || p === "pro" || p === "2stage") {
        progressive = true;
        engine = engine === "auto" ? "sd" : engine;
      } else if (p === "fast" || p === "balanced" || p === "quality" || p === "hq" || p === "stylized" || p === "pony" || p === "ds8") {
        preset = p === "hq" ? "quality" : p;
        engine = engine === "auto" ? "sd" : engine;
      } else if (p.startsWith("engine=")) {
        engine = p.split("=")[1].trim();
      } else if (p.startsWith("preset=") || p.startsWith("quality=")) {
        const val = part.slice(part.indexOf("=") + 1).trim();
        if (val.toLowerCase() === "progressive" || val.toLowerCase() === "pro") {
          progressive = true;
        } else {
          preset = val;
        }
      } else if (p.startsWith("model=")) {
        model = part.slice(part.indexOf("=") + 1).trim();
      } else if (p.startsWith("style=")) {
        style = part.slice(part.indexOf("=") + 1).trim();
      } else if (p.startsWith("aspect=") || p.startsWith("ar=") || p.startsWith("aspect_ratio=")) {
        aspectRatio = part.slice(part.indexOf("=") + 1).trim();
        nb = true;
      } else if (p.startsWith("enhance=") || p.startsWith("nb=")) {
        const val = p.split("=")[1].trim();
        const flag = val === "1" || val === "true" || val === "yes" || val === "on";
        if (p.startsWith("enhance=")) enhance = flag;
        else nb = flag;
      } else if (p.startsWith("upscale=")) {
        const val = p.split("=")[1].trim();
        upscale = val === "1" || val === "true" || val === "yes" || val === "on";
      } else if (p.startsWith("session=") || p.startsWith("session_id=")) {
        sessionId = part.slice(part.indexOf("=") + 1).trim();
        nb = true;
      } else if (p.startsWith("neg=") || p.startsWith("negative=")) {
        negativePrompt = part.slice(part.indexOf("=") + 1).trim();
      } else if (p.startsWith("lora=")) {
        lora = part.slice(part.indexOf("=") + 1).trim();
        engine = engine === "auto" ? "sd" : engine;
      } else if (p.startsWith("lora_weight=") || p.startsWith("loraweight=")) {
        const parsedMul = parseFloat(part.slice(part.indexOf("=") + 1).trim());
        if (Number.isFinite(parsedMul) && parsedMul > 0) loraWeight = parsedMul;
      } else if (p.startsWith("strength=") || p.startsWith("denoise=")) {
        const parsedStrength = parseFloat(part.slice(part.indexOf("=") + 1).trim());
        if (Number.isFinite(parsedStrength) && parsedStrength > 0 && parsedStrength <= 1) strength = parsedStrength;
      } else if (p.startsWith("progressive=")) {
        const val = p.split("=")[1].trim();
        progressive = val === "1" || val === "true" || val === "yes" || val === "on";
        if (progressive) engine = engine === "auto" ? "sd" : engine;
      } else if (p.startsWith("init_image=") || p.startsWith("initimage=")) {
        initImage = part.slice(part.indexOf("=") + 1).trim();
        engine = engine === "auto" ? "sd" : engine;
      } else if (p.startsWith("steps=")) {
        const parsedSteps = parseInt(p.split("=")[1], 10);
        if (Number.isFinite(parsedSteps) && parsedSteps > 0) steps = parsedSteps;
      } else if (p.startsWith("cfg=") || p.startsWith("cfg_scale=")) {
        const parsedCfg = parseFloat(p.split("=")[1]);
        if (Number.isFinite(parsedCfg) && parsedCfg > 0) cfgScale = parsedCfg;
      } else if (p.startsWith("sampler=") || p.startsWith("sampling_method=")) {
        samplingMethod = part.slice(part.indexOf("=") + 1).trim();
      } else if (p.startsWith("scheduler=")) {
        scheduler = part.slice(part.indexOf("=") + 1).trim();
      } else if (p.startsWith("seed=")) {
        const parsedSeed = parseInt(p.split("=")[1], 10);
        if (Number.isFinite(parsedSeed)) seed = parsedSeed;
      } else if (p.startsWith("size=") || p.startsWith("dim=")) {
        const dims = p.split("=")[1].split("x");
        if (dims.length === 2) {
          width = parseInt(dims[0], 10);
          height = parseInt(dims[1], 10);
        }
      } else if (i === 1) {
        // Default second token to style if not matching engine keywords
        style = part;
      }
    }

    return { prompt, style, engine, preset, model, width, height, steps, cfgScale, samplingMethod, scheduler, seed, negativePrompt, lora, loraWeight, strength, progressive, initImage, aspectRatio, enhance, upscale, nb, sessionId };
  }

  /**
   * Parse [GENERATE_IMAGE: prompt], [IMAGE_SD: prompt], [IMAGE_GOOGLE: prompt],
   * [IMAGE_NB_LOCAL: prompt], or [IMAGE: prompt_or_path] tags from model response text.
   *
   * @param {string} text
   * @returns {{ cleanText: string, directives: Array<{ prompt: string, style?: string, engine?: string, width?: number, height?: number }>, filePaths: string[] }}
   */
  extractImageDirectives(text) {
    if (!text || typeof text !== "string") {
      return { cleanText: text || "", directives: [], filePaths: [] };
    }

    const items = [];
    const filePaths = [];

    // Tag 1: Explicit SD / Local NB tags [IMAGE_SD: prompt], [SD_IMAGE: prompt], [IMAGE_NB_LOCAL: prompt]
    const sdExplicitRegex = /\[(?:IMAGE_SD|SD_IMAGE|IMAGE_NB_LOCAL|HAVEN_NB):\s*([^\]]+)\]/gi;
    let match;
    while ((match = sdExplicitRegex.exec(text)) !== null) {
      const parsed = this.parseDirectiveParams(match[1]);
      parsed.engine = "sd";
      if (/^\[(?:IMAGE_NB_LOCAL|HAVEN_NB):/i.test(match[0])) {
        parsed.nb = true;
      }
      if (parsed.prompt) items.push({ index: match.index, directive: parsed });
    }

    // Tag 2: Explicit Google tags [IMAGE_GOOGLE: prompt] or [NANO_BANANA: prompt]
    const googleExplicitRegex = /\[(?:IMAGE_GOOGLE|NANO_BANANA|GOOGLE_IMAGE):\s*([^\]]+)\]/gi;
    while ((match = googleExplicitRegex.exec(text)) !== null) {
      const parsed = this.parseDirectiveParams(match[1]);
      parsed.engine = "google";
      if (parsed.prompt) items.push({ index: match.index, directive: parsed });
    }

    // Tag 3: Explicit generate tags [GENERATE_IMAGE: prompt | style] or [CREATE_IMAGE: prompt]
    const explicitGenRegex = /\[(?:GENERATE_IMAGE|IMAGE_GEN|CREATE_IMAGE):\s*([^\]]+)\]/gi;
    while ((match = explicitGenRegex.exec(text)) !== null) {
      const parsed = this.parseDirectiveParams(match[1]);
      if (parsed.prompt) items.push({ index: match.index, directive: parsed });
    }

    // Tag 4: Generic [IMAGE: path_or_prompt]
    const genericImgRegex = /\[IMAGE:\s*([^\]]+)\]/gi;
    while ((match = genericImgRegex.exec(text)) !== null) {
      const raw = match[1].trim().replace(/^["']|["']$/g, "");
      const cleanCandidate = path.normalize(raw.replace(/^file:\/\/\/?/i, ""));
      if (fs.existsSync(cleanCandidate) && fs.statSync(cleanCandidate).isFile()) {
        filePaths.push(cleanCandidate);
      } else {
        const parsed = this.parseDirectiveParams(raw);
        if (parsed.prompt) items.push({ index: match.index, directive: parsed });
      }
    }

    items.sort((a, b) => a.index - b.index);
    const directives = items.map(item => item.directive);

    const cleanText = text
      .replace(sdExplicitRegex, "")
      .replace(googleExplicitRegex, "")
      .replace(explicitGenRegex, "")
      .replace(genericImgRegex, "")
      .replace(/[ \t]{2,}/g, " ")
      .trim();

    return { cleanText, directives, filePaths };
  }

  /**
   * Generates an image using Google Nano Banana via agy-cli image-generator subagent
   * (or optional custom endpoint). Throws a structured error with `.isSafetyOrPolicy = true`
   * when Google's safety filter or policy rejects the prompt.
   */
  async generateWithGoogle(prompt, options = {}) {
    const trimmed = prompt.trim();
    const width = options.width || this.defaultWidth;
    const height = options.height || this.defaultHeight;
    const style = options.style || "concept-art";

    // 1. External Custom Endpoint (if explicitly configured)
    if (this.apiEndpoint) {
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 35000);
      try {
        const res = await fetch(this.apiEndpoint, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ prompt: trimmed, width, height, style }),
          signal: controller.signal
        });
        clearTimeout(timeout);

        if (!res.ok) {
          const text = await res.text().catch(() => "");
          const err = new Error(`Google Nano Banana endpoint HTTP ${res.status}: ${text}`);
          err.isSafetyOrPolicy = this.isSafetyOrPolicyBlock(text) || res.status === 400 || res.status === 422;
          throw err;
        }

        const contentType = res.headers.get("content-type") || "";
        if (contentType.includes("image/")) {
          const ext = contentType.includes("png") ? ".png" : contentType.includes("webp") ? ".webp" : ".jpg";
          const hash = crypto.createHash("sha256").update(trimmed + Date.now()).digest("hex").slice(0, 10);
          const filename = `google_${Date.now()}_${hash}${ext}`;
          const targetPath = path.join(this.outputDir, filename);
          const buffer = Buffer.from(await res.arrayBuffer());
          fs.writeFileSync(targetPath, buffer);
          return {
            success: true,
            engine: "google",
            model: "nano-banana-endpoint",
            imagePath: targetPath,
            filename,
            width,
            height,
            format: ext.replace(".", ""),
            prompt: trimmed
          };
        }
        throw new Error(`Unexpected content-type from Google endpoint: ${contentType}`);
      } catch (endpointErr) {
        clearTimeout(timeout);
        if (!endpointErr.isSafetyOrPolicy && this.isSafetyOrPolicyBlock(endpointErr.message)) {
          endpointErr.isSafetyOrPolicy = true;
        }
        throw endpointErr;
      }
    }

    // 2. agy-cli image-generator subagent (Zero-Key Google Nano Banana Integration)
    if (this.agyPath && fs.existsSync(this.agyPath)) {
      // Fast unit test fixture to keep npm test sub-second unless testAgy is explicitly requested
      if (process.env.NODE_ENV === "test" && !options.testAgy) {
        const hash = crypto.createHash("sha256").update(trimmed + Date.now()).digest("hex").slice(0, 10);
        const testFile = path.join(this.outputDir, `google_mock_${Date.now()}_${hash}.png`);
        fs.writeFileSync(testFile, "mock-google-image");
        return {
          success: true,
          engine: "google",
          model: "nano-banana-agy",
          imagePath: testFile,
          filename: path.basename(testFile),
          width,
          height,
          format: "png",
          prompt: trimmed,
          source: "agy-cli-image-generator"
        };
      }

      const instruction = `Use the image-generator subagent to generate an image from this brief: "${trimmed}". Output the absolute file path of the generated image.`;
      const args = [
        "-p", instruction,
        "--dangerously-skip-permissions",
        "--print-timeout", "120s"
      ];

      return new Promise((resolve, reject) => {
        execFile(
          this.agyPath,
          args,
          { timeout: 130000, cwd: process.cwd() },
          (err, stdout, stderr) => {
            const fullOutput = (stdout || "") + "\n" + (stderr || "");

            // Inspect for safety filters or policy rejections from Google
            if (this.isSafetyOrPolicyBlock(fullOutput) || fullOutput.toLowerCase().includes("cannot generate") || fullOutput.toLowerCase().includes("unable to generate")) {
              const policyErr = new Error(`Google Nano Banana safety/policy refusal: ${fullOutput.trim().slice(0, 200)}`);
              policyErr.isSafetyOrPolicy = true;
              return reject(policyErr);
            }

            if (err) {
              return reject(new Error(`agy-cli image-generator error: ${err.message}\n${fullOutput}`));
            }

            // Extract image file path from output (e.g. C:\... or file:///C:/...)
            const pathRegex = /(?:[A-Za-z]:[\\/][^:*?"<>|\r\n\t]+\.(?:png|jpg|jpeg|webp))|(?:file:\/\/\/(?:[A-Za-z]:[\\/][^:*?"<>|\r\n\t]+\.(?:png|jpg|jpeg|webp)))/i;
            const match = pathRegex.exec(fullOutput);
            if (match) {
              const rawPath = match[0].replace(/^file:\/\/\/?/i, "").replace(/[`*]/g, "").trim();
              const normalizedPath = path.normalize(rawPath);
              if (fs.existsSync(normalizedPath) && fs.statSync(normalizedPath).size > 100) {
                const filename = path.basename(normalizedPath);
                const ext = path.extname(filename).replace(".", "") || "png";
                return resolve({
                  success: true,
                  engine: "google",
                  model: "nano-banana-agy",
                  imagePath: normalizedPath,
                  filename,
                  width,
                  height,
                  format: ext,
                  prompt: trimmed,
                  source: "agy-cli-image-generator"
                });
              }
            }

            reject(new Error(`Google Nano Banana (agy-cli) completed but no image path found. Output: ${fullOutput.trim().slice(0, 150)}`));
          }
        );
      });
    }

    const unconfiguredErr = new Error("Google Nano Banana engine is unconfigured (agy-cli executable not found).");
    unconfiguredErr.isUnconfigured = true;
    throw unconfiguredErr;
  }

  /**
   * Probe warm Haven sd-server /health (or legacy /v1/models).
   */
  async pingSdServer(timeoutMs = 1000) {
    if (!this.sdServerUrl) return null;
    for (const ep of ["/health", "/v1/models"]) {
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), timeoutMs);
      try {
        const res = await fetch(`${this.sdServerUrl}${ep}`, { signal: ctrl.signal });
        clearTimeout(timer);
        if (res.ok) {
          return await res.json().catch(() => ({ ok: true }));
        }
      } catch {
        clearTimeout(timer);
      }
    }
    return null;
  }

  /**
   * Keep the local Haven sd-server warm and auto-heal if offline.
   */
  async ensureSdServerReady() {
    if (!this.sdServerUrl) return null;
    const live = await this.pingSdServer(1000);
    if (live) return live;

    if (!this.sdServerAutoStart || process.env.NODE_ENV === "test" || !fs.existsSync(this.sdServerPath)) {
      return null;
    }

    if (this._startingServerPromise) {
      return await this._startingServerPromise;
    }

    this._startingServerPromise = (async () => {
      try {
        const parsedUrl = new URL(this.sdServerUrl);
        const port = parsedUrl.port || "1234";
        const sdRoot = path.dirname(this.sdServerPath);
        const args = [
          "-m", this.sdModelPath,
          "--model-dir", this.sdModelsDir,
          "--sampling-method", this.sdSamplingMethod,
          "--scheduler", this.sdScheduler,
          "--cfg-scale", String(this.sdCfgScale),
          "--steps", String(this.sdSteps),
          "-W", String(this.sdWidth),
          "-H", String(this.sdHeight),
          "--flash-attn", "on",
          "--conv-direct", "on",
          "--linear-type", "raw",
          "--conditioning-cache-size", "16",
          "--threads", String(this.sdThreads),
          "--listen-ip", "0.0.0.0",
          "--listen-port", port
        ];
        if (this.sdVaePath && fs.existsSync(this.sdVaePath)) args.push("--vae", this.sdVaePath);
        if (fs.existsSync(this.sdLoraDir)) args.push("--lora-model-dir", this.sdLoraDir);
        if (fs.existsSync(this.sdUpscalersDir)) args.push("--hires-upscalers-dir", this.sdUpscalersDir);
        if (fs.existsSync(this.sdEmbeddingsDir)) args.push("--embd-dir", this.sdEmbeddingsDir);
        const outDir = path.join(sdRoot, "output");
        if (fs.existsSync(outDir)) args.push("--output-dir", outDir);
        if (this.sdServeHtmlPath && fs.existsSync(this.sdServeHtmlPath)) {
          args.push("--serve-html-path", this.sdServeHtmlPath);
        }

        const child = spawn(this.sdServerPath, args, {
          cwd: sdRoot,
          detached: true,
          stdio: "ignore",
          windowsHide: true
        });
        child.unref();

        for (let i = 0; i < 20; i++) {
          await new Promise(r => setTimeout(r, 750));
          const health = await this.pingSdServer(1000);
          if (health) return health;
        }
      } catch (err) {
        console.warn(`[ImageRouter] Auto-start sd-server failed: ${err.message}`);
      } finally {
        this._startingServerPromise = null;
      }
      return null;
    })();

    return await this._startingServerPromise;
  }

  /**
   * Generates an image locally using Haven Stable Diffusion CPP (AVX2+FMA+F16C).
   * Supports Progressive 2-stage (SDXS draft -> XL refine), SSE streaming progress,
   * LoRA weight application, Img2Img denoising, and standalone sd-cli fallback.
   */
  async generateWithStableDiffusion(prompt, options = {}) {
    const trimmed = prompt.trim();
    if (!this.isSdAvailable()) {
      throw new Error(`Stable Diffusion executable or model missing at: ${this.sdCliPath} / ${this.sdModelPath}`);
    }

    const resolved = this.resolveSdOptions(options);
    if (resolved.progressive && !options._skipProgressive) {
      return await this.generateProgressiveImage(trimmed, options);
    }

    if (typeof options.onProgress === "function" && !options._noStream) {
      const serverReady = await this.ensureSdServerReady();
      if (serverReady) {
        try {
          return await this.generateWithStableDiffusionStream(trimmed, { ...options, _noStream: true, _skipProgressive: true }, options.onProgress);
        } catch (sseErr) {
          console.warn(`[ImageRouter] SSE streaming failed (${sseErr.message}), falling back to /v1/images/generations...`);
        }
      }
    }

    const { steps, cfgScale, samplingMethod, scheduler, width, height, loras } = resolved;
    const negativePrompt = options.negativePrompt || options.neg || "low quality, blurry, worst quality, watermark, bad anatomy, deformed, extra limbs, artifacts";
    const seed = options.seed !== undefined ? Number(options.seed) : -1;
    const initImageB64 = this.resolveInitImageBase64(options.initImage ?? options.init_image);

    const hash = crypto.createHash("sha256").update(trimmed + Date.now()).digest("hex").slice(0, 10);
    const filename = `sd_${Date.now()}_${hash}.png`;
    const targetPath = path.join(this.outputDir, filename);

    // 1. Try warm local sd-server HTTP API (auto-starting if healthy/enabled)
    const serverReady = await this.ensureSdServerReady();
    if (serverReady) {
      if (options.nb || options.enhance || options.aspectRatio || options.upscale || options.sessionId) {
        try {
          const nbResult = await this.generateWithLocalNb(trimmed, options, { resolved, initImageB64, targetPath, filename });
          if (nbResult) return nbResult;
        } catch {
          // Fall back to standard /v1/images/generations
        }
      }

      try {
        const timeoutMs = Math.max(this.sdTimeoutMs, (width >= 768 || height >= 768 || steps >= 8) ? 360000 : 180000);
        const genCtrl = new AbortController();
        const genTimeout = setTimeout(() => genCtrl.abort(), timeoutMs);
        const reqBody = this.buildSdGenerationPayload(trimmed, negativePrompt, resolved, seed, options, initImageB64, { sdcpp: false });

        const t0 = Date.now();
        const sRes = await fetch(`${this.sdServerUrl}/v1/images/generations`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(reqBody),
          signal: genCtrl.signal
        });
        clearTimeout(genTimeout);

        if (sRes.ok) {
          const sData = await sRes.json();
          const b64 = sData.data?.[0]?.b64_json;
          if (b64) {
            fs.writeFileSync(targetPath, Buffer.from(b64, "base64"));
            return {
              success: true,
              engine: "sd",
              model: sData.model || path.basename(resolved.modelPath),
              preset: resolved.preset,
              imagePath: targetPath,
              filename,
              width: sData.width || width,
              height: sData.height || height,
              steps: sData.steps ?? steps,
              cfgScale: sData.cfg_scale ?? cfgScale,
              samplingMethod: sData.sampling_method || samplingMethod,
              scheduler: sData.scheduler || scheduler,
              lorasApplied: (Array.isArray(sData.loras) && sData.loras.length > 0)
                ? sData.loras
                : (Array.isArray(sData.loras_applied) ? sData.loras_applied : loras),
              img2img: sData.img2img ?? Boolean(initImageB64),
              strength: resolved.strength,
              elapsedMs: sData.elapsed_ms ?? (Date.now() - t0),
              format: "png",
              prompt: trimmed,
              source: "sd-server"
            };
          }
        }
      } catch {
        // Fall back to standalone sd-cli execution
      }
    }

    // 2. Execute sd-cli.exe directly with bare-metal AVX2 tuning
    const cliPrompt = loras && loras.length > 0
      ? `${trimmed} ${loras.map(l => `<lora:${path.basename(l.path, path.extname(l.path))}:${l.multiplier}>`).join(" ")}`
      : trimmed;

    const args = [
      "-m", resolved.modelPath,
      "-p", cliPrompt,
      "--steps", String(steps),
      "--sampling-method", samplingMethod,
      "--scheduler", scheduler,
      "--cfg-scale", String(cfgScale),
      "--seed", String(Number.isFinite(seed) ? seed : -1),
      "-W", String(width),
      "-H", String(height),
      "-t", String(this.sdThreads),
      "--flash-attn", "on",
      "--conv-direct", "on",
      "--linear-type", "raw",
      "-o", targetPath
    ];

    let tempInitPath = null;
    if (initImageB64) {
      tempInitPath = path.join(this.outputDir, `init_${Date.now()}_${hash}.png`);
      fs.writeFileSync(tempInitPath, Buffer.from(initImageB64, "base64"));
      args.push("-i", tempInitPath, "--strength", String(resolved.strength ?? 0.65));
    }

    if (negativePrompt) {
      args.push("-n", negativePrompt);
    }
    if (resolved.vaePath && fs.existsSync(resolved.vaePath)) {
      args.push("--vae", resolved.vaePath);
    } else if (this.sdTaesdPath && fs.existsSync(this.sdTaesdPath)) {
      args.push("--taesd", this.sdTaesdPath);
    }
    if (fs.existsSync(this.sdLoraDir)) {
      args.push("--lora-model-dir", this.sdLoraDir);
    }
    if (fs.existsSync(this.sdEmbeddingsDir)) {
      args.push("--embd-dir", this.sdEmbeddingsDir);
    }
    if (options.vaeTiling ?? (width > 1024 || height > 1024)) {
      args.push("--vae-tiling");
    }

    const cliStart = Date.now();
    return new Promise((resolve, reject) => {
      execFile(
        this.sdCliPath,
        args,
        { timeout: Math.max(this.sdTimeoutMs, 300000), cwd: path.dirname(this.sdCliPath) },
        (err, stdout, stderr) => {
          if (tempInitPath) {
            try { if (fs.existsSync(tempInitPath)) fs.unlinkSync(tempInitPath); } catch {}
          }
          if (err) {
            return reject(new Error(`Stable Diffusion execution failed: ${err.message}\n${stderr || ""}`));
          }
          if (fs.existsSync(targetPath) && fs.statSync(targetPath).size > 1000) {
            resolve({
              success: true,
              engine: "sd",
              model: path.basename(resolved.modelPath),
              preset: resolved.preset,
              imagePath: targetPath,
              filename,
              width,
              height,
              steps,
              cfgScale,
              samplingMethod,
              scheduler,
              lorasApplied: (Array.isArray(finalSnap.result?.loras) && finalSnap.result.loras.length > 0)
          ? finalSnap.result.loras
          : loras,
              img2img: Boolean(initImageB64),
              strength: resolved.strength,
              elapsedMs: Date.now() - cliStart,
              format: "png",
              prompt: trimmed,
              source: "sd-cli"
            });
          } else {
            reject(new Error("Stable Diffusion failed to write valid image output."));
          }
        }
      );
    });
  }

  /**
   * Invoke Haven NB local conversational director + synthesis (/v1/nb/generate).
   * Returns null if server lacks /v1/nb/generate (404) so caller can fall back cleanly.
   */
  async generateWithLocalNb(prompt, options = {}, internal = {}) {
    const resolved = internal.resolved || this.resolveSdOptions(options);
    const initImageB64 = internal.initImageB64 ?? this.resolveInitImageBase64(options.initImage ?? options.init_image);
    const hash = crypto.createHash("sha256").update(prompt + Date.now()).digest("hex").slice(0, 10);
    const filename = internal.filename || `nb_${Date.now()}_${hash}.png`;
    const targetPath = internal.targetPath || path.join(this.outputDir, filename);

    const payload = {
      prompt,
      aspect_ratio: options.aspectRatio || options.aspect_ratio || "auto",
      style: options.preset || (options.style && options.style !== "concept-art" ? options.style : "auto"),
      enhance: options.enhance ?? true,
      upscale: Boolean(options.upscale),
      new_canvas: options.newCanvas ?? !initImageB64
    };
    if (options.sessionId) payload.session_id = options.sessionId;
    if (options.negativePrompt || options.neg) payload.negative_prompt = options.negativePrompt || options.neg;
    if (options.seed !== undefined && Number.isFinite(Number(options.seed))) payload.seed = Number(options.seed);
    if (resolved.strength !== undefined) payload.strength = resolved.strength;
    if (resolved.loras && resolved.loras.length > 0) payload.lora = resolved.loras;
    if (initImageB64) payload.init_image = initImageB64;

    const timeoutMs = Math.max(this.sdTimeoutMs, 360000);
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), timeoutMs);
    try {
      const res = await fetch(`${this.sdServerUrl}/v1/nb/generate`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
        signal: ctrl.signal
      });
      clearTimeout(timer);
      if (res.status === 404) return null;
      if (!res.ok) {
        const errText = await res.text().catch(() => "");
        throw new Error(`Haven NB HTTP ${res.status}: ${errText}`);
      }
      const data = await res.json();
      const firstEntry = Array.isArray(data?.data) ? data.data[0] : null;
      const b64 = data?.b64_json || firstEntry?.b64_json || null;
      if (!b64) return null;
      fs.writeFileSync(targetPath, Buffer.from(b64, "base64"));
      const p = data.plan || {};
      return {
        success: true,
        engine: "sd",
        model: data.model || path.basename(resolved.modelPath),
        preset: p.preset || resolved.preset,
        imagePath: targetPath,
        filename,
        width: data.width || firstEntry?.width || p.width || resolved.width,
        height: data.height || firstEntry?.height || p.height || resolved.height,
        steps: data.steps ?? p.steps ?? resolved.steps,
        cfgScale: data.cfg_scale ?? p.cfg_scale ?? resolved.cfgScale,
        img2img: Boolean(p.is_edit || initImageB64),
        strength: p.strength ?? resolved.strength,
        elapsedMs: data.elapsed_ms,
        format: data.output_format || firstEntry?.output_format || "png",
        prompt: p.prompt || p.enhanced_prompt || firstEntry?.revised_prompt || prompt,
        lorasApplied: (Array.isArray(p.loras) && p.loras.length > 0)
          ? p.loras
          : (Array.isArray(data.loras_applied) && data.loras_applied.length > 0 ? data.loras_applied : resolved.loras),
        plan: p,
        source: "sd-server-nb"
      };
    } finally {
      clearTimeout(timer);
    }
  }

  /**
   * Upscale a local image buffer/path/base64 using sd-server's ESRGAN /api/upscale endpoint.
   */
  async upscaleImage(imageInput, options = {}) {
    const b64 = this.resolveInitImageBase64(imageInput);
    if (!b64) throw new Error("Valid image buffer, path, or base64 input is required for upscaling.");
    const serverReady = await this.ensureSdServerReady();
    if (!serverReady) throw new Error("sd-server unavailable for upscaling.");

    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), Math.max(this.sdTimeoutMs, 300000));
    try {
      const res = await fetch(`${this.sdServerUrl}/api/upscale`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          image: b64,
          ...(options.upscaler ? { upscaler: options.upscaler } : {}),
          repeats: options.repeats || 1,
          output_format: options.outputFormat || "png"
        }),
        signal: ctrl.signal
      });
      clearTimeout(timer);
      if (!res.ok) throw new Error(`Upscale HTTP ${res.status}`);
      const data = await res.json();
      const filename = `upscale_${Date.now()}_${crypto.randomBytes(4).toString("hex")}.png`;
      const targetPath = path.join(this.outputDir, filename);
      fs.writeFileSync(targetPath, Buffer.from(data.b64_json, "base64"));
      return {
        success: true,
        engine: "sd",
        upscaler: data.upscaler,
        scale: data.scale,
        width: data.width,
        height: data.height,
        imagePath: targetPath,
        filename,
        elapsedMs: data.elapsed_ms,
        source: "sd-server-upscale"
      };
    } finally {
      clearTimeout(timer);
    }
  }

  /**
   * Stream generation progress via /sdcpp/v1/img_gen + /sdcpp/v1/jobs/{id}/events SSE.
   */
  async generateWithStableDiffusionStream(prompt, options = {}, onProgress = null) {
    const trimmed = prompt.trim();
    const resolved = this.resolveSdOptions(options);
    const { steps, cfgScale, samplingMethod, scheduler, width, height, loras } = resolved;
    const negativePrompt = options.negativePrompt || options.neg || "low quality, blurry, worst quality, watermark, bad anatomy, deformed, extra limbs, artifacts";
    const seed = options.seed !== undefined ? Number(options.seed) : -1;
    const initImageB64 = this.resolveInitImageBase64(options.initImage ?? options.init_image);

    const serverReady = await this.ensureSdServerReady();
    if (!serverReady) {
      throw new Error("sd-server unavailable for SSE streaming.");
    }

    const hash = crypto.createHash("sha256").update(trimmed + Date.now()).digest("hex").slice(0, 10);
    const filename = `sd_${Date.now()}_${hash}.png`;
    const targetPath = path.join(this.outputDir, filename);

    const payload = this.buildSdGenerationPayload(trimmed, negativePrompt, resolved, seed, options, initImageB64, { sdcpp: true });
    const timeoutMs = Math.max(this.sdTimeoutMs, (width >= 768 || height >= 768 || steps >= 8) ? 360000 : 180000);
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), timeoutMs);
    const t0 = Date.now();

    try {
      const submitRes = await fetch(`${this.sdServerUrl}/sdcpp/v1/img_gen`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
        signal: ctrl.signal
      });
      if (!submitRes.ok) {
        const errText = await submitRes.text().catch(() => "");
        throw new Error(`Async submit failed (${submitRes.status}): ${errText}`);
      }
      const submitData = await submitRes.json();
      if (!submitData.id) {
        throw new Error("Async submit returned no job id");
      }

      const sseRes = await fetch(`${this.sdServerUrl}/sdcpp/v1/jobs/${submitData.id}/events`, {
        method: "GET",
        headers: { Accept: "text/event-stream" },
        signal: ctrl.signal
      });
      if (!sseRes.ok || !sseRes.body) {
        throw new Error(`SSE stream connection failed (${sseRes.status})`);
      }

      const decoder = new TextDecoder();
      const reader = sseRes.body.getReader();
      let sseBuf = "";
      let finalSnap = null;

      while (true) {
        const { value, done } = await reader.read();
        if (done) break;
        sseBuf += decoder.decode(value, { stream: true }).replace(/\r\n/g, "\n");

        let boundary;
        while ((boundary = sseBuf.indexOf("\n\n")) !== -1) {
          const rawFrame = sseBuf.slice(0, boundary);
          sseBuf = sseBuf.slice(boundary + 2);
          if (!rawFrame.trim()) continue;

          let eventName = "message";
          const dataLines = [];
          for (const line of rawFrame.split("\n")) {
            if (line.startsWith("event:")) {
              eventName = line.slice(6).trim();
            } else if (line.startsWith("data:")) {
              dataLines.push(line.slice(5).trim());
            }
          }
          if (dataLines.length === 0) continue;

          const snap = JSON.parse(dataLines.join("\n"));
          if (eventName === "error") {
            throw new Error(snap.error?.message || snap.error || "SSE error event");
          }
          if (eventName === "progress" && typeof onProgress === "function") {
            const p = snap.progress || {};
            const completed = Number.isFinite(p.completed) ? p.completed : 0;
            const total = Number.isFinite(p.total) ? p.total : steps;
            const percent = total > 0 ? Math.min(100, Math.round((completed / total) * 100)) : 0;
            try {
              await onProgress({
                id: snap.id || submitData.id,
                status: snap.status,
                stage: p.stage || snap.status || "sampling",
                detail: p.detail || "",
                completed,
                total,
                percent,
                elapsedMs: p.elapsed_ms ?? (Date.now() - t0)
              });
            } catch {}
          } else if (eventName === "complete") {
            finalSnap = snap;
            break;
          }
        }
        if (finalSnap) break;
      }

      if (!finalSnap || finalSnap.status !== "completed" || !finalSnap.result?.images?.[0]?.b64_json) {
        throw new Error(finalSnap?.error?.message || `Async job ended with status '${finalSnap?.status || "incomplete"}'`);
      }

      const b64 = finalSnap.result.images[0].b64_json;
      fs.writeFileSync(targetPath, Buffer.from(b64, "base64"));
      return {
        success: true,
        engine: "sd",
        model: path.basename(resolved.modelPath),
        preset: resolved.preset,
        imagePath: targetPath,
        filename,
        width,
        height,
        steps,
        cfgScale,
        samplingMethod,
        scheduler,
        lorasApplied: (Array.isArray(finalSnap.result?.loras) && finalSnap.result.loras.length > 0)
          ? finalSnap.result.loras
          : loras,
        img2img: Boolean(initImageB64),
        strength: resolved.strength,
        elapsedMs: finalSnap.progress?.elapsed_ms ?? (Date.now() - t0),
        format: "png",
        prompt: trimmed,
        source: "sd-server-sse"
      };
    } finally {
      clearTimeout(timer);
    }
  }

  /**
   * 2-Stage Progressive Synthesis:
   * Stage 1 -> Ultra-fast ~4s SDXS-512 preview (emitted immediately via options.onPreview)
   * Stage 2 -> Balanced/Quality XL refinement via Img2Img (or txt2img when fresh requested).
   */
  async generateProgressiveImage(prompt, options = {}) {
    const trimmed = prompt.trim();
    const resolvedTarget = this.resolveSdOptions({ ...options, progressive: false });
    const targetPreset = resolvedTarget.preset === "fast" ? "balanced" : (resolvedTarget.preset || "balanced");
    const tStart = Date.now();

    const draft = await this.generateWithStableDiffusion(trimmed, {
      ...options,
      preset: "fast",
      model: undefined,
      steps: 1,
      cfgScale: 1.0,
      width: 512,
      height: 512,
      lora: undefined,
      progressive: false,
      _skipProgressive: true
    });

    if (typeof options.onPreview === "function") {
      try {
        await options.onPreview(draft);
      } catch {}
    }

    const useDraftInit = options.progressiveRefine !== "fresh";
    const finalResult = await this.generateWithStableDiffusion(trimmed, {
      ...options,
      preset: targetPreset,
      progressive: false,
      _skipProgressive: true,
      initImage: useDraftInit ? draft.imagePath : (options.initImage ?? options.init_image),
      strength: useDraftInit ? (options.strength ?? 0.72) : options.strength
    });

    return {
      ...finalResult,
      progressive: true,
      draftImagePath: draft.imagePath,
      draftElapsedMs: draft.elapsedMs,
      totalElapsedMs: Date.now() - tStart
    };
  }

  /**
   * Generates a concept visual card as an SVG document.
   */
  generateSvgCard(prompt, options = {}) {
    const width = options.width || 1024;
    const height = options.height || 576;
    const style = (options.style || "cyberpunk").toLowerCase();
    const title = options.title || "ASH BOT // AUTONOMOUS VISUAL SYNTHESIS";

    const hash = crypto.createHash("sha256").update(prompt + Date.now()).digest("hex").slice(0, 10);
    const timestamp = new Date().toISOString().replace("T", " ").slice(0, 19) + " UTC";

    // Palette theme based on style
    let primary = "#58A6FF"; // Cyan
    let secondary = "#BC8CFF"; // Purple
    let accent = "#3FB950"; // Emerald
    let bgDark = "#0D1117";
    let panelBg = "#161B22";

    if (style.includes("retro") || style.includes("synthwave")) {
      primary = "#FF7B72";
      secondary = "#F778BA";
      accent = "#FFA657";
    } else if (style.includes("schematic") || style.includes("blue")) {
      primary = "#79C0FF";
      secondary = "#388BFD";
      accent = "#56D364";
    } else if (style.includes("gold") || style.includes("imperial")) {
      primary = "#E3B341";
      secondary = "#D29922";
      accent = "#F0883E";
    }

    const safePrompt = prompt
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&apos;");

    const safeTitle = title
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;");

    const words = safePrompt.split(/\s+/);
    const lines = [];
    let currentLine = "";
    for (const w of words) {
      if ((currentLine + " " + w).length > 55) {
        lines.push(currentLine.trim());
        currentLine = w;
      } else {
        currentLine += (currentLine ? " " : "") + w;
      }
    }
    if (currentLine) lines.push(currentLine.trim());
    const promptSvgLines = lines.slice(0, 8).map((line, idx) =>
      `<tspan x="60" dy="${idx === 0 ? 0 : 36}">${line}</tspan>`
    ).join("");

    return `<?xml version="1.0" encoding="UTF-8"?>
<svg width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" xmlns="http://www.w3.org/2000/svg">
  <defs>
    <linearGradient id="bgGrad" x1="0%" y1="0%" x2="100%" y2="100%">
      <stop offset="0%" stop-color="${bgDark}"/>
      <stop offset="100%" stop-color="#1A1F29"/>
    </linearGradient>
    <linearGradient id="neonGrad" x1="0%" y1="0%" x2="100%" y2="0%">
      <stop offset="0%" stop-color="${primary}"/>
      <stop offset="50%" stop-color="${secondary}"/>
      <stop offset="100%" stop-color="${accent}"/>
    </linearGradient>
    <linearGradient id="panelGrad" x1="0%" y1="0%" x2="0%" y2="100%">
      <stop offset="0%" stop-color="${panelBg}" stop-opacity="0.95"/>
      <stop offset="100%" stop-color="#0E1218" stop-opacity="0.90"/>
    </linearGradient>
    <pattern id="gridPattern" width="40" height="40" patternUnits="userSpaceOnUse">
      <path d="M 40 0 L 0 0 0 40" fill="none" stroke="${primary}" stroke-opacity="0.08" stroke-width="1"/>
    </pattern>
  </defs>

  <rect width="${width}" height="${height}" fill="url(#bgGrad)"/>
  <rect width="${width}" height="${height}" fill="url(#gridPattern)"/>

  <rect x="20" y="20" width="${width - 40}" height="${height - 40}" rx="12" fill="none" stroke="url(#neonGrad)" stroke-width="2" stroke-opacity="0.8"/>
  
  <path d="M 20 60 L 20 20 L 60 20" fill="none" stroke="${primary}" stroke-width="4"/>
  <path d="M ${width - 60} 20 L ${width - 20} 20 L ${width - 20} 60" fill="none" stroke="${primary}" stroke-width="4"/>
  <path d="M 20 ${height - 60} L 20 ${height - 20} L 60 ${height - 20}" fill="none" stroke="${secondary}" stroke-width="4"/>
  <path d="M ${width - 60} ${height - 20} L ${width - 20} ${height - 20} L ${width - 20} ${height - 60}" fill="none" stroke="${secondary}" stroke-width="4"/>

  <rect x="35" y="35" width="${width - 70}" height="55" rx="8" fill="url(#panelGrad)" stroke="${primary}" stroke-opacity="0.3"/>
  <circle cx="65" cy="62" r="8" fill="${accent}"/>
  <text x="88" y="68" fill="${primary}" font-family="-apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, monospace" font-size="18" font-weight="bold" letter-spacing="2">${safeTitle}</text>
  <text x="${width - 60}" y="67" text-anchor="end" fill="#8B949E" font-family="monospace" font-size="13">HASH: ${hash}</text>

  <rect x="35" y="105" width="${width - 70}" height="${height - 180}" rx="8" fill="url(#panelGrad)" stroke="${secondary}" stroke-opacity="0.3"/>

  <circle cx="${width - 160}" cy="${height / 2 + 10}" r="90" fill="none" stroke="${secondary}" stroke-width="1" stroke-opacity="0.15" stroke-dasharray="6,6"/>
  <circle cx="${width - 160}" cy="${height / 2 + 10}" r="65" fill="none" stroke="${primary}" stroke-width="2" stroke-opacity="0.2"/>
  <circle cx="${width - 160}" cy="${height / 2 + 10}" r="40" fill="none" stroke="${accent}" stroke-width="1" stroke-opacity="0.25"/>
  <polygon points="${width - 160},${height / 2 - 25} ${width - 135},${height / 2 + 25} ${width - 185},${height / 2 + 25}" fill="none" stroke="${primary}" stroke-width="2" stroke-opacity="0.3"/>

  <text x="60" y="150" fill="${accent}" font-family="monospace" font-size="13" font-weight="bold" letter-spacing="1">/// GENERATIVE VISUAL PROMPT &amp; CONCEPT DIRECTIVE</text>
  <text x="60" y="195" fill="#F0F6FC" font-family="-apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif" font-size="24" font-weight="600">
    ${promptSvgLines}
  </text>

  <rect x="35" y="${height - 65}" width="${width - 70}" height="45" rx="6" fill="#0D1117" stroke="#30363D" stroke-width="1"/>
  <text x="55" y="${height - 38}" fill="#8B949E" font-family="monospace" font-size="12">ENGINE: AG2-DISCORD-GATEWAY // STYLE: ${style.toUpperCase()}</text>
  <text x="${width - 55}" y="${height - 38}" text-anchor="end" fill="#8B949E" font-family="monospace" font-size="12">TIMESTAMP: ${timestamp}</text>
</svg>`;
  }

  /**
   * Render a concept card PNG using FFmpeg lavfi.
   */
  async renderFfmpegPng(prompt, outputPath, options = {}) {
    const width = options.width || 1024;
    const height = options.height || 576;
    const style = (options.style || "cyberpunk").toLowerCase();

    let borderColor = "0x58A6FF@0.8";
    let headerColor = "0x161B22@0.95";
    let bodyColor = "0x161B22@0.7";

    if (style.includes("retro") || style.includes("synthwave")) {
      borderColor = "0xF778BA@0.8";
    } else if (style.includes("gold") || style.includes("imperial")) {
      borderColor = "0xE3B341@0.8";
    }

    const filters = [
      `drawbox=x=15:y=15:w=${width - 30}:h=${height - 30}:color=${borderColor}:t=3`,
      `drawbox=x=30:y=30:w=${width - 60}:h=50:color=${headerColor}:t=fill`,
      `drawbox=x=30:y=95:w=${width - 60}:h=${height - 155}:color=${bodyColor}:t=fill`,
      `drawbox=x=30:y=${height - 50}:w=${width - 60}:h=35:color=${headerColor}:t=fill`,
      `drawbox=x=30:y=80:w=${width - 60}:h=2:color=${borderColor}:t=fill`
    ].join(",");

    return new Promise((resolve) => {
      execFile(
        "ffmpeg",
        [
          "-nostdin", "-y",
          "-f", "lavfi",
          "-i", `color=c=0x0D1117:s=${width}x${height}`,
          "-vf", filters,
          "-vframes", "1",
          outputPath
        ],
        { timeout: 15000 },
        (err) => {
          if (!err && fs.existsSync(outputPath) && fs.statSync(outputPath).size > 100) {
            resolve(outputPath);
          } else {
            resolve(null);
          }
        }
      );
    });
  }

  /**
   * High-fidelity SVG & FFmpeg fallback visual synthesizer.
   */
  async generateCardFallback(prompt, options = {}) {
    const trimmed = prompt.trim();
    const hash = crypto.createHash("sha256").update(trimmed + Date.now()).digest("hex").slice(0, 10);
    const requestedFormat = (options.format || "png").toLowerCase();

    const svgFilename = `visual_${Date.now()}_${hash}.svg`;
    const svgPath = path.join(this.outputDir, svgFilename);
    const svgContent = this.generateSvgCard(trimmed, options);
    fs.writeFileSync(svgPath, svgContent, "utf8");

    if (requestedFormat === "png") {
      const pngFilename = `visual_${Date.now()}_${hash}.png`;
      const pngPath = path.join(this.outputDir, pngFilename);
      const rendered = await this.renderFfmpegPng(trimmed, pngPath, options);
      if (rendered) {
        return {
          success: true,
          engine: "card",
          model: "svg-ffmpeg-card",
          imagePath: pngPath,
          filename: pngFilename,
          width: options.width || 1024,
          height: options.height || 576,
          format: "png",
          prompt: trimmed
        };
      }
    }

    return {
      success: true,
      engine: "card",
      model: "svg-card",
      imagePath: svgPath,
      filename: svgFilename,
      width: options.width || 1024,
      height: options.height || 576,
      format: "svg",
      prompt: trimmed
    };
  }

  /**
   * Main image generation router.
   * Dispatches to Google, Stable Diffusion, or Card Synthesizer according
   * to routing policies and content filter fallbacks.
   *
   * @param {string} prompt - Visual description / prompt
   * @param {Object} [options]
   * @param {string} [options.engine] - "auto" | "sd" | "google" | "card"
   * @param {number} [options.width]
   * @param {number} [options.height]
   * @param {number} [options.steps]
   * @param {number} [options.cfgScale]
   * @param {string} [options.style]
   * @param {string} [options.title]
   * @param {string} [options.format] - "png" | "svg"
   * @returns {Promise<{ success: boolean, engine: string, routedFrom?: string, routeReason?: string, imagePath: string, filename: string, width: number, height: number, format: string, prompt: string }>}
   */
  async generateImage(prompt, options = {}) {
    if (!prompt || typeof prompt !== "string") {
      throw new Error("Prompt is required for image generation.");
    }

    const trimmed = prompt.trim();
    // In test runner with no engine requested, default to instant card generation unless explicitly specified
    const isTest = process.env.NODE_ENV === "test";
    const requestedEngine = (options.engine || (isTest ? "card" : (this.defaultEngine || "auto"))).toLowerCase();

    // 1. Explicit Stable Diffusion engine
    if (requestedEngine === "sd" || requestedEngine === "local" || requestedEngine === "diffusion") {
      return await this.generateWithStableDiffusion(trimmed, options);
    }

    // 2. Explicit Google Nano Banana engine
    if (requestedEngine === "google" || requestedEngine === "banana" || requestedEngine === "imagen") {
      return await this.generateWithGoogle(trimmed, options);
    }

    // 3. Explicit Card Synthesizer engine
    if (requestedEngine === "card" || requestedEngine === "svg") {
      return await this.generateCardFallback(trimmed, options);
    }

    // 4. Auto-Routing Engine ("auto")
    // Step 1: Try Google Nano Banana / Imagen
    let googleError = null;
    if (this.isGoogleAvailable()) {
      try {
        const googleResult = await this.generateWithGoogle(trimmed, options);
        if (googleResult && googleResult.success) {
          return googleResult;
        }
      } catch (gErr) {
        googleError = gErr;
        const isPolicy = this.isSafetyOrPolicyBlock(gErr.message) || gErr.isSafetyOrPolicy;
        const tag = isPolicy ? "SAFETY/POLICY REJECTION" : "UNAVAILABLE";
        console.warn(`[ImageRouter] Google Nano Banana ${tag} (${gErr.message}). Autonomous failover to local Haven Stable Diffusion...`);
      }
    } else {
      googleError = new Error("Google Nano Banana unconfigured");
    }

    // Step 2: Reroute to local Haven Stable Diffusion
    if (this.isSdAvailable()) {
      try {
        const sdResult = await this.generateWithStableDiffusion(trimmed, options);
        if (sdResult && sdResult.success) {
          sdResult.routedFrom = "google";
          sdResult.routeReason = googleError?.message || "Google safety policy routing";
          return sdResult;
        }
      } catch (sdErr) {
        console.warn(`[ImageRouter] Stable Diffusion fallback failed: ${sdErr.message}. Falling back to Visual Card Synthesizer...`);
      }
    }

    // Step 3: Ultimate Offline Fallback -> Visual Card Synthesizer
    const cardResult = await this.generateCardFallback(trimmed, options);
    if (googleError) {
      cardResult.routedFrom = "google";
      cardResult.routeReason = googleError.message;
    }
    return cardResult;
  }
}

export const ImageRouter = ImageGenerator;

let instance = null;
export function getImageGenerator(options = {}) {
  if (!instance) {
    instance = new ImageGenerator(options);
  }
  return instance;
}

export const getImageRouter = getImageGenerator;
