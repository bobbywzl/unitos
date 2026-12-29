"use client";

import { useEffect, useState } from "react";
import { useT } from "@/components/lang-provider";
import { Logo } from "@/components/logo";
import { Presence } from "@/components/presence";
import { SIGN_UP_HEADER } from "@/lib/constants";
import { clearSaved } from "@/lib/offline/saved";

// The sign-up ask (SPEC.md §2): the dialog that asks a virtual account
// (lib/virtual.ts) to sign up, so what it made is kept. Every account page
// mounts it; for an account that is not virtual it does nothing. It opens:
// - on the dashboard, once the account has a project: the person came back
//   from their work (once per tab);
// - when the pointer leaves the window through its top edge, on the way to
//   the tab bar or the address bar; on a touch screen, when the person comes
//   back to the tab after leaving it (once per tab). A browser shows only
//   its own words when a page closes, so the ask comes before the close;
// - when the server refuses a call with the sign-up header: the account is
//   at a limit, or the function needs an email (Share);
// - on Sign out in Settings: signing out leaves the work with no way back.
// Sign up opens the sign-in card (/signin?mode=sign); the account keeps
// everything.

/** What opened the ask. keep: before the person leaves. continue: a refused
    call. signOut: Sign out was pressed. */
export type SignUpReason = "keep" | "continue" | "signOut";

/** The window event that opens the ask; its detail is the reason. */
export const SIGN_UP_EVENT = "unitos:sign-up";

export function askSignUp(reason: SignUpReason): void {
  window.dispatchEvent(new CustomEvent<SignUpReason>(SIGN_UP_EVENT, { detail: reason }));
}

const DASHBOARD_KEY = "unitos-sign-up-dashboard";
const LEAVE_KEY = "unitos-sign-up-leave";

// True the first time a key is asked about in this tab.
function firstInTab(key: string): boolean {
  try {
    if (sessionStorage.getItem(key) === "1") return false;
    sessionStorage.setItem(key, "1");
  } catch {
    // no storage: the ask opens on each load
  }
  return true;
}

export function SignUpAsk({
  virtual,
  work,
  dashboard = false,
}: {
  virtual: boolean;
  // The account has made something: a project exists.
  work: boolean;
  dashboard?: boolean;
}) {
  const t = useT();
  const [reason, setReason] = useState<SignUpReason | null>(null);

  // The dashboard, after work.
  useEffect(() => {
    if (!virtual || !dashboard || !work) return;
    const id = requestAnimationFrame(() => {
      if (firstInTab(DASHBOARD_KEY)) setReason((r) => r ?? "keep");
    });
    return () => cancelAnimationFrame(id);
  }, [virtual, dashboard, work]);

  // On the way out of the page.
  useEffect(() => {
    if (!virtual || !work) return;
    const leave = () => {
      if (firstInTab(LEAVE_KEY)) setReason((r) => r ?? "keep");
    };
    const onMouseOut = (e: MouseEvent) => {
      if (e.relatedTarget === null && e.clientY <= 0) leave();
    };
    const onVisible = () => {
      if (!document.hidden && window.matchMedia("(pointer: coarse)").matches) leave();
    };
    document.addEventListener("mouseout", onMouseOut);
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      document.removeEventListener("mouseout", onMouseOut);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [virtual, work]);

  // A refused call, whichever surface made it: every answer the tab gets is
  // read for the sign-up header. The answer itself goes on untouched.
  useEffect(() => {
    if (!virtual) return;
    const plain = window.fetch;
    const watched: typeof window.fetch = async (...args) => {
      const res = await plain(...args);
      if (res.headers.get(SIGN_UP_HEADER)) setReason("continue");
      return res;
    };
    window.fetch = watched;
    const onAsk = (e: Event) => setReason((e as CustomEvent<SignUpReason>).detail ?? "keep");
    window.addEventListener(SIGN_UP_EVENT, onAsk);
    return () => {
      if (window.fetch === watched) window.fetch = plain;
      window.removeEventListener(SIGN_UP_EVENT, onAsk);
    };
  }, [virtual]);

  const close = () => setReason(null);

  // Escape closes the dialog, like every dialog.
  useEffect(() => {
    if (!reason) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setReason(null);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [reason]);

  if (!virtual) return null;

  const secondary =
    "flex h-10 w-full items-center justify-center rounded-full text-xs font-semibold text-sand-700 hover:bg-clay-100 hover:text-clay-800";

  return (
    <Presence show={reason !== null} exit="dialog">
      {reason !== null && (
        <div
          className="dialog-in fixed inset-0 z-[90] flex items-center justify-center bg-ink/30 p-4"
          onClick={close}
          role="dialog"
          aria-modal
          aria-labelledby="sign-up-ask-title"
          data-sign-up-ask={reason}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="flex w-[400px] max-w-full flex-col items-center gap-4 rounded-[24px] bg-card p-7 text-center shadow-float"
          >
            <Logo size={40} className="text-clay" />
            <h2 id="sign-up-ask-title" className="font-display text-[22px] text-balance">
              {t(reason === "continue" ? "common.signUpToContinue" : "common.signUpToKeep")}
            </h2>
            <a
              // A full load: the sign-in card reads the session on the server.
              href="/signin?mode=sign"
              data-track="sign-up-ask-sign-up"
              className="flex h-12 w-full items-center justify-center rounded-full bg-clay text-[15px] font-bold text-clay-fg hover:brightness-110 active:scale-[0.99]"
            >
              {t("common.signUp")}
            </a>
            {reason === "signOut" ? (
              <button
                type="button"
                data-track="sign-up-ask-sign-out"
                // Sign out removes the account's offline copies first
                // (SPEC.md §17), as the button in Settings does.
                onClick={() => void clearSaved().finally(() => window.location.assign(`${window.location.origin}/api/auth/logout`))}
                className={`-mt-2 ${secondary}`}
              >
                {t("common.signOut")}
              </button>
            ) : (
              <button type="button" data-track="sign-up-ask-not-now" onClick={close} className={`-mt-2 ${secondary}`}>
                {t("common.notNow")}
              </button>
            )}
          </div>
        </div>
      )}
    </Presence>
  );
}
