// Runs every minute (via pg_cron -> see supabase/cron.sql) and publishes any
// post whose scheduled time has arrived.
//
// This is the only code path that actually posts to a real account. It never
// invents content: it publishes rows that are already status='scheduled',
// which only happens after an explicit approval in the UI.

import { adminClient, corsHeaders, json } from "../_shared/util.ts";
import * as bluesky from "../_shared/bluesky.ts";
import * as mastodon from "../_shared/mastodon.ts";
import * as instagram from "../_shared/instagram.ts";

const MAX_ATTEMPTS = 3;

/**
 * Pulls each attachment out of the private storage bucket, preserving the
 * order the post recorded -- a carousel reads differently if it is shuffled.
 */
async function loadMedia(
  db: ReturnType<typeof adminClient>,
  mediaIds: string[],
): Promise<bluesky.MediaInput[]> {
  if (!mediaIds.length) return [];

  const { data: assets, error } = await db
    .from("media_assets")
    .select("id, storage_path, mime_type, kind, alt_text, width, height")
    .in("id", mediaIds);

  if (error) throw new Error(error.message);

  const byId = new Map((assets ?? []).map((a) => [a.id, a]));
  const out: bluesky.MediaInput[] = [];

  for (const id of mediaIds) {
    const asset = byId.get(id);
    if (!asset) throw new Error(`attachment ${id} is no longer in the library`);

    const { data: blob, error: downloadError } = await db.storage
      .from("media")
      .download(asset.storage_path);

    if (downloadError || !blob) {
      throw new Error(downloadError?.message ?? `could not download ${asset.storage_path}`);
    }

    // Instagram fetches media from a URL rather than taking uploads. A signed
    // link keeps the bucket private: it works for an hour, then dies.
    const { data: signed } = await db.storage
      .from("media")
      .createSignedUrl(asset.storage_path, 3600);

    out.push({
      signedUrl: signed?.signedUrl ?? null,
      bytes: new Uint8Array(await blob.arrayBuffer()),
      mimeType: asset.mime_type,
      kind: asset.kind as "image" | "video",
      altText: asset.alt_text,
      width: asset.width,
      height: asset.height,
    });
  }

  return out;
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: corsHeaders });
  }

  // The cron job passes the scheduler secret so a random caller can't drive it.
  const expected = Deno.env.get("SCHEDULER_SECRET");
  if (expected && req.headers.get("x-scheduler-secret") !== expected) {
    return json({ error: "unauthorized" }, 401);
  }

  const db = adminClient();

  const { data: due, error } = await db
    .from("posts")
    .select("id, user_id, body, media_ids, instagram_trial")
    .eq("status", "scheduled")
    .lte("scheduled_at", new Date().toISOString())
    .limit(20);

  if (error) return json({ error: error.message }, 500);
  if (!due?.length) return json({ processed: 0 });

  const summary: unknown[] = [];

  for (const post of due) {
    // Claim the row first so an overlapping run can't publish it twice.
    const { data: claimed } = await db
      .from("posts")
      .update({ status: "posting" })
      .eq("id", post.id)
      .eq("status", "scheduled")
      .select("id");

    if (!claimed?.length) continue;

    // Load the attachments once and reuse them across every destination --
    // downloading the same video per account would be wasteful and slow.
    let media: bluesky.MediaInput[] = [];
    try {
      media = await loadMedia(db, post.media_ids ?? []);
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      await db.from("deliveries").update({
        status: "failed",
        error: `Could not read the attached media: ${message}`,
      }).eq("post_id", post.id).neq("status", "sent");
      await db.from("posts").update({ status: "failed" }).eq("id", post.id);
      summary.push({ post: post.id, ok: false, error: message });
      continue;
    }

    const { data: deliveries } = await db
      .from("deliveries")
      .select("id, account_id, status, attempts")
      .eq("post_id", post.id)
      .neq("status", "sent");

    let anyFailed = false;

    for (const delivery of deliveries ?? []) {
      const { data: account } = await db
        .from("accounts")
        .select("id, platform, handle, instance, remote_did")
        .eq("id", delivery.account_id)
        .single();

      const { data: secretRow } = await db
        .from("account_secrets")
        .select("secret")
        .eq("account_id", delivery.account_id)
        .single();

      if (!account || !secretRow) {
        anyFailed = true;
        await db.from("deliveries").update({
          status: "failed",
          error: "Account or credential is missing. Reconnect it in Accounts.",
          attempts: delivery.attempts + 1,
        }).eq("id", delivery.id);
        continue;
      }

      try {
        let remoteId: string;
        let remoteUrl: string;

        if (account.platform === "bluesky") {
          const out = await bluesky.post(
            account.instance,
            account.handle,
            secretRow.secret,
            post.body,
            media,
          );
          remoteId = out.remoteId;
          remoteUrl = out.remoteUrl;
          if (out.did) {
            await db.from("accounts").update({ remote_did: out.did }).eq("id", account.id);
          }
        } else if (account.platform === "instagram") {
          if (!account.remote_did) {
            throw new Error("This Instagram account has no stored id. Reconnect it in Accounts.");
          }
          const out = await instagram.post(
            account.remote_did,
            secretRow.secret,
            post.body,
            media,
            { trial: post.instagram_trial === true },
          );
          remoteId = out.remoteId;
          remoteUrl = out.remoteUrl;
        } else {
          const out = await mastodon.post(
            account.instance,
            secretRow.secret,
            post.body,
            delivery.id,
            media,
          );
          remoteId = out.remoteId;
          remoteUrl = out.remoteUrl;
        }

        await db.from("deliveries").update({
          status: "sent",
          remote_id: remoteId,
          remote_url: remoteUrl,
          error: null,
          attempts: delivery.attempts + 1,
          sent_at: new Date().toISOString(),
        }).eq("id", delivery.id);

        await db.from("accounts").update({
          last_ok_at: new Date().toISOString(),
          last_error: null,
        }).eq("id", account.id);

        summary.push({ post: post.id, account: account.handle, ok: true });
      } catch (err) {
        anyFailed = true;
        const message = err instanceof Error ? err.message : String(err);
        const attempts = delivery.attempts + 1;

        await db.from("deliveries").update({
          // Keep it pending so the next run retries, until we give up.
          status: attempts >= MAX_ATTEMPTS ? "failed" : "pending",
          error: message,
          attempts,
        }).eq("id", delivery.id);

        await db.from("accounts").update({ last_error: message }).eq("id", account.id);
        summary.push({ post: post.id, account: account.handle, ok: false, error: message });
      }
    }

    const { data: remaining } = await db
      .from("deliveries")
      .select("id")
      .eq("post_id", post.id)
      .eq("status", "pending");

    if (remaining?.length) {
      // Something is retryable -- put it back in the queue for the next run.
      await db.from("posts").update({ status: "scheduled" }).eq("id", post.id);
    } else {
      await db.from("posts").update({
        status: anyFailed ? "failed" : "posted",
        posted_at: new Date().toISOString(),
      }).eq("id", post.id);
    }
  }

  return json({ processed: due.length, results: summary });
});
