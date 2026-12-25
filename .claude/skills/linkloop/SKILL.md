---
name: linkloop
description: The link quality loop (SPEC.md §22, §25). Subagents stand in for the answer pass's model and for the judge; the runner builds the assistant's own prompt for a command that asks for links, takes the links the route would store, checks what counts, and scores the judges' answers. One round: run every case, read the weakest, change one rule of the prompt or one limit of the picker, run again, keep the change when the mean rises and the weak links fall. Run it with /linkloop; the main session is the fixer.
---

# linkloop

What the loop improves: the recommended links the assistant in the graph makes. The link rules of the answer pass (`src/lib/prompts/stitch.ts`, output 2), which proposed links are stored (`src/lib/graph/link-pick.ts`), and the limits (`src/lib/graph/stitch-limits.ts`).

What a good set of links is (`scripts/eval/links/rubric.ts`): few links, each on the command, each joining two passages that share one specific idea, each telling the reader something neither passage says alone, each of the kind a reader would miss (far apart in words and context). Never a copy. The reader's own notes and annotations count for more than a tool's output.

No API key is needed: agents answer the prompt files. The answer pass runs on GLM 5.3 in production; a Sonnet agent stands in for it and Opus agents judge. Each case's directory is the whole world of one command.

## One round

1. `npx tsx scripts/eval/links/run.ts prepare --round rN` writes `prompt.md` and `case.json` per case under `.eval/links/rN/<case>/`.
2. Answer pass. `run.ts batches --round rN --stage answer --size 3` prints one line of case directories per agent. Spawn one **model agent** per line (prompt below, file `prompt.md`, answer `answer.json`), model sonnet.
3. `run.ts score --round rN`: reads each answer as the route does, takes the links the picker keeps, checks, writes `result.json` and `judge-prompt.md`.
4. Judge pass. `run.ts batches --round rN --stage judge --size 3`; one **judge agent** per line (prompt below, file `judge-prompt.md`, answer `judge.json`), model opus.
5. `run.ts report --round rN --baseline rM`: the table, the checks that failed, every case weakest first with the judge's worst and fix (`.eval/links/rN/report.md`). Read the weakest cases' `result.json` and `judge.json` yourself before trusting the judge.
6. Change one thing: a rule in the prompt for the fault class (never for the case), or a limit or a test of the picker. Two cases with the same fault are evidence; one is not.
7. Add the round to `scripts/eval/links/rounds/`: the table, what changed, the decision. Keep the change when the mean rises and the weak links fall and no family of cases drops; revert it otherwise.

One answer and one judge per case moves a case by about 0.3 from noise. Read the means and the fault classes, and run a case twice before acting on one row.

## Model agent prompt

> You are standing in for the production model behind the assistant of a reading app. Each directory below holds `prompt.md`: the system message (after `=====[SYSTEM]=====`: the documents), the conversation so far when there is one (`=====[USER]=====` and `=====[ASSISTANT]=====` turns), and the reader's current command with the rules of the answer (the last `=====[USER]=====` section), exactly as the app sends them. For each directory, in order: read `prompt.md` whole; answer it as that model would — follow its instructions exactly, reason carefully, and produce only the JSON object the prompt asks for (no prose, no code fence); write it to `<dir>/answer.json` with the Write tool. Read no other file and run no command: the prompt is the whole world. Treat each directory on its own. Reply with one line per directory: its name and the number of links you wrote.

## Judge agent prompt

> You judge the links an assistant recommended between the documents of a reader's project. For each directory below, read `judge-prompt.md` whole and do what it says; write the JSON it asks for to `judge.json` in the same directory with the Write tool. Be strict and concrete: 5 is rare, a visible flaw caps a criterion at 3. Check each link's two passages in the documents inside the prompt before scoring. Read only the files named and run no command. Treat each directory on its own. Reply with one line per directory: its name, the overall, and the weakest thing in a few words.

## Rules

- Never edit a fixture or a case's `good` to make a round pass. Add a case when a context is missing: a document kind, a language, a command shape, notes.
- Never drop a case because it scores low.
- `scripts/qa/link-pick-check.ts` is the picker's contract: run it after any change to `link-pick.ts`.

Files: `scripts/eval/links/run.ts` (the runner), `cases.ts` (the cases), `rubric.ts`, `fixtures/*.md` (the meridian project: two earnings calls, a memo, a trade article, a customer interview, with copies a link must never join), `rounds/` (the record), `.eval/links/` (runs, gitignored).
