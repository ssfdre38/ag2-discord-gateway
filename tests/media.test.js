import assert from "assert";
import fs from "fs";
import path from "path";
import { MediaPipeline } from "../src/media-pipeline.js";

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
