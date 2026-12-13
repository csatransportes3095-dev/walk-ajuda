import { z } from "zod";
import { H2_AUTO_SHORT_MEDIA } from "./h2AutoShortReplies";

export const H2_AUTO_MEDIA_KINDS = ["audio","photo","video","document","sticker","gif","location","contact","unknown"] as const;
export const h2AutoMediaSchema = z.object({
  enabled:z.boolean().default(false),
  transcribeAudio:z.boolean().default(true),
  globalSearchEnabled:z.boolean().optional(),
  audioFallback:z.string().max(3000).default(H2_AUTO_SHORT_MEDIA.audioFallback),
  photoReply:z.string().max(3000).default(H2_AUTO_SHORT_MEDIA.photoReply),
  videoReply:z.string().max(3000).default(H2_AUTO_SHORT_MEDIA.videoReply),
  documentReply:z.string().max(3000).default(H2_AUTO_SHORT_MEDIA.documentReply),
  stickerReply:z.string().max(3000).default(H2_AUTO_SHORT_MEDIA.stickerReply),
  // Absent fields inherit the unknown reply; deliberately empty fields are silent.
  gifReply:z.string().max(3000).optional(),
  locationReply:z.string().max(3000).optional(),
  contactReply:z.string().max(3000).optional(),
  unknownReply:z.string().max(3000).default(H2_AUTO_SHORT_MEDIA.unknownReply),
  cooldownSeconds:z.number().int().min(15).max(3600).default(120),
  maxAudioSeconds:z.number().int().min(5).max(120).default(30),
});
export type H2AutoMediaSettings = z.infer<typeof h2AutoMediaSchema>;

/** Update only the media section and the optional FAQ lookup switch.
 * Missing fields from older APKs do not erase newly configured categories.
 * The legacy security, confirmation and personalization rules are untouched. */
export function mergeH2AutoMediaSettings<T extends {
  media:H2AutoMediaSettings;
  personalization:{globalSearchEnabled?:boolean};
}>(previous:T,input:H2AutoMediaSettings):T {
  const media={...previous.media,...input};
  // Zod may preserve explicit undefined values in a JS object, so treat them
  // as absent rather than erase an existing setting.
  for(const key of ["globalSearchEnabled","gifReply","locationReply","contactReply"] as const) {
    if(input[key]===undefined) Object.assign(media,{[key]:previous.media[key]});
  }
  // A legacy save with no new switch must not change other configuration.
  if(media.globalSearchEnabled===undefined)return {...previous,media};
  return {...previous,media,personalization:{
    ...previous.personalization,globalSearchEnabled:media.globalSearchEnabled===true,
  }};
}
