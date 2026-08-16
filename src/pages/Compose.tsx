import { useEffect, useState } from "react";
import {
  createDraft,
  generateDrafts,
  listAccounts,
  schedulePost,
} from "../lib/api";
import { CHAR_LIMITS, charCount } from "../lib/types";
import type { Account, Draft, Platform } from "../lib/types";

function defaultWhen(): string {
  const d = new Date(Date.now() + 60 * 60 * 1000);
  d.setSeconds(0, 0);
  // datetime-local wants the value in the browser's own timezone.
  const offset = d.getTimezoneOffset() * 60_000;
  return new Date(d.getTime() - offset).toISOString().slice(0, 16);
}

export default function Compose() {
  const [accounts, setAccounts] = useState<Account[]>([]);
  const [platform, setPlatform] = useState<Platform>("bluesky");
  const [brief, setBrief] = useState("");
  const [drafts, setDrafts] = useState<Draft[]>([]);
  const [body, setBody] = useState("");
  const [targets, setTargets] = useState<string[]>([]);
  const [when, setWhen] = useState(defaultWhen);
  const [busy, setBusy] = useState<"generate" | "save" | "schedule" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [sampleCount, setSampleCount] = useState<number | null>(null);

  useEffect(() => {
    listAccounts()
      .then((rows) => {
        setAccounts(rows);
        setTargets(rows.filter((a) => a.is_active).map((a) => a.id));
      })
      .catch((e) => setError(e.message));
  }, []);

  const limit = CHAR_LIMITS[platform];
  const count = charCount(body);
  const overLimit = count > limit;

  async function onGenerate() {
    setBusy("generate");
    setError(null);
    setNotice(null);
    try {
      const result = await generateDrafts({ brief, platform, count: 3 });
      setDrafts(result.drafts);
      setSampleCount(result.sampleCount);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(null);
    }
  }

  async function onSaveDraft() {
    setBusy("save");
    setError(null);
    try {
      await createDraft(body, drafts.length ? "ai" : "human");
      setNotice("Saved to your queue as a draft.");
      setBody("");
      setDrafts([]);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(null);
    }
  }

  async function onSchedule() {
    setBusy("schedule");
    setError(null);
    try {
      const post = await createDraft(body, drafts.length ? "ai" : "human");
      await schedulePost(post.id, targets, new Date(when));
      setNotice(`Scheduled for ${new Date(when).toLocaleString()}.`);
      setBody("");
      setDrafts([]);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(null);
    }
  }

  return (
    <div className="space-y-5">
      <section className="card">
        <h2 className="text-sm font-semibold">Draft with Claude</h2>
        <p className="mt-1 text-xs text-slate-400">
          Describe what you want to say. The drafts come back in your voice,
          based on the samples you've approved — you always pick and edit before
          anything is queued.
        </p>

        <textarea
          className="field mt-3 h-24 resize-y"
          placeholder="e.g. a short post about why I stopped using a to-do app"
          value={brief}
          onChange={(e) => setBrief(e.target.value)}
        />

        <div className="mt-3 flex items-center gap-2">
          <select
            className="field w-auto"
            value={platform}
            onChange={(e) => setPlatform(e.target.value as Platform)}
          >
            <option value="bluesky">Bluesky · 300</option>
            <option value="mastodon">Mastodon · 500</option>
          </select>
          <button
            className="btn-primary"
            disabled={!brief.trim() || busy !== null}
            onClick={onGenerate}
          >
            {busy === "generate" ? "Writing…" : "Write drafts"}
          </button>
        </div>

        {sampleCount !== null && sampleCount < 15 && (
          <p className="mt-3 text-xs text-amber-400">
            Voice profile is still thin ({sampleCount}{" "}
            {sampleCount === 1 ? "sample" : "samples"}). Expect these to read
            generic until you've approved 15 or so.
          </p>
        )}

        {drafts.length > 0 && (
          <ul className="mt-4 space-y-2">
            {drafts.map((draft, i) => (
              <li key={i}>
                <button
                  className="w-full rounded-lg border border-slate-700 p-3 text-left transition hover:border-sky-500"
                  onClick={() => setBody(draft.text)}
                >
                  <p className="text-sm">{draft.text}</p>
                  <p className="mt-2 text-xs text-slate-500">
                    {draft.note} · {charCount(draft.text)} chars
                  </p>
                </button>
              </li>
            ))}
          </ul>
        )}
      </section>

      <section className="card">
        <div className="flex items-baseline justify-between">
          <h2 className="text-sm font-semibold">The post</h2>
          <span
            className={`text-xs ${overLimit ? "text-rose-400" : "text-slate-500"}`}
          >
            {count} / {limit}
          </span>
        </div>

        <textarea
          className="field mt-3 h-32 resize-y"
          placeholder="Write it yourself, or pick a draft above and edit it here."
          value={body}
          onChange={(e) => setBody(e.target.value)}
        />

        <div className="mt-4">
          <span className="label">Post to</span>
          {accounts.length === 0
            ? (
              <p className="text-xs text-slate-500">
                No accounts connected yet — add one under Accounts.
              </p>
            )
            : (
              <div className="space-y-1.5">
                {accounts.map((account) => (
                  <label
                    key={account.id}
                    className="flex items-center gap-2 text-sm"
                  >
                    <input
                      type="checkbox"
                      className="accent-sky-500"
                      checked={targets.includes(account.id)}
                      onChange={(e) =>
                        setTargets((prev) =>
                          e.target.checked
                            ? [...prev, account.id]
                            : prev.filter((id) => id !== account.id)
                        )}
                    />
                    <span className="text-slate-300">@{account.handle}</span>
                    <span className="text-xs text-slate-600">
                      {account.platform}
                    </span>
                  </label>
                ))}
              </div>
            )}
        </div>

        <div className="mt-4">
          <label className="label" htmlFor="when">When</label>
          <input
            id="when"
            type="datetime-local"
            className="field"
            value={when}
            onChange={(e) => setWhen(e.target.value)}
          />
        </div>

        {error && <p className="mt-3 text-sm text-rose-400">{error}</p>}
        {notice && <p className="mt-3 text-sm text-emerald-400">{notice}</p>}

        <div className="mt-4 flex gap-2">
          <button
            className="btn-ghost flex-1"
            disabled={!body.trim() || busy !== null}
            onClick={onSaveDraft}
          >
            Save draft
          </button>
          <button
            className="btn-primary flex-1"
            disabled={!body.trim() || overLimit || !targets.length || busy !== null}
            onClick={onSchedule}
          >
            {busy === "schedule" ? "Scheduling…" : "Approve & schedule"}
          </button>
        </div>
      </section>
    </div>
  );
}
