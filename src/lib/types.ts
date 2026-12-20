export type Platform = "bluesky" | "mastodon" | "instagram";

export type PostStatus =
  | "draft"
  | "scheduled"
  | "posting"
  | "posted"
  | "failed"
  | "cancelled";

export interface Account {
  id: string;
  platform: Platform;
  handle: string;
  instance: string;
  is_active: boolean;
  last_ok_at: string | null;
  last_error: string | null;
}

export interface Delivery {
  id: string;
  post_id: string;
  account_id: string;
  status: "pending" | "sent" | "failed";
  remote_url: string | null;
  error: string | null;
  attempts: number;
}

export interface Post {
  id: string;
  body: string;
  media_ids: string[];
  status: PostStatus;
  origin: "human" | "ai";
  scheduled_at: string | null;
  posted_at: string | null;
  created_at: string;
  deliveries?: Delivery[];
}

export interface VoiceSample {
  id: string;
  content: string;
  note: string | null;
  source: string;
  created_at: string;
}

export interface VoiceProfile {
  summary: string;
  sample_count: number;
  updated_at: string;
}

export interface MediaAsset {
  id: string;
  storage_path: string;
  filename: string;
  mime_type: string;
  kind: "image" | "video";
  size_bytes: number;
  width: number | null;
  height: number | null;
  alt_text: string | null;
  created_at: string;
}

export interface Draft {
  text: string;
  note: string;
}

export const CHAR_LIMITS: Record<Platform, number> = {
  bluesky: 300,
  mastodon: 500,
  instagram: 2200,
};

/** Graphemes, not UTF-16 code units -- an emoji is one character. */
export function charCount(text: string): number {
  return [...text].length;
}
