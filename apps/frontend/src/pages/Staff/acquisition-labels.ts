import { AcquisitionChannel, SignupSource } from "@/gql/graphql";

/**
 * Lowercase unless a name, to read inside a sentence ("found via search
 * engine"). `capitalize` turns them into a table label.
 */
export const SIGNUP_SOURCE_LABELS: Record<SignupSource, string> = {
  [SignupSource.SearchEngine]: "search engine",
  [SignupSource.AiAssistant]: "AI assistant",
  [SignupSource.SocialMedia]: "social media",
  [SignupSource.Github]: "GitHub",
  [SignupSource.WordOfMouth]: "word of mouth",
  [SignupSource.Other]: "other",
};

/** Lowercase unless a name, like the signup sources. */
export const ACQUISITION_CHANNEL_LABELS: Record<AcquisitionChannel, string> = {
  [AcquisitionChannel.GoogleAds]: "Google Ads",
  [AcquisitionChannel.ChatgptAds]: "ChatGPT Ads",
  [AcquisitionChannel.MicrosoftAds]: "Microsoft Ads",
  [AcquisitionChannel.LinkedinAds]: "LinkedIn Ads",
  [AcquisitionChannel.OtherAds]: "other ads",
  [AcquisitionChannel.AiAssistant]: "AI assistants",
  [AcquisitionChannel.Search]: "search engines",
  [AcquisitionChannel.Github]: "GitHub",
  [AcquisitionChannel.Social]: "social media",
  [AcquisitionChannel.Email]: "email",
  [AcquisitionChannel.Referral]: "other sites",
  [AcquisitionChannel.Other]: "other campaigns",
  [AcquisitionChannel.Direct]: "direct",
  [AcquisitionChannel.Untracked]: "untracked",
};

/** What the channels whose name says too little hold. */
export const ACQUISITION_CHANNEL_DESCRIPTIONS: Partial<
  Record<AcquisitionChannel, string>
> = {
  [AcquisitionChannel.OtherAds]:
    "Ads on another network, or tagged with a paid medium and a source no other channel matches.",
  [AcquisitionChannel.AiAssistant]:
    "Links ChatGPT, Perplexity, Claude and other assistants cited in their answers, outside their ads.",
  [AcquisitionChannel.Referral]: "Links on any other site.",
  [AcquisitionChannel.Other]:
    "Links tagged with UTM parameters no other channel matches.",
  [AcquisitionChannel.Direct]:
    "No campaign and no referring site: a typed address, a bookmark, or a link the browser kept no trace of.",
  [AcquisitionChannel.Untracked]:
    "Signed up before tracking started, or added by their team through an email invite, SAML or SCIM.",
};
