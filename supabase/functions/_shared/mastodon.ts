// Mastodon posting via the standard REST API.
//
// Auth: an access token from your instance's
// Preferences -> Development -> New application (scope: write:statuses).
// Revoke it from that same page at any time.

// Most instances default to 500, but it is configurable per instance. We read
// the real number from the instance itself and fall back to 500.
export const MASTODON_DEFAULT_LIMIT = 500;

export async function characterLimit(instance: string): Promise<number> {
  try {
    const res = await fetch(`${instance.replace(/\/$/, "")}/api/v1/instance`);
    if (!res.ok) return MASTODON_DEFAULT_LIMIT;
    const data = await res.json();
    return data?.configuration?.statuses?.max_characters ?? MASTODON_DEFAULT_LIMIT;
  } catch {
    return MASTODON_DEFAULT_LIMIT;
  }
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
): Promise<PostResult> {
  const limit = await characterLimit(instance);
  if ([...text].length > limit) {
    throw new Error(
      `Post is ${[...text].length} characters; this instance allows ${limit}.`,
    );
  }

  const res = await fetch(`${instance.replace(/\/$/, "")}/api/v1/statuses`, {
    method: "POST",
    headers: {
      authorization: `Bearer ${token}`,
      "content-type": "application/json",
      "Idempotency-Key": idempotencyKey,
    },
    body: JSON.stringify({ status: text, visibility: "public" }),
  });

  const body = await res.text();
  if (!res.ok) {
    let detail = body;
    try {
      detail = JSON.parse(body).error ?? body;
    } catch { /* keep raw text */ }
    throw new Error(`Mastodon post failed (${res.status}): ${detail}`);
  }

  const data = JSON.parse(body);
  return { remoteId: String(data.id), remoteUrl: data.url };
}

export async function verify(instance: string, token: string): Promise<string> {
  const res = await fetch(
    `${instance.replace(/\/$/, "")}/api/v1/accounts/verify_credentials`,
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
