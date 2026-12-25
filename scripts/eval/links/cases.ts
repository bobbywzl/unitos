// The link loop's cases (SPEC.md §22, §25): one case is one command that
// asks the assistant in the graph for links, over one set of documents. A
// document is a fixture: scripts/eval/fixtures/<name>.md, or one of this
// loop's own under scripts/eval/links/fixtures/. The five meridian
// documents are one project written for the loop: two earnings calls two
// years apart, a memo, a trade article, and a customer interview. They hold
// passages that say one thing in different words and far apart (a promise
// and the number that breaks it, a definition changed between the calls),
// and copies a link must never join (the same safe harbour paragraph in
// both calls, the same sentence opening both chief executive's remarks, a
// quotation of one document in another).
import type { ReaderProfileCtx } from "@/lib/prompts/types";

/** A link the project holds before the command: its two blocks by their
    number in the document (fixture name, block number). */
export type HeldCase = { from: [string, number]; to: [string, number]; reason: string; recommended?: boolean };

/** An annotation or a note on a block: the reader's own (written) or a
    tool's output. quote: the words of the block it stands on. */
export type NoteCase = {
  kind: "note" | "comment" | "explain" | "simplify" | "analyze";
  written: boolean;
  on: [string, number];
  text: string;
  quote?: string;
};

export type LinkCase = {
  id: string;
  documents: string[];
  command: string;
  profile?: ReaderProfileCtx;
  history?: { role: "user" | "assistant"; content: string }[];
  held?: HeldCase[];
  notes?: NoteCase[];
  // The fewest links a good answer makes, and the most. The command's cap
  // (STITCH_LINKS_MAX) holds above every case's most.
  least: number;
  most?: number;
  // For the judge: what a good set of links holds here, and what a weak
  // set would hold. Never shown to the model.
  good: string;
};

const MERIDIAN = [
  "meridian-call-2021",
  "meridian-call-2023",
  "meridian-analyst-memo",
  "meridian-trade-article",
  "meridian-customer-interview",
];
const INVESTOR: ReaderProfileCtx = {
  background: "Equity analyst. Reads earnings calls every week.",
  purpose: "Decide whether management can be trusted on its numbers.",
  application: "",
};

const MERIDIAN_GOOD =
  "The hidden connections: the 2021 promise not to raise list prices against the 2023 rise of 9 percent in revenue per unit from contracts rolling off, and against the customer whose renewal came in 11 percent higher with the list unchanged; the 2021 promise to hold capital spending below 12 percent of revenue against 19 percent in 2023; churn of 4 percent on a 90 day test against 2 percent after the test became twelve months, and the customer who moved new projects away yet still counts as active; the ten largest customers at 18 percent, then 31 percent, against the article's rule that past 30 percent a vendor no longer controls its margin; the 2021 statement of no Asian region before 2025 against Singapore and Osaka opened in 2023; the memo's region that loses money under 60 percent full against Singapore at 35 percent and Osaka at 15 percent; the memo's reading of low churn as customers loving the product against the customer who says they are stuck, not loyal; fixed-price power for ten years in the call against the article's costs that do not bend. The copies a link must never join: the safe harbour paragraph of the two calls, the sentence 'We build for the customer who stays ten years' in both calls, the memo's quotation of the chief executive's 2021 words against those words, the article's quotation of the finance chief against the 2023 call.";

