// Mastodon posting via the standard REST API.
//
// Auth: an access token from your instance's
// Preferences -> Development -> New application (scope: write:statuses).
// Revoke it from that same page at any time.

import type { MediaInput } from "./bluesky.ts";

// Most instances default to 500, but it is configurable per instance. We read
// the real number from the instance itself and fall back to 500.
export const MASTODON_DEFAULT_LIMIT = 500;
export const MASTODON_MAX_MEDIA = 4;

function base(instance: string): string {
  return instance.replace(/\/$/, "");
}

export async function characterLimit(instance: string): Promise<number> {
  try {
    const res = await fetch(`${base(instance)}/api/v1/instance`);
    if (!res.ok) return MASTODON_DEFAULT_LIMIT;
    const data = await res.json();
    return data?.configuration?.statuses?.max_characters ?? MASTODON_DEFAULT_LIMIT;
  } catch {
    return MASTODON_DEFAULT_LIMIT;
  }
}

async function detail(res: Response): Promise<string> {
  const body = await res.text();
  try {
    return JSON.parse(body).error ?? body;
  } catch {
    return body;
  }
}

/**
 * Uploads one attachment. Video often returns 202 (accepted, still
 * transcoding); the id is usable once processing finishes, so we poll rather
 * than attaching an id the instance is not ready to serve.
 */
async function uploadMedia(
  instance: string,
  token: string,
  media: MediaInput,
): Promise<string> {
  const form = new FormData();
  form.append(
    "file",
    new Blob([media.bytes], { type: media.mimeType }),
    media.kind === "video" ? "upload.mp4" : "upload.bin",
  );
  if (media.altText) form.append("description", media.altText);

  const res = await fetch(`${base(instance)}/api/v2/media`, {
    method: "POST",
    headers: { authorization: `Bearer ${token}` },
    body: form,
  });

  if (!res.ok && res.status !== 202) {
    throw new Error(`Mastodon media upload failed (${res.status}): ${await detail(res)}`);
  }

  const id = String((await res.json()).id);
  if (res.status !== 202) return id;

  // Still processing. Poll for up to ~60s before giving up.
  for (let attempt = 0; attempt < 20; attempt++) {
    await new Promise((r) => setTimeout(r, 3000));
    const check = await fetch(`${base(instance)}/api/v1/media/${id}`, {
      headers: { authorization: `Bearer ${token}` },
    });
    if (check.status === 200) return id;
    if (!check.ok && check.status !== 206) {
      throw new Error(`Mastodon media processing failed (${check.status}).`);
    }
  }

  throw new Error(
    "Mastodon is still processing that video after a minute. It will retry on the next run.",
  );
}

export interface PostResult {
  remoteId: string;
  remoteUrl: string;
}

export async function post(
  instance: string,
  token: string,
  text: string,
  // Passing the delivery id makes the request idempotent: if we time out and
  // retry, Mastodon returns the original status instead of posting twice.
  idempotencyKey: string,
  media: MediaInput[] = [],
): Promise<PostResult> {
  const limit = await characterLimit(instance);
  if ([...text].length > limit) {
    throw new Error(
      `Post is ${[...text].length} characters; this instance allows ${limit}.`,
    );
  }
  if (media.length > MASTODON_MAX_MEDIA) {
    throw new Error(
      `Mastodon accepts up to ${MASTODON_MAX_MEDIA} attachments; this post has ${media.length}.`,
    );
  }
  if (media.some((m) => m.kind === "video") && media.length > 1) {
    throw new Error("Mastodon carries a video on its own, not alongside images.");
  }

  const mediaIds: string[] = [];
  for (const item of media) {
    mediaIds.push(await uploadMedia(instance, token, item));
  }

  const res = await fetch(`${base(instance)}/api/v1/statuses`, {
    method: "POST",
    headers: {
      authorization: `Bearer ${token}`,
      "content-type": "application/json",
      "Idempotency-Key": idempotencyKey,
    },
    body: JSON.stringify({
      status: text,
      visibility: "public",
      ...(mediaIds.length ? { media_ids: mediaIds } : {}),
    }),
  });

  if (!res.ok) {
    throw new Error(`Mastodon post failed (${res.status}): ${await detail(res)}`);
  }

  const data = await res.json();
  return { remoteId: String(data.id), remoteUrl: data.url };
}

export async function verify(instance: string, token: string): Promise<string> {
  const res = await fetch(
    `${base(instance)}/api/v1/accounts/verify_credentials`,
    { headers: { authorization: `Bearer ${token}` } },
  );
  if (!res.ok) {
    throw new Error(
      `Could not verify Mastodon token (${res.status}). Check the instance URL and that the token has write:statuses scope.`,
    );
  }
  const data = await res.json();
  return data.acct as string;
}
