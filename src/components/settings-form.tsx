"use client";

import Link from "next/link";
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { bigChoice, LangSwitcher } from "@/components/lang-switcher";
import { useT } from "@/components/lang-provider";
import { PersonBadge } from "@/components/collab/person-badge";
import type { TKey } from "@/lib/i18n/dictionaries";
import { personOf, type Person } from "@/lib/person";
import { api, ApiError } from "@/lib/api";
import { ACCOUNT_HEADER } from "@/lib/constants";
import { tabAccount } from "@/lib/tab-account";
import { clearSaved } from "@/lib/offline/saved";
import { askSignUp } from "@/components/sign-up-ask";
import { DEFAULT_VOICE, readVoiceChoice, setVoiceChoice, subscribeVoiceChoice, VOICE_CHOICES, type VoiceChoice } from "@/lib/voice/choice";
import type { TierState } from "@/lib/tiers";

type Theme = "light" | "dark";

const THEMES: { value: Theme; label: TKey }[] = [
  { value: "light", label: "settings.themeLight" },
  { value: "dark", label: "settings.themeDark" },
];

const VOICE_LABELS: Record<VoiceChoice, TKey> = { female: "settings.voiceFemale", male: "settings.voiceMale" };

// Theme lives in localStorage; the layout script applies it on load. The theme
// is the one picked here (light until then); the device's setting never
// changes it. This store keeps the selected card in sync without effects, and
// the storage event brings a pick made in another tab.
const themeListeners = new Set<() => void>();

function readTheme(): Theme {
  try {
    return localStorage.getItem("theme") === "dark" ? "dark" : "light";
  } catch {
    return "light";
  }
}

function subscribeTheme(cb: () => void) {
  themeListeners.add(cb);
  window.addEventListener("storage", cb);
  return () => {
    themeListeners.delete(cb);
    window.removeEventListener("storage", cb);
  };
}

function setTheme(theme: Theme) {
  try {
    localStorage.setItem("theme", theme);
  } catch {
    // Storage is off: the theme holds for this page.
  }
  const dark = theme === "dark";
  document.documentElement.classList.toggle("dark", dark);
  document.querySelector('meta[name="theme-color"]')?.setAttribute("content", dark ? "#1a1714" : "#f5ead8");
  for (const cb of themeListeners) cb();
}

// The profile fields Settings saves on its own, as the server holds them.
type ProfileFields = { name: string; symbol: string; color: string; background: string };

// Typed words survive (SPEC.md §6, CLAUDE.md rule zero 6): the fields typed
// and not yet confirmed by the server stay in the browser, with the stored
// fields they were typed over (base), one draft per account. The draft goes
// when a save lands; Settings opens with it when the server does not hold it.
type ProfileDraft = { fields: ProfileFields; base: ProfileFields };

const draftKey = (accountId: string | null) => `unitos:draft:settings:${accountId ?? "reader"}`;

function isFields(value: unknown): value is ProfileFields {
  if (!value || typeof value !== "object") return false;
  const f = value as Record<string, unknown>;
  return ["name", "symbol", "color", "background"].every((k) => typeof f[k] === "string");
}

function readProfileDraft(key: string): ProfileDraft | null {
  try {
    const parsed: unknown = JSON.parse(localStorage.getItem(key) ?? "null");
    if (!parsed || typeof parsed !== "object") return null;
    const d = parsed as Record<string, unknown>;
    return isFields(d.fields) && isFields(d.base) ? { fields: d.fields, base: d.base } : null;
  } catch {
    return null;
  }
}

function writeProfileDraft(key: string, draft: ProfileDraft | null) {
  try {
    if (draft) localStorage.setItem(key, JSON.stringify(draft));
    else localStorage.removeItem(key);
  } catch {
    // Storage blocked or full: the words stay in the page, and the save
    // still runs.
  }
}

