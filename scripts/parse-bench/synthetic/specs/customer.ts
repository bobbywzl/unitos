/**
 * A customer profile as a sales system exports it, made up: an account summary grid, contacts, contracts with
 * amounts, a year of invoices with a total row, support tickets with long descriptions in cells, meeting notes
 * with action items, and a renewal assessment. Every company, person, and figure is invented.
 */
import { b, cell, fn, h, hrow, i, li, list, p, role, row, table, task, title, type Spec, type SpecBlock } from "../spec";

const blocks: SpecBlock[] = [
  title("Customer Profile: Brightwater Dental Group"),
  role("subtitle", "Account BW-20391 · Prepared by Customer Success · 2 December 2026 · Sample account, not a real company"),
  h(1, "Account summary"),
  table(
    { layout: { rules: "grid", align: "llll", widths: [1.4, 2, 1.4, 2] } },
    row(b("Customer since"), "14 March 2022", b("Segment"), "Mid-market, healthcare"),
    row(b("Plan"), "Practice Suite, Professional", b("Seats"), "186 of 200 used"),
    row(b("Annual contract value"), "$148,800", b("Renewal date"), "31 March 2027"),
    row(b("Account owner"), "Priya Ramanathan", b("Success manager"), "Lucas Ferreira"),
    row(b("Health score"), "62 of 100 (down from 78 in June)", b("Net promoter score"), "6 (survey of 9 October 2026)"),
    row(b("Locations"), cell({ colspan: 3 }, "23 clinics in Oregon and Washington; head office in Portland")),
  ),
  p(
    "Brightwater is our ninth largest healthcare account. Use of the scheduling module is high, but use of the billing module fell after the September release, and the customer has opened four high-priority tickets since then.",
    fn("1", "Health score: a weighted mix of weekly active seats (40%), ticket load (30%), survey results (20%), and payment record (10%)."),
  ),
  h(1, "Contacts"),
  table(
    { label: "Table 1.", caption: ["Contacts at Brightwater"], layout: { rules: "booktabs", align: "lllll", widths: [1.5, 1.7, 2.1, 1.1, 1.6] } },
    hrow(b("Name"), b("Role"), b("Email"), b("Phone"), b("Notes")),
    row("Dr. Helen Okafor", "Chief operating officer", "h.okafor@brightwater.example", "555-0111", "Signs the contract"),
    row("Marcus Lindqvist", "Director of IT", "m.lindqvist@brightwater.example", "555-0128", "Day-to-day contact"),
    row("Sana Iqbal", "Billing manager", "s.iqbal@brightwater.example", "555-0135", "Opened the billing tickets"),
    row("Jorge Castellanos", "Regional manager, Washington", "j.castellanos@brightwater.example", "555-0163", "Champion of scheduling"),
  ),
  h(1, "Contracts and revenue"),
  table(
    { label: "Table 2.", caption: ["Contracts"], layout: { rules: "grid", align: "llrrr", shadeHeader: "#DDEBF7", widths: [1.6, 2.2, 1, 1.2, 1.2] } },
    hrow(b("Term"), b("Plan"), b("Seats"), b("Price per seat"), b("Contract value")),
    row("April 2022 to March 2023", "Practice Suite, Standard", "120", "$540", "$64,800"),
    row("April 2023 to March 2024", "Practice Suite, Standard", "150", "$540", "$81,000"),
    row("April 2024 to March 2025", "Practice Suite, Professional", "170", "$720", "$122,400"),
    row("April 2025 to March 2026", "Practice Suite, Professional", "190", "$732", "$139,080"),
    row("April 2026 to March 2027", "Practice Suite, Professional", "200", "$744", "$148,800"),
  ),
  table(
    { label: "Table 3.", caption: ["Invoices, April to November 2026"], layout: { rules: "grid", align: "lllrrl", shadeHeader: "#DDEBF7", small: true, widths: [1.1, 1.2, 2.4, 1.1, 1.1, 1.2] } },
    hrow(b("Invoice"), b("Date"), b("Item"), b("Amount"), b("Paid"), b("Status")),
    row("INV-88104", "1 April 2026", "Annual subscription, first half", "$74,400.00", "$74,400.00", "Paid on 28 April"),
    row("INV-88977", "12 May 2026", "Data migration, 3 new clinics", "$6,750.00", "$6,750.00", "Paid on 9 June"),
    row("INV-89630", "30 June 2026", "On-site training, 2 days", "$4,200.00", "$4,200.00", "Paid on 30 July"),
    row("INV-90412", "1 October 2026", "Annual subscription, second half", "$74,400.00", "$37,200.00", "Part paid"),
    row("INV-90958", "3 November 2026", "Text reminders, 41,300 messages", "$1,239.00", "$0.00", "Due 3 December"),
    { ...row(cell({ colspan: 3 }, b("Total")), b("$160,989.00"), b("$122,550.00"), b("$38,439.00 open")), shade: "#F2F2F2" },
  ),
  h(1, "Support tickets"),
  p("Open and recent tickets, newest first. Priority 1 means that staff cannot do their work."),
  table(
    { label: "Table 4.", caption: ["Tickets since September 2026"], layout: { rules: "grid", align: "lllll", shadeHeader: "#DDEBF7", small: true, widths: [0.9, 1.1, 0.8, 3.6, 1.2] } },
    hrow(b("Ticket"), b("Opened"), b("Priority"), b("Description"), b("Status")),
    row("T-51877", "18 November 2026", "2", "Insurance claims for two payers are rejected with code 277 since the payer list update. The customer resubmits each claim by hand, about 60 claims a week.", "Open, with engineering"),
    row("T-51420", "29 October 2026", "1", "The month-end billing report timed out for clinics with more than 4,000 visits. Finance could not close October on time.", "Fixed on 2 November"),
    row("T-50996", "6 October 2026", "2", "Patient statements print the old clinic address for the three clinics migrated in May.", "Fixed on 14 October"),
    row("T-50731", "22 September 2026", "1", "After the September release, posting a payment took 40 to 90 seconds. The cause was a missing index on the ledger table.", "Fixed on 24 September"),
    row("T-50388", "4 September 2026", "3", "Request: let a front-desk user move an appointment between clinics without calling the other clinic.", "Planned for the March release"),
  ),
  h(1, "Meeting notes"),
  h(2, "Quarterly review, 19 November 2026"),
  p(i("Present: Helen Okafor, Marcus Lindqvist, Sana Iqbal (Brightwater); Priya Ramanathan, Lucas Ferreira (our side).")),
  p("Helen opened by saying that the billing problems of the autumn cost her team about 310 hours and delayed the October close by four days. She asked for a credit and for a named engineer on ticket T-51877. Marcus said that scheduling works well and that the Washington clinics want the waiting-list feature. Sana showed that 7.4% of claims were rejected in October, against 2.1% in August."),
  p("Priya offered a credit of one month of the billing module ($4,960) and a weekly call until T-51877 is closed. Helen said the renewal depends on billing being stable for 60 days in a row."),
  list(
    task(true, "Send the credit note for $4,960 (Priya, done on 21 November)"),
    task(false, "Name an engineer for T-51877 and give a date for the fix (Lucas, by 26 November)"),
    task(false, "Share the waiting-list beta with the Washington clinics (Lucas, by 12 December)"),
    task(false, "Send the 2027 price proposal with a two-year option (Priya, by 15 January 2027)"),
  ),
  h(1, "Renewal assessment"),
  table(
    { label: "Table 5.", caption: ["Renewal risks and strengths"], layout: { rules: "booktabs", align: "lll", widths: [1.2, 3, 3] } },
    hrow(b("Area"), b("Risk"), b("Strength")),
    row("Product", "Billing rejected 7.4% of claims in October", "Scheduling is used by 94% of seats each week"),
    row("People", "The billing manager is unhappy and has the COO’s ear", "The Washington regional manager asks for more features"),
    row("Money", "$38,439 is open, half of it past due", "Every invoice before October was paid within 30 days"),
    row("Competition", "A rival quoted $690 a seat in October", "Moving 23 clinics would take the customer about five months"),
  ),
  p(b("Assessment: "), "renewal is likely (about 70%) if T-51877 is fixed before January. Without the fix the customer will probably renew scheduling only, which would cut the contract to about $96,000."),
  list(li("•", "Next step: weekly call each Thursday at 10:00 until the billing tickets are closed."), li("•", "Executive sponsor: ask our vice president of engineering to join the call of 4 December.")),
];

