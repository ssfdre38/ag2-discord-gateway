/**
 * ══════════════════════════════════════════════════════════════════════
 * 🎨 AG2 DISCORD GATEWAY - MEDIA & IMAGE PIPELINE
 * Inbound image, GIF, and video processing, ffmpeg keyframe & storyboard extraction,
 * WinRT OCR pre-grounding, and outbound Discord attachment upload.
 * ══════════════════════════════════════════════════════════════════════
 */

import fs from "fs";
import path from "path";
import zlib from "zlib";
import { execFile } from "child_process";

const MAX_DOCX_XML_BYTES = 16 * 1024 * 1024; // 16 MB guard against ZIP bombs
const MAX_DOCX_PREVIEW_CHARS = 4000;

const IMAGE_EXTS = new Set([".png", ".jpg", ".jpeg", ".webp", ".bmp", ".avif", ".heic", ".heif", ".tif", ".tiff", ".svg"]);
const VIDEO_EXTS = new Set([".mp4", ".webm", ".mov", ".mkv", ".avi", ".m4v"]);
const AUDIO_EXTS = new Set([".mp3", ".wav", ".ogg", ".opus", ".m4a", ".flac", ".aac", ".wma"]);
const TEXT_DOC_EXTS = new Set([
  ".md", ".markdown", ".txt", ".log", ".json", ".jsonl", ".csv", ".tsv",
  ".yaml", ".yml", ".toml", ".ini", ".cfg", ".conf", ".env", ".xml", ".html", ".htm", ".css",
  ".js", ".mjs", ".cjs", ".ts", ".tsx", ".jsx", ".py", ".cs", ".cpp", ".cc", ".c", ".h", ".hpp",
  ".rs", ".go", ".java", ".kt", ".sh", ".ps1", ".bat", ".cmd", ".sql", ".diff", ".patch", ".rtf"
]);
const BINARY_DOC_EXTS = new Set([
  ".docx", ".pdf", ".doc", ".odt", ".pptx", ".ppt", ".xlsx", ".xls", ".ods",
  ".zip", ".7z", ".tar", ".gz", ".bz2", ".xz"
]);
const SPECIFIC_TEXT_EXTS = new Set([...TEXT_DOC_EXTS].filter(e => e !== ".txt"));

function isSafeExt(ext) {
  return typeof ext === "string" && /^\.[a-z0-9]{1,10}$/i.test(ext);
}

function isDocMimeType(ct) {
  if (!ct) return false;
  return (
    ct.startsWith("text/") ||
    ct.includes("wordprocessingml.document") ||
    ct.includes("openxmlformats-officedocument") ||
    ct.includes("opendocument") ||
    ct.includes("application/pdf") ||
    ct.includes("application/json") ||
    ct.includes("application/ld+json") ||
    ct.includes("application/xml") ||
    ct.includes("application/yaml") ||
    ct.includes("application/x-yaml") ||
    ct.includes("application/javascript") ||
    ct.includes("application/typescript") ||
    ct.includes("application/sql") ||
    ct.includes("application/rtf") ||
    ct.includes("application/msword") ||
    ct.includes("application/vnd.ms-") ||
    ct.includes("application/zip") ||
    ct.includes("application/x-7z-compressed") ||
    ct.includes("application/gzip")
  );
}

function resolveExtFromContentType(rawContentType) {
  const ct = (rawContentType || "").split(";")[0].trim().toLowerCase();
  if (!ct || ct === "application/octet-stream" || ct === "binary/octet-stream") return null;
  if (ct.includes("gif")) return ".gif";
  if (ct.includes("jpeg") || ct.includes("jpg")) return ".jpg";
  if (ct.includes("png")) return ".png";
  if (ct.includes("webp")) return ".webp";
  if (ct.includes("svg")) return ".svg";
  if (ct.includes("bmp")) return ".bmp";
  if (ct.includes("avif")) return ".avif";
  if (ct.includes("heic")) return ".heic";
  if (ct.includes("heif")) return ".heif";
  if (ct.includes("tiff")) return ".tiff";
  if (ct.includes("audio/mpeg") || ct.includes("audio/mp3")) return ".mp3";
  if (ct.includes("audio/wav") || ct.includes("audio/x-wav") || ct.includes("audio/wave")) return ".wav";
  if (ct.includes("audio/ogg") || ct.includes("audio/opus")) return ".ogg";
  if (ct.includes("audio/flac")) return ".flac";
  if (ct.includes("audio/aac")) return ".aac";
  if (ct.includes("audio/mp4") || ct.includes("audio/x-m4a") || ct.includes("audio/m4a")) return ".m4a";
  if (ct.includes("video/webm")) return ".webm";
  if (ct.includes("video/quicktime")) return ".mov";
  if (ct.includes("video/x-matroska")) return ".mkv";
  if (ct.includes("video/mp4") || ct === "mp4") return ".mp4";
  if (ct.includes("wordprocessingml.document")) return ".docx";
  if (ct.includes("spreadsheetml.sheet")) return ".xlsx";
  if (ct.includes("presentationml.presentation")) return ".pptx";
  if (ct.includes("application/msword")) return ".doc";
  if (ct.includes("application/pdf")) return ".pdf";
  if (ct.includes("text/markdown") || ct.includes("text/x-markdown")) return ".md";
  if (ct.includes("text/csv")) return ".csv";
  if (ct.includes("text/tab-separated-values")) return ".tsv";
  if (ct.includes("text/html")) return ".html";
  if (ct.includes("text/css")) return ".css";
  if (ct.includes("text/javascript") || ct.includes("application/javascript")) return ".js";
  if (ct.includes("application/json") || ct.includes("application/ld+json")) return ".json";
  if (ct.includes("yaml")) return ".yaml";
  if (ct.includes("xml")) return ".xml";
  if (ct.includes("application/rtf") || ct.includes("text/rtf")) return ".rtf";
  if (ct.includes("application/sql")) return ".sql";
  if (ct.includes("application/zip")) return ".zip";
  if (ct.includes("application/x-7z-compressed")) return ".7z";
  if (ct.includes("application/gzip")) return ".gz";
  if (ct.startsWith("text/")) return ".txt";
  return null;
}

