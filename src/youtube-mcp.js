/**
 * ══════════════════════════════════════════════════════════════════════
 * 📺 AG2 DISCORD GATEWAY - YOUTUBE MCP TOOL DEFINITIONS & DISPATCHER
 * Exposes general YouTube search (videos, movies, channels, playlists),
 * video details (with Free-with-ads vs Paid status), channel uploads,
 * playlists, and watch-next recommendations to AG2 agents.
 * ══════════════════════════════════════════════════════════════════════
 */

export const YOUTUBE_TOOLS = [
  {
    name: "youtube_get_status",
    description: "Check YouTube API connectivity, active engine mode (keyless Innertube vs Google YouTube Data API v3), region, and language.",
    inputSchema: {
      type: "object",
      properties: {}
    }
  },
  {
    name: "youtube_search",
    description: "Search YouTube for videos, official YouTube Movies, Free-with-ads movies, channels, playlists, or live streams.",
    inputSchema: {
      type: "object",
      properties: {
        query: { type: "string", description: "Search query (e.g. 'Hackers 1995 full movie' or 'MicaNT kernel')." },
        type: {
          type: "string",
          enum: ["all", "videos", "movies", "free_movies", "channels", "playlists", "live"],
          description: "Filter search result type (default: 'all')."
        },
        limit: { type: "number", description: "Maximum number of results to return (1-25, default: 10)." }
      },
      required: ["query"]
    }
  },
  {
    name: "youtube_get_video",
    description: "Fetch detailed metadata for a YouTube video or movie (title, channel, view count, date, description, offer hint like 'Free with ads' vs 'Paid', and related videos).",
    inputSchema: {
      type: "object",
      properties: {
        id: { type: "string", description: "YouTube video ID (11 chars) or full youtube.com / youtu.be URL." },
        relatedLimit: { type: "number", description: "Number of related up-next videos to include (default: 8)." }
      },
      required: ["id"]
    }
  },
  {
    name: "youtube_get_channel",
    description: "Fetch channel info (title, handle, subscriber count, description) and recent uploads by UC ID, @handle, or URL.",
    inputSchema: {
      type: "object",
      properties: {
        id: { type: "string", description: "Channel ID (UC...), @handle, or YouTube channel URL." },
        limit: { type: "number", description: "Maximum recent uploads to include (default: 10)." }
      },
      required: ["id"]
    }
  },
  {
    name: "youtube_get_playlist",
    description: "Inspect a YouTube playlist title and contained video list by playlist ID or URL.",
    inputSchema: {
      type: "object",
      properties: {
        id: { type: "string", description: "Playlist ID (PL..., VL...) or full YouTube playlist URL." },
        limit: { type: "number", description: "Maximum videos to retrieve (default: 25)." }
      },
      required: ["id"]
    }
  },
  {
    name: "youtube_get_recommendations",
    description: "Fetch watch-next recommended videos related to a seed YouTube video ID or URL.",
    inputSchema: {
      type: "object",
      properties: {
        id: { type: "string", description: "Seed YouTube video ID or URL." },
        limit: { type: "number", description: "Maximum recommendations to return (default: 10)." }
      },
      required: ["id"]
    }
  }
];

function formatSearchItemLine(item, idx) {
  const tag = item.isMovie ? " [MOVIE]" : item.kind && item.kind !== "video" ? ` [${item.kind.toUpperCase()}]` : "";
  const by = item.author ? ` — ${item.author}` : "";
  const dur = item.duration ? ` (${item.duration})` : "";
  const stats = item.views ? ` | ${item.views}` : item.subscribers ? ` | ${item.subscribers}` : "";
  const badges = item.badges?.length ? ` {${item.badges.join(", ")}}` : "";
  return `${idx + 1}.${tag} **${item.title}**${by}${dur}${stats}${badges} — \`${item.id}\` (<${item.url}>)`;
}

