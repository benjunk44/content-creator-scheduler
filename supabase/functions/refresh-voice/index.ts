// Distils the approved samples into a short written description of your voice.
//
// This is what "learning" means here, and it is worth being precise about:
// nothing is fine-tuned and no model weights change. The app accumulates the
// posts you approved, and this function turns them into a style briefing that
// gets prepended to every generation request. It is fully inspectable and
// fully reversible -- you can read the profile, edit it, or delete it.

import Anthropic from "npm:@anthropic-ai/sdk@0.71.0";
import { adminClient, corsHeaders, json, requireUser } from "../_shared/util.ts";

const MODEL = "claude-opus-5";

const PROFILE_SCHEMA = {
  type: "object",
  properties: {
    summary: {
      type: "string",
      description:
        "A concise style briefing another writer could follow to imitate this voice.",
    },
  },
  required: ["summary"],
  additionalProperties: false,
} as const;

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: corsHeaders });
  }

  const userId = await requireUser(req);
  if (!userId) return json({ error: "Not signed in." }, 401);

  const apiKey = Deno.env.get("ANTHROPIC_API_KEY");
  if (!apiKey) return json({ error: "ANTHROPIC_API_KEY is not set." }, 500);

  const db = adminClient();
  const { data: samples } = await db
    .from("voice_samples")
    .select("content")
    .eq("user_id", userId)
    .order("created_at", { ascending: false })
    .limit(120);

  if (!samples?.length) {
    return json({ error: "No samples yet. Approve a few posts first." }, 400);
  }

  const client = new Anthropic({ apiKey });

  try {
    const response = await client.beta.messages.create({
      model: MODEL,
      max_tokens: 8000,
      betas: ["server-side-fallback-2026-07-01"],
      fallbacks: "default",
      output_config: {
        effort: "medium",
        format: { type: "json_schema", schema: PROFILE_SCHEMA },
      },
      system:
        "You analyse writing samples and produce a style briefing precise enough that " +
        "another writer could match the voice. Cover: sentence length and rhythm, " +
        "vocabulary level, punctuation and capitalisation habits, emoji and hashtag use, " +
        "how posts open and close, recurring themes, and the stance the writer takes " +
        "toward their reader. Quote short characteristic fragments as evidence. " +
        "Describe what is actually there -- do not flatter the writing or recommend " +
        "improvements.",
      messages: [{
        role: "user",
        content: samples
          .map((s, i) => `<sample id="${i + 1}">\n${s.content}\n</sample>`)
          .join("\n\n"),
      }],
    });

    if (response.stop_reason === "refusal") {
      return json({ error: "Claude declined to analyse these samples." }, 422);
    }

    const block = response.content.find((b) => b.type === "text");
    if (!block || block.type !== "text") {
      return json({ error: "No profile came back." }, 502);
    }

    const { summary } = JSON.parse(block.text) as { summary: string };

    await db.from("voice_profile").upsert({
      user_id: userId,
      summary,
      sample_count: samples.length,
      updated_at: new Date().toISOString(),
    });

    return json({ summary, sampleCount: samples.length });
  } catch (err) {
    return json({ error: err instanceof Error ? err.message : String(err) }, 500);
  }
});
