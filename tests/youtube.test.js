/**
 * ══════════════════════════════════════════════════════════════════════
 * 🧪 YOUTUBE DISCOVERY & METADATA API TEST SUITE
 * Validates URL/ID extraction, Innertube + Data API v3 hybrid engine,
 * fallback behavior, MCP tools, HTTP routes, and !yt Discord commands.
 * ══════════════════════════════════════════════════════════════════════
 */

process.env.NODE_ENV = "test";

import assert from "assert";
import http from "http";
import {
  YouTubeService,
  extractVideoId,
  extractPlaylistId,
  extractChannelTarget,
  formatIsoDuration
} from "../src/youtube-service.js";
import { YOUTUBE_TOOLS, handleYouTubeToolCall } from "../src/youtube-mcp.js";
import { handleYouTubeCommand } from "../src/youtube-bot.js";
import { createHttpActuationServer } from "../src/http-server.js";
import { HmbMemoryEngine } from "../src/hmb-memory.js";

console.log("=======================================================");
console.log("   📺 AG2 DISCORD GATEWAY // YOUTUBE API TEST SUITE");
console.log("=======================================================\n");

let passed = 0;
let total = 0;

async function it(name, fn) {
  total++;
  try {
    await fn();
    console.log(`  ✓ ${name}`);
    passed++;
  } catch (err) {
    console.error(`  ✗ ${name}`);
    console.error(`    ${err.stack || err.message}`);
    process.exitCode = 1;
  }
}

function makeMockJsonResponse(obj, status = 200) {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: async () => obj,
    text: async () => JSON.stringify(obj)
  };
}

