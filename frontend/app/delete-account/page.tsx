"use client";

import { API_BASE } from "../apiBase";
import Link from "next/link";
import { useEffect, useState, type FormEvent } from "react";
import { clearLegacyAccountDrafts } from "../components/projectDrafts";

export default function DeleteAccountPage() {
  const [user, setUser] = useState<{ id: string; email: string }>();
  const [email, setEmail] = useState("");
  const [confirmed, setConfirmed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [done, setDone] = useState(false);
  const [localWarning, setLocalWarning] = useState(false);

  useEffect(() => {
    const controller = new AbortController();
    async function load() {
      try {
        const response = await fetch(API_BASE + "/api/auth/me", { credentials: "include", cache: "no-store", signal: controller.signal });
        if (response.status === 401) {
          window.location.replace("/login?next=/delete-account");
          return;
        }
        if (!response.ok) throw new Error();
        setUser((await response.json()).user);
      } catch {
        if (!controller.signal.aborted) setError("Could not load your account. Reload the page to retry.");
      }
    }
    void load();
    return () => controller.abort();
  }, []);

  const matches = user && email.trim().toLowerCase() === user.email.toLowerCase();

  async function remove(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!user || busy || !matches || !confirmed) return;
    setBusy(true);
    setError("");
    try {
      const response = await fetch(API_BASE + "/api/auth/account", {
        method: "DELETE", credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: email.trim(), confirmed }),
      });
      if (!response.ok || (await response.json()).status !== "deleted") {
        if (response.status === 401 || response.status === 422) {
          setError("Reload this page and verify the signed-in account.");
          return;
        }
        throw new Error();
      }
      await clearLegacyAccountDrafts(user.id).catch(() => setLocalWarning(true));
      setDone(true);
    } catch {
      setError("We could not confirm deletion. Some files may already be removed. Reload to check your account or email contact@myspace.design before retrying.");
    } finally {
      setBusy(false);
      setConfirmed(false);
    }
  }

  if (done) return <main className="ys-clarification">
    <h1>Account deleted</h1>
    <p>Your MySpace account and projects have been removed. You have been signed out on all devices.</p>
    {localWarning && <p role="alert">Older drafts may remain on this device. Clear MySpace site data to remove them.</p>}
    <a className="ys-outline-button" href="/">Return home</a>
  </main>;
  if (!user) return <main className="ys-clarification" role="status">{error || "Checking your account…"}</main>;

  return (
    <main className="ys-clarification ys-delete-page">
      <Link className="ys-logo" href="/" aria-label="MySpace home">
        <img className="ys-logo-image" src="/myspace-logo.png" alt="" />
        <strong>MySpace</strong>
      </Link>
      <h1>Delete your account</h1>
      <p>You’re signed in as <strong>{user.email}</strong>. This action is permanent.</p>
      <h2>Before you continue</h2>
      <p>Save any designs you want to keep and close your other MySpace tabs. To remove just one room, delete the project in your <Link href="/workspace">workspace</Link> instead.</p>
      <h2>What will be deleted</h2>
      <ul>
        <li>All projects, drafts, uploaded photos, generated images, revisions, chats and shopping lists.</li>
        <li>Your profile, settings and sign-in sessions on every device. Signing in again creates a new account.</li>
      </ul>
      <p>Your Google account stays intact. Downloads, copies on other devices and separately hosted 3D worlds may remain. Our <Link href="/privacy-policy#account" target="_blank" rel="noopener">Privacy Policy</Link> explains retention and how to request further removal.</p>
      <form onSubmit={remove}>
        <label htmlFor="delete-email">Enter your sign-in email to confirm</label>
        <input id="delete-email" type="email" required autoComplete="off" disabled={busy} value={email} onChange={(e) => setEmail(e.target.value)} />
        {email && !matches && <small>Enter the email shown above.</small>}
        <label className="ys-delete-check">
          <input type="checkbox" required disabled={busy} checked={confirmed} onChange={(e) => setConfirmed(e.target.checked)} />
          I understand that deleting my account and all my projects cannot be undone.
        </label>
        {error && <p role="alert">{error}</p>}
        <div>
          {!busy && <Link href="/">Keep my account</Link>}
          <button type="submit" disabled={busy || !matches || !confirmed}>{busy ? "Deleting account…" : "Permanently delete account"}</button>
        </div>
      </form>
    </main>
  );
}
