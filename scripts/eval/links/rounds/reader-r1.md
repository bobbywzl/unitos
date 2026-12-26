# Reader round 1 (2026-12-26)

The first round rated by the owner, not by a judge agent. Project: 17 documents on one company (earnings calls 2016 to 2018, reports of 2026, the reader's notes). Command: "Recommend links across these documents". Model: Claude Opus 5.5, main at 7252c89. 8 links.

| Link | Pair | Rating |
| --- | --- | --- |
| 1 | The reader's note on a 2017 call ↔ a 2026 report that limits the note | Good. |
| 2 | The reader's note (a doubt) ↔ one case against it. Reason: "one counter-case to the worry" | Not informative. |
| 3 | A 2016 capital spend, the reader's note calls it a moat ↔ the measured lead, shrinking | Name the moat and the part of the business it belongs to. |
| 4 | The reader's note ↔ a second account of the same decision. Reason: "a second reading" | Not informative. |
| 5 | The reader's note on a rival ↔ the rival's pricing power | Say that the company is under direct pressure from the rival, and where. |
| 6 | A promise ↔ the product later dropped | Higher level: the rate of promises kept fell, a point about culture. |
| 7 | A claim of value to publishers ↔ the mechanism behind it | Say how one quote bears on the other: the second supports the first. |
| 8 | An optional tool ↔ the tool made a required channel | Higher level: why it exists, what it does to the business model and the moat. |

Reading: six of eight complaints are about the reason, two about the pair. The reason set two facts side by side and stopped under the 40-word, quote-only rule.

Changed: the reason rule of output 2 (`src/lib/prompts/stitch.ts`). Two or three sentences, 60 words. How one passage bears on the other, in a verb. The specific thing named. A last point above both passages: why it happens, what it means for the business model, the moat, the culture, or the argument. A link to the reader's note says what the passage does to the note's point. A document named by its title, never by its letter. The test "It tells the reader something" fails a pair whose reason could only say related, second reading, or counter-case. The rubric's `informative` asks for the same.

Not run through the agents. Next: reader round 2 on the same project.
