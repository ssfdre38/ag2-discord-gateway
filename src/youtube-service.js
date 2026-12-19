/**
 * ══════════════════════════════════════════════════════════════════════
 * 📺 AG2 DISCORD GATEWAY // YOUTUBE API & DISCOVERY SERVICE
 * Dual-engine YouTube integration:
 *   1. Official YouTube Data API v3 (when YOUTUBE_API_KEY is configured)
 *   2. Keyless native YouTube Innertube WEB client (zero-config default)
 * Supports search (videos, movies, channels, playlists, live), video info,
 * channel uploads, playlist contents, and watch-next recommendations.
 * ══════════════════════════════════════════════════════════════════════
 */

const INNERTUBE_BASE = "https://www.youtube.com/youtubei/v1";
const DATA_API_BASE = "https://www.googleapis.com/youtube/v3";
const INNERTUBE_CLIENT_VERSION = "2.20261201.00.00";
const DEFAULT_USER_AGENT = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";

const ALLOWED_YOUTUBE_HOSTS = new Set([
  "youtube.com",
  "www.youtube.com",
  "m.youtube.com",
  "music.youtube.com",
  "youtu.be"
]);

const SEARCH_TYPE_PARAMS = {
  all: undefined,
  video: "EgIQAQ%3D%3D",
  videos: "EgIQAQ%3D%3D",
  movie: "EgIQAQ%3D%3D",
  movies: "EgIQAQ%3D%3D",
  free_movies: "EgIQAQ%3D%3D",
  channel: "EgIQAg%3D%3D",
  channels: "EgIQAg%3D%3D",
  playlist: "EgIQAw%3D%3D",
  playlists: "EgIQAw%3D%3D",
  live: "EgJAAQ%3D%3D"
};

const DATA_API_TYPE_MAP = {
  all: "video,channel,playlist",
  video: "video",
  videos: "video",
  movie: "video",
  movies: "video",
  free_movies: "video",
  channel: "channel",
  channels: "channel",
  playlist: "playlist",
  playlists: "playlist",
  live: "video"
};

/** Extracts plain text from YouTube UI text wrappers ({ simpleText }, { runs }, { content }). */
export function runsText(node) {
  if (!node) return "";
  if (typeof node === "string") return node;
  if (typeof node.simpleText === "string") return node.simpleText;
  if (typeof node.content === "string") return node.content;
  if (Array.isArray(node.runs)) {
    return node.runs.map(r => (typeof r?.text === "string" ? r.text : "")).join("");
  }
  return "";
}

