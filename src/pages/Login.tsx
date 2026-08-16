import { useState } from "react";
import { supabase } from "../lib/supabase";

export default function Login() {
  const [email, setEmail] = useState("");
  const [sent, setSent] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError(null);
    const { error } = await supabase.auth.signInWithOtp({
      email,
      options: { emailRedirectTo: window.location.origin },
    });
    setBusy(false);
    if (error) setError(error.message);
    else setSent(true);
  }

  return (
    <div className="grid min-h-screen place-items-center px-4">
      <div className="card w-full max-w-sm">
        <h1 className="text-lg font-semibold">Content Creator &amp; Scheduler</h1>
        <p className="mt-1 text-sm text-slate-400">
          Sign in and we'll email you a link — no password to remember.
        </p>

        {sent
          ? (
            <p className="mt-5 rounded-lg bg-sky-500/10 p-3 text-sm text-sky-300">
              Check <strong>{email}</strong> for your sign-in link. It opens
              straight back here.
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
              {error && <p className="text-sm text-rose-400">{error}</p>}
              <button className="btn-primary w-full" disabled={busy}>
                {busy ? "Sending…" : "Email me a link"}
              </button>
            </form>
          )}
      </div>
    </div>
  );
}
