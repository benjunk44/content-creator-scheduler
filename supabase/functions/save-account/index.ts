// Connects a social account. The credential is verified against the real
// platform before anything is stored, then written to account_secrets, which
// no browser session can read back -- only the scheduler can.

import { adminClient, corsHeaders, json, requireUser } from "../_shared/util.ts";
import * as bluesky from "../_shared/bluesky.ts";
import * as mastodon from "../_shared/mastodon.ts";
import * as instagram from "../_shared/instagram.ts";

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: corsHeaders });
  }

  const userId = await requireUser(req);
  if (!userId) return json({ error: "Not signed in." }, 401);

  const { platform, handle, instance, secret } = await req.json();

  if (!platform || !secret) {
    return json({ error: "Platform and credential are required." }, 400);
  }
  if (platform !== "bluesky" && platform !== "mastodon" && platform !== "instagram") {
    return json({ error: `Unsupported platform: ${platform}` }, 400);
  }

  const service = (instance || (platform === "bluesky"
    ? "https://bsky.social"
    : platform === "instagram"
    ? "https://graph.instagram.com"
    : ""))
    .trim()
    .replace(/\/$/, "");
  if (!service) return json({ error: "Instance URL is required." }, 400);

  // Verify before storing, so a typo fails here rather than silently at
  // 9am on a Tuesday when a post is due.
  let verifiedHandle = (handle ?? "").trim().replace(/^@/, "");
  let remoteDid: string | null = null;

  // Bluesky identifiers are full domains, and typing the bare username is by
  // far the most common sign-in failure -- it comes back as a flat 401 that
  // reads like a wrong password. Complete it rather than bouncing the user.
  if (
    platform === "bluesky" &&
    verifiedHandle &&
    !verifiedHandle.includes(".") &&
    service.includes("bsky.social")
  ) {
    verifiedHandle = `${verifiedHandle}.bsky.social`;
  }

  try {
    if (platform === "bluesky") {
      if (!verifiedHandle) return json({ error: "Your Bluesky handle is required." }, 400);
      const session = await bluesky.login(service, verifiedHandle, secret);
      verifiedHandle = session.handle;
      remoteDid = session.did;
    } else if (platform === "instagram") {
      const ig = await instagram.verify(secret);
      verifiedHandle = ig.username;
      remoteDid = ig.id; // the Instagram account id, needed to publish
    } else {
      verifiedHandle = await mastodon.verify(service, secret);
    }
  } catch (err) {
    let message = err instanceof Error
      ? err.message
      : "Could not verify those credentials.";

    // A 401 here is nearly always the handle format or a real password used
    // in place of an app password. Say so instead of relaying a bare 401.
    if (platform === "bluesky" && message.includes("401")) {
      message =
        "Bluesky rejected that sign-in. Two usual causes: the handle needs to " +
        "be the full address (yourname.bsky.social, not yourname), or that is " +
        "your account password rather than an app password from Settings → " +
        "Privacy and Security → App Passwords.";
    }

    return json({ error: message }, 400);
  }

  const db = adminClient();

  const { data: account, error } = await db
    .from("accounts")
    .upsert({
      user_id: userId,
      platform,
      handle: verifiedHandle,
      instance: service,
      remote_did: remoteDid,
      is_active: true,
      last_ok_at: new Date().toISOString(),
      last_error: null,
    }, { onConflict: "user_id,platform,handle" })
    .select("id, platform, handle, instance")
    .single();

  if (error) return json({ error: error.message }, 500);

  const { error: secretError } = await db
    .from("account_secrets")
    .upsert({
      account_id: account.id,
      secret,
      updated_at: new Date().toISOString(),
    });

  if (secretError) return json({ error: secretError.message }, 500);

  return json({ account });
});
