import { useEffect, useState } from "react";
import {
  createDraft,
  deleteMedia,
  generateDrafts,
  listAccounts,
  mediaUrl,
  schedulePost,
  uploadMedia,
} from "../lib/api";
import { CHAR_LIMITS, charCount } from "../lib/types";
import type { Account, Draft, MediaAsset, Platform } from "../lib/types";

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
  const [attachments, setAttachments] = useState<MediaAsset[]>([]);
  const [instagramTrial, setInstagramTrial] = useState(false);
  const [previews, setPreviews] = useState<Record<string, string>>({});
  const [uploading, setUploading] = useState(false);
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

  async function onFiles(event: React.ChangeEvent<HTMLInputElement>) {
    const files = Array.from(event.target.files ?? []);
    event.target.value = "";
    if (!files.length) return;

    setUploading(true);
    setError(null);
    try {
      for (const file of files) {
        const asset = await uploadMedia(file);
        setAttachments((prev) => [...prev, asset]);
        // The bucket is private, so previews need a signed URL.
        const url = await mediaUrl(asset.storage_path);
        setPreviews((prev) => ({ ...prev, [asset.id]: url }));
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setUploading(false);
    }
  }

  async function onRemoveAttachment(asset: MediaAsset) {
    setAttachments((prev) => prev.filter((a) => a.id !== asset.id));
    try {
      await deleteMedia(asset);
    } catch {
      /* the file is already off the post; a stray object is not worth an alert */
    }
  }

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

  // Trial Reels are a single video going to Instagram, nothing else.
  const trialOk =
    attachments.length === 1 &&
    attachments[0].kind === "video" &&
    accounts.some((a) => targets.includes(a.id) && a.platform === "instagram");

  async function onSaveDraft() {
    setBusy("save");
    setError(null);
    try {
      await createDraft(body, drafts.length ? "ai" : "human", attachments.map((a) => a.id), trialOk && instagramTrial);
      setNotice("Saved to your queue as a draft.");
      setBody("");
      setDrafts([]);
      setAttachments([]);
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
      const post = await createDraft(body, drafts.length ? "ai" : "human", attachments.map((a) => a.id), trialOk && instagramTrial);
      await schedulePost(post.id, targets, new Date(when));
      setNotice(`Scheduled for ${new Date(when).toLocaleString()}.`);
      setBody("");
      setDrafts([]);
      setAttachments([]);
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
            <option value="instagram">Instagram · 2200</option>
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
          <span className="label">Photos &amp; video</span>
          <div className="flex flex-wrap gap-2">
            {attachments.map((asset) => (
              <div
                key={asset.id}
                className="relative h-20 w-20 overflow-hidden rounded-lg border border-slate-700"
              >
                {asset.kind === "video"
                  ? (
                    <video
                      src={previews[asset.id]}
                      className="h-full w-full object-cover"
                      muted
                    />
                  )
                  : (
                    <img
                      src={previews[asset.id]}
                      alt={asset.filename}
                      className="h-full w-full object-cover"
                    />
                  )}
                <button
                  type="button"
                  aria-label={`Remove ${asset.filename}`}
                  className="absolute right-0.5 top-0.5 rounded bg-slate-950/80 px-1.5 text-xs text-rose-300"
                  onClick={() => onRemoveAttachment(asset)}
                >
                  ×
                </button>
              </div>
            ))}

            <label className="grid h-20 w-20 cursor-pointer place-items-center rounded-lg border border-dashed border-slate-700 text-xs text-slate-500 hover:border-sky-500 hover:text-sky-400">
              {uploading ? "…" : "+ Add"}
              <input
                type="file"
                accept="image/*,video/*"
                multiple
                className="hidden"
                onChange={onFiles}
                disabled={uploading}
              />
            </label>
          </div>
          <p className="mt-1.5 text-[11px] text-slate-500">
            Bluesky: up to 4 images (1&nbsp;MB each) or one video. A video goes
            on its own, never mixed with photos.
          </p>
        </div>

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

        {trialOk && (
          <label className="mt-4 flex items-center gap-2 text-sm text-slate-300">
            <input
              type="checkbox"
              checked={instagramTrial}
              onChange={(e) => setInstagramTrial(e.target.checked)}
            />
            Instagram: publish as a Trial Reel (non-followers first)
          </label>
        )}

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
