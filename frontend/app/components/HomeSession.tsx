"use client";

import Link from "next/link";
import { createContext, useContext, useEffect, useState, type ReactNode } from "react";

type Profile = { name: string; picture?: string | null };
const Session = createContext<Profile | null | undefined>(undefined);

export function HomeSession({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<Profile | null>();
  useEffect(() => {
    let request: AbortController | undefined;
    async function refresh() {
      request?.abort();
      request = new AbortController();
      const { signal } = request;
      try {
        const response = await fetch("/api/auth/me", { credentials: "include", cache: "no-store", signal });
        const profile = response.ok ? (await response.json()).user : null;
        if (!signal.aborted) setUser(profile ?? null);
      } catch {
        if (!signal.aborted) setUser(null);
      }
    }
    function onShow(event: PageTransitionEvent) {
      if (event.persisted) void refresh();
    }
    void refresh();
    window.addEventListener("focus", refresh);
    window.addEventListener("pageshow", onShow);
    return () => {
      request?.abort();
      window.removeEventListener("focus", refresh);
      window.removeEventListener("pageshow", onShow);
    };
  }, []);
  return <Session.Provider value={user}>{children}</Session.Provider>;
}

export function HomeAccount() {
  const user = useContext(Session);
  const [failedPhoto, setFailedPhoto] = useState<string>();
  if (user === undefined) return <div className="ys-account-loading" aria-busy="true" />;
  if (!user) return (
    <div>
      <Link className="ys-outline-button" href="/login">Log in</Link>
      <Link className="ys-solid-button" href="/login">Get started</Link>
    </div>
  );
  return (
    <Link className="ys-home-account" href="/workspace" aria-label={`Open workspace for ${user.name}`}>
      {user.picture && user.picture !== failedPhoto
        ? <img className="ys-user-avatar" src={user.picture} alt="" referrerPolicy="no-referrer" onError={() => setFailedPhoto(user.picture ?? undefined)} />
        : <span className="ys-user-avatar" aria-hidden="true">{user.name.slice(0, 1).toUpperCase()}</span>}
      <span>{user.name}</span>
    </Link>
  );
}

export function StartDesigning() {
  const user = useContext(Session);
  return <Link className="ys-solid-button large" href={user ? "/workspace" : "/login"}>Start designing</Link>;
}
