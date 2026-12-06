// No model. The language rule of the templates that answer words the reader
// typed (SPEC.md §2): the answer follows the words' language, and the
// reader's UI language answers only words that show no language. Templates
// with no typed words keep the reader's language.
//   npx tsx scripts/qa/answer-language-check.ts
import { actRules } from "@/lib/prompts/act";
import { definePrompt } from "@/lib/prompts/define";
import { synthesisAskPrompt } from "@/lib/prompts/synthesis";
import { answerLanguage, typedLanguage, typedLanguageName, type PromptCtx } from "@/lib/prompts/types";

let failed = 0;
function check(name: string, ok: boolean) {
  console.log(`${ok ? "PASS" : "FAIL"} ${name}`);
  if (!ok) failed += 1;
}

for (const lang of ["en", "zh"] as const) {
  const fallback = lang === "zh" ? "Chinese (简体中文)" : "English";
  const ask = synthesisAskPrompt({ profile: null, lang, scopeLabel: "This page", question: "这篇文章讲了什么？" });
  check(`${lang}: the assistant answers in the message's language`, ask.includes(typedLanguage(lang, "message")));
  check(`${lang}: the assistant's rule names the reader's language for words with no language`, typedLanguage(lang, "message").includes(`${fallback} when the message shows no language`));
  check(`${lang}: the assistant has no fixed language line`, !ask.includes(answerLanguage(lang)));
  const act = actRules({ profile: null, lang, hasSelection: true });
  check(`${lang}: the selection chat writes reply in the command's language`, act.includes(`Write reply, every description, and every why in ${typedLanguageName(lang, "command")}.`));
  const define = definePrompt({ profile: null, lang, documentTitle: "T", anchoredText: "word" } as PromptCtx);
  check(`${lang}: Define, with no typed words, keeps the reader's language`, define.includes(answerLanguage(lang)));
}
process.exit(failed ? 1 : 0);
