/**
 * ══════════════════════════════════════════════════════════════════════
 * 📺 AG2 DISCORD GATEWAY - YOUTUBE DISCORD BOT COMMAND HANDLER
 * In-chat commands (!yt / !youtube) for live YouTube discovery & lookup.
 * ══════════════════════════════════════════════════════════════════════
 */

import { getYouTubeService } from "./youtube-service.js";
import { config } from "./config.js";

export async function handleYouTubeCommand(message, cleanText) {
  const text = (cleanText || "").trim();
  if (!/^!(?:yt|youtube)(?:\s+.*)?$/i.test(text)) {
    return false;
  }

  const rawArgs = text.replace(/^!(?:yt|youtube)\s*/i, "").trim();
  const parts = rawArgs.split(/\s+/);
  const subAction = (parts[0] || "").toLowerCase();
  const param = parts.slice(1).join(" ").trim();

  const yt = getYouTubeService({
    apiKey: config.youtubeApiKey,
    hl: config.youtubeLanguage,
    gl: config.youtubeRegion
  });

  if (!subAction || subAction === "help") {
    await message.reply(
      `📺 **YouTube Commands**:\n` +
      `• \`!yt status\`: Check active YouTube engine (Innertube / Data API v3)\n` +
      `• \`!yt search <query>\`: Search YouTube videos, channels & playlists\n` +
      `• \`!yt movies <query>\`: Search official YouTube Movies & full-length films\n` +
      `• \`!yt free <query>\`: Hunt for free-with-ads movies & shows\n` +
      `• \`!yt info <videoIdOrUrl>\`: Video/movie details, Free vs Paid tier & related\n` +
      `• \`!yt channel <@handleOrUCId>\`: View channel metadata & recent uploads\n` +
      `• \`!yt playlist <playlistIdOrUrl>\`: Inspect videos inside a playlist`
    );
    return true;
  }

  if (subAction === "status") {
    const status = yt.getStatus();
    await message.reply(
      `📺 **YouTube API Status**:\n` +
      `• **Engine**: \`${status.engine}\`\n` +
      `• **Data API v3 Key**: ${status.apiV3Configured ? "✅ Configured" : "⚪ Not set (Keyless Innertube ready)"}\n` +
      `• **Region / Lang**: ${status.region} / ${status.language}`
    );
    return true;
  }

  if (subAction === "search" || subAction === "movies" || subAction === "free" || subAction === "channels" || subAction === "playlists") {
    if (!param) {
      await message.reply(`⚠️ **Usage**: \`!yt ${subAction} <query>\``);
      return true;
    }
    const typeMap = {
      search: "all",
      movies: "movies",
      free: "free_movies",
      channels: "channels",
      playlists: "playlists"
    };
    const res = await yt.search(param, { type: typeMap[subAction], limit: 6 });
    if (!res.ok) {
      await message.reply(`⚠️ **YouTube Search Failed**: ${res.error}`);
      return true;
    }
    if (!res.results?.length) {
      await message.reply(`🔍 No YouTube results found for: "${param}"`);
      return true;
    }
    let reply = `📺 **YouTube ${subAction === "search" ? "Search" : subAction} for "${param}"** (${res.source}):\n`;
    for (const [i, item] of res.results.entries()) {
      const badge = item.isMovie ? " 🎬" : item.kind !== "video" ? ` [${item.kind}]` : "";
      const by = item.author ? ` — ${item.author}` : "";
      const dur = item.duration ? ` (${item.duration})` : "";
      reply += `${i + 1}.${badge} **${item.title}**${by}${dur} — \`${item.id}\`\n`;
    }
    reply += `\n*Inspect details with \`!yt info <id>\`*`;
    await message.reply(reply.slice(0, 1950));
    return true;
  }

  if (subAction === "info" || subAction === "video") {
    if (!param) {
      await message.reply("⚠️ **Usage**: `!yt info <videoId or YouTube URL>`");
      return true;
    }
    const res = await yt.getVideoDetails(param, { relatedLimit: 4 });
    if (!res.ok) {
      await message.reply(`⚠️ **YouTube Lookup Failed**: ${res.error}`);
      return true;
    }
    const v = res.video;
    let reply =
      `📺 **${v.title}**\n` +
      `• **Channel**: ${v.author || "Unknown"}${v.subscribers ? ` (${v.subscribers})` : ""}\n` +
      `• **Views / Date**: ${v.viewCount || "N/A"} | ${v.publishedAt || "N/A"}${v.duration ? ` | ${v.duration}` : ""}\n` +
      `• **Offer**: ${v.offerHint || "Standard YouTube"}\n` +
      `• **Link**: ${v.url}`;
    if (v.description) {
      const desc = v.description.replace(/\s+/g, " ").slice(0, 260);
      reply += `\n• **Summary**: ${desc}${v.description.length > 260 ? "..." : ""}`;
    }
    await message.reply(reply.slice(0, 1950));
    return true;
  }

  if (subAction === "channel") {
    if (!param) {
      await message.reply("⚠️ **Usage**: `!yt channel <@handle, UC ID, or URL>`");
      return true;
    }
    const res = await yt.getChannel(param, { limit: 5 });
    if (!res.ok) {
      await message.reply(`⚠️ **Channel Lookup Failed**: ${res.error}`);
      return true;
    }
    const ch = res.channel;
    let reply =
      `📡 **${ch.title}**${ch.handle ? ` (${ch.handle})` : ""}\n` +
      `• **Subscribers**: ${ch.subscribers || "N/A"} | ${ch.url}\n`;
    if (res.videos?.length) {
      reply += `• **Recent Uploads**:\n`;
      for (const [i, v] of res.videos.entries()) {
        reply += `${i + 1}. **${v.title}**${v.duration ? ` (${v.duration})` : ""} \`[${v.videoId}]\`\n`;
      }
    }
    await message.reply(reply.slice(0, 1950));
    return true;
  }

  if (subAction === "playlist") {
    if (!param) {
      await message.reply("⚠️ **Usage**: `!yt playlist <playlistId or URL>`");
      return true;
    }
    const res = await yt.getPlaylist(param, { limit: 8 });
    if (!res.ok) {
      await message.reply(`⚠️ **Playlist Lookup Failed**: ${res.error}`);
      return true;
    }
    const pl = res.playlist;
    let reply = `🗂️ **Playlist: ${pl.title}** (${res.videos.length} shown)\n`;
    for (const [i, v] of res.videos.entries()) {
      reply += `${i + 1}. **${v.title}**${v.author ? ` — ${v.author}` : ""} \`[${v.videoId}]\`\n`;
    }
    await message.reply(reply.slice(0, 1950));
    return true;
  }

  // Convenience fallback: !yt <search query> searches directly
  const fallbackRes = await yt.search(rawArgs, { type: "all", limit: 6 });
  if (!fallbackRes.ok || !fallbackRes.results?.length) {
    await message.reply(`🔍 No YouTube results found for: "${rawArgs}". Try \`!yt help\` for commands.`);
    return true;
  }
  let reply = `📺 **YouTube Results for "${rawArgs}"**:\n`;
  for (const [i, item] of fallbackRes.results.entries()) {
    const dur = item.duration ? ` (${item.duration})` : "";
    reply += `${i + 1}. **${item.title}**${item.author ? ` — ${item.author}` : ""}${dur} \`[${item.id}]\`\n`;
  }
  await message.reply(reply.slice(0, 1950));
  return true;
}
