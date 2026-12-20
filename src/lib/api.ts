import { supabase, callFunction } from "./supabase";
import type {
  Account,
  Draft,
  MediaAsset,
  Post,
  VoiceProfile,
  VoiceSample,
} from "./types";

async function userId(): Promise<string> {
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) throw new Error("Not signed in.");
  return user.id;
}

// --- accounts --------------------------------------------------------------

export async function listAccounts(): Promise<Account[]> {
  const { data, error } = await supabase
    .from("accounts")
    .select("id, platform, handle, instance, is_active, last_ok_at, last_error")
    .order("created_at");
  if (error) throw error;
  return data as Account[];
}

export function connectAccount(input: {
  platform: string;
  handle: string;
  instance: string;
  secret: string;
}) {
  return callFunction<{ account: Account }>("save-account", input);
}

export async function removeAccount(id: string): Promise<void> {
  const { error } = await supabase.from("accounts").delete().eq("id", id);
  if (error) throw error;
}

// --- posts -----------------------------------------------------------------

export async function listPosts(): Promise<Post[]> {
  const { data, error } = await supabase
    .from("posts")
    .select(
      "id, body, media_ids, status, origin, scheduled_at, posted_at, created_at, " +
        "deliveries(id, post_id, account_id, status, remote_url, error, attempts)",
    )
    .order("created_at", { ascending: false })
    .limit(100);
  if (error) throw error;
  // The embedded deliveries() select defeats supabase-js's inferred row type,
  // so we assert the shape we know the query returns.
  return data as unknown as Post[];
}

/**
 * Saves a post as a draft. Nothing here can publish -- a draft becomes
 * publishable only via schedulePost, which is a separate deliberate step.
 */
export async function createDraft(
  body: string,
  origin: "human" | "ai" = "human",
  mediaIds: string[] = [],
  instagramTrial = false,
): Promise<Post> {
  const { data, error } = await supabase
    .from("posts")
    .insert({
      user_id: await userId(),
      body,
      origin,
      status: "draft",
      media_ids: mediaIds,
      instagram_trial: instagramTrial,
    })
    .select(
      "id, body, media_ids, status, origin, scheduled_at, posted_at, created_at",
    )
    .single();
  if (error) throw error;
  return data as Post;
}

export async function updateDraft(id: string, body: string): Promise<void> {
  const { error } = await supabase
    .from("posts")
    .update({ body })
    .eq("id", id)
    .eq("status", "draft");
  if (error) throw error;
}

/**
 * The approval gate. Marks the post scheduled and creates one delivery row per
 * target account. After this the scheduler will publish it at the given time.
 */
export async function schedulePost(
  postId: string,
  accountIds: string[],
  when: Date,
): Promise<void> {
  if (!accountIds.length) throw new Error("Pick at least one account.");
  if (when.getTime() < Date.now() - 60_000) {
    throw new Error("That time is in the past.");
  }

  const { error: deliveryError } = await supabase
    .from("deliveries")
    .upsert(
      accountIds.map((account_id) => ({ post_id: postId, account_id })),
      { onConflict: "post_id,account_id" },
    );
  if (deliveryError) throw deliveryError;

  const { error } = await supabase
    .from("posts")
    .update({
      status: "scheduled",
      approved_at: new Date().toISOString(),
      scheduled_at: when.toISOString(),
    })
    .eq("id", postId);
  if (error) throw error;
}

export async function cancelPost(postId: string): Promise<void> {
  const { error } = await supabase
    .from("posts")
    .update({ status: "draft", scheduled_at: null })
    .eq("id", postId)
    .eq("status", "scheduled");
  if (error) throw error;
}

export async function deletePost(postId: string): Promise<void> {
  const { error } = await supabase.from("posts").delete().eq("id", postId);
  if (error) throw error;
}

// --- voice -----------------------------------------------------------------

export async function getVoiceProfile(): Promise<VoiceProfile | null> {
  const { data, error } = await supabase
    .from("voice_profile")
    .select("summary, sample_count, updated_at")
    .maybeSingle();
  if (error) throw error;
  return data as VoiceProfile | null;
}

