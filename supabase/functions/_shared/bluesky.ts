// Bluesky (AT Protocol) posting.
//
// Auth note: Bluesky's own recommended credential for third-party apps is an
// "app password" -- a scoped, revocable secret you generate at
// Settings -> Privacy and Security -> App Passwords. It is NOT your account
// password, and revoking it cuts this app off without touching your login.

export const BLUESKY_LIMIT = 300;

// Bluesky rejects blobs over roughly 1 MB for images. Videos go up to 50 MB,
// though the platform is stricter about codecs than about size.
export const BLUESKY_IMAGE_BYTES = 1_000_000;
export const BLUESKY_VIDEO_BYTES = 50_000_000;
export const BLUESKY_MAX_IMAGES = 4;

export interface MediaInput {
  bytes: Uint8Array;
  mimeType: string;
  kind: "image" | "video";
  altText?: string | null;
  width?: number | null;
  height?: number | null;
  // Short-lived link to the file, for platforms that fetch media themselves
  // (Instagram) instead of accepting uploaded bytes.
  signedUrl?: string | null;
}

interface Session {
  did: string;
  accessJwt: string;
  handle: string;
}

function base(service: string): string {
  return service.replace(/\/$/, "");
}

function describe(status: number, body: string, method: string): string {
  let detail = body;
  try {
    const parsed = JSON.parse(body);
    detail = parsed.message ?? parsed.error ?? body;
  } catch { /* keep raw text */ }
  return `Bluesky ${method} failed (${status}): ${detail}`;
}

async function xrpc(
  service: string,
  method: string,
  body: unknown,
  token?: string,
): Promise<Record<string, unknown>> {
  const res = await fetch(`${base(service)}/xrpc/${method}`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      ...(token ? { authorization: `Bearer ${token}` } : {}),
    },
    body: JSON.stringify(body),
  });

  const text = await res.text();
  if (!res.ok) throw new Error(describe(res.status, text, method));
  return text ? JSON.parse(text) : {};
}

export async function login(
  service: string,
  identifier: string,
  appPassword: string,
): Promise<Session> {
  const out = await xrpc(service, "com.atproto.server.createSession", {
    identifier,
    password: appPassword,
  });
  return {
    did: out.did as string,
    accessJwt: out.accessJwt as string,
    handle: out.handle as string,
  };
}

/** Uploads raw bytes and returns the blob reference to embed in a record. */
async function uploadBlob(
  service: string,
  token: string,
  media: MediaInput,
): Promise<unknown> {
  const cap = media.kind === "image" ? BLUESKY_IMAGE_BYTES : BLUESKY_VIDEO_BYTES;
  if (media.bytes.byteLength > cap) {
    throw new Error(
      `That ${media.kind} is ${(media.bytes.byteLength / 1_000_000).toFixed(1)} MB; ` +
        `Bluesky accepts up to ${(cap / 1_000_000).toFixed(1)} MB. Compress it and try again.`,
    );
  }

  const res = await fetch(`${base(service)}/xrpc/com.atproto.repo.uploadBlob`, {
    method: "POST",
    headers: {
      "content-type": media.mimeType,
      authorization: `Bearer ${token}`,
    },
    body: media.bytes,
  });

  const text = await res.text();
  if (!res.ok) throw new Error(describe(res.status, text, "uploadBlob"));
  return JSON.parse(text).blob;
}

// Bluesky stores link ranges as byte offsets into the UTF-8 text, so plain
// string indices are wrong the moment the post contains an emoji or accent.
function linkFacets(text: string) {
  const encoder = new TextEncoder();
  const facets: unknown[] = [];
  const re = /https?:\/\/[^\s<>"]+/g;
  let match: RegExpExecArray | null;

  while ((match = re.exec(text)) !== null) {
    // Trailing punctuation is almost always sentence punctuation, not URL.
    const uri = match[0].replace(/[.,;:!?)\]]+$/, "");
    const byteStart = encoder.encode(text.slice(0, match.index)).length;
    const byteEnd = byteStart + encoder.encode(uri).length;
    facets.push({
      index: { byteStart, byteEnd },
      features: [{ $type: "app.bsky.richtext.facet#link", uri }],
    });
  }
  return facets;
}

async function buildEmbed(
  service: string,
  token: string,
  media: MediaInput[],
): Promise<unknown | undefined> {
  if (!media.length) return undefined;

  const videos = media.filter((m) => m.kind === "video");
  if (videos.length) {
    // Bluesky carries one video per post and will not mix video with images.
    if (media.length > 1) {
      throw new Error(
        "Bluesky allows a single video on its own -- not alongside other media.",
      );
    }
    const blob = await uploadBlob(service, token, videos[0]);
    return {
      $type: "app.bsky.embed.video",
      video: blob,
      ...(videos[0].altText ? { alt: videos[0].altText } : {}),
    };
  }

  if (media.length > BLUESKY_MAX_IMAGES) {
    throw new Error(
      `Bluesky accepts up to ${BLUESKY_MAX_IMAGES} images; this post has ${media.length}.`,
    );
  }

  const images = [];
  for (const item of media) {
    const blob = await uploadBlob(service, token, item);
    images.push({
      image: blob,
      alt: item.altText ?? "",
      ...(item.width && item.height
        ? { aspectRatio: { width: item.width, height: item.height } }
        : {}),
    });
  }
  return { $type: "app.bsky.embed.images", images };
}

export interface PostResult {
  remoteId: string;
  remoteUrl: string;
  did: string;
}

export async function post(
  service: string,
  identifier: string,
  appPassword: string,
  text: string,
  media: MediaInput[] = [],
): Promise<PostResult> {
  if ([...text].length > BLUESKY_LIMIT) {
    throw new Error(
      `Post is ${[...text].length} characters; Bluesky allows ${BLUESKY_LIMIT}.`,
    );
  }

  const session = await login(service, identifier, appPassword);
  const embed = await buildEmbed(service, session.accessJwt, media);
  const facets = linkFacets(text);

  const out = await xrpc(
    service,
    "com.atproto.repo.createRecord",
    {
      repo: session.did,
      collection: "app.bsky.feed.post",
      record: {
        $type: "app.bsky.feed.post",
        text,
        createdAt: new Date().toISOString(),
        ...(facets.length ? { facets } : {}),
        ...(embed ? { embed } : {}),
      },
    },
    session.accessJwt,
  );

  const uri = out.uri as string;
  const rkey = uri.split("/").pop();
  return {
    remoteId: uri,
    remoteUrl: `https://bsky.app/profile/${session.handle}/post/${rkey}`,
    did: session.did,
  };
}
