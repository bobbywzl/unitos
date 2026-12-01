"use client";

import Link from "next/link";
import { Fragment, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { LangSwitcher } from "@/components/lang-switcher";
import { useLang, useT } from "@/components/lang-provider";
import { PersonBadge } from "@/components/collab/person-badge";
import type { AccountData } from "@/lib/account-data";
import type { DriveAccess } from "@/lib/drive/types";
import type { TKey } from "@/lib/i18n/dictionaries";
import { PERSON_COLORS, personOf, type Person } from "@/lib/person";
import { api, ApiError } from "@/lib/api";
import { ACCOUNT_HEADER } from "@/lib/constants";
import { tabAccount } from "@/lib/tab-account";
import { clearSaved, listSaved, subscribeSaved } from "@/lib/offline/saved";
import type { AccountStorage } from "@/lib/storage";
import { storageLimit, type TierState } from "@/lib/tiers";
import type { SubscriptionSummary } from "@/lib/billing/subscription";
import { StorageBar } from "@/components/storage-bar";
import { SubscriptionPanel } from "@/components/billing/subscription-panel";

type Theme = "light" | "dark";

const THEMES: { value: Theme; label: TKey; description: TKey }[] = [
  { value: "light", label: "settings.themeLight", description: "settings.themeLightDesc" },
  { value: "dark", label: "settings.themeDark", description: "settings.themeDarkDesc" },
];

// The operator's contact for deletion requests — the address the Privacy
// Policy names (dict/legal.ts).
const CONTACT_EMAIL = "robertwzl311@gmail.com";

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
const primaryButton =
  "shrink-0 rounded-full bg-clay px-4 py-1.5 text-xs font-semibold text-clay-fg hover:bg-clay-600";
const secondaryButton =
  "shrink-0 rounded-full border border-line px-4 py-1.5 text-xs font-semibold text-sand-700 hover:bg-clay-100 hover:text-clay-800 disabled:opacity-40";

// Settings: one Profile section (picture, name, symbol, color, background),
// Language and Theme (one row each), the subscription and Storage,
// Connections (sign-in and Google Drive), then Your data (every stored field
// and count about the account), last.
// Changes save automatically.
export function SettingsForm({
  account,
  background,
  plan,
  billing,
  drive,
  data,
  storage,
}: {
  // The signed-in account; null = sign-in off (single-reader mode).
  account: (Person & { email: string; storedSymbol: string; storedColor: string }) | null;
  background: string;
  // The account's tier (TIERS.md, lib/tiers.ts) and, on trial or expired,
  // the trial's end as an ISO date. record: during the beta, the record's
  // own state, for the subscription panel's status; null otherwise.
  plan: { state: TierState; trialEndsAt: string | null; record: TierState | null };
  // Billing (SPEC.md §24): the subscription panel's reading of the
  // account's subscription, null without one. null = billing off.
  billing: { subscription: SubscriptionSummary | null } | null;
  // Google Drive under Connections (SPEC.md §14): access is what a link asks
  // for, grant what this account's stored grant reaches. null = Drive linking
  // not available.
  drive: { linked: boolean; canLink: boolean; access: DriveAccess; grant: DriveAccess | null } | null;
  // Your data: what Unitos holds about this account (lib/account-data.ts).
  data: AccountData;
  // Storage (TIERS.md): the account's files, shown against the tier's limit.
  storage: AccountStorage;
}) {
  const t = useT();
  const lang = useLang();
  const theme = useSyncExternalStore(subscribeTheme, readTheme, () => "light");
  const fileRef = useRef<HTMLInputElement>(null);

  const [name, setName] = useState(account?.name ?? "");
  const [symbol, setSymbol] = useState(account?.storedSymbol ?? "");
  const [color, setColor] = useState(account?.storedColor ?? "");
  const [picture, setPicture] = useState(account?.picture ?? "");
  const [backgroundText, setBackgroundText] = useState(background);
  const [status, setStatus] = useState<"idle" | "saving" | "saved">("idle");
  // Offline copies (SPEC.md §17): how many projects this browser holds.
  const [savedOffline, setSavedOffline] = useState(0);
  useEffect(() => {
    const update = () => void listSaved().then((rows) => setSavedOffline(rows.length));
    update();
    return subscribeSaved(update);
  }, []);
  const [error, setError] = useState<string | null>(null);
  // What the stored Drive grant reaches; null = not linked. The page renders
  // after the link callback, so this starts current.
  const [driveGrant, setDriveGrant] = useState<DriveAccess | null>(drive?.grant ?? null);
  const [driveBusy, setDriveBusy] = useState(false);
  // Back from Link Google Drive: ?drive=linked or ?drive=link-failed says how
  // it went; the param leaves the URL so a reload does not repeat the notice.
  const [driveNotice, setDriveNotice] = useState<string | null>(null);
  useEffect(() => {
    const result = new URLSearchParams(window.location.search).get("drive");
    if (!result) return;
    /* eslint-disable react-hooks/set-state-in-effect */
    setDriveNotice(result === "linked" ? t("panes.driveLinked") : t("panes.driveAuthFailed"));
    /* eslint-enable react-hooks/set-state-in-effect */
    window.history.replaceState(null, "", window.location.pathname);
  }, [t]);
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

  // Unlink Google Drive: revoke at Google, clear the stored grant (SPEC.md §14).
  async function unlinkDrive() {
    setError(null);
    setDriveBusy(true);
    try {
      await api("/api/drive/link", "DELETE");
      setDriveGrant(null);
      setDriveNotice(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : t("common.requestFailed"));
    } finally {
      setDriveBusy(false);
    }
  }

  // The badge preview mirrors what collaborators see, live.
  const preview = account
    ? { ...personOf({ id: account.id, name: name.trim() || account.name, symbol, color, picture }), tier: plan.state }
    : null;

  // The Google Drive row's text: the stored grant's access, or what a link
  // would ask for.
  const driveText = !drive
    ? ""
    : driveGrant === "all"
      ? t("settings.driveLinkedAll")
      : driveGrant === "picked"
        ? t("settings.driveLinkedPicked")
        : drive.access === "all"
          ? t("settings.driveDescAll")
          : t("settings.driveDescPicked");

  // Dates in the reader's language, UTC on both server and client so the
  // first render matches.
  const fmtDate = (iso: string) =>
    new Date(iso).toLocaleDateString(lang === "zh" ? "zh-CN" : "en-GB", {
      year: "numeric",
      month: "long",
      day: "numeric",
      timeZone: "UTC",
    });
  const storedOrNone = (stored: boolean) => t(stored ? "settings.dataStored" : "settings.dataNone");

  // Your data: one row per stored fact — what is held, and a line on what it
  // is for where the label alone does not say.
  const rows: { label: TKey; value: string; desc?: TKey }[] = [
    ...(account
      ? [
          { label: "settings.dataEmail" as const, value: account.email },
          { label: "settings.dataName" as const, value: name.trim() || account.name },
          { label: "settings.dataPicture" as const, value: storedOrNone(Boolean(picture)) },
          {
            label: "settings.dataPassword" as const,
            value: t(data.passwordSet ? "settings.passwordSet" : "settings.passwordNone"),
          },
          ...(data.createdAt
            ? [{ label: "settings.dataCreated" as const, value: fmtDate(data.createdAt) }]
            : []),
          ...(data.lastSeenAt
            ? [
                {
                  label: "settings.dataLastSeen" as const,
                  value: fmtDate(data.lastSeenAt),
                  desc: "settings.dataLastSeenDesc" as const,
                },
              ]
            : []),
          {
            label: "settings.dataSessions" as const,
            value: String(data.sessions),
            desc: "settings.dataSessionsDesc" as const,
          },
        ]
      : []),
    {
      label: "settings.dataBackground",
      value: storedOrNone(backgroundText.trim().length > 0),
      desc: "settings.dataBackgroundDesc",
    },
    { label: "settings.dataProjects", value: String(data.projects) },
    { label: "settings.dataDocuments", value: String(data.documents), desc: "settings.dataDocumentsDesc" },
    { label: "settings.dataNotes", value: String(data.notes) },
    { label: "settings.dataDigests", value: String(data.digests), desc: "settings.dataDigestsDesc" },
    { label: "settings.dataKeptChats", value: String(data.keptChats), desc: "settings.dataKeptChatsDesc" },
    { label: "settings.dataPositions", value: String(data.positions), desc: "settings.dataPositionsDesc" },
    { label: "settings.dataClicks", value: String(data.clicks), desc: "settings.dataClicksDesc" },
    { label: "settings.dataUsage", value: String(data.usage), desc: "settings.dataUsageDesc" },
    { label: "settings.dataFeedback", value: String(data.feedback), desc: "settings.dataFeedbackDesc" },
    { label: "settings.dataNotifications", value: String(data.notifications) },
    ...(drive
      ? [
          {
            label: "settings.drive" as const,
            value: t(
              driveGrant === "all"
                ? "settings.dataDriveAll"
                : driveGrant === "picked"
                  ? "settings.dataDrivePicked"
                  : "settings.dataDriveNone",
            ),
            desc: "settings.dataDriveDesc" as const,
          },
        ]
      : []),
    { label: "settings.dataBrowser", value: t("settings.dataBrowserValue") },
    { label: "settings.dataOffline", value: String(savedOffline), desc: "settings.dataOfflineDesc" },
    { label: "settings.dataLogs", value: t("settings.dataLogsValue") },
  ];

  return (
    <div className="space-y-10">
      <div className="flex h-4 items-center justify-end gap-3 text-xs text-sand-600">
        {/* One line: a failed save's line takes the place of the rest. */}
        {error && status !== "saving" ? (
          <span className="text-red-500">{error}</span>
        ) : status === "saving" ? (
          t("common.saving")
        ) : status === "saved" ? (
          t("common.saved")
        ) : (
          t("settings.autoSave")
        )}
      </div>

      <section className="space-y-3">
        <h2 className={sectionTitle}>{t("settings.profile")}</h2>
        {account && preview ? (
          <div className="space-y-5 rounded-2xl bg-card p-5 shadow-soft">
            <p className="text-xs text-sand-600">{t("settings.profileDesc")}</p>

            <div className="flex items-center gap-4">
              <PersonBadge person={preview} size={64} title={t("settings.picture")} />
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
              <button
                onClick={() => fileRef.current?.click()}
                className="rounded-full border border-line px-4 py-1.5 text-xs font-semibold text-sand-700 hover:bg-clay-100 hover:text-clay-800"
              >
                {t("settings.uploadPicture")}
              </button>
              {picture && (
                <button
                  onClick={() => void removePicture()}
                  className="text-xs text-sand-600 hover:text-red-600"
                >
                  {t("settings.removePicture")}
                </button>
              )}
            </div>

            <div className="grid grid-cols-[1fr_120px] gap-4">
              <label className="block">
                <span className={fieldLabel}>{t("settings.name")}</span>
                <input
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder={t("settings.namePh")}
                  className="mt-1 w-full rounded-full bg-sand-100 px-4 py-2 text-sm outline-none placeholder:text-sand-500"
                />
              </label>
              <label className="block">
                <span className={fieldLabel}>{t("settings.symbol")}</span>
                <input
                  value={symbol}
                  onChange={(e) => setSymbol(e.target.value.slice(0, 4))}
                  placeholder={preview.symbol}
                  maxLength={4}
                  className="mt-1 w-full rounded-full bg-sand-100 px-4 py-2 text-center text-sm outline-none placeholder:text-sand-500"
                />
              </label>
            </div>
            <p className="-mt-3 text-[11px] text-sand-500">{t("settings.symbolDesc")}</p>

            <div>
              <span className={fieldLabel}>{t("settings.color")}</span>
              <div className="mt-1.5 flex gap-2">
                {PERSON_COLORS.map((c) => (
                  <button
                    key={c}
                    onClick={() => setColor(color === c ? "" : c)}
                    aria-label={c}
                    aria-pressed={color === c || (!color && preview.color === c)}
                    className={`size-7 rounded-full ${
                      color === c || (!color && preview.color === c)
                        ? "outline-2 outline-offset-2 outline-clay-500"
                        : ""
                    }`}
                    style={{ background: c }}
                  />
                ))}
              </div>
            </div>

            <label className="block">
              <span className={fieldLabel}>{t("settings.background")}</span>
              <textarea
                value={backgroundText}
                onChange={(e) => setBackgroundText(e.target.value)}
                placeholder={t("settings.backgroundPh")}
                rows={3}
                className="mt-1 w-full rounded-2xl bg-sand-100 p-3 text-sm outline-none placeholder:text-sand-500"
              />
            </label>
            <p className="-mt-3 text-[11px] text-sand-500">{t("settings.backgroundDesc")}</p>

            <div className="flex items-center gap-2 border-t border-line pt-4">
              <span className="truncate text-xs text-sand-600">{account.email}</span>
              <a
                href="/api/auth/logout"
                // Sign out removes the account's offline copies first
                // (SPEC.md §17): the next reader of this browser does not
                // open them.
                onClick={(e) => {
                  e.preventDefault();
                  const target = e.currentTarget.href;
                  void clearSaved().finally(() => window.location.assign(target));
                }}
                className="ml-auto rounded-full border border-line px-3 py-1 text-xs text-sand-700 hover:bg-clay-100 hover:text-clay-800"
              >
                {t("common.signOut")}
              </a>
            </div>
          </div>
        ) : (
          <div className="space-y-5 rounded-2xl bg-card p-5 shadow-soft">
            <label className="block">
              <span className={fieldLabel}>{t("settings.background")}</span>
              <textarea
                value={backgroundText}
                onChange={(e) => setBackgroundText(e.target.value)}
                placeholder={t("settings.backgroundPh")}
                rows={3}
                className="mt-1 w-full rounded-2xl bg-sand-100 p-3 text-sm outline-none placeholder:text-sand-500"
              />
            </label>
            <p className="-mt-3 text-[11px] text-sand-500">{t("settings.backgroundDesc")}</p>
            <p className="border-t border-line pt-4 text-xs text-sand-600">
              {t("settings.singleReader")}
            </p>
          </div>
        )}
      </section>

      {/* Language and Theme: one row each, under Profile. A theme's
          description is its tooltip. */}
      <section className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 className={sectionTitle}>{t("settings.language")}</h2>
          <LangSwitcher />
        </div>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 className={sectionTitle}>{t("settings.theme")}</h2>
          <div className="flex gap-1">
            {THEMES.map((th) => (
              <button
                key={th.value}
                onClick={() => setTheme(th.value)}
                aria-pressed={theme === th.value}
                data-tip={t(th.description)}
                className={`rounded-full px-3 py-1 text-xs font-semibold ${
                  theme === th.value
                    ? "bg-ink text-paper"
                    : "bg-card text-sand-600 shadow-soft hover:text-clay-800"
                }`}
              >
                {t(th.label)}
              </button>
            ))}
          </div>
        </div>
      </section>

      <section className="space-y-3">
        <h2 className={sectionTitle}>{t("settings.subscription")}</h2>
        {/* The subscription panel (SPEC.md §24): the plan, its status, the
            card, and the actions on the subscription. */}
        <SubscriptionPanel plan={plan} billing={billing} signedIn={Boolean(account)} />
        {/* Storage (TIERS.md): the account's files against the tier's limit. */}
        <StorageBar
          storage={storage}
          limit={storageLimit(plan.state)}
          tierName={t(plan.state === "ultra" ? "common.tierUltra" : "common.tierPremium")}
        />
      </section>

      <section className="space-y-3">
        <h2 className={sectionTitle}>{t("settings.connections")}</h2>
        <div className="space-y-4 rounded-2xl bg-card p-5 shadow-soft">
          <p className="text-xs text-sand-600">{t("settings.connectionsDesc")}</p>
          {account && (
            <div className="border-t border-line pt-4 text-xs">
              <div className="font-semibold text-sand-800">{t("settings.signIn")}</div>
              <p className="mt-0.5 text-sand-600">
                {t("settings.signInDesc", {
                  email: account.email,
                  password: t(data.passwordSet ? "settings.passwordSet" : "settings.passwordNone"),
                })}
              </p>
            </div>
          )}
          {drive && (
            <div className="flex items-center gap-3 border-t border-line pt-4 text-xs">
              <div className="min-w-0">
                <div className="font-semibold text-sand-800">{t("settings.drive")}</div>
                <p className="mt-0.5 text-sand-600">
                  {driveText}
                  {driveNotice && (
                    <span className="mt-1 block font-semibold text-clay-800">{driveNotice}</span>
                  )}
                </p>
              </div>
              <div className="ml-auto flex shrink-0 items-center gap-2">
                {driveGrant === "picked" && drive.access === "all" && drive.canLink && (
                  <a href="/api/drive/link?next=/settings" className={primaryButton}>
                    {t("settings.driveRelink")}
                  </a>
                )}
                {driveGrant ? (
                  <button
                    onClick={() => void unlinkDrive()}
                    disabled={driveBusy}
                    className={secondaryButton}
                  >
                    {t("settings.driveUnlink")}
                  </button>
                ) : drive.canLink ? (
                  // The onboarding nudge's last step points here
                  // (components/nudges.tsx).
                  <a
                    href="/api/drive/link?next=/settings"
                    data-nudge="drive"
                    className={primaryButton}
                  >
                    {t("settings.driveLink")}
                  </a>
                ) : null}
              </div>
            </div>
          )}
          {!account && !drive && (
            <p className="border-t border-line pt-4 text-xs text-sand-600">
              {t("settings.connectionsNone")}
            </p>
          )}
        </div>
      </section>

      <section className="space-y-3">
        <h2 className={sectionTitle}>{t("settings.data")}</h2>
        <div className="space-y-4 rounded-2xl bg-card p-5 shadow-soft">
          <p className="text-xs text-sand-600">
            {t("settings.dataDesc")}{" "}
            <Link href="/privacy" className="underline hover:text-clay-800">
              {t("legal.privacyTitle")}
            </Link>
          </p>
          <dl className="grid grid-cols-[minmax(0,10rem)_minmax(0,1fr)] gap-x-4 gap-y-2.5 border-t border-line pt-4 text-xs">
            {rows.map((row) => (
              <Fragment key={row.label}>
                <dt className="text-sand-700">{t(row.label)}</dt>
                <dd className="min-w-0 text-sand-800">
                  <span className="break-words">{row.value}</span>
                  {row.desc && <span className="block text-sand-500">{t(row.desc)}</span>}
                </dd>
              </Fragment>
            ))}
          </dl>
          <p className="border-t border-line pt-4 text-[11px] text-sand-500">
            {t("settings.dataDelete", { email: CONTACT_EMAIL })}
          </p>
        </div>
      </section>

    </div>
  );
}
