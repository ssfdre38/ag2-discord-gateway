import { config } from "./config.js";

/**
 * Resolves a verified, tamper-proof user identity context from Discord.
 *
 * Grounding Rules:
 * 1. The immutable source of truth is Discord's 64-bit Snowflake UUID (user.id).
 * 2. The global account handle (user.username) is unique and canonical.
 * 3. The server nickname / display name (member.displayName) is cosmetic and can be spoofed.
 *
 * @param {import("discord.js").User} user
 * @param {import("discord.js").GuildMember} [member]
 * @returns {AuthorContext}
 */
export function resolveAuthorContext(user, member = null) {
  const userId = user.id;
  const username = user.username || "unknown_user";
  const displayName = member?.displayName || user.displayName || username;

  // 1. Immutable Owner & Administrator verification (strictly bound to Discord Snowflake ID)
  const adminList = (config.adminUsers || []).map(u => String(u).trim()).filter(Boolean);
  const isOwner = Boolean(adminList.length > 0 && adminList[0] === String(userId));
  const isAdmin = Boolean(adminList.length > 0 && adminList.includes(String(userId)));

  // 2. Anti-Impersonation & Nickname Spoof Detection
  // Protected names representing bot owner, creator, or system administrators
  const protectedNames = ["daniel", "ssfdre", "admin", "owner", "ash", "gaming2gamers"];
  const lowerDisplay = displayName.trim().toLowerCase();
  const lowerUser = username.trim().toLowerCase();

  // A user is impersonating if their Discord ID is NOT in adminUsers, but their server display name or nickname mimics a protected admin name
  const isImpersonating = !isAdmin && protectedNames.some((name) => {
    return (
      lowerDisplay === name ||
      lowerDisplay.startsWith(`${name} `) ||
      lowerDisplay.startsWith(`${name}[`) ||
      lowerDisplay.startsWith(`${name}(`) ||
      lowerDisplay.endsWith(` ${name}`) ||
      lowerDisplay.includes(`[${name}]`) ||
      lowerDisplay.includes(`(${name})`) ||
      (name === "daniel" && /\bdaniel\b/i.test(lowerDisplay)) ||
      (name === "ssfdre" && /\bssfdre\b/i.test(lowerDisplay))
    );
  });

  // 3. Known Project Collaborators (Explicitly granted by Daniel)
  // Chris (@driver_2_gamer / 1227226205544255498) and linked account (1535362951006126223)
  // are authorized collaborators on source/BarrerAvatarStudio and source/quartermaster-chris
  const collaboratorList = ["1227226205544255498", "1535362951006126223"];
  const isCollaborator = collaboratorList.includes(String(userId));
  const collaboratorProjects = isCollaborator ? ["BarrerAvatarStudio", "quartermaster-chris"] : [];

  return {
    id: userId,
    username,
    displayName,
    isAdmin,
    isOwner,
    isImpersonating,
    isCollaborator,
    collaboratorProjects,
    canonicalTag: `@${username}`,
    fullTag: `@${username} (${userId})`,
    memoryAuthorTag: `@${username}#${userId}`,
    formattedName: isImpersonating
      ? `@${username} (⚠️ Spoofed Nickname: "${displayName}")`
      : `@${username}${displayName !== username ? ` ("${displayName}")` : ""}`
  };
}

/**
 * Evaluates whether an inbound Discord message is an intentional invocation of the bot.
 *
 * Grounding & Rules:
 * 1. Direct 1-on-1 DMs (ChannelType.DM / 1): Every message is an invocation since only the user and bot are present.
 * 2. Multi-user Group DMs (ChannelType.GroupDM / 3): Ash shares the chat with multiple humans.
 *    Requires an explicit @mention, reply, or nickname prefix so Ash does NOT butt into human chatter or double-post.
 * 3. Guild Text Channels: Requires explicit @mention, reply to bot, or nickname prefix (unless auto-talk is active).
 *
 * @param {object} message
 * @param {string} botId
 * @param {object} [cfg]
 * @param {boolean} [isReplyToBot=false]
 * @returns {{ isExplicitInvocation: boolean, isDirectDM: boolean, isGroupDM: boolean, isDMBased: boolean, isMentioned: boolean, isReplyToBot: boolean, hasNicknamePrefix: boolean, cleanText: string }}
 */
export function evaluateInvocationCriteria(message, botId, cfg = config, isReplyToBot = false) {
  const channelType = message?.channel?.type;
  const isDMBased = Boolean(message?.channel?.isDMBased?.() || channelType === 1 || channelType === 3);
  const isGroupDM = channelType === 3; // ChannelType.GroupDM
  const isDirectDM = channelType === 1 || (isDMBased && !isGroupDM && !message?.guild);

  const isMentioned = Boolean(
    botId && (
      message?.mentions?.users?.has?.(botId) ||
      message?.mentions?.has?.(botId)
    )
  );

  const rawNicknames = cfg?.nicknames || ["ash"];
  const nickPattern = rawNicknames.map(n => n.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("|");
  const nickPrefixRegex = new RegExp(`^(${nickPattern})[,:\\s?!.-]+`, "i");
  const rawContent = message?.content || "";
  const hasNicknamePrefix = nickPrefixRegex.test(rawContent.trim());

  // In 1-on-1 private DMs, every message invokes Ash directly.
  // In multi-user Group DMs, require an explicit mention, reply, or nickname prefix so Ash does not double-post or interrupt group chat between humans.
  const isExplicitInvocation = isDirectDM || isMentioned || isReplyToBot || hasNicknamePrefix;

  let cleanText = rawContent;
  if (botId) {
    cleanText = cleanText.replace(new RegExp(`<@!?${botId}>`, "g"), "").trim();
  }
  cleanText = cleanText.replace(nickPrefixRegex, "").trim();

  return {
    isExplicitInvocation,
    isDirectDM,
    isGroupDM,
    isDMBased,
    isMentioned,
    isReplyToBot,
    hasNicknamePrefix,
    cleanText
  };
}

