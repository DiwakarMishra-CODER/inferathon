import type { Metadata } from "next";
import { LoginForm } from "@/components/auth/LoginForm";
import { demoLoginAction } from "@/lib/auth";

export const metadata: Metadata = {
  title: "Sign In • tmrw",
};

export default async function LoginPage({ searchParams }: { searchParams: Promise<{ error?: string }> }) {
  const { error } = await searchParams;
  return (
    <div className="space-y-6">
      <div className="text-center">
        <h1 className="text-2xl font-serif font-black text-slate-900 tracking-tight">
          Welcome back
        </h1>
        <p className="text-sm text-slate-500 mt-1">
          Sign in to access your business cash forecast and approvals.
        </p>
      </div>
      {error ? (
        <p role="alert" className="rounded-xl bg-red-50 border border-red-200 px-4 py-3 text-sm text-red-700">
          {error}
        </p>
      ) : null}
      <LoginForm />
      <form action={demoLoginAction}>
        <button
          type="submit"
          className="w-full py-2.5 px-4 rounded-xl bg-emerald-600 text-sm font-semibold text-white hover:bg-emerald-700 transition-colors shadow-xs"
        >
          Try Live Demo →
        </button>
      </form>
    </div>
  );
}