function sniffExtFromBuffer(buffer, preferredExt = "") {
  if (!buffer || buffer.length === 0) return null;
  if (buffer.length >= 4 && buffer[0] === 0x89 && buffer[1] === 0x50 && buffer[2] === 0x4e && buffer[3] === 0x47) return ".png";
  if (buffer.length >= 3 && buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) return ".jpg";
  if (buffer.length >= 6) {
    const sig6 = buffer.subarray(0, 6).toString("ascii");
    if (sig6 === "GIF87a" || sig6 === "GIF89a") return ".gif";
  }
  if (buffer.length >= 12 && buffer.subarray(0, 4).toString("ascii") === "RIFF" && buffer.subarray(8, 12).toString("ascii") === "WEBP") {
    return ".webp";
  }
  if (buffer.length >= 5 && buffer.subarray(0, 5).toString("ascii") === "%PDF-") return ".pdf";
  if (buffer.length >= 4 && buffer[0] === 0x50 && buffer[1] === 0x4b && buffer[2] === 0x03 && buffer[3] === 0x04) {
    const zipDocs = new Set([".docx", ".xlsx", ".pptx", ".odt", ".ods", ".odp", ".zip", ".jar", ".vrm"]);
    return zipDocs.has(preferredExt) ? preferredExt : ".zip";
  }
  // Detect UTF-8 printable text (e.g., Markdown/plain text/JSON mislabeled by CDN or lacking extension)
  const sample = buffer.subarray(0, Math.min(buffer.length, 4096));
  if (!sample.includes(0x00)) {
    const text = sample.toString("utf8");
    let controlCount = 0;
    for (let i = 0; i < text.length; i++) {
      const code = text.charCodeAt(i);
      if (code < 0x20 && code !== 0x09 && code !== 0x0a && code !== 0x0d) controlCount++;
    }
    if (text.length > 0 && controlCount / text.length < 0.02 && !text.includes("\uFFFD\uFFFD")) {
      return SPECIFIC_TEXT_EXTS.has(preferredExt) ? preferredExt : ".txt";
    }
  }
  return null;
}

function classifyMediaKind(contentType, ext) {
  const ct = (contentType || "").split(";")[0].trim().toLowerCase();
  if (ct.includes("gif") || ext === ".gif") return "gif";
  if (ct.startsWith("audio/") || AUDIO_EXTS.has(ext)) return "audio";
  if (ct.startsWith("video/") || VIDEO_EXTS.has(ext)) return "video";
  if (ct.startsWith("image/") || IMAGE_EXTS.has(ext)) return "image";
  if (isDocMimeType(ct) || BINARY_DOC_EXTS.has(ext) || TEXT_DOC_EXTS.has(ext)) return "document";
  return "document";
}

function decodeXmlEntities(str) {
  return str
    .replace(/&#x([0-9a-fA-F]+);/g, (_, hex) => {
      const code = parseInt(hex, 16);
      return Number.isFinite(code) ? String.fromCodePoint(code) : _;
    })
    .replace(/&#(\d+);/g, (_, dec) => {
      const code = parseInt(dec, 10);
      return Number.isFinite(code) ? String.fromCodePoint(code) : _;
    })
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, "\"")
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, "&");
}

function readZipEntryBuffer(zipBuf, entryName, maxUncompressedBytes = MAX_DOCX_XML_BYTES) {
  // Scan backwards for End of Central Directory signature (0x06054b50)
  const minEocdOffset = Math.max(0, zipBuf.length - 65557);
  let eocdOffset = -1;
  for (let i = zipBuf.length - 22; i >= minEocdOffset; i--) {
    if (zipBuf.readUInt32LE(i) === 0x06054b50) {
      eocdOffset = i;
      break;
    }
  }
  if (eocdOffset === -1) return null;

  const cdEntries = zipBuf.readUInt16LE(eocdOffset + 10);
  const cdSize = zipBuf.readUInt32LE(eocdOffset + 12);
  const cdOffset = zipBuf.readUInt32LE(eocdOffset + 16);
  if (cdOffset + cdSize > zipBuf.length) return null;

  let ptr = cdOffset;
  for (let i = 0; i < cdEntries; i++) {
    if (ptr + 46 > zipBuf.length) break;
    if (zipBuf.readUInt32LE(ptr) !== 0x02014b50) break;

    const method = zipBuf.readUInt16LE(ptr + 10);
    const compressedSize = zipBuf.readUInt32LE(ptr + 20);
    const uncompressedSize = zipBuf.readUInt32LE(ptr + 24);
    const nameLen = zipBuf.readUInt16LE(ptr + 28);
    const extraLen = zipBuf.readUInt16LE(ptr + 30);
    const commentLen = zipBuf.readUInt16LE(ptr + 32);
    const localHeaderOffset = zipBuf.readUInt32LE(ptr + 42);

    const name = zipBuf.toString("utf8", ptr + 46, ptr + 46 + nameLen);
    ptr += 46 + nameLen + extraLen + commentLen;

    if (name !== entryName) continue;
    if (uncompressedSize > maxUncompressedBytes) {
      throw new Error(`DOCX entry ${entryName} exceeds ${maxUncompressedBytes} byte safety limit`);
    }
    if (localHeaderOffset + 30 > zipBuf.length) return null;
    if (zipBuf.readUInt32LE(localHeaderOffset) !== 0x04034b50) return null;

    const localNameLen = zipBuf.readUInt16LE(localHeaderOffset + 26);
    const localExtraLen = zipBuf.readUInt16LE(localHeaderOffset + 28);
    const dataStart = localHeaderOffset + 30 + localNameLen + localExtraLen;
    if (dataStart + compressedSize > zipBuf.length) return null;

    const rawData = zipBuf.subarray(dataStart, dataStart + compressedSize);
    if (method === 0) {
      return Buffer.from(rawData);
    }
    if (method === 8) {
      return zlib.inflateRawSync(rawData, { maxOutputLength: maxUncompressedBytes });
    }
    return null;
  }

  return null;
}

