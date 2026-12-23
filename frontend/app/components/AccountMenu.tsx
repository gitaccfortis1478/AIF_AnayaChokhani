"use client";

import { API_BASE } from "../apiBase";
import Link from "next/link";
import { useEffect, useId, useRef, useState, type FormEvent } from "react";

export const units = ["ft", "m", "cm"] as const;
type Unit = (typeof units)[number];

export type StoredHomeowner = {
  id: string;
  name: string;
  email: string;
  picture?: string | null;
  location?: string;
  home_type?: string;
  preferred_units?: Unit;
};

type ProfileDraft = {
  name: string;
  location: string;
  homeType: string;
  preferredUnits: Unit;
};

export function AccountMenu({ homeowner, onSave }: {
  homeowner: StoredHomeowner;
  onSave: (user: StoredHomeowner) => void;
}) {
  const [open, setOpen] = useState(false);
  const [failedPhoto, setFailedPhoto] = useState<string>();
  const [logoutError, setLogoutError] = useState(false);
  const container = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const dialog = useRef<HTMLDialogElement>(null);
  const panelId = useId();
  const [profileSaving, setProfileSaving] = useState(false);
  const [profileError, setProfileError] = useState("");
  const [profileDraft, setProfileDraft] = useState<ProfileDraft>({ name: "", location: "", homeType: "apartment", preferredUnits: "ft" });

  useEffect(() => {
    if (!open) return;
    function dismiss(event: Event) {
      if (!container.current?.contains(event.target as Node)) setOpen(false);
    }
    function escape(event: KeyboardEvent) {
      if (event.key === "Escape") {
        setOpen(false);
        trigger.current?.focus();
      }
    }
    document.addEventListener("pointerdown", dismiss);
    document.addEventListener("focusin", dismiss);
    document.addEventListener("keydown", escape);
    return () => {
      document.removeEventListener("pointerdown", dismiss);
      document.removeEventListener("focusin", dismiss);
      document.removeEventListener("keydown", escape);
    };
  }, [open]);

  async function signOut() {
    try {
      const response = await fetch(API_BASE + "/api/auth/logout", { method: "POST", credentials: "include" });
      if (!response.ok) throw new Error();
      window.location.replace("/");
    } catch {
      setLogoutError(true);
    }
  }

  function closeProfile() {
    dialog.current?.close();
  }

  function openProfile() {
    setOpen(false);
    setProfileDraft({
      name: homeowner.name,
      location: homeowner.location ?? "",
      homeType: homeowner.home_type ?? "apartment",
      preferredUnits: homeowner.preferred_units && units.includes(homeowner.preferred_units) ? homeowner.preferred_units : "ft",
    });
    setProfileError("");
    dialog.current?.showModal();
  }

  async function saveProfile(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setProfileSaving(true);
    setProfileError("");
    try {
      const response = await fetch(API_BASE + "/api/auth/profile", {
        credentials: "include",
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: profileDraft.name.trim(),
          location: profileDraft.location.trim(),
          home_type: profileDraft.homeType,
          preferred_units: profileDraft.preferredUnits,
        }),
      });
      const payload = await response.json();
      if (!response.ok || !payload.user) throw new Error(payload.detail?.message || "Could not update your profile.");
      onSave({ ...payload.user, picture: homeowner.picture });
      closeProfile();
    } catch (caught) {
      setProfileError(caught instanceof Error ? caught.message : "Could not update your profile.");
    } finally {
      setProfileSaving(false);
    }
  }

  const photo = homeowner.picture;
  const avatar = photo && photo !== failedPhoto
    ? <img className="ys-user-avatar" src={photo} alt="" referrerPolicy="no-referrer" onError={() => setFailedPhoto(photo)} />
    : <span className="ys-user-avatar" aria-hidden="true">{homeowner.name.slice(0, 1).toUpperCase()}</span>;

  return (
    <>
      <div className="ys-account" ref={container}>
        <button type="button" className="ys-account-trigger" ref={trigger} aria-label="Account options"
          aria-expanded={open} aria-controls={open ? panelId : undefined}
          onClick={() => { setLogoutError(false); setOpen(!open); }}>
          {avatar}
        </button>
        {open && (
          <div className="ys-account-panel" id={panelId}>
            <div className="ys-account-identity">
              {avatar}
              <div><strong>{homeowner.name}</strong><small>{homeowner.email}</small></div>
            </div>
            <button type="button" onClick={openProfile}>Manage account</button>
            <button type="button" onClick={signOut}>Sign out</button>
            {logoutError && <p role="alert">Could not sign out. Please try again.</p>}
          </div>
        )}
      </div>
      <dialog className="ys-profile-dialog" ref={dialog} aria-labelledby="profile-title"
        onClose={() => trigger.current?.focus()}
        onClick={(event) => {
          if (event.target !== event.currentTarget) return;
          const box = event.currentTarget.getBoundingClientRect();
          if (event.clientX < box.left || event.clientX > box.right || event.clientY < box.top || event.clientY > box.bottom) closeProfile();
        }}>
        <div className="ys-profile-heading">
          <div><span className="eyebrow">Homeowner account</span><h2 id="profile-title">Edit profile</h2></div>
          <button type="button" onClick={closeProfile} aria-label="Close profile">×</button>
        </div>
        <form onSubmit={saveProfile}>
          <label>Full name<input required minLength={2} maxLength={80} value={profileDraft.name} onChange={(event) => setProfileDraft((current) => ({ ...current, name: event.target.value }))} /></label>
          <label>Email address<input type="email" value={homeowner.email} disabled aria-describedby="profile-email-note" /></label>
          <small id="profile-email-note">Your email remains the sign-in identifier.</small>
          <label>Location<input maxLength={120} value={profileDraft.location} onChange={(event) => setProfileDraft((current) => ({ ...current, location: event.target.value }))} placeholder="City, state or region" /></label>
          <label>Home type<select value={profileDraft.homeType} onChange={(event) => setProfileDraft((current) => ({ ...current, homeType: event.target.value }))}><option value="apartment">Apartment</option><option value="house">House</option><option value="condo">Condo</option><option value="townhouse">Townhouse</option><option value="other">Other</option></select></label>
          <fieldset>
            <legend>Preferred measurements</legend>
            <div className="ys-profile-units">
              {units.map((option) => <label key={option} className={profileDraft.preferredUnits === option ? "selected" : ""}><input type="radio" name="preferred-units" value={option} checked={profileDraft.preferredUnits === option} onChange={() => setProfileDraft((current) => ({ ...current, preferredUnits: option }))} />{option}</label>)}
            </div>
          </fieldset>
          {profileError ? <p className="workspace-error" role="alert">{profileError}</p> : null}
          <div className="ys-profile-actions"><button className="secondary-button" type="button" onClick={closeProfile}>Cancel</button><button className="primary-button" type="submit" disabled={profileSaving}>{profileSaving ? "Saving..." : "Save profile"}</button></div>
        </form>
        <div className="ys-account-removal">
          <strong>Delete account</strong>
          <p>Permanently remove your account and all your projects.</p>
          <Link href="/delete-account" onClick={closeProfile}>Proceed to account deletion →</Link>
        </div>
      </dialog>
    </>
  );
}
