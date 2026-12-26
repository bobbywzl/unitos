import { redirect } from "next/navigation";
import { isAdmin } from "@/lib/admin-auth";
import { db } from "@/lib/db";
import { FEATURE_DEFAULTS, FEATURE_ORDER, type Feature } from "@/lib/feature-models";
import { gatewayAdminKey, gatewayBaseUrl, gatewayKey } from "@/lib/gateway";
import {
  appGatewayModels,
  gatewayErrorMessage,
  gatewayKeyInfo,
  gatewayModels,
  gatewayReadiness,
  gatewayRouter,
  type GatewayKeyInfo,
  type GatewayModel,
  type GatewayReadiness,
  type GatewayRouter,
} from "@/lib/gateway-admin";
import { serverT } from "@/lib/i18n/server";
import { MODEL_ROLES, ROLE_ORDER } from "@/lib/models";
import { fmtUsd, Tile } from "@/components/admin/charts";
import { FeatureModels } from "@/components/admin/feature-models";
import { GatewayHealth } from "@/components/admin/gateway-health";
import { GatewayKey } from "@/components/admin/gateway-key";

export const dynamic = "force-dynamic";

// Admin: the AI gateway (SPEC.md §2) — whether it answers, the models it
// routes with their limits and prices, the fallbacks, the app key's limits
// and spend, and Check models. Spend by day, model, provider, function, and
// account is on the usage page, which reads the gateway when it is set.
// Every figure here is read from the gateway's management API
// (lib/gateway-admin.ts) with the master key.

type Fetched<T> = { ok: true; data: T } | { ok: false; error: string };

async function fetched<T>(run: () => Promise<T>): Promise<Fetched<T>> {
  try {
    return { ok: true, data: await run() };
  } catch (err) {
    return { ok: false, error: gatewayErrorMessage(err) };
  }
}

// id: the section's anchor, the admin menu's jump to it.
function Card({ id, title, children }: { id?: string; title: string; children: React.ReactNode }) {
  return (
    <section id={id} className="rounded-2xl bg-card px-4 py-3 shadow-soft">
      <p className="mb-2 text-[11px] font-bold tracking-[0.08em] text-sand-600 uppercase">{title}</p>
      {children}
    </section>
  );
}

function Failed({ error }: { error: string }) {
  return <p className="py-1 text-xs text-red-600">{error}</p>;
}

const fmtPerM = (v: number | null) => (v === null ? "—" : `$${v >= 1 ? v.toFixed(2) : v.toFixed(3)}`);
const fmtLimit = (v: number | null) => (v === null ? "—" : v.toLocaleString());