// What a field shows when Settings opens over a draft: the draft, unless the
// field changed elsewhere since it was typed. Then a short field keeps the
// stored text, and the background keeps both texts, the stored one first.
function restoredField(k: keyof ProfileFields, draft: ProfileDraft, stored: ProfileFields): string {
  const mine = draft.fields[k];
  const theirs = stored[k];
  if (mine === theirs || theirs === draft.base[k]) return mine;
  if (k !== "background" || theirs.includes(mine)) return theirs;
  if (mine.includes(theirs)) return mine;
  return `${theirs}\n\n${mine}`;
}

const sameFields = (a: ProfileFields, b: ProfileFields) =>
  a.name === b.name && a.symbol === b.symbol && a.color === b.color && a.background === b.background;

// A failed save is tried again after 2 s, then twice as long each time, up
// to 30 s, and at once when the network comes back or the page gets focus.
const RETRY_FIRST_MS = 2000;
const RETRY_MAX_MS = 30000;

// Resize the chosen image to a small square JPEG data URL. 192px covers every
// badge size; the result stays a few tens of KB.
async function resizePicture(file: File): Promise<string> {
  const url = URL.createObjectURL(file);
  try {
    const image = await new Promise<HTMLImageElement>((resolve, reject) => {
      const img = new Image();
      img.onload = () => resolve(img);
      img.onerror = () => reject(new Error("image load failed"));
      img.src = url;
    });
    const size = 192;
    const canvas = document.createElement("canvas");
    canvas.width = size;
    canvas.height = size;
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("canvas unavailable");
    // Cover crop: the shorter side fills the square.
    const scale = Math.max(size / image.width, size / image.height);
    const w = image.width * scale;
    const h = image.height * scale;
    ctx.drawImage(image, (size - w) / 2, (size - h) / 2, w, h);
    return canvas.toDataURL("image/jpeg", 0.85);
  } finally {
    URL.revokeObjectURL(url);
  }
}

const sectionTitle = "text-[11px] font-bold tracking-[0.08em] text-sand-600 uppercase";
const fieldLabel = "text-xs text-sand-700";
const secondaryButton =
  "shrink-0 rounded-full border border-line px-4 py-1.5 text-xs font-semibold text-sand-700 hover:bg-clay-100 hover:text-clay-800 disabled:opacity-40";