/** Formats ISO-8601 duration (PT1H45M25S) into compact HH:MM:SS or MM:SS display string. */
export function formatIsoDuration(iso) {
  if (!iso || typeof iso !== "string") return "";
  const m = iso.match(/^PT(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?$/i);
  if (!m) return iso;
  const h = parseInt(m[1] || "0", 10);
  const min = parseInt(m[2] || "0", 10);
  const sec = parseInt(m[3] || "0", 10);
  const pad = n => String(n).padStart(2, "0");
  return h > 0 ? `${h}:${pad(min)}:${pad(sec)}` : `${min}:${pad(sec)}`;
}

/** Extracts an 11-character YouTube video ID from a URL or raw ID string. */
export function extractVideoId(input) {
  if (!input || typeof input !== "string") return null;
  const trimmed = input.trim();
  if (/^[A-Za-z0-9_-]{11}$/.test(trimmed)) return trimmed;

  try {
    const u = new URL(trimmed);
    const host = u.hostname.toLowerCase();
    if (!ALLOWED_YOUTUBE_HOSTS.has(host)) return null;
    if (host === "youtu.be") {
      const seg = u.pathname.split("/").filter(Boolean)[0];
      return seg && /^[A-Za-z0-9_-]{11}$/.test(seg) ? seg : null;
    }
    const vParam = u.searchParams.get("v");
    if (vParam && /^[A-Za-z0-9_-]{11}$/.test(vParam)) return vParam;
    const pathMatch = u.pathname.match(/^\/(?:shorts|embed|live|v)\/([A-Za-z0-9_-]{11})/);
    return pathMatch ? pathMatch[1] : null;
  } catch {
    return null;
  }
}

/** Extracts a playlist ID from a URL (?list=...) or bare ID (PL..., UU..., VLPL...). */
export function extractPlaylistId(input) {
  if (!input || typeof input !== "string") return null;
  const trimmed = input.trim();
  if (/^(?:VL)?[A-Za-z0-9_-]{10,}$/.test(trimmed) && !trimmed.includes("/")) {
    return trimmed.startsWith("VL") ? trimmed.slice(2) : trimmed;
  }
  try {
    const u = new URL(trimmed);
    if (!ALLOWED_YOUTUBE_HOSTS.has(u.hostname.toLowerCase())) return null;
    const listParam = u.searchParams.get("list");
    return listParam && /^[A-Za-z0-9_-]{10,}$/.test(listParam) ? listParam : null;
  } catch {
    return null;
  }
}

/** Normalizes a channel target (UC... ID, @handle, or allowlisted YouTube URL). */
export function extractChannelTarget(input) {
  if (!input || typeof input !== "string") return null;
  const trimmed = input.trim();
  if (/^UC[A-Za-z0-9_-]{20,}$/.test(trimmed)) {
    return { browseId: trimmed };
  }
  if (/^@[A-Za-z0-9._-]{2,60}$/.test(trimmed)) {
    return { url: `https://www.youtube.com/${trimmed}` };
  }
  try {
    const u = new URL(trimmed);
    if (!ALLOWED_YOUTUBE_HOSTS.has(u.hostname.toLowerCase())) return null;
    const chMatch = u.pathname.match(/^\/channel\/(UC[A-Za-z0-9_-]{20,})/);
    if (chMatch) return { browseId: chMatch[1] };
    return { url: u.toString() };
  } catch {
    return null;
  }
}

/** Walks an arbitrary Innertube JSON subtree up to maxDepth collecting matching property values. */
export function collectRenderers(root, keySet, maxItems = 60, maxDepth = 18) {
  const results = [];
  const stack = [{ node: root, depth: 0 }];

  while (stack.length > 0 && results.length < maxItems) {
    const { node, depth } = stack.pop();
    if (!node || typeof node !== "object" || depth > maxDepth) continue;

    if (Array.isArray(node)) {
      for (let i = node.length - 1; i >= 0; i--) {
        stack.push({ node: node[i], depth: depth + 1 });
      }
      continue;
    }

    for (const [k, v] of Object.entries(node)) {
      if (keySet.has(k) && v && typeof v === "object") {
        results.push({ type: k, value: v });
        if (results.length >= maxItems) break;
      } else if (v && typeof v === "object") {
        stack.push({ node: v, depth: depth + 1 });
      }
    }
  }
  return results;
}

function parseLockupViewModel(lvm) {
  if (!lvm || typeof lvm !== "object") return null;
  const contentId = lvm.contentId || "";
  const cType = lvm.contentType || "";
  const title = runsText(lvm.metadata?.lockupMetadataViewModel?.title);
  if (!title && !contentId) return null;

  const rows = lvm.metadata?.lockupMetadataViewModel?.metadata?.contentMetadataViewModel?.metadataRows || [];
  const flatParts = rows
    .flatMap(r => (r.metadataParts || []).map(p => runsText(p.text)).filter(Boolean));

  const overlayTexts = [];
  for (const ov of (lvm.contentImage?.thumbnailViewModel?.overlays || lvm.contentImage?.collectionThumbnailViewModel?.primaryThumbnail?.thumbnailViewModel?.overlays || [])) {
    for (const b of (ov.thumbnailBottomOverlayViewModel?.badges || ov.thumbnailOverlayBadgeViewModel?.thumbnailBadges || [])) {
      const txt = b?.thumbnailBadgeViewModel?.text;
      if (txt) overlayTexts.push(txt);
    }
  }

  const isPlaylist = cType === "LOCKUP_CONTENT_TYPE_PLAYLIST" || /^PL|^UU|^OLAK|^RD/.test(contentId);
  const isChannel = cType === "LOCKUP_CONTENT_TYPE_CHANNEL" || /^UC/.test(contentId);
  const kind = isPlaylist ? "playlist" : isChannel ? "channel" : "video";
  const url = isPlaylist
    ? `https://www.youtube.com/playlist?list=${contentId}`
    : isChannel
      ? `https://www.youtube.com/channel/${contentId}`
      : `https://www.youtube.com/watch?v=${contentId}`;

  const viewsPart = flatParts.find(t => /(?:\d[\d.,KMB]*\s+views?|^No views$)/i.test(t)) || "";
  const datePart = flatParts.find(t => /\b(?:ago|Streamed|Premiered)\b/i.test(t)) || "";
  const authorPart = flatParts.find(t => t !== viewsPart && t !== datePart && !/^\d+:\d{2}/.test(t) && t !== "Playlist") || "";

  return {
    kind,
    id: contentId,
    videoId: kind === "video" ? contentId : undefined,
    playlistId: kind === "playlist" ? contentId : undefined,
    channelId: kind === "channel" ? contentId : undefined,
    title,
    url,
    author: authorPart,
    duration: overlayTexts.find(t => /^\d+:\d{2}/.test(t)) || "",
    views: viewsPart,
    publishedAt: datePart,
    meta: flatParts.join(" · "),
    badges: overlayTexts,
    isMovie: false
  };
}

function parseRendererNode(entry) {
  const { type, value } = entry;
  if (!value) return null;

  if (type === "lockupViewModel") return parseLockupViewModel(value);

  if (type === "movieRenderer" || type === "videoRenderer" || type === "playlistVideoRenderer") {
    const videoId = value.videoId;
    if (!videoId) return null;
    const owner = runsText(value.ownerText) || runsText(value.longBylineText) || runsText(value.shortBylineText);
    const badges = [
      ...(value.badges || []).map(b => b?.metadataBadgeRenderer?.label),
      ...(value.bottomStandaloneBadges || []).map(b => b?.metadataBadgeRenderer?.label)
    ].filter(Boolean);
    const isMovie = type === "movieRenderer" || /YouTube Movies/i.test(owner);

    return {
      kind: isMovie ? "movie" : "video",
      id: videoId,
      videoId,
      title: runsText(value.title),
      url: `https://www.youtube.com/watch?v=${videoId}`,
      author: owner,
      duration: runsText(value.lengthText) || runsText(value.lengthSeconds),
      views: runsText(value.viewCountText) || runsText(value.shortViewCountText),
      publishedAt: runsText(value.publishedTimeText),
      description: runsText(value.descriptionSnippet),
      badges,
      isMovie
    };
  }

  if (type === "channelRenderer") {
    const channelId = value.channelId;
    if (!channelId) return null;
    const canonical = value.navigationEndpoint?.browseEndpoint?.canonicalBaseUrl;
    const handle = canonical?.startsWith("/@") ? canonical.slice(1) : "";
    return {
      kind: "channel",
      id: channelId,
      channelId,
      title: runsText(value.title),
      handle,
      url: canonical ? `https://www.youtube.com${canonical}` : `https://www.youtube.com/channel/${channelId}`,
      subscribers: runsText(value.videoCountText) || runsText(value.subscriberCountText),
      description: runsText(value.descriptionSnippet),
      isMovie: false
    };
  }

  if (type === "playlistRenderer") {
    const playlistId = value.playlistId;
    if (!playlistId) return null;
    return {
      kind: "playlist",
      id: playlistId,
      playlistId,
      title: runsText(value.title),
      url: `https://www.youtube.com/playlist?list=${playlistId}`,
      author: runsText(value.longBylineText) || runsText(value.shortBylineText),
      videoCount: parseInt(String(value.videoCount || "0"), 10) || undefined,
      isMovie: false
    };
  }

  return null;
}

export class YouTubeService {
  constructor(options = {}) {
    this.apiKey = options.apiKey !== undefined ? options.apiKey : (process.env.YOUTUBE_API_KEY || null);
    this.hl = options.hl || process.env.YOUTUBE_LANGUAGE || "en";
    this.gl = options.gl || process.env.YOUTUBE_REGION || "US";
    this.timeoutMs = options.timeoutMs || 10000;
    this.fetchImpl = options.fetchImpl || globalThis.fetch;
  }

  getStatus() {
    return {
      ok: true,
      enabled: true,
      engine: this.apiKey ? "youtube_v3_hybrid" : "youtube_innertube",
      apiV3Configured: Boolean(this.apiKey),
      innertubeReady: true,
      region: this.gl,
      language: this.hl
    };
  }

  async _postInnertube(endpoint, body = {}) {
    if (typeof this.fetchImpl !== "function") {
      throw new Error("Global fetch implementation unavailable");
    }
    const payload = {
      context: {
        client: {
          clientName: "WEB",
          clientVersion: INNERTUBE_CLIENT_VERSION,
          hl: this.hl,
          gl: this.gl
        }
      },
      ...body
    };
    const res = await this.fetchImpl(`${INNERTUBE_BASE}/${endpoint}?prettyPrint=false`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "User-Agent": DEFAULT_USER_AGENT,
        "Accept-Language": `${this.hl}-${this.gl},${this.hl};q=0.9`
      },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(this.timeoutMs)
    });
    if (!res.ok) {
      throw new Error(`YouTube Innertube HTTP ${res.status} on /${endpoint}`);
    }
    return res.json();
  }

  async _getDataApi(endpoint, params = {}) {
    if (!this.apiKey) {
      throw new Error("YOUTUBE_API_KEY is not configured");
    }
    const url = new URL(`${DATA_API_BASE}/${endpoint}`);
    for (const [k, v] of Object.entries(params)) {
      if (v !== undefined && v !== null && v !== "") url.searchParams.set(k, String(v));
    }
    url.searchParams.set("key", this.apiKey);

    const res = await this.fetchImpl(url.toString(), {
      method: "GET",
      headers: { Accept: "application/json" },
      signal: AbortSignal.timeout(this.timeoutMs)
    });
    const data = await res.json();
    if (!res.ok || data?.error) {
      const msg = data?.error?.message || `YouTube Data API v3 HTTP ${res.status}`;
      throw new Error(msg);
    }
    return data;
  }

  /** Searches general YouTube (videos, movies, channels, playlists, live). */
  async search(query, options = {}) {
    const q = String(query || "").trim();
    if (!q) return { ok: false, error: "Search query is required." };

    const rawType = String(options.type || "all").toLowerCase();
    const limit = Math.min(Math.max(parseInt(options.limit || "10", 10) || 10, 1), 25);

    if (this.apiKey && options.forceInnertube !== true) {
      try {
        return await this._searchDataApi(q, rawType, limit);
      } catch (err) {
        console.warn(`[YouTubeService] Data API v3 search failed (${err.message}); falling back to Innertube.`);
      }
    }

    try {
      const params = SEARCH_TYPE_PARAMS[rawType];
      const effectiveQuery = rawType === "free_movies" && !/free/i.test(q) ? `${q} free with ads YouTube Movies` : q;
      const payload = { query: effectiveQuery };
      if (params) payload.params = params;

      const data = await this._postInnertube("search", payload);
      const rendererKeys = new Set(["movieRenderer", "videoRenderer", "channelRenderer", "playlistRenderer", "lockupViewModel"]);
      const entries = collectRenderers(
        data.contents?.twoColumnSearchResultsRenderer?.primaryContents || data.contents,
        rendererKeys,
        limit * 3
      );

      const seen = new Set();
      let results = [];
      for (const entry of entries) {
        const parsed = parseRendererNode(entry);
        if (!parsed || !parsed.id || seen.has(parsed.id)) continue;
        if (rawType === "channels" || rawType === "channel") {
          if (parsed.kind !== "channel") continue;
        } else if (rawType === "playlists" || rawType === "playlist") {
          if (parsed.kind !== "playlist") continue;
        } else if (rawType === "videos" || rawType === "video") {
          if (parsed.kind !== "video" && parsed.kind !== "movie") continue;
        }
        seen.add(parsed.id);
        results.push(parsed);
      }

      if (rawType === "movies" || rawType === "movie" || rawType === "free_movies") {
        results.sort((a, b) => Number(Boolean(b.isMovie)) - Number(Boolean(a.isMovie)));
      }

      results = results.slice(0, limit);
      return {
        ok: true,
        source: "youtube_innertube",
        query: q,
        type: rawType,
        count: results.length,
        results
      };
    } catch (err) {
      return { ok: false, error: err.message };
    }
  }

  async _searchDataApi(q, rawType, limit) {
    const apiType = DATA_API_TYPE_MAP[rawType] || "video";
    const apiParams = {
      part: "snippet",
      q,
      type: apiType,
      maxResults: limit,
      regionCode: this.gl
    };
    if (rawType === "live") apiParams.eventType = "live";
    if (rawType === "movies" || rawType === "movie") apiParams.videoDuration = "long";

    const data = await this._getDataApi("search", apiParams);
    const items = data.items || [];
    const videoIds = items.map(it => it.id?.videoId).filter(Boolean);

    const detailMap = new Map();
    if (videoIds.length > 0) {
      const vRes = await this._getDataApi("videos", {
        part: "contentDetails,statistics",
        id: videoIds.join(",")
      });
      for (const v of (vRes.items || [])) {
        detailMap.set(v.id, v);
      }
    }

    const results = items.map(it => {
      const vid = it.id?.videoId;
      const cid = it.id?.channelId;
      const pid = it.id?.playlistId;
      const kind = vid ? "video" : cid ? "channel" : "playlist";
      const id = vid || cid || pid || "";
      const extra = vid ? detailMap.get(vid) : null;
      return {
        kind,
        id,
        videoId: vid,
        channelId: cid,
        playlistId: pid,
        title: it.snippet?.title || "",
        url: vid
          ? `https://www.youtube.com/watch?v=${vid}`
          : pid
            ? `https://www.youtube.com/playlist?list=${pid}`
            : `https://www.youtube.com/channel/${cid}`,
        author: it.snippet?.channelTitle || "",
        duration: formatIsoDuration(extra?.contentDetails?.duration),
        views: extra?.statistics?.viewCount ? `${extra.statistics.viewCount} views` : undefined,
        publishedAt: it.snippet?.publishedAt || "",
        description: it.snippet?.description || "",
        isMovie: false
      };
    });

    return {
      ok: true,
      source: "youtube_data_api_v3",
      query: q,
      type: rawType,
      count: results.length,
      results
    };
  }

  /** Retrieves rich video/movie details plus related watch-next recommendations. */
  async getVideoDetails(videoIdOrUrl, options = {}) {
    const videoId = extractVideoId(videoIdOrUrl);
    if (!videoId) {
      return { ok: false, error: `Invalid YouTube video ID or URL: "${videoIdOrUrl}"` };
    }
    const relatedLimit = Math.min(Math.max(parseInt(options.relatedLimit || "8", 10) || 8, 1), 20);

    if (this.apiKey && options.forceInnertube !== true) {
      try {
        const res = await this._getDataApi("videos", {
          part: "snippet,contentDetails,statistics,status",
          id: videoId
        });
        const item = res.items?.[0];
        if (!item) return { ok: false, error: `Video not found: ${videoId}` };
        return {
          ok: true,
          source: "youtube_data_api_v3",
          video: {
            videoId,
            url: `https://www.youtube.com/watch?v=${videoId}`,
            title: item.snippet?.title || "",
            author: item.snippet?.channelTitle || "",
            channelId: item.snippet?.channelId || "",
            channelUrl: item.snippet?.channelId ? `https://www.youtube.com/channel/${item.snippet.channelId}` : "",
            duration: formatIsoDuration(item.contentDetails?.duration),
            viewCount: item.statistics?.viewCount || "",
            likeCount: item.statistics?.likeCount || "",
            commentCount: item.statistics?.commentCount || "",
            publishedAt: item.snippet?.publishedAt || "",
            description: item.snippet?.description || "",
            tags: item.snippet?.tags || []
          },
          relatedVideos: []
        };
      } catch (err) {
        console.warn(`[YouTubeService] Data API v3 video lookup failed (${err.message}); falling back to Innertube.`);
      }
    }

    try {
      const nx = await this._postInnertube("next", { videoId });
      const watchCols = nx.contents?.twoColumnWatchNextResults?.results?.results?.contents || [];
      const primary = watchCols.find(c => c.videoPrimaryInfoRenderer)?.videoPrimaryInfoRenderer;
      const secondary = watchCols.find(c => c.videoSecondaryInfoRenderer)?.videoSecondaryInfoRenderer;

      const title = runsText(primary?.title);
      if (!title) {
        return { ok: false, error: `Video details unavailable for ${videoId}` };
      }

      const ownerRenderer = secondary?.owner?.videoOwnerRenderer;
      const ownerNav = ownerRenderer?.navigationEndpoint?.browseEndpoint;
      const channelId = ownerNav?.browseId || "";
      const canonical = ownerNav?.canonicalBaseUrl || "";
      const serialized = JSON.stringify(nx.contents?.twoColumnWatchNextResults?.results || {});
      const offerHint = /Free with ads/i.test(serialized)
        ? "Free with ads"
        : /Buy or rent/i.test(serialized)
          ? "Paid (Rent/Buy)"
          : "Standard YouTube";

      const secondaryResults = nx.contents?.twoColumnWatchNextResults?.secondaryResults?.secondaryResults?.results || [];
      const relatedNodes = collectRenderers(
        secondaryResults,
        new Set(["lockupViewModel", "compactVideoRenderer", "videoRenderer"]),
        relatedLimit * 2
      );

      const seenRel = new Set([videoId]);
      const relatedVideos = [];
      for (const node of relatedNodes) {
        const parsed = parseRendererNode(node);
        if (!parsed || !parsed.videoId || seenRel.has(parsed.videoId)) continue;
        seenRel.add(parsed.videoId);
        relatedVideos.push(parsed);
        if (relatedVideos.length >= relatedLimit) break;
      }

      return {
        ok: true,
        source: "youtube_innertube",
        video: {
          videoId,
          url: `https://www.youtube.com/watch?v=${videoId}`,
          title,
          author: runsText(ownerRenderer?.title),
          channelId,
          channelUrl: canonical ? `https://www.youtube.com${canonical}` : (channelId ? `https://www.youtube.com/channel/${channelId}` : ""),
          subscribers: runsText(ownerRenderer?.subscriberCountText),
          viewCount: runsText(primary?.viewCount?.videoViewCountRenderer?.viewCount),
          publishedAt: runsText(primary?.dateText),
          description: secondary?.attributedDescription?.content || runsText(secondary?.description) || "",
          offerHint
        },
        relatedVideos
      };
    } catch (err) {
      return { ok: false, error: err.message };
    }
  }

  /** Fetches channel metadata and recent uploads by UC ID, @handle, or URL. */
  async getChannel(channelIdOrHandle, options = {}) {
    const target = extractChannelTarget(channelIdOrHandle);
    if (!target) {
      return { ok: false, error: `Invalid YouTube channel ID, @handle, or URL: "${channelIdOrHandle}"` };
    }
    const limit = Math.min(Math.max(parseInt(options.limit || "10", 10) || 10, 1), 30);

    try {
      let browseId = target.browseId;
      if (!browseId && target.url) {
        const resolved = await this._postInnertube("navigation/resolve_url", { url: target.url });
        browseId = resolved.endpoint?.browseEndpoint?.browseId;
      }
      if (!browseId) {
        return { ok: false, error: `Could not resolve channel: ${channelIdOrHandle}` };
      }

      if (this.apiKey && options.forceInnertube !== true) {
        try {
          const chRes = await this._getDataApi("channels", {
            part: "snippet,statistics,contentDetails",
            id: browseId
          });
          const chItem = chRes.items?.[0];
          const uploadsId = chItem?.contentDetails?.relatedPlaylists?.uploads;
          let videos = [];
          if (uploadsId) {
            const pl = await this.getPlaylist(uploadsId, { limit });
            if (pl.ok) videos = pl.videos;
          }
          if (chItem) {
            return {
              ok: true,
              source: "youtube_data_api_v3",
              channel: {
                channelId: browseId,
                title: chItem.snippet?.title || "",
                handle: chItem.snippet?.customUrl || "",
                url: `https://www.youtube.com/channel/${browseId}`,
                subscribers: chItem.statistics?.subscriberCount ? `${chItem.statistics.subscriberCount} subscribers` : "",
                videoCount: chItem.statistics?.videoCount || "",
                description: chItem.snippet?.description || ""
              },
              videos
            };
          }
        } catch (err) {
          console.warn(`[YouTubeService] Data API v3 channel lookup failed (${err.message}); falling back to Innertube.`);
        }
      }

      const [homeData, videosTabData] = await Promise.all([
        this._postInnertube("browse", { browseId }),
        this._postInnertube("browse", { browseId, params: "EgZ2aWRlb3PyBgQKAjoA" })
      ]);

      const meta = homeData.metadata?.channelMetadataRenderer || {};
      const headerView = homeData.header?.pageHeaderRenderer?.content?.pageHeaderViewModel;
      const metaRows = headerView?.metadata?.contentMetadataViewModel?.metadataRows || [];
      const metaParts = metaRows.flatMap(r => (r.metadataParts || []).map(p => runsText(p.text)).filter(Boolean));
      const handle = metaParts.find(p => p.startsWith("@")) || "";
      const subscribers = metaParts.find(p => /subscribers?/i.test(p)) || "";

      const videoNodes = collectRenderers(
        videosTabData.contents,
        new Set(["lockupViewModel", "videoRenderer", "gridVideoRenderer"]),
        limit * 2
      );

      const seen = new Set();
      const videos = [];
      for (const node of videoNodes) {
        const parsed = parseRendererNode(node);
        if (!parsed || !parsed.videoId || seen.has(parsed.videoId)) continue;
        seen.add(parsed.videoId);
        videos.push(parsed);
        if (videos.length >= limit) break;
      }

      return {
        ok: true,
        source: "youtube_innertube",
        channel: {
          channelId: browseId,
          title: meta.title || runsText(headerView?.title) || browseId,
          handle,
          url: meta.channelUrl || `https://www.youtube.com/channel/${browseId}`,
          subscribers,
          description: meta.description || ""
        },
        videos
      };
    } catch (err) {
      return { ok: false, error: err.message };
    }
  }

  /** Retrieves playlist metadata and contained videos by ID or URL. */
  async getPlaylist(playlistIdOrUrl, options = {}) {
    const playlistId = extractPlaylistId(playlistIdOrUrl);
    if (!playlistId) {
      return { ok: false, error: `Invalid YouTube playlist ID or URL: "${playlistIdOrUrl}"` };
    }
    const limit = Math.min(Math.max(parseInt(options.limit || "25", 10) || 25, 1), 50);

    if (this.apiKey && options.forceInnertube !== true) {
      try {
        const [metaRes, itemsRes] = await Promise.all([
          this._getDataApi("playlists", { part: "snippet,contentDetails", id: playlistId }),
          this._getDataApi("playlistItems", { part: "snippet,contentDetails", playlistId, maxResults: limit })
        ]);
        const plMeta = metaRes.items?.[0];
        const videos = (itemsRes.items || []).map(it => {
          const vid = it.contentDetails?.videoId || it.snippet?.resourceId?.videoId || "";
          return {
            kind: "video",
            id: vid,
            videoId: vid,
            title: it.snippet?.title || "",
            url: `https://www.youtube.com/watch?v=${vid}`,
            author: it.snippet?.videoOwnerChannelTitle || it.snippet?.channelTitle || "",
            publishedAt: it.snippet?.publishedAt || ""
          };
        }).filter(v => v.videoId);

        return {
          ok: true,
          source: "youtube_data_api_v3",
          playlist: {
            playlistId,
            title: plMeta?.snippet?.title || playlistId,
            author: plMeta?.snippet?.channelTitle || "",
            url: `https://www.youtube.com/playlist?list=${playlistId}`,
            videoCount: plMeta?.contentDetails?.itemCount ?? videos.length
          },
          videos
        };
      } catch (err) {
        console.warn(`[YouTubeService] Data API v3 playlist lookup failed (${err.message}); falling back to Innertube.`);
      }
    }

    try {
      const browseId = playlistId.startsWith("VL") ? playlistId : `VL${playlistId}`;
      const bp = await this._postInnertube("browse", { browseId });
      const plHeader = bp.header?.pageHeaderRenderer?.content?.pageHeaderViewModel || bp.header?.playlistHeaderRenderer;
      const metaTitle = bp.metadata?.playlistMetadataRenderer?.title || runsText(plHeader?.title) || playlistId;

      const nodes = collectRenderers(
        bp.contents,
        new Set(["playlistVideoRenderer", "lockupViewModel"]),
        limit * 2
      );

      const seen = new Set();
      const videos = [];
      for (const node of nodes) {
        const parsed = parseRendererNode(node);
        if (!parsed || !parsed.videoId || seen.has(parsed.videoId)) continue;
        seen.add(parsed.videoId);
        videos.push(parsed);
        if (videos.length >= limit) break;
      }

      return {
        ok: true,
        source: "youtube_innertube",
        playlist: {
          playlistId,
          title: metaTitle,
          url: `https://www.youtube.com/playlist?list=${playlistId}`,
          videoCount: videos.length
        },
        videos
      };
    } catch (err) {
      return { ok: false, error: err.message };
    }
  }

  /** Convenience helper: returns watch-next related videos for a seed video. */
  async getRecommendations(videoIdOrUrl, options = {}) {
    const limit = Math.min(Math.max(parseInt(options.limit || "10", 10) || 10, 1), 20);
    const details = await this.getVideoDetails(videoIdOrUrl, { relatedLimit: limit, forceInnertube: true });
    if (!details.ok) return details;
    return {
      ok: true,
      source: details.source,
      videoId: details.video.videoId,
      title: details.video.title,
      recommendations: details.relatedVideos || []
    };
  }
}

let ytSingleton = null;
export function getYouTubeService(options = {}) {
  if (!ytSingleton) {
    ytSingleton = new YouTubeService(options);
  }
  return ytSingleton;
}