export async function handleYouTubeToolCall(name, args, callGateway) {
  switch (name) {
    case "youtube_get_status": {
      const res = await callGateway("/api/youtube/status");
      if (!res.ok) throw new Error(res.error || "Failed to get YouTube status");
      return (
        `📺 **YouTube API Status**:\n` +
        `• **Engine**: \`${res.engine}\`\n` +
        `• **Google Data API v3 Key**: ${res.apiV3Configured ? "✅ Configured" : "⚪ Not set (Keyless Innertube active)"}\n` +
        `• **Region / Language**: ${res.region || "US"} / ${res.language || "en"}`
      );
    }

    case "youtube_search": {
      const qs = new URLSearchParams({
        q: args.query,
        type: args.type || "all",
        limit: String(args.limit || 10)
      });
      const res = await callGateway(`/api/youtube/search?${qs.toString()}`);
      if (!res.ok) throw new Error(res.error || "YouTube search failed");

      const results = res.results || [];
      if (results.length === 0) return `🔍 No YouTube results found for: "${args.query}"`;

      let text = `📺 **YouTube Search ("${args.query}", ${res.type}, engine: ${res.source})** — ${results.length} results:\n`;
      for (const [i, item] of results.entries()) {
        text += `${formatSearchItemLine(item, i)}\n`;
      }
      return text.trim();
    }

    case "youtube_get_video": {
      const targetId = args.id || args.videoId || args.url;
      if (!targetId) throw new Error("Field 'id' is required.");
      const qs = new URLSearchParams({ id: targetId });
      if (args.relatedLimit) qs.append("relatedLimit", String(args.relatedLimit));
      const res = await callGateway(`/api/youtube/video?${qs.toString()}`);
      if (!res.ok) throw new Error(res.error || "Failed to fetch YouTube video details");

      const v = res.video || {};
      const lines = [
        `📺 **${v.title || v.videoId}**`,
        `• **Channel**: ${v.author || "Unknown"}${v.subscribers ? ` (${v.subscribers})` : ""}`,
        `• **Views / Published**: ${v.viewCount || "N/A"} | ${v.publishedAt || "N/A"}${v.duration ? ` | Duration: ${v.duration}` : ""}`,
        `• **Offer / Tier**: ${v.offerHint || "Standard YouTube"}`,
        `• **URL**: ${v.url}`
      ];
      if (v.description) {
        const snippet = v.description.replace(/\s+/g, " ").slice(0, 400);
        lines.push(`• **Description**: ${snippet}${v.description.length > 400 ? "..." : ""}`);
      }
      if (res.relatedVideos?.length) {
        lines.push(`• **Related (${res.relatedVideos.length})**:`);
        for (const [i, rel] of res.relatedVideos.slice(0, 5).entries()) {
          lines.push(`  ${i + 1}. **${rel.title}** (${rel.duration || "?"}) — \`${rel.videoId}\``);
        }
      }
      return lines.join("\n");
    }

    case "youtube_get_channel": {
      const targetId = args.id || args.handle || args.url;
      if (!targetId) throw new Error("Field 'id' is required.");
      const qs = new URLSearchParams({ id: targetId });
      if (args.limit) qs.append("limit", String(args.limit));
      const res = await callGateway(`/api/youtube/channel?${qs.toString()}`);
      if (!res.ok) throw new Error(res.error || "Failed to fetch YouTube channel");

      const ch = res.channel || {};
      const videos = res.videos || [];
      const lines = [
        `📡 **${ch.title || ch.channelId}**${ch.handle ? ` (${ch.handle})` : ""}`,
        `• **Subscribers**: ${ch.subscribers || "N/A"} | **URL**: ${ch.url}`
      ];
      if (ch.description) {
        lines.push(`• **About**: ${ch.description.replace(/\s+/g, " ").slice(0, 260)}`);
      }
      if (videos.length > 0) {
        lines.push(`• **Recent Uploads (${videos.length})**:`);
        for (const [i, vid] of videos.entries()) {
          lines.push(`  ${i + 1}. **${vid.title}**${vid.duration ? ` (${vid.duration})` : ""} — \`${vid.videoId}\``);
        }
      }
      return lines.join("\n");
    }

    case "youtube_get_playlist": {
      const targetId = args.id || args.playlistId || args.url;
      if (!targetId) throw new Error("Field 'id' is required.");
      const qs = new URLSearchParams({ id: targetId });
      if (args.limit) qs.append("limit", String(args.limit));
      const res = await callGateway(`/api/youtube/playlist?${qs.toString()}`);
      if (!res.ok) throw new Error(res.error || "Failed to fetch YouTube playlist");

      const pl = res.playlist || {};
      const videos = res.videos || [];
      const lines = [
        `🗂️ **Playlist: ${pl.title || pl.playlistId}** (${videos.length} shown${pl.videoCount ? ` / ${pl.videoCount} total` : ""})`,
        `• **URL**: ${pl.url}`
      ];
      for (const [i, vid] of videos.entries()) {
        lines.push(`${i + 1}. **${vid.title}**${vid.author ? ` — ${vid.author}` : ""} \`[${vid.videoId}]\``);
      }
      return lines.join("\n");
    }

    case "youtube_get_recommendations": {
      const targetId = args.id || args.videoId || args.url;
      if (!targetId) throw new Error("Field 'id' is required.");
      const qs = new URLSearchParams({ id: targetId });
      if (args.limit) qs.append("limit", String(args.limit));
      const res = await callGateway(`/api/youtube/recommendations?${qs.toString()}`);
      if (!res.ok) throw new Error(res.error || "Failed to fetch YouTube recommendations");

      const recs = res.recommendations || [];
      if (recs.length === 0) return `No related recommendations found for ${targetId}.`;
      const lines = [`🎬 **Up-Next Recommendations for "${res.title || res.videoId}"**:`];
      for (const [i, r] of recs.entries()) {
        lines.push(`${i + 1}. **${r.title}**${r.duration ? ` (${r.duration})` : ""} — \`${r.videoId}\``);
      }
      return lines.join("\n");
    }

    default:
      throw new Error(`Unhandled YouTube tool: ${name}`);
  }
}
