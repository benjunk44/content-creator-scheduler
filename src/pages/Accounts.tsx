import { useCallback, useEffect, useState } from "react";
import { connectAccount, listAccounts, removeAccount } from "../lib/api";
import type { Account, Platform } from "../lib/types";

export default function Accounts() {
  const [accounts, setAccounts] = useState<Account[]>([]);
  const [platform, setPlatform] = useState<Platform>("bluesky");
  const [handle, setHandle] = useState("");
  const [instance, setInstance] = useState("https://bsky.social");
  const [secret, setSecret] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      setAccounts(await listAccounts());
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  function switchPlatform(next: Platform) {
    setPlatform(next);
    setInstance(
      next === "bluesky"
        ? "https://bsky.social"
        : next === "instagram"
        ? "https://graph.instagram.com"
        : "",
    );
    setSecret("");
    setHandle("");
  }

  async function onConnect(event: React.FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const { account } = await connectAccount({
        platform,
        handle,
        instance,
        secret,
      });
      setNotice(`Connected @${account.handle}.`);
      setSecret("");
      setHandle("");
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-5">
      <section className="card">
        <h2 className="text-sm font-semibold">Connected accounts</h2>
        {accounts.length === 0
          ? <p className="mt-2 text-xs text-slate-500">None yet.</p>
          : (
            <ul className="mt-3 space-y-2">
              {accounts.map((account) => (
                <li
                  key={account.id}
                  className="flex items-center gap-2 rounded-lg border border-slate-800 p-3"
                >
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm">@{account.handle}</p>
                    <p className="truncate text-[11px] text-slate-500">
                      {account.platform} · {account.instance}
                    </p>
                    {account.last_error && (
                      <p className="mt-1 text-[11px] text-rose-400">
                        {account.last_error}
                      </p>
                    )}
                  </div>
                  <button
                    className="text-xs text-rose-400 hover:underline"
                    onClick={async () => {
                      await removeAccount(account.id);
                      await load();
                    }}
                  >
                    Disconnect
                  </button>
                </li>
              ))}
            </ul>
          )}
      </section>

      <section className="card">
        <h2 className="text-sm font-semibold">Connect an account</h2>

        <div className="mt-3 rounded-lg bg-slate-800/50 p-3 text-xs leading-relaxed text-slate-400">
          {platform === "bluesky"
            ? (
              <>
                Use an <strong className="text-slate-200">app password</strong>,
                not your real password. In the Bluesky app: Settings → Privacy
                and Security → App Passwords → Add. You can revoke it there any
                time and this app loses access immediately.
              </>
            )
            : platform === "instagram"
            ? (
              <>
                Needs a <strong className="text-slate-200">Business or Creator</strong>{" "}
                Instagram account and a long-lived access token with the
                content-publish permission, created from a Meta developer app
                in development mode. Instagram can only post photos, carousels
                and reels, never text on its own.
              </>
            )
            : (
              <>
                On your Mastodon instance: Preferences → Development → New
                application. Tick the{" "}
                <strong className="text-slate-200">write:statuses</strong>{" "}
                scope, save, then copy "Your access token". Revoke it from that
                same page whenever you like.
              </>
            )}
        </div>

        <form onSubmit={onConnect} className="mt-4 space-y-3">
          <div>
            <label className="label" htmlFor="platform">Platform</label>
            <select
              id="platform"
              className="field"
              value={platform}
              onChange={(e) => switchPlatform(e.target.value as Platform)}
            >
              <option value="bluesky">Bluesky</option>
              <option value="mastodon">Mastodon</option>
              <option value="instagram">Instagram</option>
            </select>
          </div>

          {platform === "bluesky" && (
            <div>
              <label className="label" htmlFor="handle">Handle</label>
              <input
                id="handle"
                className="field"
                value={handle}
                onChange={(e) => setHandle(e.target.value)}
                placeholder="you.bsky.social"
                required
              />
              <p className="mt-1 text-[11px] text-slate-500">
                The full address, including <code>.bsky.social</code>
              </p>
            </div>
          )}

          {platform !== "instagram" && (
          <div>
            <label className="label" htmlFor="instance">
              {platform === "bluesky" ? "Service URL" : "Instance URL"}
            </label>
            <input
              id="instance"
              className="field"
              value={instance}
              onChange={(e) => setInstance(e.target.value)}
              placeholder={platform === "bluesky"
                ? "https://bsky.social"
                : "https://mastodon.social"}
              required
            />
          </div>
          )}

          <div>
            <label className="label" htmlFor="secret">
              {platform === "bluesky" ? "App password" : "Access token"}
            </label>
            <input
              id="secret"
              type="password"
              className="field"
              value={secret}
              onChange={(e) => setSecret(e.target.value)}
              autoComplete="off"
              required
            />
          </div>

          {error && <p className="text-sm text-rose-400">{error}</p>}
          {notice && <p className="text-sm text-emerald-400">{notice}</p>}

          <button className="btn-primary w-full" disabled={busy}>
            {busy ? "Verifying…" : "Verify & connect"}
          </button>
        </form>
      </section>
    </div>
  );
}
