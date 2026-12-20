// Drafts posts in your voice, using the approved samples as the reference.
//
// Important: this only ever returns drafts. It cannot schedule or publish
// anything -- posting is exclusively the run-scheduler function's job, and it
// only touches rows a human already approved.

import Anthropic from "npm:@anthropic-ai/sdk@0.71.0";
import { adminClient, corsHeaders, json, requireUser } from "../_shared/util.ts";

const MODEL = "claude-opus-5";

const DRAFT_SCHEMA = {
  type: "object",
  properties: {
    drafts: {
      type: "array",
      items: {
        type: "object",
        properties: {
          text: { type: "string", description: "The post, ready to publish as-is." },
          note: { type: "string", description: "One short line on the angle taken." },
        },
        required: ["text", "note"],
        additionalProperties: false,
      },
    },
  },
  required: ["drafts"],
  additionalProperties: false,
} as const;

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: corsHeaders });
  }

  const userId = await requireUser(req);
  if (!userId) return json({ error: "Not signed in." }, 401);

  const apiKey = Deno.env.get("ANTHROPIC_API_KEY");
  if (!apiKey) {
    return json({
      error:
        "ANTHROPIC_API_KEY is not set. Add it under Supabase → Edge Functions → Secrets.",
    }, 500);
  }

  const { brief, platform = "bluesky", count = 3 } = await req.json();
  if (!brief || typeof brief !== "string") {
    return json({ error: "Tell it what to write about." }, 400);
  }

  const db = adminClient();

  const [{ data: profile }, { data: samples }] = await Promise.all([
    db.from("voice_profile").select("summary, sample_count").eq("user_id", userId).maybeSingle(),
    db.from("voice_samples").select("content").eq("user_id", userId)
      .order("created_at", { ascending: false }).limit(40),
  ]);

  const sampleText = (samples ?? []).map((s, i) => `<sample id="${i + 1}">\n${s.content}\n</sample>`).join("\n\n");
  const limit = platform === "bluesky" ? 300 : platform === "instagram" ? 2200 : 500;

  // Stable content first so it can be cached across requests; the volatile
  // brief goes in the user turn, after the cache breakpoint.
  const system = [
    {
      type: "text" as const,
      text:
        `You draft short social posts that read as though the account owner wrote them.\n\n` +
        `The samples below are posts the owner wrote or explicitly approved. They are the ` +
        `only description of their voice that matters -- match their sentence length, ` +
        `punctuation habits, capitalisation, how much they hedge, whether they use emoji, ` +
        `and how they open and close a thought. Do not smooth their voice toward generic ` +
        `"good social media writing".\n\n` +
        `Never invent facts, statistics, product details, or events. If the brief needs a ` +
        `specific detail you were not given, write around it rather than inventing one.\n\n` +
        `Avoid engagement-bait openers, hashtag stuffing, and em-dash-heavy rhythm unless ` +
        `the samples actually do that.\n\n` +
        (profile?.summary ? `<voice_profile>\n${profile.summary}\n</voice_profile>\n\n` : "") +
        (sampleText ? `<voice_samples>\n${sampleText}\n</voice_samples>` :
          `There are no samples yet. Write plainly and flag in each note that the voice is ` +
          `not yet calibrated.`),
      cache_control: { type: "ephemeral" as const },
    },
  ];

  const client = new Anthropic({ apiKey });

  try {
    const response = await client.beta.messages.create({
      model: MODEL,
      max_tokens: 8000,
      // Server-side fallback: if a safety classifier declines the request,
      // Anthropic re-runs it on a fallback model rather than returning nothing.
      betas: ["server-side-fallback-2026-07-01"],
      fallbacks: "default",
      output_config: {
        effort: "medium",
        format: { type: "json_schema", schema: DRAFT_SCHEMA },
      },
      system,
      messages: [{
        role: "user",
        content:
          `Write ${count} distinct drafts for ${platform}. Hard limit: ${limit} characters each ` +
          `-- count them, do not go over.\n\nBrief:\n${brief}`,
      }],
    });

    if (response.stop_reason === "refusal") {
      return json({
        error: "Claude declined this request. Try rewording the brief.",
      }, 422);
    }

    const block = response.content.find((b) => b.type === "text");
    if (!block || block.type !== "text") {
      return json({ error: "No draft came back. Try again." }, 502);
    }

    const parsed = JSON.parse(block.text) as { drafts: { text: string; note: string }[] };

    return json({
      drafts: parsed.drafts,
      voiceReady: (profile?.sample_count ?? 0) >= 15,
      sampleCount: profile?.sample_count ?? 0,
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    return json({ error: message }, 500);
  }
});
