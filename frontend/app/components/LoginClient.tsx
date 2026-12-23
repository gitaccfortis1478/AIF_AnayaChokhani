"use client";

import { API_BASE } from "../apiBase";
import Link from "next/link";
import Script from "next/script";
import { useRouter, useSearchParams } from "next/navigation";
import { useEffect, useRef, useState } from "react";

type GoogleIdentity = {
  initialize: (options: { client_id: string; nonce: string; callback: (result: { credential: string }) => void }) => void;
  renderButton: (element: HTMLElement, options: { theme: string; size: string; text: string }) => void;
};

declare global {
  interface Window { google?: { accounts: { id: GoogleIdentity } } }
}

function safeNext(value: string | null) {
  try {
    const url = new URL(value || "/", "https://app.local");
    return url.origin === "https://app.local" && !url.pathname.startsWith("//") && url.pathname !== "/login"
      ? `${url.pathname}${url.search}${url.hash}` : "/";
  } catch { return "/"; }
}

function authError(payload: unknown): string {
  const detail = (payload as { detail?: { message?: string } } | null)?.detail;
  return detail?.message ?? "We could not sign you in. Please try again.";
}

async function authResponse(response: Response) {
  if (!response.headers.get("content-type")?.includes("application/json")) {
    throw new Error("The sign-in service is unavailable. Please try again later.");
  }
  const payload = await response.json();
  if (!response.ok) throw new Error(authError(payload));
  return payload;
}

export function LoginClient() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const next = safeNext(searchParams.get("next"));
  const button = useRef<HTMLDivElement>(null);
  const [scriptReady, setScriptReady] = useState(false);
  const [loading, setLoading] = useState(false);
  const [terms, setTerms] = useState(false);
  const [privacy, setPrivacy] = useState(false);
  const agreed = terms && privacy;
  const [checkingSession, setCheckingSession] = useState(true);
  const [error, setError] = useState("");

  useEffect(() => {
    let active = true;
    fetch(API_BASE + "/api/auth/me", { credentials: "include" })
      .then((response) => { if (active && response.ok) router.replace(next); })
      .catch(() => { if (active) setError("Unable to reach the sign-in service. Please try again."); })
      .finally(() => { if (active) setCheckingSession(false); });
    return () => { active = false; };
  }, [next, router]);

  useEffect(() => {
    if (!scriptReady || checkingSession || !agreed) return;
    let active = true;
    const container = button.current;
    async function setup() {
      try {
        // POST supplies the browser Origin even when Next forwards to another host.
        const response = await fetch(API_BASE + "/api/auth/google/config", { method: "POST", credentials: "include", cache: "no-store" });
        const config = await authResponse(response);
        if (!active || !container || !window.google) return;
        window.google.accounts.id.initialize({
          client_id: config.client_id,
          nonce: config.nonce,
          callback: async ({ credential }) => {
            if (!active) return;
            setLoading(true);
            setError("");
            try {
              const result = await fetch(API_BASE + "/api/auth/google", {
                method: "POST", credentials: "include",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ credential, terms_accepted: terms, privacy_accepted: privacy }),
              });
              await authResponse(result);
              router.replace(next);
            } catch (caught) {
              if (active) setError(caught instanceof Error ? caught.message : "Sign-in failed. Please try again.");
            } finally { if (active) setLoading(false); }
          },
        });
        container.replaceChildren();
        window.google.accounts.id.renderButton(container, { theme: "outline", size: "large", text: "continue_with" });
      } catch (caught) {
        if (active) setError(caught instanceof Error ? caught.message : "Unable to load Google sign-in.");
      }
    }
    void setup();
    return () => { active = false; container?.replaceChildren(); };
  }, [scriptReady, checkingSession, agreed, terms, privacy, next, router]);

  return (
    <>
      <Script src="https://accounts.google.com/gsi/client" strategy="afterInteractive"
        onReady={() => setScriptReady(true)} onError={() => setError("Google sign-in could not load. Check your connection and reload.")} />
    <main className="auth-page">
      <Link className="auth-brand" href="/" aria-label="MySpace home">
        <img src="/myspace-logo.png" alt="" />
        <strong>MySpace</strong>
      </Link>

      <section className="auth-shell">
        <div className="auth-copy">
          <span className="eyebrow">Your private design studio</span>
          <h1>Every room, revision, and recommendation stays with your account.</h1>
          <p>Sign in once to return to previous projects, continue each project chat, and keep furniture decisions separate for every room.</p>
          <div className="auth-proof-list" aria-label="Account benefits">
            <div><span>01</span><p><strong>One project per room</strong>Your photos, brief, generated images, and product plan stay together.</p></div>
            <div><span>02</span><p><strong>Saved design history</strong>Reopen a project and revise it without starting again.</p></div>
            <div><span>03</span><p><strong>Private account session</strong>Your identity is held by the server, not editable browser storage.</p></div>
          </div>
        </div>

        <div className="auth-card">
          <div className="auth-card-heading">
            <h2>Your home starts here</h2>
            <p>To sign up or sign in with Google, review and accept both documents.</p>
          </div>
          <div className="ys-agreements">
            <label><input type="checkbox" required disabled={loading} checked={terms} onChange={(e) => setTerms(e.target.checked)} />
              <span>I agree to the <Link href="/terms-and-conditions" target="_blank" rel="noopener">Terms and Conditions</Link>.</span>
            </label>
            <label><input type="checkbox" required disabled={loading} checked={privacy} onChange={(e) => setPrivacy(e.target.checked)} />
              <span>I have read and agree to the <Link href="/privacy-policy" target="_blank" rel="noopener">Privacy Policy</Link>.</span>
            </label>
          </div>
          {!agreed && <button className="ys-google-wait" type="button" disabled>Continue with Google</button>}
          <div ref={button} aria-label="Continue with Google" hidden={loading || !agreed} />
          {agreed && (checkingSession || !scriptReady || loading) ? <p role="status">{loading ? "Signing you in..." : "Loading sign-in..."}</p> : null}
          {error ? <p className="auth-error" role="alert">{error}</p> : null}
          <p className="auth-privacy">Google verifies your identity. MySpace never receives your Google password. Your session stays in an HttpOnly cookie.</p>
        </div>
      </section>
    </main>
    </>
  );
}
