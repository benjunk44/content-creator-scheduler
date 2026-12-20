// Instagram publishing via the Instagram API (Instagram Login flavour).
//
// Unlike Bluesky and Mastodon, Instagram does not accept uploaded bytes for
// photos or most videos. You hand it a *public URL* and it fetches the file
// itself, in two steps: create a "container", then publish the container.
// Our media sits in a private bucket, so the scheduler passes short-lived
// signed URLs (see run-scheduler's loadMedia) instead of making anything
// public.
//
// Auth: a long-lived access token for an Instagram Business or Creator
// account, with the content-publish permission. The token is stored in
// account_secrets like every other credential.
//
// NOTE: the API version and endpoint shapes below follow Meta's documented
// content-publishing flow as best known; they were not re-checked against
// live docs when written. If a call fails with an "unknown version" or
// "unsupported" error, bump GRAPH_VERSION first.

import type { MediaInput } from "./bluesky.ts";

const GRAPH = "https://graph.instagram.com";
const GRAPH_VERSION = "v21.0";

export const INSTAGRAM_CAPTION_LIMIT = 2200;
export const INSTAGRAM_MAX_HASHTAGS = 30;
export const INSTAGRAM_MIN_CAROUSEL = 2;
export const INSTAGRAM_MAX_CAROUSEL = 10;

export interface PostResult {
  remoteId: string;
  remoteUrl: string;
}

function api(path: string): string {
  return `${GRAPH}/${GRAPH_VERSION}/${path}`;
}

async function detail(res: Response): Promise<string> {
  const body = await res.text();
  try {
    const parsed = JSON.parse(body);
    return parsed?.error?.message ?? body;
  } catch {
    return body;
  }
}

async function call(
  method: "GET" | "POST",
  path: string,
  token: string,
  params: Record<string, string> = {},
): Promise<Record<string, unknown>> {
  const search = new URLSearchParams(params);
  const url = method === "GET"
    ? `${api(path)}?${search.toString()}`
    : api(path);

  const res = await fetch(url, {
    method,
    headers: {
      authorization: `Bearer ${token}`,
      ...(method === "POST"
        ? { "content-type": "application/x-www-form-urlencoded" }
        : {}),
    },
    body: method === "POST" ? search.toString() : undefined,
  });

  if (!res.ok) {
    throw new Error(`Instagram ${path} failed (${res.status}): ${await detail(res)}`);
  }
  return await res.json();
}

/** Checks the token and returns the account's id and username. */
export async function verify(
  token: string,
): Promise<{ id: string; username: string }> {
  const res = await fetch(
    `${api("me")}?fields=user_id,username`,
    { headers: { authorization: `Bearer ${token}` } },
  );
  if (!res.ok) {
    throw new Error(
      `Could not verify the Instagram token (${res.status}): ${await detail(res)}. ` +
        "Check that it is a current token for a Business or Creator account.",
    );
  }
  const data = await res.json();
  const id = String(data.user_id ?? data.id ?? "");
  if (!id || !data.username) {
    throw new Error("Instagram did not return an account for that token.");
  }
  return { id, username: String(data.username) };
}

/**
 * Containers are processed asynchronously. A photo is usually ready at once;
 * video can take a while. We poll briefly, then give up so the scheduler can
 * retry on its next run rather than holding the function open.
 */
async function waitUntilReady(containerId: string, token: string): Promise<void> {
  for (let attempt = 0; attempt < 30; attempt++) {
    const data = await call("GET", containerId, token, {
      fields: "status_code,status",
    });
    const code = String(data.status_code ?? "");

    if (code === "FINISHED") return;
    if (code === "ERROR" || code === "EXPIRED") {
      throw new Error(
        `Instagram could not process that media (${code}): ${data.status ?? "no detail given"}`,
      );
    }
    await new Promise((r) => setTimeout(r, 3000));
  }
  throw new Error(
    "Instagram is still processing that media after 90 seconds. It will retry on the next run.",
  );
}

