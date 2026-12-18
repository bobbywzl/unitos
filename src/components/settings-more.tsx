"use client";

import Link from "next/link";
import { Fragment, useEffect, useState } from "react";
import { useLang, useT } from "@/components/lang-provider";
import type { AccountData } from "@/lib/account-data";
import type { DriveAccess } from "@/lib/drive/types";
import type { TKey } from "@/lib/i18n/dictionaries";
import { api } from "@/lib/api";
import { listSaved, subscribeSaved } from "@/lib/offline/saved";
import type { AccountStorage } from "@/lib/storage";
import { holdsUltra, storageLimit, type TierState } from "@/lib/tiers";
import type { SubscriptionSummary } from "@/lib/billing/subscription";
import { StorageBar } from "@/components/storage-bar";
import { SubscriptionPanel } from "@/components/billing/subscription-panel";

// The operator's contact for deletion requests — the address the Privacy
// Policy names (dict/legal.ts).
const CONTACT_EMAIL = "robertwzl311@gmail.com";

const sectionTitle = "text-[11px] font-bold tracking-[0.08em] text-sand-600 uppercase";
const primaryButton =
  "shrink-0 rounded-full bg-clay px-4 py-1.5 text-xs font-semibold text-clay-fg hover:bg-clay-600";
const secondaryButton =
  "shrink-0 rounded-full border border-line px-4 py-1.5 text-xs font-semibold text-sand-700 hover:bg-clay-100 hover:text-clay-800 disabled:opacity-40";

// The More page of Settings (/settings/more): the subscription and Storage,
// Connections (sign-in and Google Drive), then Your data (every stored field
// and count about the account), last.
export function SettingsMore({
  account,
  backgroundStored,
  plan,
  billing,
  drive,
  data,
  storage,
}: {
  // The signed-in account; null = sign-in off (single-reader mode).
  account: { email: string; name: string; picture: string } | null;
  // The profile holds a Background.
  backgroundStored: boolean;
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
          { label: "settings.dataName" as const, value: account.name },
          { label: "settings.dataPicture" as const, value: storedOrNone(Boolean(account.picture)) },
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
      value: storedOrNone(backgroundStored),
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
    <div className="space-y-8">
      {error && <p className="text-xs text-red-500">{error}</p>}
    <section className="space-y-3">
      <h2 className={sectionTitle}>{t("settings.subscription")}</h2>
      {/* The subscription panel (SPEC.md §24): the plan, its status, the
          card, and the actions on the subscription. */}
      <SubscriptionPanel plan={plan} billing={billing} signedIn={Boolean(account)} />
      {/* Storage (TIERS.md): the account's files against the tier's limit. */}
      <StorageBar
        storage={storage}
        limit={storageLimit(plan.state)}
        tierName={t(holdsUltra(plan.state) ? "common.tierUltra" : "common.tierPremium")}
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
                <a href="/api/drive/link?next=/settings/more" className={primaryButton}>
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
                  href="/api/drive/link?next=/settings/more"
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
        {!account && (
          <p className="border-t border-line pt-4 text-xs text-sand-600">{t("settings.singleReader")}</p>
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
