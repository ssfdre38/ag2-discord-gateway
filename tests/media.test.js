import assert from "assert";
import fs from "fs";
import path from "path";
import zlib from "zlib";
import { MediaPipeline } from "../src/media-pipeline.js";

function buildTestZip(entries) {
  const localParts = [];
  const cdParts = [];
  let offset = 0;

  for (const e of entries) {
    const nameBuf = Buffer.from(e.name, "utf8");
    const rawBuf = Buffer.from(e.content, "utf8");
    const method = e.method ?? 8;
    const compBuf = method === 8 ? zlib.deflateRawSync(rawBuf) : rawBuf;

    // Simulate data-descriptor flag on first header (0 sizes in local header, real sizes in Central Directory)
    const lh = Buffer.alloc(30);
    lh.writeUInt32LE(0x04034b50, 0);
    lh.writeUInt16LE(20, 4);
    lh.writeUInt16LE(e.zeroLocalSizes ? 0x0008 : 0, 6);
    lh.writeUInt16LE(method, 8);
    lh.writeUInt32LE(e.zeroLocalSizes ? 0 : compBuf.length, 18);
    lh.writeUInt32LE(e.zeroLocalSizes ? 0 : rawBuf.length, 22);
    lh.writeUInt16LE(nameBuf.length, 26);
    lh.writeUInt16LE(0, 28);
    localParts.push(lh, nameBuf, compBuf);

    const cd = Buffer.alloc(46);
    cd.writeUInt32LE(0x02014b50, 0);
    cd.writeUInt16LE(20, 4);
    cd.writeUInt16LE(20, 6);
    cd.writeUInt16LE(e.zeroLocalSizes ? 0x0008 : 0, 8);
    cd.writeUInt16LE(method, 10);
    cd.writeUInt32LE(compBuf.length, 20);
    cd.writeUInt32LE(rawBuf.length, 24);
    cd.writeUInt16LE(nameBuf.length, 28);
    cd.writeUInt32LE(offset, 42);
    cdParts.push(cd, nameBuf);

    offset += lh.length + nameBuf.length + compBuf.length;
  }

  const cdBuf = Buffer.concat(cdParts);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(entries.length, 8);
  eocd.writeUInt16LE(entries.length, 10);
  eocd.writeUInt32LE(cdBuf.length, 12);
  eocd.writeUInt32LE(offset, 16);

  return Buffer.concat([...localParts, cdBuf, eocd]);
}

console.log("\n=======================================================");
console.log("   🎨 AG2 DISCORD GATEWAY // MEDIA PIPELINE TEST");
console.log("=======================================================\n");

let passed = 0;
let total = 0;

function it(name, fn) {
  total++;
  try {
    fn();
    console.log(`  \x1b[32m✓\x1b[0m ${name}`);
    passed++;
  } catch (err) {
    console.error(`  \x1b[31m✗\x1b[0m ${name}`);
    console.error(`    \x1b[31m${err.message}\x1b[0m`);
  }
}

async function itAsync(name, fn) {
  total++;
  try {
    await fn();
    console.log(`  \x1b[32m✓\x1b[0m ${name}`);
    passed++;
  } catch (err) {
    console.error(`  \x1b[31m✗\x1b[0m ${name}`);
    console.error(`    \x1b[31m${err.message}\x1b[0m`);
  }
}