function wordXmlToPlainText(xml) {
  if (!xml || typeof xml !== "string") return "";
  // Preserve structural breaks, tabs, and single-line table rows before stripping XML tags
  const normalized = xml
    .replace(/<w:tab\b[^>]*\/?>/gi, "\t")
    .replace(/<w:(?:br|cr)\b[^>]*\/?>/gi, "\n")
    .replace(/<\/w:p>\s*(?=<\/w:tc>)/gi, "")
    .replace(/<\/w:tc>\s*(?=<w:tc\b)/gi, " | ")
    .replace(/<\/w:tc>/gi, "")
    .replace(/<\/w:tr>/gi, "\n")
    .replace(/<\/w:p>/gi, "\n")
    .replace(/<[^>]+>/g, "");

  return decodeXmlEntities(normalized)
    .replace(/\r\n/g, "\n")
    .replace(/[ \t]+\|/g, " |")
    .replace(/\|\s*\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

export class MediaPipeline {
  constructor(options = {}) {
    this.cacheDir = options.cacheDir || path.resolve(process.cwd(), "data", "media_cache");
    this.artifactDir = options.artifactDir || path.resolve(process.cwd(), "data", "artifacts");
    this.maxInlineCodeLines = options.maxInlineCodeLines ?? 25;
    this.maxAttachmentSizeBytes = options.maxAttachmentSizeBytes ||
      (parseInt(process.env.MAX_ATTACHMENT_SIZE_MB || "25", 10) * 1024 * 1024);
    this.ocrBinPath = options.ocrBinPath || "C:\\Users\\admin\\source\\gemini-super-system\\tools\\ocr_helper.exe";
    this.maxAgeMs = options.maxAgeMs || 24 * 60 * 60 * 1000; // 24 hours
    this.ensureCacheDir();
    this.cleanStaleCache();
  }

  ensureCacheDir() {
    if (!fs.existsSync(this.cacheDir)) {
      try {
        fs.mkdirSync(this.cacheDir, { recursive: true });
      } catch (err) {
        console.error(`[MediaPipeline] Failed to create cache dir: ${err.message}`);
      }
    }
    if (!fs.existsSync(this.artifactDir)) {
      try {
        fs.mkdirSync(this.artifactDir, { recursive: true });
      } catch (err) {
        console.error(`[MediaPipeline] Failed to create artifact dir: ${err.message}`);
      }
    }
  }

  cleanStaleCache() {
    try {
      if (!fs.existsSync(this.cacheDir)) return;
      const files = fs.readdirSync(this.cacheDir);
      const now = Date.now();
      for (const file of files) {
        const filePath = path.join(this.cacheDir, file);
        try {
          const stats = fs.statSync(filePath);
          if (now - stats.mtimeMs > this.maxAgeMs) {
            fs.unlinkSync(filePath);
          }
        } catch {}
      }
    } catch {}
  }

  /**
   * Extract all media items (attachments, embeds, stickers, URLs) from a Discord message.
   * @param {Object} message - Discord.js Message
   * @returns {Array<Object>} List of candidate media items to download
   */
  extractMediaItems(message) {
    const items = [];

    // 1. Discord Attachments (Uploads)
    if (message.attachments && message.attachments.size > 0) {
      for (const att of message.attachments.values()) {
        const contentType = (att.contentType || "").toLowerCase();
        const ext = path.extname(att.name || "").toLowerCase();
        const kind = classifyMediaKind(contentType, ext);

        items.push({
          kind,
          url: att.url,
          name: att.name || `attachment_${Date.now()}`,
          contentType: att.contentType,
          size: att.size,
          width: att.width,
          height: att.height,
          durationSecs: att.duration ?? att.durationSecs ?? null
        });
      }
    }

    // 2. Discord Embeds (Tenor, Giphy, direct media embeds)
    if (message.embeds && message.embeds.length > 0) {
      for (const embed of message.embeds) {
        let mediaUrl = null;
        let kind = "image";

        if (embed.type === "gifv" || embed.video) {
          mediaUrl = embed.video?.url || embed.image?.url || embed.thumbnail?.url;
          kind = "gif";
        } else if (embed.image) {
          mediaUrl = embed.image.url;
          kind = (mediaUrl.toLowerCase().includes(".gif") || embed.type === "gifv") ? "gif" : "image";
        } else if (embed.thumbnail && embed.type !== "article") {
          mediaUrl = embed.thumbnail.url;
          kind = mediaUrl.toLowerCase().includes(".gif") ? "gif" : "image";
        }

        if (mediaUrl) {
          // Avoid duplicate URLs already captured by attachments
          if (!items.some(it => it.url === mediaUrl)) {
            items.push({
              kind,
              url: mediaUrl,
              name: `embed_${Date.now()}`,
              provider: embed.provider?.name || "Embed"
            });
          }
        }
      }
    }

    // 3. Stickers
    if (message.stickers && message.stickers.size > 0) {
      for (const sticker of message.stickers.values()) {
        items.push({
          kind: "sticker",
          url: sticker.url,
          name: sticker.name || "Sticker"
        });
      }
    }

    // 4. Raw Links in Text (Tenor, Giphy, direct image/gif links)
    const content = message.content || "";
    const urlRegex = /(https?:\/\/[^\s]+)/gi;
    const matches = content.match(urlRegex) || [];

    for (const rawUrl of matches) {
      const lower = rawUrl.toLowerCase();
      if (lower.includes("tenor.com/view/")) {
        if (!items.some(it => it.rawUrl === rawUrl)) {
          items.push({
            kind: "tenor_page",
            rawUrl,
            url: rawUrl,
            name: "tenor_gif"
          });
        }
      } else if (/\.(png|jpg|jpeg|gif|webp|mp4|webm|mp3|wav|ogg|opus|m4a|flac|aac|docx|pdf|md|txt|csv|json|yaml|yml|log|patch|diff)(\?[^\s]*)?$/i.test(rawUrl)) {
        if (!items.some(it => it.url === rawUrl)) {
          const cleanUrlPath = rawUrl.split("?")[0];
          const urlExt = path.extname(cleanUrlPath).toLowerCase();
          const kind = classifyMediaKind("", urlExt);
          items.push({
            kind,
            url: rawUrl,
            name: kind === "document" ? (path.basename(cleanUrlPath) || `url_document_${Date.now()}${urlExt}`) : `url_media_${Date.now()}${urlExt}`
          });
        }
      }
    }

    return items;
  }

  /**
   * Resolves a raw Tenor page URL to its direct animated media URL.
   * @param {string} tenorUrl
   * @returns {Promise<string|null>} Direct media URL
   */
  async resolveTenorMedia(tenorUrl) {
    try {
      const res = await fetch(tenorUrl, {
        headers: {
          "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36"
        },
        signal: AbortSignal.timeout(6000)
      });
      if (!res.ok) return null;
      const html = await res.text();

      // Check og:video (MP4/WebM) or og:image (GIF)
      const videoMatch = html.match(/<meta property=["']og:video["'] content=["']([^"']+)["']/i);
      if (videoMatch && videoMatch[1]) return videoMatch[1];

      const imageMatch = html.match(/<meta property=["']og:image["'] content=["']([^"']+)["']/i);
      if (imageMatch && imageMatch[1]) return imageMatch[1];

      return null;
    } catch {
      return null;
    }
  }

  /**
   * Download a media file from a URL to the local cache.
   * @param {string} url
   * @param {string} preferredExt
   * @returns {Promise<string|null>} Local file path
   */
  async downloadMedia(url, preferredExt = ".bin") {
    try {
      const res = await fetch(url, {
        signal: AbortSignal.timeout(15000)
      });
      if (!res.ok) return null;

      const buffer = Buffer.from(await res.arrayBuffer());
      if (buffer.length === 0) return null;

      const safePref = isSafeExt(preferredExt) ? preferredExt.toLowerCase() : "";
      const headerExt = resolveExtFromContentType(res.headers.get("content-type") || "");
      const sniffedExt = sniffExtFromBuffer(buffer, safePref);

      const isBinaryImageExt = (e) => IMAGE_EXTS.has(e) && e !== ".svg";
      let ext = safePref || ".bin";
      if (sniffedExt && sniffedExt !== ".txt") {
        // Binary magic bytes (.png, .jpg, .gif, .webp, .pdf, .zip/OOXML) are authoritative
        ext = sniffedExt;
      } else if (sniffedExt === ".txt" && (isBinaryImageExt(headerExt) || (!headerExt && isBinaryImageExt(safePref)))) {
        // A mislabeled PNG/JPEG/etc. whose bytes are actually printable UTF-8 text must never stay an image extension
        ext = ".txt";
      } else if (headerExt) {
        // Preserve specific text extensions (e.g., .md, .json, .py) when CDN reports generic text/plain
        const keepSpecificText = headerExt === ".txt" && SPECIFIC_TEXT_EXTS.has(safePref);
        ext = keepSpecificText ? safePref : headerExt;
      } else if (sniffedExt === ".txt") {
        // Only fall back to .txt when neither header nor safe preferred extension is more specific (e.g. .svg, .md)
        ext = (SPECIFIC_TEXT_EXTS.has(safePref) || safePref === ".svg") ? safePref : ".txt";
      }

      const filename = `media_${Date.now()}_${Math.random().toString(36).slice(2, 8)}${ext}`;
      const localPath = path.join(this.cacheDir, filename);

      fs.writeFileSync(localPath, buffer);
      return localPath;
    } catch (err) {
      console.warn(`[MediaPipeline] Download failed for ${url}: ${err.message}`);
      return null;
    }
  }

  /**
   * Extract a static keyframe snapshot from an animated GIF or video via ffmpeg.
   * @param {string} inputPath
   * @returns {Promise<string|null>} Path to extracted keyframe PNG
   */
  async extractKeyframe(inputPath) {
    const ext = path.extname(inputPath);
    const outputPath = inputPath.replace(ext, "_frame.png");

    return new Promise((resolve) => {
      execFile(
        "ffmpeg",
        ["-nostdin", "-y", "-i", inputPath, "-vframes", "1", "-q:v", "2", "-update", "1", outputPath],
        { timeout: 30000 },
        (err) => {
          if (!err && fs.existsSync(outputPath)) {
            resolve(outputPath);
          } else {
            resolve(null);
          }
        }
      );
    });
  }

  /**
   * Extract a 3-frame storyboard contact sheet from an animated GIF or video via ffmpeg.
   * @param {string} inputPath
   * @returns {Promise<string|null>} Path to extracted storyboard PNG
   */
  async extractStoryboard(inputPath) {
    const ext = path.extname(inputPath);
    const outputPath = inputPath.replace(ext, "_storyboard.png");

    return new Promise((resolve) => {
      // Scales to 320px width and tiles 3 frames horizontally
      execFile(
        "ffmpeg",
        ["-nostdin", "-y", "-i", inputPath, "-vf", "scale=320:-1,tile=3x1", "-frames:v", "1", "-update", "1", outputPath],
        { timeout: 30000 },
        (err) => {
          if (!err && fs.existsSync(outputPath)) {
            resolve(outputPath);
          } else {
            resolve(null);
          }
        }
      );
    });
  }

  /**
   * Run local WinRT OCR on an image to extract text lines in sub-50ms.
   * @param {string} imagePath
   * @returns {Promise<string|null>} Recognized text
   */
  async runOcr(imagePath) {
    if (!fs.existsSync(this.ocrBinPath) || !fs.existsSync(imagePath)) return null;

    return new Promise((resolve) => {
      execFile(
        this.ocrBinPath,
        ["json", path.normalize(path.resolve(imagePath))],
        { timeout: 8000, maxBuffer: 5 * 1024 * 1024 },
        (err, stdout) => {
          if (stdout && stdout.trim()) {
            try {
              const data = JSON.parse(stdout.trim());
              if (Array.isArray(data.lines) && data.lines.length > 0) {
                const combined = data.lines
                  .map(l => (l.text || "").trim())
                  .filter(Boolean)
                  .join(" ");
                return resolve(combined || null);
              }
            } catch {}
          }
          resolve(null);
        }
      );
    });
  }

  /**
   * Extract a compact 64kbps mono 24kHz MP3 listening track from any audio/video container.
   * @param {string} inputPath
   * @param {string} [suffix="_listen.mp3"]
   * @returns {Promise<string|null>}
   */
  extractAudioProxy(inputPath, suffix = "_listen.mp3") {
    const ext = path.extname(inputPath);
    const outPath = path.join(path.dirname(inputPath), `${path.basename(inputPath, ext)}${suffix}`);
    return new Promise((resolve) => {
      execFile(
        "ffmpeg",
        ["-nostdin", "-y", "-v", "error", "-i", inputPath, "-vn", "-ac", "1", "-ar", "24000", "-b:a", "64k", outPath],
        { timeout: 30000 },
        (err) => resolve(!err && fs.existsSync(outPath) && fs.statSync(outPath).size > 0 ? outPath : null)
      );
    });
  }

  /**
   * Probe audio stream metadata via ffprobe and create a lightweight mono MP3 listening proxy when needed.
   * @param {string} inputPath
   * @param {number} sizeBytes
   * @returns {Promise<{durationSecs: number|null, sampleRate: number|null, channels: number|null, codec: string|null, listenPath: string|null}>}
   */
  async prepareAudioRecord(inputPath, sizeBytes) {
    const ext = path.extname(inputPath).toLowerCase();
    const meta = await new Promise((resolve) => {
      execFile(
        "ffprobe",
        ["-v", "error", "-select_streams", "a:0", "-show_entries", "stream=codec_name,sample_rate,channels:format=duration", "-of", "json", inputPath],
        { timeout: 10000 },
        (err, stdout) => {
          if (!err && stdout) {
            try {
              const parsed = JSON.parse(stdout);
              const stream = Array.isArray(parsed.streams) ? parsed.streams[0] : null;
              const rawDur = parsed.format?.duration ?? stream?.duration;
              const dur = rawDur != null && Number.isFinite(Number(rawDur)) ? Number(rawDur) : null;
              const sr = stream?.sample_rate ? Number(stream.sample_rate) : null;
              const ch = stream?.channels ? Number(stream.channels) : null;
              return resolve({
                durationSecs: dur,
                sampleRate: Number.isFinite(sr) ? sr : null,
                channels: Number.isFinite(ch) ? ch : null,
                codec: stream?.codec_name || null
              });
            } catch {}
          }
          resolve({ durationSecs: null, sampleRate: null, channels: null, codec: null });
        }
      );
    });

    // Convert large WAV/FLAC files or less-portable containers into a compact 64kbps mono MP3 for fast context reading
    const needsProxy = sizeBytes > 6 * 1024 * 1024 || ![".mp3", ".wav", ".ogg", ".flac", ".aac", ".m4a"].includes(ext);
    const listenPath = needsProxy ? await this.extractAudioProxy(inputPath, "_listen.mp3") : null;

    return { ...meta, listenPath };
  }

  /**
   * Extract plain text, counts, and a sidecar UTF-8 .txt file from a .docx (OOXML ZIP) document
   * using Node built-in zlib with ZIP-bomb safety guards.
   * @param {string} docxPath
   * @param {number} [previewChars=MAX_DOCX_PREVIEW_CHARS]
   * @returns {{text: string, preview: string, wordCount: number, paragraphCount: number, charCount: number, truncated: boolean, extractedTextPath: string|null}|null}
   */
  extractDocxInfo(docxPath, previewChars = MAX_DOCX_PREVIEW_CHARS) {
    if (!fs.existsSync(docxPath)) return null;
    try {
      const zipBuf = fs.readFileSync(docxPath);
      if (zipBuf.length < 22) return null;

      const docXmlBuf = readZipEntryBuffer(zipBuf, "word/document.xml");
      if (!docXmlBuf) return null;

      const sections = [wordXmlToPlainText(docXmlBuf.toString("utf8"))];
      const footnotesBuf = readZipEntryBuffer(zipBuf, "word/footnotes.xml");
      if (footnotesBuf) {
        const fnText = wordXmlToPlainText(footnotesBuf.toString("utf8"));
        if (fnText) sections.push(`[Footnotes]\n${fnText}`);
      }

      const fullText = sections.filter(Boolean).join("\n\n").trim();
      const charCount = fullText.length;
      const wordCount = fullText ? fullText.split(/\s+/).filter(Boolean).length : 0;
      const paragraphCount = fullText ? fullText.split(/\n+/).map(l => l.trim()).filter(Boolean).length : 0;
      const truncated = charCount > previewChars;
      const preview = truncated ? fullText.slice(0, previewChars).trimEnd() : fullText;

      let extractedTextPath = null;
      if (fullText) {
        const ext = path.extname(docxPath);
        const sidecar = path.join(path.dirname(docxPath), `${path.basename(docxPath, ext)}_extracted.txt`);
        fs.writeFileSync(sidecar, fullText, "utf8");
        extractedTextPath = sidecar;
      }

      return { text: fullText, preview, wordCount, paragraphCount, charCount, truncated, extractedTextPath };
    } catch (err) {
      console.warn(`[MediaPipeline] DOCX extraction failed for ${docxPath}: ${err.message}`);
      return null;
    }
  }

  /**
   * Process all media in a message, downloading files, extracting keyframes, and running OCR.
   * @param {Object} message - Discord.js Message
   * @returns {Promise<Array<Object>>} Processed media records
   */
  async processInboundMedia(message) {
    const items = this.extractMediaItems(message);
    if (items.length === 0) return [];

    const results = [];

    for (let i = 0; i < items.length; i++) {
      const item = items[i];
      let targetUrl = item.url;

      // Handle Tenor page resolution
      if (item.kind === "tenor_page") {
        const resolved = await this.resolveTenorMedia(item.rawUrl);
        if (resolved) {
          targetUrl = resolved;
          item.kind = "gif";
        } else {
          continue;
        }
      }

      if (!targetUrl) continue;

      const itemExt = path.extname((item.name || targetUrl.split("?")[0] || "")).toLowerCase();
      const headerExt = resolveExtFromContentType(item.contentType || "");
      const preferredExt = isSafeExt(itemExt)
        ? itemExt
        : headerExt
          ? headerExt
          : item.kind === "document"
            ? ".bin"
            : item.kind === "gif"
              ? ".gif"
              : item.kind === "video"
                ? ".mp4"
                : item.kind === "audio"
                  ? ".ogg"
                  : ".png";
      const localPath = await this.downloadMedia(targetUrl, preferredExt);
      if (!localPath || !fs.existsSync(localPath)) continue;

      const localExt = path.extname(localPath).toLowerCase();
      let resolvedKind = item.kind;
      // If magic bytes or headers revealed a non-image document (e.g. .md/.txt/.pdf mislabeled as image), reclassify immediately
      if (resolvedKind === "image" && (BINARY_DOC_EXTS.has(localExt) || TEXT_DOC_EXTS.has(localExt) || localExt === ".bin")) {
        resolvedKind = "document";
      }

      const record = {
        kind: resolvedKind,
        originalName: item.name,
        localPath,
        url: targetUrl,
        sizeBytes: fs.statSync(localPath).size
      };
      if (item.durationSecs != null) record.durationSecs = item.durationSecs;

      // Process Documents (.docx & plain-text docs), GIFs/Videos with ffmpeg, and Audio streams with ffprobe
      if (resolvedKind === "document" && localExt === ".docx") {
        const docInfo = this.extractDocxInfo(localPath);
        if (docInfo) {
          if (docInfo.extractedTextPath) record.extractedTextPath = docInfo.extractedTextPath;
          if (docInfo.preview) record.textPreview = docInfo.preview;
          record.wordCount = docInfo.wordCount;
          record.paragraphCount = docInfo.paragraphCount;
          record.charCount = docInfo.charCount;
          record.truncated = docInfo.truncated;
        }
      } else if (resolvedKind === "document" && TEXT_DOC_EXTS.has(localExt)) {
        try {
          const fullText = fs.readFileSync(localPath, "utf8").replace(/\r\n/g, "\n").trim();
          const charCount = fullText.length;
          const wordCount = fullText ? fullText.split(/\s+/).filter(Boolean).length : 0;
          const paragraphCount = fullText ? fullText.split(/\n+/).map(l => l.trim()).filter(Boolean).length : 0;
          const truncated = charCount > MAX_DOCX_PREVIEW_CHARS;
          record.textPreview = truncated ? fullText.slice(0, MAX_DOCX_PREVIEW_CHARS).trimEnd() : fullText;
          record.wordCount = wordCount;
          record.paragraphCount = paragraphCount;
          record.charCount = charCount;
          record.truncated = truncated;
        } catch (err) {
          console.warn(`[MediaPipeline] Text document preview failed for ${localPath}: ${err.message}`);
        }
      } else if (resolvedKind === "gif" || resolvedKind === "video") {
        const [frame, storyboard, videoAudio] = await Promise.all([
          this.extractKeyframe(localPath),
          this.extractStoryboard(localPath),
          resolvedKind === "video" ? this.extractAudioProxy(localPath, "_audio.mp3") : Promise.resolve(null)
        ]);
        if (frame) record.keyframePath = frame;
        if (storyboard) record.storyboardPath = storyboard;
        if (videoAudio) record.audioPath = videoAudio;
      } else if (resolvedKind === "audio") {
        const audioMeta = await this.prepareAudioRecord(localPath, record.sizeBytes);
        if (audioMeta.durationSecs != null) record.durationSecs = audioMeta.durationSecs;
        if (audioMeta.sampleRate != null) record.sampleRate = audioMeta.sampleRate;
        if (audioMeta.channels != null) record.channels = audioMeta.channels;
        if (audioMeta.codec) record.codec = audioMeta.codec;
        if (audioMeta.listenPath) record.listenPath = audioMeta.listenPath;
      }

      // OCR Text Detection on actual images or extracted keyframes only
      if (record.kind === "image" || record.keyframePath) {
        const ocrTarget = record.keyframePath || localPath;
        const detectedText = await this.runOcr(ocrTarget);
        if (detectedText) record.ocrText = detectedText;
      }

      results.push(record);
    }

    return results;
  }

  /**
   * Format processed media items into a clean Markdown block for AG2 / Gemini prompt injection.
   * @param {Array<Object>} mediaRecords
   * @returns {string} Markdown prompt block
   */
  formatPromptInjection(mediaRecords) {
    if (!mediaRecords || mediaRecords.length === 0) return "";

    let block = "\n\n[ATTACHED MEDIA FROM DISCORD]:\n";
    for (const m of mediaRecords) {
      if (m.kind === "gif") {
        block += `• 🎞️ Animated GIF: ${m.localPath} (${(m.sizeBytes / 1024).toFixed(1)} KB)\n`;
        if (m.keyframePath) {
          block += `  → Keyframe Snapshot: ${m.keyframePath}\n`;
        }
        if (m.storyboardPath) {
          block += `  → 3-Frame Movement Progression: ${m.storyboardPath}\n`;
        }
        if (m.ocrText) {
          block += `  → OCR Text in GIF: "${m.ocrText}"\n`;
        }
        block += `  → Note: View the keyframe or storyboard using \`view_file\` to analyze the action, reaction, or emotion.\n`;
      } else if (m.kind === "video") {
        block += `• 🎥 Video: ${m.localPath} (${(m.sizeBytes / 1024).toFixed(1)} KB)\n`;
        if (m.keyframePath) {
          block += `  → Video Keyframe: ${m.keyframePath}\n`;
        }
        if (m.audioPath) {
          block += `  → Audio Track: ${m.audioPath}\n`;
        }
        block += `  → Note: View the keyframe with \`view_file\` to inspect the video scene${m.audioPath ? ", and read the extracted Audio Track with `read_file` to listen" : ""}.\n`;
      } else if (m.kind === "audio") {
        const metaParts = [`${(m.sizeBytes / 1024).toFixed(1)} KB`];
        if (m.durationSecs != null && Number.isFinite(Number(m.durationSecs))) {
          metaParts.push(`${Number(m.durationSecs).toFixed(1)}s`);
        }
        if (m.codec) metaParts.push(m.codec);
        if (m.sampleRate) metaParts.push(`${m.sampleRate}Hz`);
        block += `• 🎵 Audio: ${m.localPath} (${metaParts.join(", ")})\n`;
        if (m.listenPath) {
          block += `  → Listening Copy: ${m.listenPath}\n`;
        }
        block += `  → Note: Listen to \`${m.listenPath || m.localPath}\` directly using \`read_file\` to hear the vocals, music, or voice message.\n`;
      } else if (m.kind === "document") {
        const metaParts = [`${(m.sizeBytes / 1024).toFixed(1)} KB`];
        if (m.wordCount != null) metaParts.push(`${m.wordCount} words`);
        if (m.paragraphCount != null) metaParts.push(`${m.paragraphCount} paragraphs`);
        block += `• 📄 Document: ${m.localPath} (${metaParts.join(", ")})\n`;
        if (m.extractedTextPath) {
          block += `  → Extracted Text: ${m.extractedTextPath}\n`;
        }
        if (m.textPreview) {
          block += `  → Content Preview:\n${m.textPreview}${m.truncated ? `\n... [truncated — read the full file with \`read_file\` on \`${m.extractedTextPath || m.localPath}\`]` : ""}\n`;
        }
        const readTarget = m.extractedTextPath || m.localPath;
        const docExt = path.extname(m.localPath || "").toLowerCase();
        const isPageDoc = [".pdf", ".docx", ".doc", ".pptx", ".ppt", ".odt", ".odp"].includes(docExt);
        block += `  → Note: Use \`read_file\` on \`${readTarget}\` to inspect the full document${isPageDoc && m.extractedTextPath ? ` (or \`${m.localPath}\` for visual pages)` : ""}.\n`;
      } else {
        block += `• 🖼️ Image: ${m.localPath} (${(m.sizeBytes / 1024).toFixed(1)} KB)\n`;
        if (m.ocrText) {
          block += `  → OCR Text Detected: "${m.ocrText}"\n`;
        }
        block += `  → Note: View this image directly using \`view_file\` to analyze what is shown.\n`;
      }
    }

    return block;
  }

  /**
   * Scans an AI response text for generated or referenced images/gifs, code artifacts,
   * diffs, patches, and logs to upload as native Discord attachments.
   * Also compresses giant code blocks into clean downloadable snippets.
   * @param {string} text - AI response text
   * @param {Object} [options]
   * @returns {Object} { cleanText, filesToAttach: Array<string> }
   */
  extractOutgoingMedia(text, options = {}) {
    if (!text || typeof text !== "string") return { cleanText: text, filesToAttach: [] };

    let workingText = text;
    const filesToAttach = [];
    const seen = new Set();
    const maxLines = options.maxInlineCodeLines ?? this.maxInlineCodeLines;
    const maxSizeBytes = options.maxAttachmentSizeBytes ?? this.maxAttachmentSizeBytes;

    const tryAddFile = (rawCandidate) => {
      if (!rawCandidate) return null;
      let cleanCandidate = rawCandidate.trim();
      cleanCandidate = cleanCandidate.replace(/^file:\/\/\/?/i, "");
      cleanCandidate = path.normalize(cleanCandidate);

      if (fs.existsSync(cleanCandidate) && !seen.has(cleanCandidate)) {
        try {
          const stats = fs.statSync(cleanCandidate);
          if (stats.isFile()) {
            if (stats.size > 0 && stats.size <= maxSizeBytes) {
              seen.add(cleanCandidate);
              filesToAttach.push(cleanCandidate);
              return { added: true, path: cleanCandidate, size: stats.size };
            } else if (stats.size > maxSizeBytes) {
              return { added: false, path: cleanCandidate, size: stats.size, tooLarge: true };
            }
          }
        } catch {}
      }
      return null;
    };

    // Pattern 0: Explicit [ATTACH: path], [ATTACHMENT: path], or [IMAGE: file_path] tags
    const attachTagRegex = /\[(?:ATTACH|ATTACHMENT|IMAGE_ATTACH):\s*([^\]\r\n]+)\]/gi;
    workingText = workingText.replace(attachTagRegex, (fullMatch, rawPath) => {
      let targetPath = rawPath.trim().replace(/^["']|["']$/g, "");
      const res = tryAddFile(targetPath);
      if (res && res.added) {
        const mb = (res.size / (1024 * 1024)).toFixed(2);
        return `📎 **Attached**: \`${path.basename(res.path)}\` (${mb} MB)`;
      } else if (res && res.tooLarge) {
        const mb = (res.size / (1024 * 1024)).toFixed(1);
        const limitMb = (maxSizeBytes / (1024 * 1024)).toFixed(0);
        return `⚠️ **Attachment Exceeds Discord Limit**: \`${path.basename(res.path)}\` (${mb} MB > ${limitMb} MB limit)`;
      }
      return fullMatch;
    });

    // Pattern 0b: [IMAGE: file_path] or [IMG: file_path] pointing to existing file on disk
    const imagePathRegex = /\[(?:IMAGE|IMG):\s*([^\]\r\n]+)\]/gi;
    workingText = workingText.replace(imagePathRegex, (fullMatch, rawPath) => {
      let targetPath = rawPath.trim().replace(/^["']|["']$/g, "");
      const res = tryAddFile(targetPath);
      if (res && res.added) {
        return `🖼️ **Attached Image**: \`${path.basename(res.path)}\``;
      }
      return fullMatch;
    });

    // Pattern 1: Markdown image or file link ![alt](path) or [label](file:///path)
    const mdRegex = /!?\[.*?\]\((?:file:\/\/\/)?([a-zA-Z]:[^\)\s]+\.(?:png|jpg|jpeg|gif|webp|bmp|svg|mp4|webm|mov|mkv|wav|mp3|ogg|flac|m4a|zip|tar|gz|7z|pdf|docx|stl|obj|vrm|fbx|gltf|glb|py|js|ts|cs|cpp|c|h|hpp|sh|ps1|diff|patch|json|sql|log|txt))\)/gi;
    let match;
    while ((match = mdRegex.exec(workingText)) !== null) {
      tryAddFile(match[1]);
    }

    // Pattern 2: Standalone Windows absolute path (supporting backslashes, forward slashes, and file:///)
    const pathRegex = /(?:file:\/\/\/)?([a-zA-Z]:[\\\/][^\s<>"'`\)\(\]]+\.(?:png|jpg|jpeg|gif|webp|bmp|svg|mp4|webm|mov|mkv|wav|mp3|ogg|flac|m4a|zip|tar|gz|7z|pdf|docx|stl|obj|vrm|fbx|gltf|glb|py|js|ts|cs|cpp|c|h|hpp|sh|ps1|diff|patch|json|sql|log|txt))\b/gi;
    while ((match = pathRegex.exec(workingText)) !== null) {
      tryAddFile(match[1]);
    }

    // Pattern 3: Explicit [ARTIFACT: filename.ext] ... [/ARTIFACT] or [FILE: filename.ext] ... [/FILE] tags
    const explicitTagRegex = /\[(?:ARTIFACT|FILE):\s*([^\]\r\n]+)\]([\s\S]*?)\[\/(?:ARTIFACT|FILE)\]/gi;
    workingText = workingText.replace(explicitTagRegex, (fullMatch, filenameRaw, fileBody) => {
      const filename = path.basename(filenameRaw.trim());
      if (!filename) return fullMatch;
      const artifactPath = path.join(this.artifactDir, filename);
      try {
        fs.writeFileSync(artifactPath, fileBody.trim(), "utf8");
        if (!seen.has(artifactPath)) {
          seen.add(artifactPath);
          filesToAttach.push(artifactPath);
        }
        const lineCount = fileBody.trim().split("\n").length;
        const kb = (Buffer.byteLength(fileBody, "utf8") / 1024).toFixed(1);
        return `📄 **Attached File**: \`${filename}\` (${lineCount} lines, ${kb} KB)`;
      } catch {
        return fullMatch;
      }
    });

    // Pattern 4: Automatic Large Code Block Egress (saves > 25 lines as downloadable attachments)
    if (maxLines > 0) {
      const extMap = {
        python: ".py", py: ".py",
        javascript: ".js", js: ".js",
        typescript: ".ts", ts: ".ts",
        diff: ".diff", patch: ".patch",
        json: ".json",
        csharp: ".cs", cs: ".cs",
        cpp: ".cpp", "c++": ".cpp", c: ".c", h: ".h", hpp: ".hpp",
        shell: ".sh", bash: ".sh", sh: ".sh",
        powershell: ".ps1", ps1: ".ps1",
        sql: ".sql",
        rust: ".rs", rs: ".rs",
        html: ".html", css: ".css",
        yaml: ".yaml", yml: ".yaml",
        toml: ".toml",
        markdown: ".md", md: ".md",
        text: ".txt"
      };

      let codeBlockCount = 0;
      const codeBlockRegex = /```([a-zA-Z0-9_-]+)?(?::([a-zA-Z0-9_.-]+))?\r?\n([\s\S]*?)```/g;
      workingText = workingText.replace(codeBlockRegex, (fullMatch, langTag, namedFile, codeBody) => {
        const codeTrimmed = codeBody.trim();
        const lines = codeTrimmed.split("\n");
        if (lines.length <= maxLines && codeTrimmed.length <= 1200) {
          return fullMatch; // Keep short code snippets inline in chat
        }

        codeBlockCount++;
        const lang = (langTag || "text").toLowerCase();
        const ext = extMap[lang] || ".txt";
        const filename = namedFile
          ? path.basename(namedFile)
          : `code_artifact_${Date.now()}_${codeBlockCount}${ext}`;

        const artifactPath = path.join(this.artifactDir, filename);
        try {
          fs.writeFileSync(artifactPath, codeBody, "utf8");
          if (!seen.has(artifactPath)) {
            seen.add(artifactPath);
            filesToAttach.push(artifactPath);
          }

          const previewLines = lines.slice(0, 8).join("\n");
          const kb = (Buffer.byteLength(codeBody, "utf8") / 1024).toFixed(1);

          return `📄 **Attached File**: \`${filename}\` (${lines.length} lines, ${kb} KB)\n\`\`\`${langTag || ""}\n${previewLines}\n... [${lines.length - 8} lines omitted — full code attached below] ...\n\`\`\``;
        } catch {
          return fullMatch;
        }
      });
    }

    return {
      cleanText: workingText,
      filesToAttach
    };
  }
}

let instance = null;
export function getMediaPipeline(options = {}) {
  if (!instance) instance = new MediaPipeline(options);
  return instance;
}