export async function listSamples(): Promise<VoiceSample[]> {
  const { data, error } = await supabase
    .from("voice_samples")
    .select("id, content, note, source, created_at")
    .order("created_at", { ascending: false });
  if (error) throw error;
  return data as VoiceSample[];
}

export async function addSample(
  content: string,
  source: "approved_post" | "pasted" = "pasted",
  note?: string,
): Promise<void> {
  const { error } = await supabase
    .from("voice_samples")
    .insert({ user_id: await userId(), content, source, note: note ?? null });
  if (error) throw error;
}

export async function removeSample(id: string): Promise<void> {
  const { error } = await supabase.from("voice_samples").delete().eq("id", id);
  if (error) throw error;
}

export function refreshVoiceProfile() {
  return callFunction<{ summary: string; sampleCount: number }>(
    "refresh-voice",
    {},
  );
}

export function generateDrafts(input: {
  brief: string;
  platform: string;
  count: number;
}) {
  return callFunction<{ drafts: Draft[]; sampleCount: number; voiceReady: boolean }>(
    "generate-draft",
    input,
  );
}

// --- media ----------------------------------------------------------------

/** Reads an image's real pixel size, which platforms use for aspect ratio. */
function imageDimensions(file: File): Promise<{ width: number; height: number } | null> {
  return new Promise((resolve) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      resolve({ width: img.naturalWidth, height: img.naturalHeight });
      URL.revokeObjectURL(url);
    };
    img.onerror = () => {
      resolve(null);
      URL.revokeObjectURL(url);
    };
    img.src = url;
  });
}

export async function uploadMedia(file: File): Promise<MediaAsset> {
  const uid = await userId();
  const kind: "image" | "video" = file.type.startsWith("video/") ? "video" : "image";

  if (!file.type.startsWith("image/") && !file.type.startsWith("video/")) {
    throw new Error(`${file.name} is not an image or a video.`);
  }

  // The first path segment is the owner -- storage policies check exactly that.
  const extension = file.name.includes(".") ? file.name.split(".").pop() : "bin";
  const path = `${uid}/${crypto.randomUUID()}.${extension}`;

  const { error: uploadError } = await supabase.storage
    .from("media")
    .upload(path, file, { contentType: file.type, upsert: false });
  if (uploadError) throw uploadError;

  const dimensions = kind === "image" ? await imageDimensions(file) : null;

  const { data, error } = await supabase
    .from("media_assets")
    .insert({
      user_id: uid,
      storage_path: path,
      filename: file.name,
      mime_type: file.type,
      kind,
      size_bytes: file.size,
      width: dimensions?.width ?? null,
      height: dimensions?.height ?? null,
    })
    .select()
    .single();

  if (error) {
    // Don't leave an orphaned file behind if the row failed to write.
    await supabase.storage.from("media").remove([path]);
    throw error;
  }
  return data as MediaAsset;
}

export async function listMedia(): Promise<MediaAsset[]> {
  const { data, error } = await supabase
    .from("media_assets")
    .select("*")
    .order("created_at", { ascending: false });
  if (error) throw error;
  return data as MediaAsset[];
}

/** The bucket is private, so previews need a short-lived signed URL. */
export async function mediaUrl(path: string): Promise<string> {
  const { data, error } = await supabase.storage
    .from("media")
    .createSignedUrl(path, 3600);
  if (error) throw error;
  return data.signedUrl;
}

export async function setAltText(id: string, altText: string): Promise<void> {
  const { error } = await supabase
    .from("media_assets")
    .update({ alt_text: altText })
    .eq("id", id);
  if (error) throw error;
}

export async function deleteMedia(asset: MediaAsset): Promise<void> {
  await supabase.storage.from("media").remove([asset.storage_path]);
  const { error } = await supabase.from("media_assets").delete().eq("id", asset.id);
  if (error) throw error;
}
