"use client";

import { API_BASE } from "../apiBase";
import Link from "next/link";
import { createContext, useContext, useEffect, useState, type ReactNode } from "react";

import { AccountMenu, type StoredHomeowner as Profile } from "./AccountMenu";

const UpdateSession = createContext<(user: Profile) => void>(() => {});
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
        const response = await fetch(API_BASE + "/api/auth/me", { credentials: "include", cache: "no-store", signal });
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
  return <Session.Provider value={user}><UpdateSession.Provider value={setUser}>{children}</UpdateSession.Provider></Session.Provider>;
}

export function HomeAccount() {
  const user = useContext(Session);
  const setUser = useContext(UpdateSession);
  if (user === undefined) return <div className="ys-account-loading" aria-busy="true" />;
  if (!user) return (
    <div>
      <Link className="ys-outline-button" href="/login">Log in</Link>
      <Link className="ys-solid-button" href="/login">Get started</Link>
    </div>
  );
  return <AccountMenu key={user.id} homeowner={user} onSave={setUser} />;
}

export function StartDesigning() {
  const user = useContext(Session);
  return <Link className="ys-solid-button large" href={user ? "/workspace" : "/login"}>Start designing</Link>;
}