const css = `
@page { size: letter; margin: 0.8in 0.75in 0.85in; @top-left { content: "Brightwater Dental Group · BW-20391"; font: 8.5pt "Liberation Sans", sans-serif; color: #555; } @top-right { content: "Internal"; font: 8.5pt "Liberation Sans", sans-serif; color: #a33; } @bottom-center { content: counter(page); font: 8.5pt "Liberation Sans", sans-serif; color: #555; } }
body { font: 10pt/1.4 "Liberation Sans", sans-serif; color: #111; }
p.title { font: bold 20pt/1.2 "Liberation Sans", sans-serif; margin: 0 0 2pt; }
p.role-subtitle { font: 9.5pt "Liberation Sans", sans-serif; text-align: center; color: #444; border-bottom: 1.5px solid #1f4e79; padding-bottom: 5pt; margin: 0 0 10pt; }
h1 { font: bold 13pt "Liberation Sans", sans-serif; color: #1f4e79; margin: 12pt 0 5pt; break-after: avoid; }
h2 { font: bold 11pt "Liberation Sans", sans-serif; margin: 9pt 0 4pt; break-after: avoid; }
p { margin: 0 0 6pt; }
table { width: 100%; margin: 4pt 0 8pt; }
table.grid th, table.grid td { border: 0.75px solid #777; padding: 3pt 5pt; }
th { text-align: left; }
.caption { font: bold 9.5pt "Liberation Sans", sans-serif; text-align: left; margin: 6pt 0 2pt; }
tr { break-inside: avoid; }
p.footnote { font-size: 8.5pt; border-top: 0.75px solid #777; padding-top: 4pt; margin-top: 16pt; }
`;

export const customer: Spec = {
  name: "customer",
  title: "Customer Profile: Brightwater Dental Group",
  category: "report",
  blocks,
  renderings: {
    html: { css, bands: { top: 50, bottom: 52 } },
    docx: {
      font: "Calibri",
      size: 10.5,
      headingFont: "Calibri",
      headingColor: "1F4E79",
      headingSizes: { 0: 20, 1: 14, 2: 12 },
      after: 6,
      header: { left: "Brightwater Dental Group · BW-20391", right: "Internal" },
      footer: { center: "{PAGE}" },
      bands: { top: 60, bottom: 60 },
    },
  },
  notes: "A made-up customer account. The summary grid has no header row. The ticket table holds two-sentence descriptions in its cells; the invoice table ends in a total row whose label spans three columns.",
};
