// The Claude defaults, their prices, and the usage page's window (SPEC.md
// §2, §7): what a ModelChoice row and a FeatureModel row written under the
// older ids mean now, what each id costs, and when a window starts.
//
//   DATABASE_URL=… npx tsx scripts/qa/models-usage-check.ts   (from scripts/)
async function main() {
  const { CLAUDE_FABLE_5_2, CLAUDE_HAIKU_5_5, CLAUDE_OPUS_5_6, CLAUDE_SONNET_5_6, PARSE_MODEL, PARSE_EFFORT, PREVIOUS_CLAUDE_DEFAULT } = await import("../../src/lib/derive/config");
  const { choiceStands, currentModelId, forgetModelChoices, resolveModelId } = await import("../../src/lib/models");
  const { newestInFamily } = await import("../../src/lib/model-update");
  const { computeCostUsd } = await import("../../src/lib/usage");
  const { claudeDefaultEffort } = await import("../../src/lib/claude");
  const { featureModelId, forgetFeatureModels } = await import("../../src/lib/feature-models");
  const { tzOffsetOf, usageWindowDays, usageWindowOf, usageWindowStart } = await import("../../src/lib/usage-window");
  const { fmtUsdFine } = await import("../../src/components/admin/charts");
  const { db } = await import("../../src/lib/db");

  let failed = 0;
  const check = (name: string, ok: boolean, got?: unknown) => {
    if (!ok) failed++;
    console.log(`${ok ? "ok  " : "FAIL"} ${name}${ok || got === undefined ? "" : ` (got ${JSON.stringify(got)})`}`);
  };
  const near = (a: number, b: number) => Math.abs(a - b) < 1e-9;

  // 1. The defaults.
  check("opus default", CLAUDE_OPUS_5_6 === "claude-opus-5-6");
  check("sonnet default", CLAUDE_SONNET_5_6 === "claude-sonnet-5-6");
  check("fable default", CLAUDE_FABLE_5_2 === "claude-fable-5-2");
  check("the parse keeps its role and its effort", PARSE_MODEL === CLAUDE_OPUS_5_6 && PARSE_EFFORT === "max");
  check("each default names the id before it", PREVIOUS_CLAUDE_DEFAULT[CLAUDE_OPUS_5_6] === "claude-opus-5-5" && PREVIOUS_CLAUDE_DEFAULT[CLAUDE_SONNET_5_6] === "claude-sonnet-5-5" && PREVIOUS_CLAUDE_DEFAULT[CLAUDE_FABLE_5_2] === "claude-fable-5-1");

  // 2. A ModelChoice row from before the defaults moved gives way.
  check("an older row gives way", choiceStands("opus", "claude-opus-5-5") === null);
  check("the same id stands", choiceStands("opus", "claude-opus-5-6") === "claude-opus-5-6");
  check("a newer row stands", choiceStands("opus", "claude-opus-5-7") === "claude-opus-5-7");
  check("an older sonnet row gives way", choiceStands("sonnet", "claude-sonnet-5-5") === null);
  check("an older fable row gives way", choiceStands("claude", "claude-fable-5-1") === null);
  check("a kimi row is untouched", choiceStands("kimi", "kimi-k3") === "kimi-k3");
  check("an empty row gives way", choiceStands("opus", "  ") === null);
  check("the update still finds a newer id", newestInFamily("opus", "claude-opus-5-6", ["claude-opus-5-5", "claude-opus-5-6", "claude-opus-5-7", "claude-opus-5-7-thinking"]) === "claude-opus-5-7");
  check("the update finds none past the default", newestInFamily("opus", "claude-opus-5-6", ["claude-opus-5-5", "claude-opus-5-6"]) === null);

  await db.modelChoice.deleteMany({ where: { role: { in: ["opus", "sonnet", "claude"] } } });
  await db.modelChoice.createMany({
    data: [
      { role: "opus", modelId: "claude-opus-5-5", note: "Newest of its family." },
      { role: "sonnet", modelId: "claude-sonnet-5-5", note: "Newest of its family." },
    ],
  });
  forgetModelChoices();
  check("the opus role calls 5.6 over an old row", (await currentModelId("opus")) === "claude-opus-5-6", await currentModelId("opus"));
  check("the parse model resolves to 5.6", (await resolveModelId(PARSE_MODEL)) === "claude-opus-5-6");
  check("the sonnet role calls 5.6 over an old row", (await resolveModelId(CLAUDE_SONNET_5_6)) === "claude-sonnet-5-6");
  check("an id named outright is called as written", (await resolveModelId("claude-opus-5-5")) === "claude-opus-5-5");
  await db.modelChoice.update({ where: { role: "opus" }, data: { modelId: "claude-opus-5-7" } });
  forgetModelChoices();
  check("a newer row still moves the role", (await resolveModelId(PARSE_MODEL)) === "claude-opus-5-7");
  await db.modelChoice.deleteMany({ where: { role: { in: ["opus", "sonnet", "claude"] } } });
  forgetModelChoices();

  // 3. A FeatureModel row that names the older default means the role.
  await db.featureModel.deleteMany({ where: { feature: { in: ["explain", "summarize"] } } });
  await db.featureModel.createMany({
    data: [
      { feature: "explain", modelId: "claude-opus-5-5" },
      { feature: "summarize", modelId: "claude-haiku-5-5" },
    ],
  });
  forgetFeatureModels();
  check("a row of the older default is the default now", (await featureModelId("explain")) === "claude-opus-5-6", await featureModelId("explain"));
  check("any other row is kept", (await featureModelId("summarize")) === CLAUDE_HAIKU_5_5);
  await db.featureModel.deleteMany({ where: { feature: { in: ["explain", "summarize"] } } });
  forgetFeatureModels();

  // 4. Prices, USD per 1M tokens.
  const m = { inputTokens: 1_000_000, outputTokens: 1_000_000, cacheReadTokens: 1_000_000 };
  check("opus 5.6: $4 + $20 + $0.20", near(computeCostUsd("claude-opus-5-6", m), 24.2), computeCostUsd("claude-opus-5-6", m));
  check("opus 5.5: the same", near(computeCostUsd("claude-opus-5-5", m), 24.2));
  check("opus 5: $5 + $25 + $0.50", near(computeCostUsd("claude-opus-5", m), 30.5));
  check("sonnet 5.6: $2 + $10 + $0.10", near(computeCostUsd("claude-sonnet-5-6", m), 12.1));
  check("fable 5.2: $8 + $40 + $0.20", near(computeCostUsd("claude-fable-5-2", m), 48.2));
  check("fable 5.1: $10 + $50 + $0.25", near(computeCostUsd("claude-fable-5-1", m), 60.25));
  check("haiku 5.5, short prompt", near(computeCostUsd(CLAUDE_HAIKU_5_5, { inputTokens: 100_000, outputTokens: 10_000 }), 0.01 + 0.005));
  check("haiku 5.5, a prompt over 100,000 tokens: five times", near(computeCostUsd(CLAUDE_HAIKU_5_5, { inputTokens: 60_000, cacheReadTokens: 50_000, outputTokens: 10_000 }), 5 * (0.006 + 0.0005 + 0.005)));

  // 5. The effort a model runs at when none is named.
  check("opus 5.6 medium", claudeDefaultEffort("claude-opus-5-6") === "medium");
  check("sonnet 5.6 medium", claudeDefaultEffort("claude-sonnet-5-6") === "medium");
  check("sonnet 5.5 high", claudeDefaultEffort("claude-sonnet-5-5") === "high");
  check("fable 5.2 high", claudeDefaultEffort("claude-fable-5-2") === "high");

  // 6. The window. 2026-12-28 01:56 UTC is 09:56 in UTC+8.
  const now = Date.UTC(2026, 11, 28, 1, 56);
  check("today in UTC+8 starts at 16:00 UTC the day before", usageWindowStart("today", now, -480)?.toISOString() === "2026-12-27T16:00:00.000Z", usageWindowStart("today", now, -480)?.toISOString());
  check("today in UTC starts at 00:00", usageWindowStart("today", now, 0)?.toISOString() === "2026-12-28T00:00:00.000Z");
  check("today in UTC-8 starts at 08:00 UTC the day before", usageWindowStart("today", now, 480)?.toISOString() === "2026-12-27T08:00:00.000Z");
  check("7 days", usageWindowStart("7", now, -480)?.getTime() === now - 7 * 86_400_000);
  check("all time has no start", usageWindowStart("all", now, 0) === null);
  check("a window that is not one is 30 days", usageWindowOf("x") === "30" && usageWindowOf(undefined) === "30" && usageWindowOf("today") === "today");
  check("a tz that is not one is 0", tzOffsetOf("abc") === 0 && tzOffsetOf("9999") === 0 && tzOffsetOf("-480") === -480 && tzOffsetOf(undefined) === 0);
  check("days: today 1, 30 capped by the record, all the record", usageWindowDays("today", 12) === 1 && usageWindowDays("30", 12) === 12 && usageWindowDays("90", 400) === 90 && usageWindowDays("all", 123) === 123);
  check("a cost per call under a cent shows", fmtUsdFine(0.0042) === "$0.004" && fmtUsdFine(0.19) === "$0.19" && fmtUsdFine(0.0002) === "<$0.001" && fmtUsdFine(0) === "$0.00");

  await db.$disconnect();
  console.log(failed === 0 ? "\nAll checks passed." : `\n${failed} failed.`);
  process.exit(failed === 0 ? 0 : 1);
}
void main();