function createMockFetch() {
  return async (url, init) => {
    const u = String(url);
    const body = init?.body ? JSON.parse(init.body) : {};

    if (u.includes("googleapis.com/youtube/v3/search")) {
      if (u.includes("quota_fail")) {
        return makeMockJsonResponse({ error: { message: "Quota exceeded" } }, 403);
      }
      return makeMockJsonResponse({
        items: [
          {
            id: { videoId: "dQw4w9WgXcQ" },
            snippet: { title: "V3 Test Video", channelTitle: "V3Channel", publishedAt: "2026-01-01T00:00:00Z", description: "Official v3 search item" }
          }
        ]
      });
    }

    if (u.includes("googleapis.com/youtube/v3/videos")) {
      return makeMockJsonResponse({
        items: [
          {
            id: "dQw4w9WgXcQ",
            snippet: { title: "V3 Test Video", channelTitle: "V3Channel", channelId: "UC1234567890123456789012", publishedAt: "2026-01-01T00:00:00Z", description: "Video details", tags: ["test"] },
            contentDetails: { duration: "PT1H02M05S" },
            statistics: { viewCount: "42000", likeCount: "1500", commentCount: "88" }
          }
        ]
      });
    }

    if (u.includes("youtubei/v1/search")) {
      return makeMockJsonResponse({
        contents: {
          twoColumnSearchResultsRenderer: {
            primaryContents: {
              sectionListRenderer: {
                contents: [
                  {
                    itemSectionRenderer: {
                      contents: [
                        {
                          videoRenderer: {
                            videoId: "abc123def45",
                            title: { runs: [{ text: "Random Clip" }] },
                            ownerText: { runs: [{ text: "ClipChannel" }] },
                            lengthText: { simpleText: "3:15" },
                            viewCountText: { simpleText: "50K views" }
                          }
                        },
                        {
                          movieRenderer: {
                            videoId: "2bGvWEfLUsc",
                            title: { runs: [{ text: "Hackers" }] },
                            longBylineText: { runs: [{ text: "YouTube Movies & TV" }] },
                            lengthText: { simpleText: "1:45:25" },
                            badges: [{ metadataBadgeRenderer: { label: "CC" } }]
                          }
                        },
                        {
                          channelRenderer: {
                            channelId: "UCXuqSBlHAE6Xw-yeJA0Tunw",
                            title: { simpleText: "Linus Tech Tips" },
                            videoCountText: { simpleText: "16.9M subscribers" },
                            navigationEndpoint: { browseEndpoint: { canonicalBaseUrl: "/@LinusTechTips" } }
                          }
                        },
                        {
                          lockupViewModel: {
                            contentId: "PLIz43Zu1mIBGfn_YNelp08POMwIBsW-rj",
                            contentType: "LOCKUP_CONTENT_TYPE_PLAYLIST",
                            metadata: {
                              lockupMetadataViewModel: {
                                title: { content: "Best Fallout Songs" },
                                metadata: { contentMetadataViewModel: { metadataRows: [{ metadataParts: [{ text: { content: "Teddy Parker" } }] }] } }
                              }
                            }
                          }
                        }
                      ]
                    }
                  }
                ]
              }
            }
          }
        }
      });
    }

    if (u.includes("youtubei/v1/next")) {
      const offer = body.videoId === "free1234567" ? "Free with ads" : "Buy or rent";
      return makeMockJsonResponse({
        contents: {
          twoColumnWatchNextResults: {
            results: {
              results: {
                contents: [
                  {
                    videoPrimaryInfoRenderer: {
                      title: { runs: [{ text: offer === "Free with ads" ? "Free Sci-Fi Film" : "Hackers" }] },
                      viewCount: { videoViewCountRenderer: { viewCount: { simpleText: "123,456 views" } } },
                      dateText: { simpleText: offer }
                    }
                  },
                  {
                    videoSecondaryInfoRenderer: {
                      owner: {
                        videoOwnerRenderer: {
                          title: { runs: [{ text: "YouTube Movies & TV" }] },
                          subscriberCountText: { simpleText: "10M subscribers" },
                          navigationEndpoint: { browseEndpoint: { browseId: "UCuCk012345678901234567", canonicalBaseUrl: "/@YouTubeMovies" } }
                        }
                      },
                      attributedDescription: { content: "Full movie synopsis." }
                    }
                  }
                ]
              }
            },
            secondaryResults: {
              secondaryResults: {
                results: [
                  {
                    lockupViewModel: {
                      contentId: "rel99988877",
                      contentType: "LOCKUP_CONTENT_TYPE_VIDEO",
                      metadata: {
                        lockupMetadataViewModel: {
                          title: { content: "Related Video One" },
                          metadata: { contentMetadataViewModel: { metadataRows: [{ metadataParts: [{ text: { content: "90K views" } }, { text: { content: "2 days ago" } }] }] } }
                        }
                      },
                      contentImage: {
                        thumbnailViewModel: {
                          overlays: [{ thumbnailBottomOverlayViewModel: { badges: [{ thumbnailBadgeViewModel: { text: "12:34" } }] } }]
                        }
                      }
                    }
                  }
                ]
              }
            }
          }
        }
      });
    }

    if (u.includes("youtubei/v1/navigation/resolve_url")) {
      return makeMockJsonResponse({
        endpoint: { browseEndpoint: { browseId: "UCXuqSBlHAE6Xw-yeJA0Tunw" } }
      });
    }

    if (u.includes("youtubei/v1/browse")) {
      if (String(body.browseId || "").startsWith("VL")) {
        return makeMockJsonResponse({
          metadata: { playlistMetadataRenderer: { title: "Curated Playlist" } },
          contents: {
            twoColumnBrowseResultsRenderer: {
              tabs: [{
                tabRenderer: {
                  content: {
                    lockupViewModel: {
                      contentId: "plvid000001",
                      contentType: "LOCKUP_CONTENT_TYPE_VIDEO",
                      metadata: {
                        lockupMetadataViewModel: {
                          title: { content: "Track One" },
                          metadata: { contentMetadataViewModel: { metadataRows: [{ metadataParts: [{ text: { content: "Artist A" } }] }] } }
                        }
                      }
                    }
                  }
                }
              }]
            }
          }
        });
      }
      return makeMockJsonResponse({
        metadata: {
          channelMetadataRenderer: {
            title: "Linus Tech Tips",
            description: "Tech hardware videos",
            channelUrl: "https://www.youtube.com/channel/UCXuqSBlHAE6Xw-yeJA0Tunw"
          }
        },
        header: {
          pageHeaderRenderer: {
            content: {
              pageHeaderViewModel: {
                metadata: {
                  contentMetadataViewModel: {
                    metadataRows: [{ metadataParts: [{ text: { content: "@LinusTechTips" } }, { text: { content: "16.9M subscribers" } }] }]
                  }
                }
              }
            }
          }
        },
        contents: {
          richGridRenderer: {
            contents: [{
              richItemRenderer: {
                content: {
                  lockupViewModel: {
                    contentId: "chvid111222",
                    contentType: "LOCKUP_CONTENT_TYPE_VIDEO",
                    metadata: {
                      lockupMetadataViewModel: {
                        title: { content: "Thermal Paste Benchmark" },
                        metadata: { contentMetadataViewModel: { metadataRows: [{ metadataParts: [{ text: { content: "911K views" } }, { text: { content: "13 hours ago" } }] }] } }
                      }
                    },
                    contentImage: {
                      thumbnailViewModel: {
                        overlays: [{ thumbnailBottomOverlayViewModel: { badges: [{ thumbnailBadgeViewModel: { text: "16:42" } }] } }]
                      }
                    }
                  }
                }
              }
            }]
          }
        }
      });
    }

    throw new Error(`Unexpected URL in mock fetch: ${u}`);
  };
}

