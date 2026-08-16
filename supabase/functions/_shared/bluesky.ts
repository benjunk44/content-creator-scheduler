// Bluesky (AT Protocol) posting.
//
// Auth note: Bluesky's own recommended credential for third-party apps is an
// "app password" -- a scoped, revocable secret you generate at
// Settings -> Privacy and Security -> App Passwords. It is NOT your account
// password, and revoking it cuts this app off without touching your login.

export const BLUESKY_LIMIT = 300;

interface Session {
  did: string;
  accessJwt: string;
  handle: string;
}

async function xrpc(
  service: string,
  method: string,
  body: unknown,
  token?: string,
): Promise<Record<string, unknown>> {
  const res = await fetch(`${service.replace(/\/$/, "")}/xrpc/${method}`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      ...(token ? { authorization: `Bearer ${token}` } : {}),
    },
    body: JSON.stringify(body),
  });

  const text = await res.text();
  if (!res.ok) {
    // Bluesky returns {error, message}; fall back to the raw body.
    let detail = text;
    try {
      const parsed = JSON.parse(text);
      detail = parsed.message ?? parsed.error ?? text;
    } catch { /* keep raw text */ }
    throw new Error(`Bluesky ${method} failed (${res.status}): ${detail}`);
  }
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
): Promise<PostResult> {
  if ([...text].length > BLUESKY_LIMIT) {
    throw new Error(
      `Post is ${[...text].length} characters; Bluesky allows ${BLUESKY_LIMIT}.`,
    );
  }

  const session = await login(service, identifier, appPassword);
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