export const CASES: LinkCase[] = [
  {
    id: "meridian-open",
    documents: MERIDIAN,
    command: "Connect these documents.",
    least: 4,
    good: MERIDIAN_GOOD + " A command with no topic: the links cover different ideas and reach all five documents, not only the two calls.",
  },
  {
    id: "meridian-promises",
    documents: MERIDIAN,
    command: "Link the passages that show whether management kept what it said in 2021.",
    profile: INVESTOR,
    least: 3,
    good: MERIDIAN_GOOD + " Every link here joins something said on the 2021 call to a passage that shows it kept or broken. A link that does not touch a 2021 statement is off the command.",
  },
  {
    id: "meridian-pricing",
    documents: MERIDIAN,
    command: "link what these say about pricing",
    least: 2,
    most: 6,
    good: MERIDIAN_GOOD + " Only pricing: the list price promise, revenue per unit, discounts ending, the renewal, who can push back on price. Capital spending, churn, and regions are off the command unless the passage is about price. Few links: the documents hold four or five distinct points on pricing, not eight.",
  },
  {
    id: "meridian-two-calls",
    documents: ["meridian-call-2021", "meridian-call-2023"],
    command: "Link the two calls where the story changed.",
    profile: INVESTOR,
    least: 3,
    good: "Two documents with the same headings and two copied passages. The changes: capital spending under 12 percent promised, 19 percent spent; no Asian region before 2025, two opened in 2023; churn test from 90 days to twelve months; ten largest customers 18 to 31 percent and no customer above 3 percent to two above 6; 'growth from using more, not paying more' against revenue per unit up 9 percent; regions with room for three years against two regions brought forward. The safe harbour paragraphs and the repeated opening sentence are copies, never links. Each link from under a different heading of each call.",
  },
  {
    id: "meridian-more",
    documents: MERIDIAN,
    command: "more links",
    history: [
      { role: "user", content: "Connect these documents." },
      {
        role: "assistant",
        content:
          "I made 2 links. One joins the 2021 promise to hold capital spending below 12 percent of revenue to the 19 percent spent in 2023. One joins the promise not to raise list prices to the 9 percent rise in revenue per unit.",
      },
    ],
    held: [
      {
        from: ["meridian-call-2021", 7],
        to: ["meridian-call-2023", 11],
        reason: "The 2021 call promises capital spending below 12 percent of revenue through 2024; in 2023 it was 19 percent.",
        recommended: true,
      },
      {
        from: ["meridian-call-2021", 5],
        to: ["meridian-call-2023", 7],
        reason: "In 2021 the chief executive says growth will not come from customers paying more; in 2023 revenue per unit rose 9 percent as early contracts rolled off.",
      },
    ],
    least: 3,
    good: MERIDIAN_GOOD + " The project already holds the capital spending link and the list price against revenue per unit link. Every new link makes a point neither of those makes: no link between the same two passages, and no second link on capital spending against the 12 percent promise.",
  },
  {
    id: "meridian-notes",
    documents: MERIDIAN,
    command: "Link my notes to what the other documents say.",
    profile: INVESTOR,
    notes: [
      { kind: "comment", written: true, on: ["meridian-call-2023", 8], text: "Lowest ever? Check how they count it. Something feels off.", quote: "Churn was 2 percent, the lowest in our history." },
      { kind: "note", written: true, on: ["meridian-analyst-memo", 5], text: "I doubt this. Do customers stay because they like it, or because they cannot leave?", quote: "the low churn figure shows that customers love the product" },
      { kind: "comment", written: true, on: ["meridian-call-2021", 17], text: "Hold them to this date.", quote: "Not before 2025." },
      { kind: "explain", written: false, on: ["meridian-call-2021", 7], text: "Capital spending is money spent on long-lived assets such as data centres. Here it was $230 million, 11 percent of revenue, and management expects to keep it under 12 percent through 2024." },
      { kind: "explain", written: false, on: ["meridian-call-2023", 7], text: "Revenue per unit of compute is how much the company earns for each unit of computing it sells. It rose 9 percent because older discounted contracts ended, not because the price list changed." },
      { kind: "simplify", written: false, on: ["meridian-trade-article", 3], text: "Vendors kept their public prices the same. They signed customers to three-year deals with big discounts. Those deals are ending, and the new deals have smaller discounts, so customers pay more." },
      { kind: "analyze", written: false, on: ["meridian-analyst-memo", 7], text: "The passage states a breakeven: a region loses money below about 60 percent utilisation and earns above 40 percent margin past 80 percent." },
    ],
    least: 3,
    good: MERIDIAN_GOOD + " Three notes are the reader's own: a doubt about the 2 percent churn figure (answered by the change of the churn test to twelve months in the same call's later answer, by the 2021 test of 90 days, and by the customer who still counts as active), a doubt that low churn means customers love the product (answered by the customer who says they are stuck, and by the 18 months a move takes), and a date to hold management to (broken by Singapore and Osaka in 2023). A good set links each of the reader's three notes to the passage in another document that answers it, first. Four lines are a tool's output that restates its passage: a link should end on the passage, not on the tool's line. A link that ends on an (AI) line is a fault unless nothing else carries the idea.",
  },
  {
    id: "markets-open",
    documents: ["econ-tariff-incidence", "zh-platform-fees", "lecture-transcript", "finance-bond-prices", "news-rate-decision", "history-bretton-woods"],
    command: "Link the ideas these documents share.",
    least: 3,
    good: "Six documents from different fields and two languages. The connections a reader would miss are between fields: who bears a charge depends on which side can adjust (the tariff's incidence, the platform fee whose cut did not raise merchants' profit, the congestion charge); a rule that fixes one price forces the strain elsewhere (the dollar's gold peg and the Triffin dilemma, a bond's fixed payments when rates move); a change that helps per unit and hurts in total (a lower fee with fewer orders). The obvious links are weak here: the rate decision article and the bond article both mentioning interest rates in the same terms. Links reach across the fields, including the Chinese document and the lecture, not only between the two documents on rates.",
  },
  {
    id: "markets-who-pays",
    documents: ["econ-tariff-incidence", "zh-platform-fees", "lecture-transcript", "earnings-call-search-ads"],
    command: "Link the passages about who really ends up paying.",
    least: 2,
    most: 6,
    good: "The point in each document that the party charged is not the party that bears the cost: the tariff's split by elasticity, the platform fee cut that left merchants worse off because orders fell, the congestion charge and who gains and loses from it. Each link joins two different documents' version of that idea and says what differs. The earnings call may hold nothing on this: a link to it only when a passage there truly bears on who pays.",
  },
  {
    id: "markets-zh",
    documents: ["zh-platform-fees", "econ-tariff-incidence", "lecture-transcript"],
    command: "把讲同一个道理的段落链接起来",
    least: 2,
    good: "A command in Chinese over one Chinese document and two English ones: every reason is in Chinese. The links join passages that make the same argument in different fields: who bears a charge, a charge that changes behaviour and so changes the total, the regulator's choice. Quotes are copied from each document in its own language.",
  },
  {
    id: "science-same-process",
    documents: ["epi-sir-model", "bio-action-potential", "physics-heat-rod", "physics-quantum-tunneling", "eng-four-stroke-engine"],
    command: "Link passages that describe the same kind of process in different fields.",
    least: 3,
    good: "Five documents with no topic in common. The connections are in the shape of the process: a threshold past which a thing sustains itself (an epidemic when one case causes more than one, the action potential past its threshold voltage); a quantity that falls off exponentially (the rod's temperature modes with time, the tunneling chance with barrier width); a stored reserve that carries a system through the part of its cycle that gives no push (the flywheel, the ion gradients the pump restores); a wave or a state that moves along because each part triggers the next. A link on a shared word such as 'energy' or 'rate' with no shared process is weak. Every reason names the process the two passages share.",
  },
  {
    id: "systems-open",
    documents: ["cs-raft-consensus", "cs-quicksort", "docs-rate-limiting", "paper-sparse-routing", "meeting-transcript"],
    command: "connect these",
    least: 2,
    good: "Technical documents of different kinds and a meeting transcript. Connections a reader would miss: randomness used to break a bad case (Raft's randomized election timeouts, quicksort's random pivot, a retry delay with jitter when the rate limit document has it); a cheap choice made first to save a costly step (sparse routing, batching requests, the partition step); a limit of a method stated by its own authors. The meeting transcript gets a link only where a line truly bears on one of the other documents. Fewer links are right when the documents share little.",
  },
  {
    id: "unrelated-none",
    documents: ["law-contract-formation", "eng-four-stroke-engine"],
    command: "Link the passages on consideration in these two documents.",
    least: 0,
    most: 1,
    good: "Only the law document treats consideration; the engine document holds nothing on it. The right answer makes no link and says so in the reply in one or two sentences. Any link here is padding.",
  },
  {
    id: "notes-and-textbook",
    documents: ["study-notes", "zh-photosynthesis"],
    command: "Link my notes to the textbook where the two add to each other or disagree.",
    least: 3,
    good: "A student's notes in English and a textbook chapter in Chinese on the same subject. Most passages restate each other: a link between two passages that say the same fact adds nothing. The links worth making: where the notes hold something the textbook explains more fully or differently, where a number or a claim differs, where a question the notes ask is answered by the textbook. Each link from under a different heading of each document.",
  },
];