async function run() {
  await it("extracts video IDs, playlist IDs, channel targets, and ISO durations cleanly", () => {
    assert.strictEqual(extractVideoId("dQw4w9WgXcQ"), "dQw4w9WgXcQ");
    assert.strictEqual(extractVideoId("https://www.youtube.com/watch?v=2bGvWEfLUsc&t=42s"), "2bGvWEfLUsc");
    assert.strictEqual(extractVideoId("https://youtu.be/UF8uR6Z6KLc?si=test"), "UF8uR6Z6KLc");
    assert.strictEqual(extractVideoId("https://www.youtube.com/shorts/abc123def45"), "abc123def45");
    assert.strictEqual(extractVideoId("https://evil.example.com/watch?v=dQw4w9WgXcQ"), null);

    assert.strictEqual(extractPlaylistId("PLIz43Zu1mIBGfn_YNelp08POMwIBsW-rj"), "PLIz43Zu1mIBGfn_YNelp08POMwIBsW-rj");
    assert.strictEqual(extractPlaylistId("VLPLIz43Zu1mIBGfn_YNelp08POMwIBsW-rj"), "PLIz43Zu1mIBGfn_YNelp08POMwIBsW-rj");
    assert.strictEqual(extractPlaylistId("https://www.youtube.com/playlist?list=PLIz43Zu1mIBGfn_YNelp08POMwIBsW-rj"), "PLIz43Zu1mIBGfn_YNelp08POMwIBsW-rj");

    assert.deepStrictEqual(extractChannelTarget("@LinusTechTips"), { url: "https://www.youtube.com/@LinusTechTips" });
    assert.deepStrictEqual(extractChannelTarget("UCXuqSBlHAE6Xw-yeJA0Tunw"), { browseId: "UCXuqSBlHAE6Xw-yeJA0Tunw" });
    assert.strictEqual(extractChannelTarget("https://notyoutube.local/@test"), null);

    assert.strictEqual(formatIsoDuration("PT1H45M25S"), "1:45:25");
    assert.strictEqual(formatIsoDuration("PT4M09S"), "4:09");
  });

  const mockFetch = makeMockedService();
  function makeMockedService(apiKey = null) {
    return new YouTubeService({ apiKey, fetchImpl: createMockFetch(), hl: "en", gl: "US" });
  }

  await it("YouTubeService reports status and runs keyless Innertube search prioritizing movies", async () => {
    const yt = makeMockedService();
    const st = yt.getStatus();
    assert.strictEqual(st.engine, "youtube_innertube");
    assert.strictEqual(st.apiV3Configured, false);

    const movies = await yt.search("Hackers", { type: "movies", limit: 5 });
    assert.strictEqual(movies.ok, true);
    assert.strictEqual(movies.results[0].isMovie, true);
    assert.strictEqual(movies.results[0].id, "2bGvWEfLUsc");

    const ch = await yt.search("Linus", { type: "channels", limit: 5 });
    assert.strictEqual(ch.ok, true);
    assert.strictEqual(ch.results.length, 1);
    assert.strictEqual(ch.results[0].kind, "channel");

    const pl = await yt.search("Fallout", { type: "playlists", limit: 5 });
    assert.strictEqual(pl.ok, true);
    assert.strictEqual(pl.results.length, 1);
    assert.strictEqual(pl.results[0].playlistId, "PLIz43Zu1mIBGfn_YNelp08POMwIBsW-rj");
  });

  await it("YouTubeService resolves video details, free/paid tier cues, channels, playlists, and recommendations", async () => {
    const yt = makeMockedService();

    const paid = await yt.getVideoDetails("https://www.youtube.com/watch?v=2bGvWEfLUsc");
    assert.strictEqual(paid.ok, true);
    assert.strictEqual(paid.video.offerHint, "Paid (Rent/Buy)");
    assert.strictEqual(paid.relatedVideos[0].videoId, "rel99988877");
    assert.strictEqual(paid.relatedVideos[0].duration, "12:34");

    const free = await yt.getVideoDetails("free1234567");
    assert.strictEqual(free.ok, true);
    assert.strictEqual(free.video.offerHint, "Free with ads");

    const chan = await yt.getChannel("@LinusTechTips", { limit: 3 });
    assert.strictEqual(chan.ok, true);
    assert.strictEqual(chan.channel.title, "Linus Tech Tips");
    assert.strictEqual(chan.channel.handle, "@LinusTechTips");
    assert.strictEqual(chan.videos[0].views, "911K views");
    assert.strictEqual(chan.videos[0].author, "");

    const pl = await yt.getPlaylist("PLIz43Zu1mIBGfn_YNelp08POMwIBsW-rj");
    assert.strictEqual(pl.ok, true);
    assert.strictEqual(pl.playlist.title, "Curated Playlist");
    assert.strictEqual(pl.videos[0].videoId, "plvid000001");

    const recs = await yt.getRecommendations("2bGvWEfLUsc");
    assert.strictEqual(recs.ok, true);
    assert.strictEqual(recs.recommendations[0].videoId, "rel99988877");
  });

  await it("YouTubeService uses Data API v3 when key is set and seamlessly falls back to Innertube on v3 failure", async () => {
    const v3yt = makeMockedService("test-api-key");
    assert.strictEqual(v3yt.getStatus().engine, "youtube_v3_hybrid");

    const res = await v3yt.search("test query", { type: "videos", limit: 3 });
    assert.strictEqual(res.ok, true);
    assert.strictEqual(res.source, "youtube_data_api_v3");
    assert.strictEqual(res.results[0].duration, "1:02:05");

    const fallback = await v3yt.search("quota_fail test", { type: "videos", limit: 3 });
    assert.strictEqual(fallback.ok, true);
    assert.strictEqual(fallback.source, "youtube_innertube");
  });

  await it("YOUTUBE_TOOLS MCP registry and handleYouTubeToolCall format responses cleanly", async () => {
    assert.strictEqual(YOUTUBE_TOOLS.length, 6);
    const yt = makeMockedService();
    const mockGateway = async (endpoint) => {
      const u = new URL(`http://127.0.0.1${endpoint}`);
      if (u.pathname === "/api/youtube/status") return yt.getStatus();
      if (u.pathname === "/api/youtube/search") return yt.search(u.searchParams.get("q"), { type: u.searchParams.get("type") });
      if (u.pathname === "/api/youtube/video") return yt.getVideoDetails(u.searchParams.get("id"));
      if (u.pathname === "/api/youtube/channel") return yt.getChannel(u.searchParams.get("id"));
      if (u.pathname === "/api/youtube/playlist") return yt.getPlaylist(u.searchParams.get("id"));
      if (u.pathname === "/api/youtube/recommendations") return yt.getRecommendations(u.searchParams.get("id"));
      return { ok: false, error: "Unhandled" };
    };

    const stText = await handleYouTubeToolCall("youtube_get_status", {}, mockGateway);
    assert(stText.includes("youtube_innertube"));

    const searchText = await handleYouTubeToolCall("youtube_search", { query: "Hackers", type: "movies" }, mockGateway);
    assert(searchText.includes("Hackers"));
    assert(searchText.includes("2bGvWEfLUsc"));

    const vidText = await handleYouTubeToolCall("youtube_get_video", { id: "free1234567" }, mockGateway);
    assert(vidText.includes("Free with ads"));

    const chText = await handleYouTubeToolCall("youtube_get_channel", { id: "@LinusTechTips" }, mockGateway);
    assert(chText.includes("Linus Tech Tips"));

    const plText = await handleYouTubeToolCall("youtube_get_playlist", { id: "PLIz43Zu1mIBGfn_YNelp08POMwIBsW-rj" }, mockGateway);
    assert(plText.includes("Curated Playlist"));

    const recText = await handleYouTubeToolCall("youtube_get_recommendations", { id: "2bGvWEfLUsc" }, mockGateway);
    assert(recText.includes("rel99988877"));
  });

  await it("HTTP server exposes /api/youtube/* endpoints and handles validation & disable flags", async () => {
    const yt = makeMockedService();
    const hmb = new HmbMemoryEngine();
    const mockClient = { isReady: () => true, user: { tag: "Ash#7132", id: "1" }, guilds: { cache: new Map() } };
    const mockConfig = {
      allowedChannels: [],
      hmbVaultPath: "data/test.hmb",
      rateLimitCooldownMs: 0,
      httpApiKey: null,
      allowedWorkspaceRoots: [process.cwd()],
      enableYouTube: true,
      youtubeService: yt
    };

    const server = createHttpActuationServer(mockClient, hmb, mockConfig);
    await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
    const port = server.address().port;
    const base = `http://127.0.0.1:${port}`;

    try {
      const s = await (await fetch(`${base}/api/youtube/status`)).json();
      assert.strictEqual(s.ok, true);
      assert.strictEqual(s.engine, "youtube_innertube");

      const badSearch = await fetch(`${base}/api/youtube/search`);
      assert.strictEqual(badSearch.status, 400);

      const search = await (await fetch(`${base}/api/youtube/search?q=Hackers&type=movies`)).json();
      assert.strictEqual(search.ok, true);
      assert.strictEqual(search.results[0].id, "2bGvWEfLUsc");

      const vid = await (await fetch(`${base}/api/youtube/video?id=free1234567`)).json();
      assert.strictEqual(vid.ok, true);
      assert.strictEqual(vid.video.offerHint, "Free with ads");

      const ch = await (await fetch(`${base}/api/youtube/channel?id=@LinusTechTips`)).json();
      assert.strictEqual(ch.ok, true);
      assert.strictEqual(ch.channel.handle, "@LinusTechTips");

      const pl = await (await fetch(`${base}/api/youtube/playlist?id=PLIz43Zu1mIBGfn_YNelp08POMwIBsW-rj`)).json();
      assert.strictEqual(pl.ok, true);

      const rec = await (await fetch(`${base}/api/youtube/recommendations?id=2bGvWEfLUsc`)).json();
      assert.strictEqual(rec.ok, true);

      mockConfig.enableYouTube = false;
      const disabled = await fetch(`${base}/api/youtube/status`);
      assert.strictEqual(disabled.status, 503);
    } finally {
      await new Promise(resolve => server.close(resolve));
    }
  });

  await it("!yt Discord command handler ignores normal chat and handles help & status cleanly", async () => {
    const replies = [];
    const mockMsg = { reply: async (text) => replies.push(text) };

    const ignored = await handleYouTubeCommand(mockMsg, "hey Ash what should I watch");
    assert.strictEqual(ignored, false);

    const helpHandled = await handleYouTubeCommand(mockMsg, "!yt help");
    assert.strictEqual(helpHandled, true);
    assert(replies[0].includes("!yt movies"));

    const statusHandled = await handleYouTubeCommand(mockMsg, "!youtube status");
    assert.strictEqual(statusHandled, true);
    assert(replies[1].includes("YouTube API Status"));
  });

  console.log(`\n=======================================================`);
  console.log(`   TEST RESULTS: ${passed}/${total} PASSED (${total - passed} FAILED)`);
  console.log(`=======================================================`);
}

run();