export default async function AdminGatewayPage() {
  if (!(await isAdmin())) redirect("/admin/login");
  const t = await serverT();

  const base = gatewayBaseUrl();
  const appKey = Boolean(gatewayKey());
  const adminKey = Boolean(gatewayAdminKey());

  const setupSteps = [
    t("admin.gatewaySetup1"),
    t("admin.gatewaySetup2"),
    t("admin.gatewaySetup3"),
    t("admin.gatewaySetup4"),
    t("admin.gatewaySetup5"),
  ];

  // The model per feature (lib/feature-models.ts): the row the admin set, or
  // the default. The label is the function's name on the usage page. Shown
  // with or without the gateway: the choice reaches the direct clients too.
  const featureRows = await db.featureModel.findMany();
  const featureLabels: Record<Feature, string> = {
    define: t("admin.featDefine"),
    explain: t("admin.featExplain"),
    simplify: t("admin.featSimplify"),
    salience: t("admin.featSalience"),
    extract: t("admin.featExtract"),
    distill: t("admin.featDistill"),
    summarize: t("admin.featSummarize"),
    compare: t("admin.featCompare"),
    analyze: t("admin.featAnalyze"),
    visualize: t("admin.featVisualize"),
    voice: t("admin.featVoice"),
    "voice-clean": t("admin.featVoiceClean"),
    "speaker-voices": t("admin.featSpeakerVoices"),
    organize: t("admin.featOrganize"),
    "note-assistant": t("admin.featNoteAssistant"),
    suggest: t("admin.featSuggest"),
    starter: t("admin.featStarter"),
    intent: t("admin.featIntent"),
    structure: t("admin.featStructure"),
    "conversation-title": t("admin.featConversationTitle"),
    "link-title": t("admin.featLinkTitle"),
    feedback: t("admin.featFeedback"),
    find: t("admin.featFind"),
    ask: t("admin.featAsk"),
    formalize: t("admin.featFormalize"),
    assistant: t("admin.featAssistant"),
    act: t("admin.featAct"),
    web: t("admin.featWeb"),
    vision: t("admin.featVision"),
    "svg-chart": t("admin.featSvgChart"),
    stitch: t("admin.featStitch"),
    "stitch-select": t("admin.featStitchSelect"),
    merge: t("admin.featMerge"),
    gist: t("admin.featGist"),
    grammar: t("admin.featGrammar"),
    log: t("admin.featLog"),
    glossary: t("admin.featGlossary"),
    contents: t("admin.featContents"),
    skeleton: t("admin.featSkeleton"),
    connect: t("admin.featConnect"),
    parse: t("admin.featParse"),
    classify: t("admin.featClassify"),
    convert: t("admin.featConvert"),
  };
  const features = FEATURE_ORDER.map((feature) => {
    const row = featureRows.find((r) => r.feature === feature);
    return {
      feature,
      label: featureLabels[feature],
      modelId: row?.modelId ?? FEATURE_DEFAULTS[feature],
      defaultId: FEATURE_DEFAULTS[feature],
    };
  });
  // The models a feature can pick: every role's default id but Gemini's,
  // which no chat call takes. A role's default id follows the role.
  const featureOptions = ROLE_ORDER.filter((role) => role !== "gemini").map((role) => ({
    id: MODEL_ROLES[role].defaultId,
    name: MODEL_ROLES[role].name,
    provider: MODEL_ROLES[role].provider,
  }));
  const featureModelsCard = (
    <Card id="feature-models" title={t("admin.featureModels")}>
      <p className="py-1 text-xs text-sand-600">{t("admin.featureModelsDesc")}</p>
      <FeatureModels features={features} options={featureOptions} />
    </Card>
  );

  if (!base) {
    return (
      <main className="mx-auto max-w-4xl px-6 py-8">
        <header className="mb-6">
          <h1 className="text-[28px]">{t("admin.gateway")}</h1>
          <p className="text-sm text-sand-600">{t("admin.gatewayDesc")}</p>
        </header>
        <Card title={t("admin.gatewaySetup")}>
          <p className="py-1 text-sm text-sand-700">{t("admin.gatewayNotSet")}</p>
          <ol className="list-decimal space-y-1 py-2 pl-5 text-sm text-sand-700">
            {setupSteps.map((step) => (
              <li key={step}>{step}</li>
            ))}
          </ol>
          <p className="border-t border-line py-2 text-xs text-sand-600">{t("admin.envHint")}</p>
        </Card>
        <div className="mt-4">{featureModelsCard}</div>
      </main>
    );
  }

  const [readiness, models, router, keyInfo] = await Promise.all([
    fetched<GatewayReadiness>(gatewayReadiness),
    adminKey ? fetched<GatewayModel[]>(gatewayModels) : null,
    adminKey ? fetched<GatewayRouter>(gatewayRouter) : null,
    adminKey && appKey ? fetched<GatewayKeyInfo>(gatewayKeyInfo) : null,
  ]);
  // The gateway's model list expands each wildcard into every model of that
  // provider it knows a price for, some under bare ids. The table shows the
  // ones the app calls (appGatewayModels) and the OpenAI fallbacks; the rest
  // is one count.
  const appModels = new Set(await appGatewayModels());
  const shownModels = models?.ok
    ? models.data.filter((m) => appModels.has(m.name) || m.name.startsWith("openai/"))
    : [];
  const otherModels = models?.ok ? models.data.length - shownModels.length : 0;

  return (
    <main className="mx-auto max-w-4xl px-6 py-8">
      <header className="mb-6">
        <h1 className="text-[28px]">{t("admin.gateway")}</h1>
        <p className="text-sm text-sand-600">{t("admin.gatewayDesc")}</p>
      </header>

      <div className="space-y-4">
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
          <Tile
            label={t("admin.gatewayStatus")}
            value={readiness.ok ? readiness.data.status : t("admin.gatewayUnreachable")}
          />
          <Tile label={t("admin.gatewayVersion")} value={readiness.ok && readiness.data.version ? readiness.data.version : "—"} />
          <Tile label={t("admin.gatewayDb")} value={readiness.ok ? readiness.data.db : "—"} />
          <Tile
            label={t("admin.gatewayKeys")}
            value={`${appKey ? t("admin.svcSet") : t("admin.svcNotSet")} · ${adminKey ? t("admin.svcSet") : t("admin.svcNotSet")}`}
          />
        </div>
        {!readiness.ok && <Failed error={readiness.error} />}

        {!adminKey && (
          <Card title={t("admin.gatewaySetup")}>
            <p className="py-1 text-sm text-sand-700">{t("admin.gatewayNoAdminKey")}</p>
            <ol className="list-decimal space-y-1 py-2 pl-5 text-sm text-sand-700">
              {setupSteps.map((step) => (
                <li key={step}>{step}</li>
              ))}
            </ol>
          </Card>
        )}

        {adminKey && (
          <Card id="app-key" title={t("admin.gatewayAppKey")}>
            {!appKey && <p className="py-1 text-sm text-sand-700">{t("admin.gatewayNoAppKey")}</p>}
            {keyInfo && !keyInfo.ok && <Failed error={keyInfo.error} />}
            {keyInfo?.ok && (
              <div className="grid grid-cols-2 gap-3 py-1 sm:grid-cols-4">
                <Tile label={t("admin.gatewayKeySpend")} value={fmtUsd(keyInfo.data.spend)} />
                <Tile
                  label={t("admin.gatewayKeyBudget")}
                  value={
                    keyInfo.data.maxBudget === null
                      ? t("admin.gatewayNoLimit")
                      : `${fmtUsd(keyInfo.data.maxBudget)}${keyInfo.data.budgetDuration ? ` / ${keyInfo.data.budgetDuration}` : ""}`
                  }
                />
                <Tile label={t("admin.gatewayKeyRpm")} value={fmtLimit(keyInfo.data.rpm)} />
                <Tile label={t("admin.gatewayKeyTpm")} value={fmtLimit(keyInfo.data.tpm)} />
              </div>
            )}
            {keyInfo?.ok && keyInfo.data.blocked && (
              <p className="py-1 text-xs text-red-600">{t("admin.gatewayKeyBlocked")}</p>
            )}
            <GatewayKey
              exists={appKey}
              initial={
                keyInfo?.ok
                  ? {
                      rpm: keyInfo.data.rpm,
                      tpm: keyInfo.data.tpm,
                      maxBudget: keyInfo.data.maxBudget,
                      budgetDuration: keyInfo.data.budgetDuration,
                    }
                  : { rpm: null, tpm: null, maxBudget: null, budgetDuration: null }
              }
            />
          </Card>
        )}

        {featureModelsCard}

        {adminKey && (
          <Card id="models" title={t("admin.gatewayModels")}>
            {models && !models.ok && <Failed error={models.error} />}
            {models?.ok && (
              <div className="overflow-x-auto">
                <table className="w-full text-xs">
                  <thead>
                    <tr className="border-b border-line text-left text-[10px] tracking-wider text-sand-500 uppercase">
                      <th className="py-2 font-semibold">{t("admin.gatewayColModel")}</th>
                      <th className="px-3 py-2 font-semibold">{t("admin.gatewayColUpstream")}</th>
                      <th className="px-3 py-2 text-right font-semibold">{t("admin.gatewayColRpm")}</th>
                      <th className="px-3 py-2 text-right font-semibold">{t("admin.gatewayColTpm")}</th>
                      <th className="px-3 py-2 text-right font-semibold">{t("admin.gatewayColIn")}</th>
                      <th className="py-2 text-right font-semibold">{t("admin.gatewayColOut")}</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-line">
                    {shownModels.map((m) => (
                      <tr key={`${m.name}-${m.upstream}`}>
                        <td className="py-2 font-mono text-sand-800">{m.name}</td>
                        <td className="px-3 py-2 font-mono text-sand-600">{m.upstream}</td>
                        <td className="px-3 py-2 text-right tabular-nums">{fmtLimit(m.rpm)}</td>
                        <td className="px-3 py-2 text-right tabular-nums">{fmtLimit(m.tpm)}</td>
                        <td className="px-3 py-2 text-right tabular-nums">{fmtPerM(m.inputPerM)}</td>
                        <td className="py-2 text-right tabular-nums">{fmtPerM(m.outputPerM)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                <p className="mt-2 text-[10px] text-sand-500">
                  {t("admin.gatewayPriceNote")}
                  {otherModels > 0 && ` ${t("admin.gatewayOtherModels", { n: otherModels })}`}
                </p>
              </div>
            )}
            <div className="mt-2 border-t border-line pt-2">
              <p className="text-[11px] font-bold tracking-[0.08em] text-sand-600 uppercase">
                {t("admin.gatewayFallbacks")}
              </p>
              {router && !router.ok && <Failed error={router.error} />}
              {router?.ok && router.data.fallbacks.length === 0 && (
                <p className="py-1 text-xs text-sand-500">{t("admin.gatewayFallbackNone")}</p>
              )}
              {router?.ok &&
                router.data.fallbacks.map((f) => (
                  <p key={f.from} className="py-0.5 font-mono text-xs text-sand-800">
                    {f.from} → {f.to.join(", ")}
                  </p>
                ))}
              {router?.ok && (
                <p className="py-1 text-xs text-sand-500">
                  {t("admin.gatewayRetries", {
                    n: router.data.retries ?? 0,
                    s: router.data.timeoutSeconds ?? "—",
                  })}
                </p>
              )}
            </div>
            <GatewayHealth />
          </Card>
        )}
      </div>
    </main>
  );
}
