// QA seed for long notes and long annotations (SPEC.md §6): one long
// accepted note, one short accepted note, one long comment, and one long
// explanation on the first document of a seeded project.
// Usage: node scripts/qa/seed-long-notes.mjs <notebookId> <documentId>
import { PrismaClient } from "@prisma/client";

const db = new PrismaClient();
const [NB, DOC] = process.argv.slice(2);
const BASE = process.env.QA_BASE ?? "http://localhost:3111";

const LONG_NOTE = `# Why the default payments do not prove weakness

The memo's core claim is that the default slot is an auction, and the auction is won by whoever earns most per query. Google earns roughly three times more per search than Bing, so Google can always outbid.

## What the Alice study shows

Microsoft would have to pay 122% of Bing's revenue to match a payment that was only 33.75% of Google's revenue. That is more than everything Bing makes. Microsoft later offered 100% and still lost.

- The payment is a share of revenue, so the bidder with the higher revenue per query wins.
- The gap is about 3x per query.
- A rival cannot close the gap with money alone.

## What the Firefox case shows

Mozilla made Yahoo the default from 2014 to 2017. Google's share of Firefox queries fell from 80-90% to 60-70%, then partly recovered while Yahoo was still the default.

> Two-thirds of the volume went back to Google anyway.

## Open questions

1. How much of the 3x gap comes from scale that the defaults themselves bought?
2. Does the Firefox result hold on phones, where a switch takes more steps?
3. What happens to Apple's incentive to build its own search engine if payments are banned?

My reading: the floor is earned, the top ten to twenty points are bought, and the money that buys them comes from the earned part. The remedy debate should start from that split.`;

const LONG_COMMENT = `This number needs a second source. The $42 billion figure is the 2025 estimate from the trial record, and it mixes payments to Apple, Samsung, Mozilla, and carriers.

Three things to check before I use it:

- How much of it goes to Apple alone (the memo implies about half).
- Whether it is gross or net of the revenue share that flows back.
- Whether the figure grew faster than search revenue over the same years.

If payments grew faster than revenue, the "auction is won by the best monetizer" story gets weaker: it would mean Google pays more each year to hold the same position. If they grew in line, the story holds. Compare with the Search Market Primer's point that defaults decide the first query and habit decides the rest.`;

const LONG_EXPLAIN = `**The claim in plain words:** a rival would have to pay more than it earns to win the default slot.

**Why that follows.** The default slot is sold for a share of the search revenue made through it. Google paid Apple 33.75% of that revenue. Google earns about three times more per search than Bing. So to hand Apple the same dollars, Bing has to give up about three times the share: 33.75% × 3.6 ≈ 122% of its revenue.

**What it means for the argument.**

1. The payments are not what makes Google strong. They are what Google's strength lets it afford.
2. A rival cannot buy its way in. It would lose money on every query.
3. Banning the payments does not close the 3x gap. It only removes one use of it.

**What the passage leaves out.** Part of the 3x gap may itself come from years of default traffic: more queries mean better ads and more advertisers. The passage treats the gap as a given.

**One example.** Microsoft offered Apple 100% of Bing's revenue from the slot and was still turned down, which matches the study's number.`;

const blocks = await db.block.findMany({ where: { documentId: DOC }, orderBy: { order: "asc" } });
const thesis = await db.section.findFirst({ where: { notebookId: NB, hidden: false }, orderBy: { order: "asc" } });
await db.note.updateMany({ where: { section: { notebookId: NB }, status: "PENDING" }, data: { status: "ACCEPTED" } });
const count = await db.note.count({ where: { sectionId: thesis.id } });
const long = await db.note.create({ data: { sectionId: thesis.id, content: LONG_NOTE, status: "ACCEPTED", order: count, documentId: DOC } });
const short = await db.note.create({ data: { sectionId: thesis.id, content: "Check the 122% figure against the trial exhibit.", status: "ACCEPTED", order: count + 1, documentId: DOC } });

async function comment(i, start, length, text) {
  const block = blocks[i];
  const res = await fetch(`${BASE}/api/annotations`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      notebookId: NB,
      documentId: DOC,
      anchor: {
        blockId: block.id,
        startOffset: start,
        endOffset: start + length,
        quotedText: block.text.slice(start, start + length),
        prefix: block.text.slice(Math.max(0, start - 32), start),
        suffix: block.text.slice(start + length, start + length + 32),
      },
      comment: text,
    }),
  });
  if (!res.ok) throw new Error(`annotation: ${res.status} ${await res.text()}`);
  const body = await res.json();
  return body.note?.id ?? body.noteId ?? body.id;
}
const longComment = await comment(1, 0, 60, LONG_COMMENT);
const shortComment = await comment(4, 0, 30, "Core point.");
const explain = await comment(3, 0, 80, LONG_EXPLAIN);
await db.note.update({ where: { id: explain }, data: { derivationType: "EXPLAIN" } });
console.log(JSON.stringify({ long: long.id, short: short.id, longComment, shortComment, explain }));
await db.$disconnect();