async function run() {
  const pipeline = new MediaPipeline({
    cacheDir: path.resolve(process.cwd(), "data", "test_media_cache")
  });

  it("extractMediaItems identifies attachments, embeds, and Tenor links", () => {
    const mockMessage = {
      content: "Check out this reaction: https://tenor.com/view/cat-vibing-cat-jam-vibe-vibes-gif-18451152 and image https://example.com/photo.png",
      attachments: new Map([
        ["1", { url: "https://cdn.discordapp.com/attachments/123/meme.png", name: "meme.png", contentType: "image/png", size: 1024, width: 800, height: 600 }]
      ]),
      embeds: [
        { type: "gifv", video: { url: "https://media.tenor.com/cat.mp4" }, provider: { name: "Tenor" } }
      ],
      stickers: new Map([
        ["s1", { url: "https://cdn.discordapp.com/stickers/456.png", name: "Wave" }]
      ])
    };

    const items = pipeline.extractMediaItems(mockMessage);
    assert.strictEqual(items.length, 5, `Expected 5 media items, got ${items.length}`);
    assert(items.some(i => i.kind === "image" && i.name === "meme.png"));
    assert(items.some(i => i.kind === "gif" && i.url.includes("cat.mp4")));
    assert(items.some(i => i.kind === "sticker" && i.name === "Wave"));
    assert(items.some(i => i.kind === "tenor_page"));
    assert(items.some(i => i.kind === "image" && i.url.includes("photo.png")));
  });

  it("formatPromptInjection produces rich instructions with view_file hints", () => {
    const mockRecords = [
      {
        kind: "image",
        localPath: "C:\\test\\photo.png",
        sizeBytes: 204800,
        ocrText: "SYSTEM ERROR 404"
      },
      {
        kind: "gif",
        localPath: "C:\\test\\animation.gif",
        sizeBytes: 512000,
        keyframePath: "C:\\test\\animation_frame.png",
        storyboardPath: "C:\\test\\animation_storyboard.png",
        ocrText: "PARTY TIME"
      }
    ];

    const injection = pipeline.formatPromptInjection(mockRecords);
    assert(injection.includes("[ATTACHED MEDIA FROM DISCORD]:"));
    assert(injection.includes("C:\\test\\photo.png"));
    assert(injection.includes("SYSTEM ERROR 404"));
    assert(injection.includes("Keyframe Snapshot: C:\\test\\animation_frame.png"));
    assert(injection.includes("3-Frame Movement Progression: C:\\test\\animation_storyboard.png"));
    assert(injection.includes("view_file"));
  });

  it("extractOutgoingMedia detects local image paths in AI responses", () => {
    // Create temporary image for testing detection
    const testImg = path.resolve(process.cwd(), "data", "test_media_cache", "test_out.png");
    if (!fs.existsSync(path.dirname(testImg))) fs.mkdirSync(path.dirname(testImg), { recursive: true });
    fs.writeFileSync(testImg, Buffer.from([0x89, 0x50, 0x4e, 0x47])); // Minimal PNG header

    const aiResponse = `Here is the system architecture diagram you asked for:\n![Architecture](${testImg})\nLet me know what you think!`;
    const res = pipeline.extractOutgoingMedia(aiResponse);

    assert.strictEqual(res.filesToAttach.length, 1);
    assert.strictEqual(path.normalize(res.filesToAttach[0]), path.normalize(testImg));

    // Cleanup
    if (fs.existsSync(testImg)) fs.unlinkSync(testImg);
  });

  it("extractOutgoingMedia parses [ARTIFACT: ...] tags into file attachments", () => {
    const responseWithTag = "Here is your script:\n[ARTIFACT: deploy_hook.py]\nimport os\nprint('Deploying!')\n[/ARTIFACT]\nAll done!";
    const res = pipeline.extractOutgoingMedia(responseWithTag);

    assert.strictEqual(res.filesToAttach.length, 1);
    assert(res.filesToAttach[0].endsWith("deploy_hook.py"));
    assert(fs.existsSync(res.filesToAttach[0]));
    assert(res.cleanText.includes("📄 **Attached File**: `deploy_hook.py`"));
    assert(!res.cleanText.includes("[ARTIFACT:"));

    // Cleanup
    if (fs.existsSync(res.filesToAttach[0])) fs.unlinkSync(res.filesToAttach[0]);
  });

  it("extractOutgoingMedia egresses large code blocks (>25 lines) as file attachments", () => {
    const longCodeLines = Array.from({ length: 30 }, (_, i) => `console.log("Processing step ${i + 1}");`).join("\n");
    const responseWithLongCode = `Check out this pipeline logic:\n\`\`\`javascript\n${longCodeLines}\n\`\`\`\nHope this helps!`;

    const res = pipeline.extractOutgoingMedia(responseWithLongCode);
    assert.strictEqual(res.filesToAttach.length, 1);
    assert(res.filesToAttach[0].endsWith(".js"));
    assert(fs.existsSync(res.filesToAttach[0]));
    assert(res.cleanText.includes("📄 **Attached File**:"));
    assert(res.cleanText.includes("(30 lines"));
    assert(res.cleanText.includes("omitted — full code attached below"));

    // Cleanup
    if (fs.existsSync(res.filesToAttach[0])) fs.unlinkSync(res.filesToAttach[0]);
  });

  it("extractOutgoingMedia preserves short code blocks inline", () => {
    const shortCode = "```python\nprint('hello')\n```";
    const res = pipeline.extractOutgoingMedia(`Inline test:\n${shortCode}\nDone.`);
    assert.strictEqual(res.filesToAttach.length, 0);
    assert(res.cleanText.includes(shortCode));
  });

  it("extractOutgoingMedia supports forward slashes, file:/// URLs, and [ATTACH: path] tags up to 25MB", () => {
    const testVideo = path.resolve(process.cwd(), "data", "test_media_cache", "sample_trailer.mp4");
    const testAudio = path.resolve(process.cwd(), "data", "test_media_cache", "audio_stem.wav");
    const testZip = path.resolve(process.cwd(), "data", "test_media_cache", "assets.zip");

    fs.writeFileSync(testVideo, Buffer.alloc(1024 * 1024 * 5)); // 5 MB video
    fs.writeFileSync(testAudio, Buffer.alloc(1024 * 500));        // 500 KB audio
    fs.writeFileSync(testZip, Buffer.alloc(1024 * 1024 * 12));   // 12 MB zip

    const forwardSlashVideo = testVideo.replace(/\\/g, "/");
    const fileUriAudio = `file:///${testAudio.replace(/\\/g, "/")}`;

    const aiMessage = `Hey Daniel, here is the new trailer: ${forwardSlashVideo}\nAnd stem: ${fileUriAudio}\nAlso packaged: [ATTACH: ${testZip}]`;
    const res = pipeline.extractOutgoingMedia(aiMessage);

    assert.strictEqual(res.filesToAttach.length, 3);
    assert(res.cleanText.includes("📎 **Attached**: `assets.zip` (12.00 MB)"));
    assert(!res.cleanText.includes("[ATTACH:"));

    // Cleanup
    if (fs.existsSync(testVideo)) fs.unlinkSync(testVideo);
    if (fs.existsSync(testAudio)) fs.unlinkSync(testAudio);
    if (fs.existsSync(testZip)) fs.unlinkSync(testZip);
  });

  await itAsync("ffmpeg keyframe and storyboard extraction runs on synthetic media", async () => {
    // Generate a tiny 1-second synthetic GIF using ffmpeg testsrc
    const testVideo = path.resolve(process.cwd(), "data", "test_media_cache", "synthetic_test.gif");
    if (!fs.existsSync(path.dirname(testVideo))) {
      fs.mkdirSync(path.dirname(testVideo), { recursive: true });
    }
    const { execFile } = await import("child_process");
    await new Promise((resolve) => {
      execFile("ffmpeg", [
        "-nostdin", "-y", "-f", "lavfi", "-i", "testsrc=duration=1:size=160x120:rate=10",
        testVideo
      ], { timeout: 5000, windowsHide: true }, () => resolve());
    });

    if (fs.existsSync(testVideo)) {
      const frame = await pipeline.extractKeyframe(testVideo);
      assert(frame !== null, "Expected keyframe extraction to succeed");
      assert(fs.existsSync(frame), "Extracted frame file must exist");

      const storyboard = await pipeline.extractStoryboard(testVideo);
      assert(storyboard !== null, "Expected storyboard extraction to succeed");
      assert(fs.existsSync(storyboard), "Extracted storyboard file must exist");

      // Cleanup
      if (fs.existsSync(testVideo)) fs.unlinkSync(testVideo);
      if (frame && fs.existsSync(frame)) fs.unlinkSync(frame);
      if (storyboard && fs.existsSync(storyboard)) fs.unlinkSync(storyboard);
    }
  });

  it("extractMediaItems detects audio attachments, Discord voice notes, and audio links", () => {
    const mockMessage = {
      content: "Check my vocal take https://example.com/takes/phantom_run.wav",
      attachments: new Map([
        ["a1", { url: "https://cdn.discordapp.com/attachments/1/voice-message.ogg", name: "voice-message.ogg", contentType: "audio/ogg", size: 42100, duration: 12.4 }],
        ["a2", { url: "https://cdn.discordapp.com/attachments/1/forever_cover.mp3", name: "forever_cover.mp3", contentType: "", size: 120500 }]
      ]),
      embeds: [],
      stickers: new Map()
    };

    const items = pipeline.extractMediaItems(mockMessage);
    assert.strictEqual(items.length, 3, `Expected 3 audio items, got ${items.length}`);
    assert(items.some(i => i.kind === "audio" && i.name === "voice-message.ogg" && i.durationSecs === 12.4));
    assert(items.some(i => i.kind === "audio" && i.name === "forever_cover.mp3"));
    assert(items.some(i => i.kind === "audio" && i.url.includes("phantom_run.wav")));
  });

  it("formatPromptInjection formats audio metadata and video extracted audio tracks", () => {
    const mockRecords = [
      {
        kind: "audio",
        localPath: "C:\\test\\vocal_take.wav",
        listenPath: "C:\\test\\vocal_take_listen.mp3",
        sizeBytes: 10240000,
        durationSecs: 18.5,
        codec: "pcm_s16le",
        sampleRate: 48000
      },
      {
        kind: "video",
        localPath: "C:\\test\\singing_clip.mp4",
        keyframePath: "C:\\test\\singing_clip_frame.png",
        audioPath: "C:\\test\\singing_clip_audio.mp3",
        sizeBytes: 2048000
      }
    ];

    const injection = pipeline.formatPromptInjection(mockRecords);
    assert(injection.includes("• 🎵 Audio: C:\\test\\vocal_take.wav"));
    assert(injection.includes("18.5s"));
    assert(injection.includes("pcm_s16le"));
    assert(injection.includes("Listening Copy: C:\\test\\vocal_take_listen.mp3"));
    assert(injection.includes("• 🎥 Video: C:\\test\\singing_clip.mp4"));
    assert(injection.includes("Audio Track: C:\\test\\singing_clip_audio.mp3"));
    assert(injection.includes("read_file"));
  });

  await itAsync("ffmpeg audio probe and listening MP3 proxy extraction run cleanly on synthetic audio/video", async () => {
    const testWav = path.resolve(process.cwd(), "data", "test_media_cache", "synthetic_voice.wav");
    const testMp4 = path.resolve(process.cwd(), "data", "test_media_cache", "synthetic_singing.mp4");
    if (!fs.existsSync(path.dirname(testWav))) {
      fs.mkdirSync(path.dirname(testWav), { recursive: true });
    }
    const { execFile } = await import("child_process");
    await new Promise((resolve) => {
      execFile("ffmpeg", [
        "-nostdin", "-y", "-f", "lavfi", "-i", "sine=frequency=440:duration=1",
        testWav
      ], { timeout: 5000, windowsHide: true }, () => resolve());
    });
    await new Promise((resolve) => {
      execFile("ffmpeg", [
        "-nostdin", "-y", "-f", "lavfi", "-i", "testsrc=duration=1:size=160x120:rate=10",
        "-f", "lavfi", "-i", "sine=frequency=330:duration=1",
        "-c:v", "libx264", "-c:a", "aac", "-shortest", testMp4
      ], { timeout: 8000, windowsHide: true }, () => resolve());
    });

    if (fs.existsSync(testWav)) {
      const meta = await pipeline.prepareAudioRecord(testWav, fs.statSync(testWav).size);
      assert(meta.durationSecs !== null && meta.durationSecs > 0.5, "Expected valid WAV duration from ffprobe");
      assert.strictEqual(meta.sampleRate, 44100, "Expected 44100 Hz sample rate");
      assert.strictEqual(meta.listenPath, null, "Small standard WAV should not need an extra MP3 proxy");
      fs.unlinkSync(testWav);
    }

    if (fs.existsSync(testMp4)) {
      const proxyAudio = await pipeline.extractAudioProxy(testMp4, "_audio.mp3");
      assert(proxyAudio !== null && fs.existsSync(proxyAudio), "Expected MP3 audio extraction from MP4");
      assert(fs.statSync(proxyAudio).size > 0, "Extracted MP3 must be non-empty");
      fs.unlinkSync(testMp4);
      fs.unlinkSync(proxyAudio);
    }
  });

  it("extractMediaItems detects .docx attachments by extension, MIME type, and direct URL", () => {
    const mockMessage = {
      content: "Also check https://example.com/specs/plan.docx?dl=1",
      attachments: new Map([
        ["d1", { url: "https://cdn.discordapp.com/attachments/1/notes.docx", name: "notes.docx", contentType: "", size: 12000 }],
        ["d2", { url: "https://cdn.discordapp.com/attachments/1/upload_no_ext", name: "report", contentType: "application/vnd.openxmlformats-officedocument.wordprocessingml.document", size: 24000 }]
      ]),
      embeds: [],
      stickers: new Map()
    };

    const items = pipeline.extractMediaItems(mockMessage);
    assert.strictEqual(items.length, 3, `Expected 3 document items, got ${items.length}`);
    assert(items.every(i => i.kind === "document"), "All matched items should have kind 'document'");
  });

  it("extractDocxInfo parses DEFLATE/STORE ZIP entries, entities, tables, footnotes, and handles corrupt input", () => {
    const testDir = path.resolve(process.cwd(), "data", "test_media_cache");
    if (!fs.existsSync(testDir)) fs.mkdirSync(testDir, { recursive: true });
    const docxPath = path.join(testDir, "spec_test.docx");
    const corruptPath = path.join(testDir, "corrupt.docx");

    const docXml = `<?xml version="1.0" encoding="UTF-8"?>
      <w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
        <w:body>
          <w:p><w:r><w:t>Architecture &amp; Scope</w:t></w:r><w:tab/><w:r><w:t>v1.0</w:t></w:r></w:p>
          <w:p><w:r><w:t>Line 1</w:t></w:r><w:br/><w:r><w:t>Line 2 &lt;verified&gt; &#x2014; ok</w:t></w:r></w:p>
          <w:tbl><w:tr><w:tc><w:p><w:r><w:t>Key</w:t></w:r></w:p></w:tc><w:tc><w:p><w:r><w:t>Val</w:t></w:r></w:p></w:tc></w:tr></w:tbl>
        </w:body>
      </w:document>`;
    const fnXml = `<w:footnotes><w:footnote><w:p><w:r><w:t>Footnote alpha</w:t></w:r></w:p></w:footnote></w:footnotes>`;

    fs.writeFileSync(docxPath, buildTestZip([
      { name: "word/document.xml", content: docXml, method: 8, zeroLocalSizes: true },
      { name: "word/footnotes.xml", content: fnXml, method: 0 }
    ]));
    fs.writeFileSync(corruptPath, Buffer.from("not a zip archive"));

    const info = pipeline.extractDocxInfo(docxPath, 40);
    assert(info !== null, "Expected valid DOCX extraction");
    assert(info.text.includes("Architecture & Scope\tv1.0"), `Unexpected text: ${info.text}`);
    assert(info.text.includes("Line 1\nLine 2 <verified> — ok"), "Expected <w:br/> and XML entity decoding");
    assert(info.text.includes("Key | Val"), `Expected single-line table row, got: ${info.text}`);
    assert(info.text.includes("[Footnotes]\nFootnote alpha"), "Expected footnotes extraction");
    assert(info.wordCount > 5 && info.paragraphCount >= 4, "Expected word and paragraph counts");
    assert.strictEqual(info.truncated, true, "Expected truncation flag when previewChars=40");
    assert(info.extractedTextPath && fs.existsSync(info.extractedTextPath), "Expected sidecar _extracted.txt file");

    const promptBlock = pipeline.formatPromptInjection([{
      kind: "document",
      localPath: docxPath,
      sizeBytes: fs.statSync(docxPath).size,
      extractedTextPath: info.extractedTextPath,
      textPreview: info.preview,
      wordCount: info.wordCount,
      paragraphCount: info.paragraphCount,
      truncated: info.truncated
    }]);
    assert(promptBlock.includes("📄 Document:"));
    assert(promptBlock.includes("Extracted Text:"));
    assert(promptBlock.includes("truncated"));

    assert.strictEqual(pipeline.extractDocxInfo(corruptPath), null, "Corrupt DOCX should return null safely");

    fs.unlinkSync(info.extractedTextPath);
    fs.unlinkSync(docxPath);
    fs.unlinkSync(corruptPath);
  });

  it("extractOutgoingMedia detects standalone and markdown .docx paths", () => {
    const testDir = path.resolve(process.cwd(), "data", "test_media_cache");
    if (!fs.existsSync(testDir)) fs.mkdirSync(testDir, { recursive: true });
    const docxA = path.join(testDir, "summary.docx");
    const docxB = path.join(testDir, "appendix.docx");
    fs.writeFileSync(docxA, Buffer.from([0x50, 0x4b, 0x03, 0x04]));
    fs.writeFileSync(docxB, Buffer.from([0x50, 0x4b, 0x03, 0x04]));

    const res = pipeline.extractOutgoingMedia(`Done: ${docxA} and [Appendix](${docxB})`);
    assert.strictEqual(res.filesToAttach.length, 2, `Expected 2 docx attachments, got ${res.filesToAttach.length}`);

    fs.unlinkSync(docxA);
    fs.unlinkSync(docxB);
  });

  it("extractMediaItems classifies .md, .txt, .pdf, .json, and unknown attachments as document (never image)", () => {
    const mockMessage = {
      content: "Check https://example.com/notes.md and https://example.com/spec.pdf?dl=1",
      attachments: new Map([
        ["t1", { url: "https://cdn.discordapp.com/attachments/1/brief.md", name: "brief.md", contentType: "text/markdown; charset=utf-8", size: 1100 }],
        ["t2", { url: "https://cdn.discordapp.com/attachments/1/log.txt", name: "log.txt", contentType: "", size: 500 }],
        ["t3", { url: "https://cdn.discordapp.com/attachments/1/report.pdf", name: "report.pdf", contentType: "application/pdf", size: 22000 }],
        ["t4", { url: "https://cdn.discordapp.com/attachments/1/data.json", name: "data.json", contentType: "application/json", size: 900 }],
        ["t5", { url: "https://cdn.discordapp.com/attachments/1/mystery.bin", name: "mystery.bin", contentType: "application/octet-stream", size: 400 }]
      ]),
      embeds: [],
      stickers: new Map()
    };

    const items = pipeline.extractMediaItems(mockMessage);
    assert.strictEqual(items.length, 7, `Expected 7 document items, got ${items.length}`);
    assert(items.every(i => i.kind === "document"), `Expected all document items, got: ${items.map(i => `${i.name}:${i.kind}`).join(", ")}`);
  });

  await itAsync("processInboundMedia preserves document extensions, sniffs magic bytes, and previews UTF-8 text without OCR", async () => {
    const http = await import("http");
    const fixtures = {
      "/brief.md": { ct: "text/plain; charset=utf-8", body: Buffer.from("# Weekly Audit\n\nThree.js r188 shipped today.\n", "utf8") },
      "/spec.pdf": { ct: "application/octet-stream", body: Buffer.from("%PDF-1.7\n1 0 obj\n<<>>\nendobj\n", "binary") },
      "/fake.png": { ct: "image/png", body: Buffer.from("# Misnamed Markdown\nActually UTF-8 text, not a PNG.\n", "utf8") },
      "/icon.svg": { ct: "image/svg+xml", body: Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"></svg>', "utf8") },
      "/real.png": { ct: "application/octet-stream", body: Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]) }
    };

    const server = http.createServer((req, res) => {
      const f = fixtures[req.url];
      if (!f) { res.writeHead(404); res.end(); return; }
      res.writeHead(200, { "Content-Type": f.ct });
      res.end(f.body);
    });
    await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
    const port = server.address().port;

    try {
      const mockMessage = {
        content: "",
        attachments: new Map([
          ["m1", { url: `http://127.0.0.1:${port}/brief.md`, name: "brief.md", contentType: "text/markdown", size: 46 }],
          ["m2", { url: `http://127.0.0.1:${port}/spec.pdf`, name: "spec.pdf", contentType: "application/octet-stream", size: 28 }],
          ["m3", { url: `http://127.0.0.1:${port}/fake.png`, name: "fake.png", contentType: "image/png", size: 51 }],
          ["m4", { url: `http://127.0.0.1:${port}/icon.svg`, name: "icon.svg", contentType: "image/svg+xml", size: 48 }],
          ["m5", { url: `http://127.0.0.1:${port}/real.png`, name: "real.png", contentType: "application/octet-stream", size: 8 }]
        ]),
        embeds: [],
        stickers: new Map()
      };

      const records = await pipeline.processInboundMedia(mockMessage);
      assert.strictEqual(records.length, 5);

      const byName = Object.fromEntries(records.map(r => [r.originalName, r]));
      assert.strictEqual(byName["brief.md"].kind, "document");
      assert.strictEqual(path.extname(byName["brief.md"].localPath), ".md", `Expected .md, got ${byName["brief.md"].localPath}`);
      assert(byName["brief.md"].textPreview && byName["brief.md"].textPreview.includes("Weekly Audit"));
      assert(!byName["brief.md"].ocrText, "Should never run OCR on markdown");

      assert.strictEqual(byName["spec.pdf"].kind, "document");
      assert.strictEqual(path.extname(byName["spec.pdf"].localPath), ".pdf");

      assert.strictEqual(byName["fake.png"].kind, "document", "Misnamed UTF-8 text should reclassify from image to document");
      assert.strictEqual(path.extname(byName["fake.png"].localPath), ".txt", `Expected .txt for misnamed markdown, got ${byName["fake.png"].localPath}`);
      assert(byName["fake.png"].textPreview && byName["fake.png"].textPreview.includes("Misnamed Markdown"));

      assert.strictEqual(byName["icon.svg"].kind, "image");
      assert.strictEqual(path.extname(byName["icon.svg"].localPath), ".svg");

      assert.strictEqual(byName["real.png"].kind, "image");
      assert.strictEqual(path.extname(byName["real.png"].localPath), ".png");

      const prompt = pipeline.formatPromptInjection([byName["brief.md"]]);
      assert(prompt.includes("📄 Document:") && prompt.includes("Weekly Audit"));
      assert(!prompt.includes("visual pages"), "Plain text markdown should not show visual pages hint");

      for (const r of records) {
        if (fs.existsSync(r.localPath)) fs.unlinkSync(r.localPath);
      }
    } finally {
      server.close();
    }
  });

  await itAsync("extractKeyframe and extractStoryboard resolve null cleanly on missing input (no ReferenceError)", async () => {
    const missing = path.resolve(process.cwd(), "data", "test_media_cache", "does_not_exist.mp4");
    assert.strictEqual(await pipeline.extractKeyframe(missing), null);
    assert.strictEqual(await pipeline.extractStoryboard(missing), null);
  });

  // Clean test directory
  const testDir = path.resolve(process.cwd(), "data", "test_media_cache");
  if (fs.existsSync(testDir)) {
    fs.rmSync(testDir, { recursive: true, force: true });
  }

  console.log("\n=======================================================");
  console.log(`   TEST RESULTS: ${passed}/${total} PASSED (${total - passed} FAILED)`);
  console.log("=======================================================\n");

  if (passed !== total) {
    process.exit(1);
  } else {
    process.exit(0);
  }
}

run().catch(err => {
  console.error("Test runner failed:", err);
  process.exit(1);
});
