import { useCallback, useEffect, useState } from "react";
import {
  addSample,
  cancelPost,
  deletePost,
  listAccounts,
  listPosts,
  schedulePost,
} from "../lib/api";
import type { Account, Post } from "../lib/types";

const STATUS_STYLE: Record<string, string> = {
  draft: "bg-slate-700 text-slate-200",
  scheduled: "bg-sky-500/20 text-sky-300",
  posting: "bg-amber-500/20 text-amber-300",
  posted: "bg-emerald-500/20 text-emerald-300",
  failed: "bg-rose-500/20 text-rose-300",
  cancelled: "bg-slate-800 text-slate-500",
};

export default function Queue() {
  const [posts, setPosts] = useState<Post[]>([]);
  const [accounts, setAccounts] = useState<Account[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

  const load = useCallback(async () => {
    try {
      const [p, a] = await Promise.all([listPosts(), listAccounts()]);
      setPosts(p);
      setAccounts(a);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
    // The scheduler runs server-side, so poll to reflect what it did.
    const timer = setInterval(load, 30_000);
    return () => clearInterval(timer);
  }, [load]);

  async function act(fn: () => Promise<unknown>) {
    setError(null);
    try {
      await fn();
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  }

  function handleFor(id: string) {
    return accounts.find((a) => a.id === id)?.handle ?? "unknown account";
  }

  if (loading) return <p className="text-sm text-slate-500">Loading…</p>;

  return (
    <div className="space-y-3">
      {error && <p className="text-sm text-rose-400">{error}</p>}

      {posts.length === 0 && (
        <p className="text-sm text-slate-500">
          Nothing here yet. Write something on the Compose tab.
        </p>
      )}

      {posts.map((post) => (
        <article key={post.id} className="card">
          <div className="flex items-center gap-2">
            <span
              className={`rounded px-1.5 py-0.5 text-[11px] font-medium ${
                STATUS_STYLE[post.status] ?? ""
              }`}
            >
              {post.status}
            </span>
            {post.origin === "ai" && (
              <span className="text-[11px] text-slate-500">Claude draft</span>
            )}
            <span className="ml-auto text-[11px] text-slate-500">
              {post.scheduled_at
                ? new Date(post.scheduled_at).toLocaleString()
                : new Date(post.created_at).toLocaleDateString()}
            </span>
          </div>

          <p className="mt-2 whitespace-pre-wrap text-sm">{post.body}</p>

          {post.deliveries && post.deliveries.length > 0 && (
            <ul className="mt-3 space-y-1 border-t border-slate-800 pt-2">
              {post.deliveries.map((d) => (
                <li key={d.id} className="text-xs text-slate-400">
                  <span className="text-slate-300">@{handleFor(d.account_id)}</span>
                  {" — "}
                  {d.status === "sent" && d.remote_url
                    ? (
                      <a
                        href={d.remote_url}
                        target="_blank"
                        rel="noreferrer"
                        className="text-sky-400 underline"
                      >
                        posted
                      </a>
                    )
                    : d.status}
                  {d.error && (
                    <span className="text-rose-400"> · {d.error}</span>
                  )}
                </li>
              ))}
            </ul>
          )}

          <div className="mt-3 flex flex-wrap gap-2">
            {post.status === "scheduled" && (
              <button
                className="btn-ghost"
                onClick={() => act(() => cancelPost(post.id))}
              >
                Unschedule
              </button>
            )}
            {post.status === "draft" && accounts.length > 0 && (
              <button
                className="btn-ghost"
                onClick={() =>
                  act(() =>
                    schedulePost(
                      post.id,
                      accounts.filter((a) => a.is_active).map((a) => a.id),
                      new Date(Date.now() + 10 * 60 * 1000),
                    )
                  )}
              >
                Schedule in 10 min
              </button>
            )}
            {post.status === "posted" && (
              <button
                className="btn-ghost"
                onClick={() =>
                  act(() => addSample(post.body, "approved_post"))}
                title="Add this to the samples the generator learns from"
              >
                Add to voice
              </button>
            )}
            <button
              className="btn-ghost ml-auto text-rose-400"
              onClick={() => act(() => deletePost(post.id))}
            >
              Delete
            </button>
          </div>
        </article>
      ))}
    </div>
  );
}
