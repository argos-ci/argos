import {
  matchesDomain,
  type AttributionTouch,
  type ClickIdParam,
} from "./touch";

export const ACQUISITION_CHANNELS = [
  "google_ads",
  "chatgpt_ads",
  "microsoft_ads",
  "linkedin_ads",
  "other_ads",
  "ai_assistant",
  "search",
  "github",
  "social",
  "email",
  "referral",
  "other",
  "direct",
  "untracked",
] as const;

export type AcquisitionChannel = (typeof ACQUISITION_CHANNELS)[number];

type TouchChannel = Exclude<AcquisitionChannel, "untracked">;

/**
 * Click identifiers that only an ad click carries. `fbclid` is missing on
 * purpose: Facebook appends it to every outbound link, organic posts included.
 */
const AD_CLICK_IDS: [ClickIdParam, TouchChannel][] = [
  ["gclid", "google_ads"],
  ["gbraid", "google_ads"],
  ["wbraid", "google_ads"],
  ["oppref", "chatgpt_ads"],
  ["msclkid", "microsoft_ads"],
  ["li_fat_id", "linkedin_ads"],
  ["twclid", "other_ads"],
  ["rdt_cid", "other_ads"],
];

const PAID_MEDIUMS = new Set([
  "cpc",
  "ppc",
  "cpm",
  "cpv",
  "paid",
  "paidsearch",
  "paid_search",
  "paid-search",
  "paidsocial",
  "paid_social",
  "paid-social",
  "display",
  "ads",
  "sponsored",
]);

const AD_SOURCE_CHANNELS = new Map<string, TouchChannel>([
  ["google", "google_ads"],
  ["adwords", "google_ads"],
  ["youtube", "google_ads"],
  ["chatgpt", "chatgpt_ads"],
  ["chatgpt.com", "chatgpt_ads"],
  ["openai", "chatgpt_ads"],
  ["bing", "microsoft_ads"],
  ["microsoft", "microsoft_ads"],
  ["linkedin", "linkedin_ads"],
]);

/**
 * ChatGPT tags the links it cites with `utm_source=chatgpt.com`, which is why
 * a paid medium is what tells its ads apart from its answers.
 */
const AI_SOURCES = new Set([
  "chatgpt",
  "chatgpt.com",
  "openai",
  "perplexity",
  "perplexity.ai",
  "claude",
  "claude.ai",
  "gemini",
  "copilot",
  "mistral",
  "deepseek",
]);

const AI_HOSTS = [
  "chatgpt.com",
  "chat.openai.com",
  "perplexity.ai",
  "claude.ai",
  "gemini.google.com",
  "copilot.microsoft.com",
  "chat.mistral.ai",
  "chat.deepseek.com",
  "you.com",
  "phind.com",
];

const SEARCH_SOURCES = new Set([
  "google",
  "bing",
  "duckduckgo",
  "yahoo",
  "ecosia",
  "qwant",
  "brave",
  "kagi",
  "yandex",
  "baidu",
]);

const SEARCH_HOSTS = [
  "bing.com",
  "duckduckgo.com",
  "search.yahoo.com",
  "ecosia.org",
  "qwant.com",
  "search.brave.com",
  "kagi.com",
  "startpage.com",
  "yandex.com",
  "yandex.ru",
  "baidu.com",
];

/** Google search answers from a domain per country: google.fr, google.co.uk… */
const GOOGLE_SEARCH_HOST = /(^|\.)google\.[a-z]{2,3}(\.[a-z]{2})?$/;

const SOCIAL_MEDIUMS = new Set(["social", "social-media", "social_media"]);

const SOCIAL_SOURCES = new Set([
  "twitter",
  "x",
  "linkedin",
  "facebook",
  "instagram",
  "reddit",
  "hackernews",
  "hn",
  "youtube",
  "bluesky",
  "mastodon",
  "threads",
]);

const SOCIAL_HOSTS = [
  "x.com",
  "twitter.com",
  "t.co",
  "linkedin.com",
  "lnkd.in",
  "facebook.com",
  "fb.com",
  "instagram.com",
  "reddit.com",
  "news.ycombinator.com",
  "youtube.com",
  "bsky.app",
  "threads.net",
];

const EMAIL_MEDIUMS = new Set(["email", "e-mail", "newsletter"]);

function matchesHost(host: string | undefined, domains: string[]) {
  return Boolean(host && matchesDomain(host, domains));
}

/**
 * The channel a touch counts under.
 *
 * Read when the report is, never stored: a rule changed here reclassifies
 * every signup already recorded.
 */
export function getAcquisitionChannel(
  touch: AttributionTouch | null,
): TouchChannel {
  if (!touch) {
    return "direct";
  }

  for (const [param, channel] of AD_CLICK_IDS) {
    if (touch.clickIds?.[param]) {
      return channel;
    }
  }

  const source = touch.source?.toLowerCase();
  const medium = touch.medium?.toLowerCase();
  const { referrer } = touch;

  if (medium && PAID_MEDIUMS.has(medium)) {
    return (source && AD_SOURCE_CHANNELS.get(source)) || "other_ads";
  }

  if ((source && AI_SOURCES.has(source)) || matchesHost(referrer, AI_HOSTS)) {
    return "ai_assistant";
  }

  if (medium && EMAIL_MEDIUMS.has(medium)) {
    return "email";
  }

  if (
    (medium && SOCIAL_MEDIUMS.has(medium)) ||
    (source && SOCIAL_SOURCES.has(source)) ||
    matchesHost(referrer, SOCIAL_HOSTS) ||
    touch.clickIds?.fbclid
  ) {
    return "social";
  }

  if (
    medium === "organic" ||
    (source && SEARCH_SOURCES.has(source)) ||
    matchesHost(referrer, SEARCH_HOSTS) ||
    (referrer && GOOGLE_SEARCH_HOST.test(referrer))
  ) {
    return "search";
  }

  if (source === "github" || matchesHost(referrer, ["github.com"])) {
    return "github";
  }

  if (source || medium || touch.campaign) {
    return "other";
  }

  return referrer ? "referral" : "direct";
}

/**
 * The channel a user signed up through. One whose signup was not `tracked`
 * signed up before tracking started, or was added by their team.
 */
export function getSignupChannel(input: {
  tracked: boolean;
  touch: AttributionTouch | null;
}): AcquisitionChannel {
  return input.tracked ? getAcquisitionChannel(input.touch) : "untracked";
}

/**
 * What tells touches of one channel apart: the source and campaign they were
 * tagged with, or the site that referred them. Null when there is neither, as
 * on an ad click whose link carried no UTM parameters.
 */
export function getAcquisitionDetail(touch: AttributionTouch): string | null {
  const parts = [touch.source ?? touch.referrer, touch.campaign].filter(
    Boolean,
  );
  return parts.length > 0 ? parts.join(" / ") : null;
}
