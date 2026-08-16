import { useEffect, useState } from "react";
import { NavLink, Navigate, Route, Routes } from "react-router-dom";
import type { Session } from "@supabase/supabase-js";
import { supabase } from "./lib/supabase";
import Login from "./pages/Login";
import Compose from "./pages/Compose";
import Queue from "./pages/Queue";
import Voice from "./pages/Voice";
import Accounts from "./pages/Accounts";

const TABS = [
  { to: "/compose", label: "Compose" },
  { to: "/queue", label: "Queue" },
  { to: "/voice", label: "Voice" },
  { to: "/accounts", label: "Accounts" },
];

export default function App() {
  const [session, setSession] = useState<Session | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    supabase.auth.getSession().then(({ data }) => {
      setSession(data.session);
      setLoading(false);
    });
    const { data: sub } = supabase.auth.onAuthStateChange((_event, next) => {
      setSession(next);
    });
    return () => sub.subscription.unsubscribe();
  }, []);

  if (loading) {
    return (
      <div className="grid min-h-screen place-items-center text-slate-500">
        Loading…
      </div>
    );
  }

  if (!session) return <Login />;

  return (
    <div className="mx-auto flex min-h-screen max-w-2xl flex-col px-4">
      <header className="flex items-center justify-between py-4">
        <h1 className="text-base font-semibold tracking-tight">
          Content Creator <span className="text-slate-600">&amp;</span> Scheduler
        </h1>
        <button
          className="text-xs text-slate-500 hover:text-slate-300"
          onClick={() => supabase.auth.signOut()}
        >
          Sign out
        </button>
      </header>

      <nav className="mb-5 flex gap-1 rounded-lg border border-slate-800 bg-slate-900/60 p-1">
        {TABS.map((tab) => (
          <NavLink
            key={tab.to}
            to={tab.to}
            className={({ isActive }) =>
              `flex-1 rounded-md px-2 py-1.5 text-center text-sm transition ${
                isActive
                  ? "bg-sky-500 font-medium text-slate-950"
                  : "text-slate-400 hover:text-slate-200"
              }`
            }
          >
            {tab.label}
          </NavLink>
        ))}
      </nav>

      <main className="flex-1 pb-10">
        <Routes>
          <Route path="/compose" element={<Compose />} />
          <Route path="/queue" element={<Queue />} />
          <Route path="/voice" element={<Voice />} />
          <Route path="/accounts" element={<Accounts />} />
          <Route path="*" element={<Navigate to="/compose" replace />} />
        </Routes>
      </main>
    </div>
  );
}