// Settings: one Profile section (picture, name, symbol, background), Language,
// Theme, and Voice (two big buttons each), then the More button, which opens the
// More page (/settings/more, components/settings-more.tsx).
// Changes save automatically. Settings has no color control: the stored
// color is sent back as it is with every save, so it is kept.
export function SettingsForm({
  account,
  background,
  tier,
  driveNudge,
}: {
  // The signed-in account; null = sign-in off (single-reader mode).
  account: (Person & { email: string; virtual: boolean; storedSymbol: string; storedColor: string }) | null;
  background: string;
  // The account's tier (TIERS.md, lib/tiers.ts), for the badge's tier mark.
  tier: TierState;
  // Google Drive can be linked and is not: the More button takes the
  // onboarding nudge's last step.
  driveNudge: boolean;
}) {
  const t = useT();
  const theme = useSyncExternalStore(subscribeTheme, readTheme, () => "light");
  const voice = useSyncExternalStore(subscribeVoiceChoice, readVoiceChoice, () => DEFAULT_VOICE);
  const fileRef = useRef<HTMLInputElement>(null);

  const [name, setName] = useState(account?.name ?? "");
  const [symbol, setSymbol] = useState(account?.storedSymbol ?? "");
  const [color, setColor] = useState(account?.storedColor ?? "");
  const [picture, setPicture] = useState(account?.picture ?? "");
  const [backgroundText, setBackgroundText] = useState(background);
  const [status, setStatus] = useState<"idle" | "saving" | "saved">("idle");
  const [error, setError] = useState<string | null>(null);
  const saveTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const retryTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const retryWait = useRef(0);
  const inFlight = useRef(false);
  // The fields as the server holds them, and as the page shows them now.
  const lastSaved = useRef<ProfileFields>({
    name: account?.name ?? "",
    symbol: account?.storedSymbol ?? "",
    color: account?.storedColor ?? "",
    background: background.trim(),
  });
  const fields: ProfileFields = {
    name: name.trim(),
    symbol: symbol.trim(),
    color,
    background: backgroundText.trim(),
  };
  const latest = useRef(fields);
  const shown = useRef<ProfileFields | null>(null);
  const key = draftKey(account?.id ?? null);

  // Auto-save: the account fields to /api/account, the background to
  // /api/profile. Purpose and application columns clear on save — the
  // profile is one Background field now. One save at a time; a save that
  // lands while the fields moved on saves again.
  const save = useRef<() => Promise<void>>(async () => {});
  useEffect(() => {
    save.current = async () => {
      if (saveTimer.current) clearTimeout(saveTimer.current);
      if (retryTimer.current) clearTimeout(retryTimer.current);
      saveTimer.current = null;
      retryTimer.current = null;
      if (inFlight.current) return;
      const payload = latest.current;
      if (sameFields(payload, lastSaved.current)) return;
      inFlight.current = true;
      setStatus("saving");
      let again = false;
      try {
        if (account && payload.name) {
          await api("/api/account", "PUT", { name: payload.name, symbol: payload.symbol, color: payload.color });
        }
        await api("/api/profile", "PUT", { background: payload.background, purpose: "", application: "" });
        lastSaved.current = payload;
        retryWait.current = 0;
        if (sameFields(latest.current, payload)) writeProfileDraft(key, null);
        else again = true;
        setError(null);
        setStatus("saved");
        setTimeout(() => setStatus((s) => (s === "saved" ? "idle" : s)), 1800);
      } catch (err) {
        setError(err instanceof Error ? err.message : t("common.notSaved"));
        setStatus("idle");
        // A refusal the route words (a 4xx) is not tried again on its own;
        // the next change saves again.
        if (!(err instanceof ApiError && err.status < 500)) {
          retryWait.current = Math.min(RETRY_MAX_MS, retryWait.current ? retryWait.current * 2 : RETRY_FIRST_MS);
          retryTimer.current = setTimeout(() => void save.current(), retryWait.current);
        }
      } finally {
        inFlight.current = false;
      }
      if (again) void save.current();
    };
  });

  // Settings opens with a draft the server does not hold yet, and saves it.
  useEffect(() => {
    const draft = readProfileDraft(key);
    if (!draft) return;
    const stored = lastSaved.current;
    const next: ProfileFields = {
      name: restoredField("name", draft, stored),
      symbol: restoredField("symbol", draft, stored),
      color: restoredField("color", draft, stored),
      background: restoredField("background", draft, stored),
    };
    if (sameFields(next, stored)) {
      writeProfileDraft(key, null);
      return;
    }
    if (account) {
      setName(next.name);
      setSymbol(next.symbol);
      setColor(next.color);
    }
    setBackgroundText(next.background);
  }, [key, account]);

  // Each change: kept as a draft at once, saved 700 ms after the last key.
  useEffect(() => {
    latest.current = fields;
    const before = shown.current;
    shown.current = fields;
    if (saveTimer.current) clearTimeout(saveTimer.current);
    saveTimer.current = null;
    if (sameFields(fields, lastSaved.current)) {
      // Typed back to the stored text: the draft goes. Not on the first
      // run, which comes before the draft fills the fields.
      if (before && !sameFields(before, fields) && !inFlight.current) {
        writeProfileDraft(key, null);
        if (retryTimer.current) clearTimeout(retryTimer.current);
        retryTimer.current = null;
        setError(null);
        setStatus("idle");
      }
      return;
    }
    writeProfileDraft(key, { fields, base: lastSaved.current });
    setStatus("saving");
    saveTimer.current = setTimeout(() => void save.current(), 700);
    // fields is rebuilt each render from these values.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [name, symbol, color, backgroundText, key]);

  // A failed save is tried again when the network comes back or the page
  // gets focus; the page closing sends what is not saved (keepalive), and
  // leaving Settings in the app saves at once.
  useEffect(() => {
    const retry = () => {
      if (retryTimer.current) void save.current();
    };
    const onVisible = () => {
      if (document.visibilityState === "visible") retry();
    };
    const onHide = () => {
      const payload = latest.current;
      if (sameFields(payload, lastSaved.current)) return;
      const accountId = tabAccount();
      const headers = { "Content-Type": "application/json", ...(accountId ? { [ACCOUNT_HEADER]: accountId } : {}) };
      const send = (path: string, body: unknown) =>
        void fetch(path, { method: "PUT", keepalive: true, headers, body: JSON.stringify(body) }).catch(() => {});
      if (account && payload.name) send("/api/account", { name: payload.name, symbol: payload.symbol, color: payload.color });
      send("/api/profile", { background: payload.background, purpose: "", application: "" });
    };
    window.addEventListener("online", retry);
    window.addEventListener("focus", retry);
    document.addEventListener("visibilitychange", onVisible);
    window.addEventListener("pagehide", onHide);
    return () => {
      window.removeEventListener("online", retry);
      window.removeEventListener("focus", retry);
      document.removeEventListener("visibilitychange", onVisible);
      window.removeEventListener("pagehide", onHide);
    };
  }, [account]);
  useEffect(
    () => () => {
      if (retryTimer.current) clearTimeout(retryTimer.current);
      if (saveTimer.current) void save.current();
    },
    [],
  );

  async function uploadPicture(file: File) {
    setError(null);
    setStatus("saving");
    try {
      const dataUrl = await resizePicture(file);
      await api("/api/account", "PUT", { picture: dataUrl });
      setPicture(dataUrl);
      setStatus("saved");
      setTimeout(() => setStatus("idle"), 1800);
    } catch {
      setError(t("settings.pictureFailed"));
      setStatus("idle");
    }
  }

  async function removePicture() {
    setError(null);
    try {
      await api("/api/account", "PUT", { picture: "" });
      setPicture("");
    } catch (err) {
      setError(err instanceof Error ? err.message : t("common.requestFailed"));
    }
  }

  // The badge preview mirrors what collaborators see, live.
  const preview = account
    ? { ...personOf({ id: account.id, name: name.trim() || account.name, symbol, color, picture }), tier }
    : null;

  const backgroundField = (
    <label className="block">
      <span className={fieldLabel}>{t("settings.background")}</span>
      <textarea
        value={backgroundText}
        onChange={(e) => setBackgroundText(e.target.value)}
        placeholder={t("settings.backgroundPh")}
        rows={2}
        className="mt-1 w-full rounded-2xl bg-sand-100 p-3 text-sm outline-none placeholder:text-sand-500"
      />
    </label>
  );

  return (
    <div className="space-y-8">
      <section className="space-y-3">
        <div className="flex items-center justify-between gap-3">
          <h2 className={sectionTitle}>{t("settings.profile")}</h2>
          {/* One line: a failed save's line takes the place of the rest. */}
          <span className="text-xs text-sand-600" aria-live="polite">
            {error && status !== "saving" ? (
              <span className="text-red-500">{error}</span>
            ) : status === "saving" ? (
              t("common.saving")
            ) : status === "saved" ? (
              t("common.saved")
            ) : null}
          </span>
        </div>
        {account && preview ? (
          <div className="space-y-4 rounded-2xl bg-card p-5 shadow-soft">
            <div className="flex items-center gap-3">
              <input
                ref={fileRef}
                type="file"
                accept="image/*"
                className="hidden"
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  if (file) void uploadPicture(file);
                  e.target.value = "";
                }}
              />
              {/* The badge is the upload button. */}
              <button
                onClick={() => fileRef.current?.click()}
                aria-label={t("settings.uploadPicture")}
                data-tip={t("settings.uploadPicture")}
                className="shrink-0 rounded-full hover:opacity-80"
              >
                <PersonBadge person={preview} size={52} title={t("settings.picture")} />
              </button>
              <input
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder={t("settings.namePh")}
                aria-label={t("settings.name")}
                className="min-w-0 flex-1 rounded-full bg-sand-100 px-4 py-2.5 text-sm outline-none placeholder:text-sand-500"
              />
              <input
                value={symbol}
                onChange={(e) => setSymbol(e.target.value.slice(0, 4))}
                placeholder={preview.symbol}
                maxLength={4}
                aria-label={t("settings.symbol")}
                data-tip={t("settings.symbol")}
                className="w-20 shrink-0 rounded-full bg-sand-100 px-3 py-2.5 text-center text-sm outline-none placeholder:text-sand-500"
              />
            </div>

            {backgroundField}

            <div className="flex items-center gap-3 border-t border-line pt-4">
              {account.virtual ? (
                // A virtual account (lib/virtual.ts) has no email: Sign up
                // stands where the email is.
                <a
                  href="/signin?mode=sign"
                  data-track="settings-sign-up"
                  className="shrink-0 rounded-full bg-clay px-5 py-1.5 text-xs font-bold text-clay-fg hover:brightness-110"
                >
                  {t("common.signUp")}
                </a>
              ) : (
                <span className="truncate text-xs text-sand-600">{account.email}</span>
              )}
              {picture && (
                <button
                  onClick={() => void removePicture()}
                  className="ml-auto shrink-0 text-xs text-sand-600 hover:text-red-600"
                >
                  {t("settings.removePicture")}
                </button>
              )}
              <a
                href="/api/auth/logout"
                // Sign out removes the account's offline copies first
                // (SPEC.md §17): the next reader of this browser does not
                // open them.
                onClick={(e) => {
                  e.preventDefault();
                  // A virtual account that signs out has no way back to its
                  // work: the sign-up ask opens, and Sign out is its second
                  // button.
                  if (account.virtual) return askSignUp("signOut");
                  const target = e.currentTarget.href;
                  void clearSaved().finally(() => window.location.assign(target));
                }}
                className={`${picture ? "" : "ml-auto "}${secondaryButton}`}
              >
                {t("common.signOut")}
              </a>
            </div>
          </div>
        ) : (
          <div className="rounded-2xl bg-card p-5 shadow-soft">{backgroundField}</div>
        )}
      </section>

      {/* Language, Theme, and Voice: two big buttons each, under the heading. */}
      <section className="space-y-3">
        <h2 className={sectionTitle}>{t("settings.language")}</h2>
        <LangSwitcher tone="big" />
      </section>
      <section className="space-y-3">
        <h2 className={sectionTitle}>{t("settings.theme")}</h2>
        <div className="grid grid-cols-2 gap-3">
          {THEMES.map((th) => (
            <button
              key={th.value}
              onClick={() => setTheme(th.value)}
              aria-pressed={theme === th.value}
              className={bigChoice(theme === th.value)}
            >
              {t(th.label)}
            </button>
          ))}
        </div>
      </section>

      {/* Voice: the voice that reads aloud. */}
      <section className="space-y-3">
        <h2 className={sectionTitle}>{t("settings.voice")}</h2>
        <div className="grid grid-cols-2 gap-3">
          {VOICE_CHOICES.map((v) => (
            <button
              key={v}
              onClick={() => setVoiceChoice(v)}
              aria-pressed={voice === v}
              className={bigChoice(voice === v)}
            >
              {t(VOICE_LABELS[v])}
            </button>
          ))}
        </div>
      </section>

      {/* More: everything else, on its own page. Its button stands for the
          Link Google Drive button to the onboarding nudge
          (components/nudges.tsx). */}
      <Link
        href="/settings/more"
        data-nudge={driveNudge ? "drive" : undefined}
        className={`flex w-full items-center justify-center gap-2 ${bigChoice(false)}`}
      >
        {t("settings.more")}
        <svg
          viewBox="0 0 16 16"
          aria-hidden
          className="size-4"
          fill="none"
          stroke="currentColor"
          strokeWidth="2"
          strokeLinecap="round"
          strokeLinejoin="round"
        >
          <path d="M6 3.5l4.5 4.5L6 12.5" />
        </svg>
      </Link>
    </div>
  );
}
