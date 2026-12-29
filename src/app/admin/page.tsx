import { TimeIn } from "@/components/local-time";
import { TIME_SLOT } from "@/lib/time-slot";
import { redirect } from "next/navigation";
import { isAdmin } from "@/lib/admin-auth";
import { authEnabled } from "@/lib/auth";
import { gatewayAdminKey, gatewayConfigured, providerKey } from "@/lib/gateway";
import { db } from "@/lib/db";
import { importPageEditorOn } from "@/lib/docs/import-switch";
import { serverT } from "@/lib/i18n/server";
import { recipientAccounts } from "@/lib/notifications";
import { FeedbackInbox } from "@/components/admin/feedback-inbox";
import { readThread } from "@/lib/feedback/limits";
import { ModelCheck } from "@/components/admin/model-check";
import { SettingSwitch } from "@/components/admin/setting-switch";
import { choiceStands, MODEL_ROLES, ROLE_ORDER } from "@/lib/models";

export const dynamic = "force-dynamic";

// Admin: feedback inbox with new → seen → resolved triage (release-edu pattern)
// and Reply, which reaches the account that sent the feedback as a
// notification (SPEC.md §18).
export default async function AdminPage() {
  if (!(await isAdmin())) redirect("/admin/login");
  const t = await serverT();

  const [feedback, accounts, modelRows, imports] = await Promise.all([
    db.feedback.findMany({
      orderBy: { createdAt: "desc" },
      take: 300,
      include: {
        replies: {
          orderBy: { createdAt: "asc" },
          select: {
            id: true,
            body: true,
            createdAt: true,
            recipients: { select: { dismissedAt: true } },
          },
        },
      },
    }),
    recipientAccounts(),
    db.modelChoice.findMany(),
    importPageEditorOn(),
  ]);
  // The model per role (lib/models.ts): the constant, the id called now,
  // and what the last model update found.
  const models = ROLE_ORDER.map((role) => {
    const row = modelRows.find((r) => r.role === role);
    return {
      role,
      provider: MODEL_ROLES[role].provider,
      defaultId: MODEL_ROLES[role].defaultId,
      modelId: (row ? choiceStands(role, row.modelId) : null) ?? MODEL_ROLES[role].defaultId,
      previousModelId: row?.previousModelId ?? "",
      checkedAt: row?.checkedAt ?? null,
      changedAt: row?.changedAt ?? null,
      note: row?.note ?? "",
    };
  });
  // The files the feedback carries (a file, a PDF, a screen recording), by
  // id: the first message's and every later message's.
  const fileIds = [...new Set(feedback.flatMap((f) => [...f.files, ...readThread(f.thread).flatMap((turn) => turn.files)]))];
  const fileRows =
    fileIds.length > 0
      ? await db.feedbackFile.findMany({ where: { id: { in: fileIds } }, select: { id: true, name: true, mimeType: true, size: true } })
      : [];
  const fileOf = new Map(fileRows.map((row) => [row.id, row]));
  const filesOf = (ids: string[]) => ids.flatMap((id) => fileOf.get(id) ?? []);
  // The account that sent each feedback, by name. The admin's view of accounts
  // is names and emails (lib/notifications.ts) — enough to reply.
  const nameOf = new Map(accounts.map((a) => [a.id, a.name || t("admin.localReader")]));

  // Status only — values never leave the server. Operator concern, so it lives
  // here, not in reader Settings. Under the gateway (SPEC.md §2) the provider
  // keys live on the gateway, so their rows say so instead of Not set.
  const gateway = gatewayConfigured();
  const viaGateway = (set: boolean): "set" | "gateway" | "unset" =>
    set ? "set" : gateway ? "gateway" : "unset";
  const services: { label: string; description: string; state: "set" | "gateway" | "unset" }[] = [
    {
      label: "LITELLM_BASE_URL + LITELLM_API_KEY",
      description: t("admin.svcGateway"),
      state: gateway ? "set" : "unset",
    },
    { label: "LITELLM_ADMIN_KEY", description: t("admin.svcGatewayAdmin"), state: gatewayAdminKey() ? "set" : "unset" },
    { label: "ZAI_API_KEY", description: t("admin.svcGlm"), state: gateway ? "gateway" : "unset" },
    { label: "MOONSHOT_API_KEY", description: t("admin.svcKimi"), state: viaGateway(Boolean(providerKey("moonshot"))) },
    { label: "ANTHROPIC_API_KEY", description: t("admin.svcClaude"), state: viaGateway(Boolean(providerKey("anthropic"))) },
    { label: "GEMINI_API_KEY", description: t("admin.svcGemini"), state: viaGateway(Boolean(providerKey("gemini"))) },
    { label: "XAI_API_KEY", description: t("admin.svcVoice"), state: providerKey("xai") ? "set" : "unset" },
    {
      label: "DEEPGRAM_API_KEY · GROQ_API_KEY · OPENAI_API_KEY",
      description: t("admin.svcTranscribe"),
      state: viaGateway(["deepgram", "groq", "openai"].some((p) => providerKey(p as "deepgram" | "groq" | "openai"))),
    },
    { label: "DEEPL_API_KEY", description: t("admin.svcDeepl"), state: viaGateway(Boolean(providerKey("deepl"))) },
    { label: "SESSION_SECRET + provider", description: t("admin.svcSignIn"), state: authEnabled() ? "set" : "unset" },
    { label: "ADMIN_PASSWORD", description: t("admin.svcAdmin"), state: process.env.ADMIN_PASSWORD ? "set" : "unset" },
  ];

  return (
    <main className="mx-auto max-w-3xl px-6 py-8">
      <section id="imports" className="mb-8">
        <h2 className="mb-2 text-[11px] font-bold tracking-[0.08em] text-sand-600 uppercase">
          {t("admin.imports")}
        </h2>
        <div className="space-y-3 rounded-2xl bg-card px-4 py-3 shadow-soft">
          <p className="text-xs text-sand-600">{t("admin.importsDesc")}</p>
          <SettingSwitch endpoint="/api/admin/imports" on={imports} />
        </div>
      </section>
      <section id="services" className="mb-8">
        <h2 className="mb-2 text-[11px] font-bold tracking-[0.08em] text-sand-600 uppercase">
          {t("admin.services")}
        </h2>
        <div className="rounded-2xl bg-card px-4 py-2 shadow-soft">
          {services.map((svc) => (
            <div key={svc.label} className="flex items-center justify-between gap-4 py-2">
              <div>
                <div className="font-mono text-sm">{svc.label}</div>
                <div className="text-xs text-sand-600">{svc.description}</div>
              </div>
              <span
                className={`rounded-full px-3 py-0.5 text-xs font-semibold ${
                  svc.state === "unset" ? "bg-sand-200 text-sand-600" : "bg-sage-200 text-sage-800"
                }`}
              >
                {svc.state === "set"
                  ? t("admin.svcSet")
                  : svc.state === "gateway"
                    ? t("admin.svcViaGateway")
                    : t("admin.svcNotSet")}
              </span>
            </div>
          ))}
          <p className="border-t border-line py-2 text-xs text-sand-600">{t("admin.envHint")}</p>
        </div>
      </section>
      <section id="models" className="mb-8">
        <h2 className="mb-2 text-[11px] font-bold tracking-[0.08em] text-sand-600 uppercase">
          {t("admin.models")}
        </h2>
        <div className="rounded-2xl bg-card px-4 py-2 shadow-soft">
          <p className="py-2 text-xs text-sand-600">{t("admin.modelsDesc")}</p>
          {models.map((m) => (
            <div key={m.role} className="flex flex-col gap-0.5 border-t border-line py-2">
              <div className="flex items-center justify-between gap-4">
                <div className="font-mono text-sm">{m.modelId}</div>
                <span className="text-xs text-sand-600">{m.provider}</span>
              </div>
              <div className="text-xs text-sand-600">
                {m.modelId !== m.defaultId && `${t("admin.modelDefault", { id: m.defaultId })} · `}
                {m.checkedAt ? (
                  <TimeIn text={t("admin.modelChecked", { date: TIME_SLOT })} at={m.checkedAt} />
                ) : (
                  t("admin.modelNotChecked")
                )}
                {m.changedAt && (
                  <>
                    {" · "}
                    <TimeIn text={t("admin.modelChanged", { date: TIME_SLOT, from: m.previousModelId })} at={m.changedAt} />
                  </>
                )}
              </div>
              {m.note && <div className="text-xs text-sand-500">{m.note}</div>}
            </div>
          ))}
          <ModelCheck />
        </div>
      </section>
      <div id="inbox">
      <FeedbackInbox
        items={feedback.map((f) => ({
          id: f.id,
          category: f.category,
          message: f.message,
          images: f.images,
          links: f.links,
          files: filesOf(f.files),
          thread: readThread(f.thread).map((turn) => ({ ...turn, files: filesOf(turn.files) })),
          page: f.page,
          userAgent: f.userAgent,
          status: f.status,
          createdAt: f.createdAt.toISOString(),
          account: f.userId ? (nameOf.get(f.userId) ?? null) : null,
          replies: f.replies.map((r) => ({
            id: r.id,
            body: r.body,
            createdAt: r.createdAt.toISOString(),
            dismissed: r.recipients.some((x) => x.dismissedAt !== null),
          })),
        }))}
      />
      </div>
    </main>
  );
}
