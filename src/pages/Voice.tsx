import { useCallback, useEffect, useState } from "react";
import {
  addSample,
  getVoiceProfile,
  listSamples,
  refreshVoiceProfile,
  removeSample,
} from "../lib/api";
import type { VoiceProfile, VoiceSample } from "../lib/types";

const TARGET_SAMPLES = 15;

export default function Voice() {
  const [profile, setProfile] = useState<VoiceProfile | null>(null);
  const [samples, setSamples] = useState<VoiceSample[]>([]);
  const [draft, setDraft] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const [p, s] = await Promise.all([getVoiceProfile(), listSamples()]);
      setProfile(p);
      setSamples(s);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  async function onAdd() {
    setError(null);
    try {
      await addSample(draft, "pasted");
      setDraft("");
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  }

  async function onRefresh() {
    setBusy(true);
    setError(null);
    try {
      await refreshVoiceProfile();
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }

  const progress = Math.min(100, (samples.length / TARGET_SAMPLES) * 100);

  return (
    <div className="space-y-5">
      <section className="card">
        <h2 className="text-sm font-semibold">How this works</h2>
        <p className="mt-1 text-xs leading-relaxed text-slate-400">
          Nothing is trained and no model changes. Every post you approve gets
          stored below as a sample. When you refresh the profile, Claude reads
          those samples and writes a description of your voice, which is then
          included with every drafting request. You can read it, edit the
          samples, or delete the whole thing at any time.
        </p>

        <div className="mt-4">
          <div className="flex items-baseline justify-between text-xs">
            <span className="text-slate-400">Samples collected</span>
            <span className="text-slate-300">
              {samples.length} / {TARGET_SAMPLES} suggested
            </span>
          </div>
          <div className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-slate-800">
            <div
              className="h-full rounded-full bg-sky-500 transition-all"
              style={{ width: `${progress}%` }}
            />
          </div>
        </div>

        <button
          className="btn-primary mt-4"
          onClick={onRefresh}
          disabled={busy || samples.length === 0}
        >
          {busy ? "Reading your samples…" : "Refresh voice profile"}
        </button>
      </section>

      {profile?.summary && (
        <section className="card">
          <div className="flex items-baseline justify-between">
            <h2 className="text-sm font-semibold">Your voice profile</h2>
            <span className="text-[11px] text-slate-500">
              {new Date(profile.updated_at).toLocaleDateString()}
            </span>
          </div>
          <p className="mt-2 whitespace-pre-wrap text-xs leading-relaxed text-slate-300">
            {profile.summary}
          </p>
        </section>
      )}

      <section className="card">
        <h2 className="text-sm font-semibold">Add a sample</h2>
        <p className="mt-1 text-xs text-slate-400">
          Paste something you wrote that sounds like you — an old post, a note,
          anything.
        </p>
        <textarea
          className="field mt-3 h-24 resize-y"
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          placeholder="Paste your own writing here"
        />
        <button
          className="btn-ghost mt-2"
          onClick={onAdd}
          disabled={!draft.trim()}
        >
          Add sample
        </button>
      </section>

      {error && <p className="text-sm text-rose-400">{error}</p>}

      <section className="space-y-2">
        {samples.map((sample) => (
          <div key={sample.id} className="card">
            <p className="whitespace-pre-wrap text-sm text-slate-300">
              {sample.content}
            </p>
            <div className="mt-2 flex items-center justify-between text-[11px] text-slate-500">
              <span>{sample.source.replace("_", " ")}</span>
              <button
                className="text-rose-400 hover:underline"
                onClick={async () => {
                  await removeSample(sample.id);
                  await load();
                }}
              >
                Remove
              </button>
            </div>
          </div>
        ))}
      </section>
    </div>
  );
}
