import { useState } from "react";
import type { FormEvent } from "react";

interface LoginPageProps {
  isOnline: boolean;
  onSuccess: (user: {
    id: number;
    username: string;
    full_name: string;
  }) => void;
}

export function LoginPage({ isOnline, onSuccess }: LoginPageProps) {
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    if (!isOnline) {
      setError("Cannot sign in while offline.");
      return;
    }
    setSubmitting(true);
    try {
      const res = await fetch("/api/v1/auth/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({ username, password }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error || "Sign-in failed");
        return;
      }
      onSuccess(data.user);
    } catch {
      setError("Network error while signing in.");
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="min-h-screen bg-slate-50 flex flex-col justify-center px-4 py-8">
      <div className="w-full max-w-sm mx-auto bg-white rounded-2xl shadow-sm border border-slate-200 p-6">
        <p className="text-xs font-semibold uppercase tracking-wider text-amber-700">
          Personal Sales &amp; Collection
        </p>
        <h1 className="text-xl font-bold text-slate-900 mt-1">
          Kenean&apos;s Daily Ledger
        </h1>
        <p className="text-sm text-slate-500 mt-1">
          Sign in to manage daily sales, stock, and ETB settlements.
        </p>

        {error && (
          <div className="mt-4 rounded-lg bg-red-50 border border-red-200 px-3 py-2 text-sm text-red-700">
            {error}
          </div>
        )}

        <form onSubmit={handleSubmit} className="mt-5 space-y-4">
          <div>
            <label
              htmlFor="username"
              className="block text-sm font-medium text-slate-700 mb-1"
            >
              Username
            </label>
            <input
              id="username"
              type="text"
              autoComplete="username"
              value={username}
              onChange={(e) => setUsername(e.target.value)}
              className="w-full rounded-xl border border-slate-300 px-3.5 py-2.5 text-base text-slate-900 focus:outline-none focus:ring-2 focus:ring-amber-600"
              required
            />
          </div>

          <div>
            <label
              htmlFor="password"
              className="block text-sm font-medium text-slate-700 mb-1"
            >
              Password
            </label>
            <input
              id="password"
              type="password"
              autoComplete="current-password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              className="w-full rounded-xl border border-slate-300 px-3.5 py-2.5 text-base text-slate-900 focus:outline-none focus:ring-2 focus:ring-amber-600"
              required
            />
          </div>

          <button
            type="submit"
            disabled={submitting || !isOnline}
            className="w-full rounded-xl bg-amber-700 hover:bg-amber-800 disabled:bg-slate-300 text-white font-semibold py-3 text-base transition-colors"
          >
            {submitting ? "Signing in…" : "Sign In"}
          </button>
        </form>
      </div>
    </div>
  );
}
