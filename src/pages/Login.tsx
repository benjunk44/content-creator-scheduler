import { useState } from "react";
import { supabase } from "../lib/supabase";

type Mode = "password" | "link";

/**
 * Password is the default. Supabase's built-in mailer allows only a couple of
 * messages an hour on the free plan, which makes magic links a poor primary
 * route for a single-user app -- you can lock yourself out of your own tool
 * just by retrying. The link option stays as a fallback.
 */
export default function Login() {
  const [mode, setMode] = useState<Mode>("password");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [sent, setSent] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  function readable(message: string): string {
    const m = message.toLowerCase();
    if (m.includes("invalid login credentials")) {
      return "That email and password didn't match. If you haven't set a password yet, create one in Supabase under Authentication → Users → Add user (tick Auto Confirm User).";
    }
    if (m.includes("rate limit") || m.includes("too many")) {
      return "Supabase only allows a couple of sign-in emails per hour. Switch to a password below — that has no limit.";
    }
    if (m.includes("email not confirmed")) {
      return "That account exists but isn't confirmed. In Supabase → Authentication → Users, open the user and confirm it.";
    }
    return message;
  }

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError(null);

    if (mode === "password") {
      const { error } = await supabase.auth.signInWithPassword({ email, password });
      if (error) setError(readable(error.message));
    } else {
      const { error } = await supabase.auth.signInWithOtp({
        email,
        options: { emailRedirectTo: window.location.origin },
      });
      if (error) setError(readable(error.message));
      else setSent(true);
    }

    setBusy(false);
  }

  return (
    <div className="grid min-h-screen place-items-center px-4">
      <div className="card w-full max-w-sm">
        <h1 className="text-lg font-semibold">Content Creator &amp; Scheduler</h1>
        <p className="mt-1 text-sm text-slate-400">
          {mode === "password"
            ? "Sign in with your email and password."
            : "We'll email you a link — no password to remember."}
        </p>

        {sent
          ? (
            <p className="mt-5 rounded-lg bg-sky-500/10 p-3 text-sm text-sky-300">
              Check <strong>{email}</strong> for your sign-in link.
            </p>
          )
          : (
            <form onSubmit={submit} className="mt-5 space-y-3">
              <div>
                <label className="label" htmlFor="email">Email</label>
                <input
                  id="email"
                  type="email"
                  required
                  autoComplete="email"
                  className="field"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="you@example.com"
                />
              </div>

              {mode === "password" && (
                <div>
                  <label className="label" htmlFor="password">Password</label>
                  <input
                    id="password"
                    type="password"
                    required
                    autoComplete="current-password"
                    className="field"
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                  />
                </div>
              )}

              {error && <p className="text-sm text-rose-400">{error}</p>}

              <button className="btn-primary w-full" disabled={busy}>
                {busy
                  ? (mode === "password" ? "Signing in…" : "Sending…")
                  : (mode === "password" ? "Sign in" : "Email me a link")}
              </button>

              <button
                type="button"
                className="w-full text-xs text-slate-500 hover:text-slate-300"
                onClick={() => {
                  setMode(mode === "password" ? "link" : "password");
                  setError(null);
                }}
              >
                {mode === "password"
                  ? "Email me a link instead"
                  : "Use a password instead"}
              </button>
            </form>
          )}
      </div>
    </div>
  );
}