function checkItem(item: MediaInput, index: number): string {
  if (!item.signedUrl) {
    throw new Error(`Attachment ${index + 1} has no download link for Instagram to fetch.`);
  }
  if (item.kind === "image" && item.mimeType !== "image/jpeg") {
    // Instagram's feed accepts JPEG for photos. Better to say so here than
    // to let the container fail with an opaque processing error.
    throw new Error(
      `Attachment ${index + 1} is ${item.mimeType}. Instagram photo posts need JPEG; re-export it as .jpg.`,
    );
  }
  return item.signedUrl;
}

export interface PostOptions {
  /**
   * Publish a single video as a Trial Reel: shown only to non-followers
   * first. Instagram promotes it to followers on its own if it performs
   * (SS_PERFORMANCE). Promoting one by hand is an in-app step; the API
   * exposes no call for it. Meta requires a public account with 1,000+
   * followers, and no collaborators.
   */
  trial?: boolean;
}

export async function post(
  igUserId: string,
  token: string,
  caption: string,
  media: MediaInput[],
  options: PostOptions = {},
): Promise<PostResult> {
  if (options.trial && !(media.length === 1 && media[0].kind === "video")) {
    throw new Error("A Trial Reel must be a single video.");
  }

  if ([...caption].length > INSTAGRAM_CAPTION_LIMIT) {
    throw new Error(
      `Caption is ${[...caption].length} characters; Instagram allows ${INSTAGRAM_CAPTION_LIMIT}.`,
    );
  }
  const hashtags = (caption.match(/#\w+/g) ?? []).length;
  if (hashtags > INSTAGRAM_MAX_HASHTAGS) {
    throw new Error(
      `Caption has ${hashtags} hashtags; Instagram allows ${INSTAGRAM_MAX_HASHTAGS}.`,
    );
  }
  if (!media.length) {
    throw new Error("Instagram posts need at least one photo or video; text-only posts are not possible.");
  }
  if (media.length > INSTAGRAM_MAX_CAROUSEL) {
    throw new Error(
      `Instagram carousels hold up to ${INSTAGRAM_MAX_CAROUSEL} items; this post has ${media.length}.`,
    );
  }

  let containerId: string;

  if (media.length === 1) {
    const only = media[0];
    const url = checkItem(only, 0);
    const created = await call("POST", `${igUserId}/media`, token, only.kind === "video"
      ? {
        media_type: "REELS",
        video_url: url,
        caption,
        ...(options.trial
          ? { trial_params: JSON.stringify({ graduation_strategy: "SS_PERFORMANCE" }) }
          : {}),
      }
      : { image_url: url, caption });
    containerId = String(created.id);
    await waitUntilReady(containerId, token);
  } else {
    // Carousel: one child container per item, then a parent that lists them
    // in order. The caption belongs on the parent, not the children.
    const childIds: string[] = [];
    for (const [index, item] of media.entries()) {
      const url = checkItem(item, index);
      const child = await call("POST", `${igUserId}/media`, token, item.kind === "video"
        ? { media_type: "VIDEO", video_url: url, is_carousel_item: "true" }
        : { image_url: url, is_carousel_item: "true" });
      const id = String(child.id);
      await waitUntilReady(id, token);
      childIds.push(id);
    }

    const parent = await call("POST", `${igUserId}/media`, token, {
      media_type: "CAROUSEL",
      children: childIds.join(","),
      caption,
    });
    containerId = String(parent.id);
    await waitUntilReady(containerId, token);
  }

  const published = await call("POST", `${igUserId}/media_publish`, token, {
    creation_id: containerId,
  });
  const mediaId = String(published.id);

  // The permalink is a nicety; the post is already live if this lookup fails.
  let remoteUrl = "https://www.instagram.com/";
  try {
    const info = await call("GET", mediaId, token, { fields: "permalink" });
    if (info.permalink) remoteUrl = String(info.permalink);
  } catch { /* ignore */ }

  return { remoteId: mediaId, remoteUrl };
}
