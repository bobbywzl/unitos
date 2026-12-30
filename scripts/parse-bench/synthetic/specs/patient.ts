/**
 * A patient profile as a clinic's record system prints it, made up: a grid of the patient's details (label
 * beside value, two pairs a row), a problem list, a table of medications, lab results over three dates with
 * reference ranges and flags, vital signs by visit, visit notes with run-in labels, and a care plan. Every
 * name, number, and date is invented.
 */
import { b, cell, h, hrow, i, li, li1, list, p, role, row, table, title, type Spec, type SpecBlock } from "../spec";

const lab = (name: string, unit: string, range: string, a: string, c: string, d: string, flag = "") =>
  row(name, unit, range, a, c, flag ? b(d) : d, flag ? b(flag) : "");

const blocks: SpecBlock[] = [
  title("Patient Profile"),
  role("subtitle", "Harbor Street Family Clinic · Printed 14 November 2026 · Sample record, not a real person"),
  h(1, "1. Patient details"),
  table(
    { layout: { rules: "grid", align: "llll", widths: [1.3, 2, 1.3, 2] } },
    row(b("Name"), "Marisol Quintero-Vance", b("Record number"), "HS-0048217"),
    row(b("Date of birth"), "3 March 1958 (68 years)", b("Sex"), "Female"),
    row(b("Primary clinician"), "Dr. Anneke Solberg", b("Insurance"), "Lakeshore Mutual, plan B-2"),
    row(b("Phone"), "555-0142", b("Emergency contact"), "Teodor Vance (spouse), 555-0177"),
    row(b("Language"), "Spanish, English", b("Interpreter needed"), "No"),
    row(b("Allergies"), cell({ colspan: 3 }, "Penicillin (rash, 1994); sulfa drugs (hives, 2009); latex (contact dermatitis)")),
  ),
  h(1, "2. Problem list"),
  table(
    { label: "Table 1.", caption: ["Active and resolved problems"], layout: { rules: "grid", align: "lllll", shadeHeader: "#E2EFDA", widths: [2.6, 1, 1.1, 1, 2.4] } },
    hrow(b("Problem"), b("Code"), b("Onset"), b("Status"), b("Comment")),
    { ...row(cell({ colspan: 5 }, i("Active"))), shade: "#F2F2F2" },
    row("Type 2 diabetes mellitus without complications", "E11.9", "June 2014", "Active", "HbA1c above target since May 2026"),
    row("Essential hypertension", "I10", "February 2011", "Active", "Home readings average 138/84"),
    row("Chronic kidney disease, stage 3a", "N18.31", "October 2023", "Active", "eGFR 52 to 58 over the last year"),
    row("Mixed hyperlipidemia", "E78.2", "February 2011", "Active", "On a statin; LDL at target"),
    row("Osteoarthritis of the right knee", "M17.11", "August 2019", "Active", "Physical therapy finished in April 2026"),
    { ...row(cell({ colspan: 5 }, i("Resolved"))), shade: "#F2F2F2" },
    row("Community-acquired pneumonia", "J18.9", "January 2025", "Resolved", "Treated as an outpatient; chest film clear in March 2025"),
    row("Iron deficiency anemia", "D50.9", "May 2022", "Resolved", "Ferritin normal since November 2022"),
  ),
  h(1, "3. Medications"),
  p("The list below was reconciled with the patient on 12 November 2026. She fills every prescription at Dockside Pharmacy and uses a weekly pill box."),
  table(
    { label: "Table 2.", caption: ["Current medications"], layout: { rules: "grid", align: "lllll", shadeHeader: "#E2EFDA", widths: [2, 1.1, 1.9, 1.2, 2] } },
    hrow(b("Medication"), b("Dose"), b("Directions"), b("Started"), b("For")),
    row("Metformin extended release", "1,000 mg", "One tablet twice a day with meals", "June 2014", "Type 2 diabetes"),
    row("Empagliflozin", "10 mg", "One tablet each morning", "November 2026", "Type 2 diabetes; kidney protection"),
    row("Lisinopril", "20 mg", "One tablet each morning", "March 2011", "Hypertension"),
    row("Amlodipine", "5 mg", "One tablet each evening", "September 2024", "Hypertension"),
    row("Atorvastatin", "40 mg", "One tablet at bedtime", "February 2011", "Hyperlipidemia"),
    row("Acetaminophen", "500 mg", "One or two tablets every 8 hours as needed, 3,000 mg a day at the most", "August 2019", "Knee pain"),
  ),
  p(b("Stopped: "), "glipizide 5 mg (stopped 12 November 2026, two episodes of low blood sugar in October); ibuprofen (stopped October 2023, kidney disease)."),
  h(1, "4. Laboratory results"),
  p("Results outside the reference range are in bold, with H for high and L for low. All samples were drawn fasting."),
  table(
    { label: "Table 3.", caption: ["Laboratory results, 2026"], layout: { rules: "grid", align: "lllrrrc", shadeHeader: "#E2EFDA", small: true, widths: [2.2, 1.1, 1.4, 1, 1, 1, 0.6] } },
    hrow(b("Test"), b("Unit"), b("Reference range"), b("12 Feb"), b("20 May"), b("5 Nov"), b("Flag")),
    { ...row(cell({ colspan: 7 }, i("Diabetes"))), shade: "#F2F2F2" },
    lab("Hemoglobin A1c", "%", "4.0 to 5.6", "7.1", "7.6", "8.2", "H"),
    lab("Fasting glucose", "mg/dL", "70 to 99", "132", "148", "167", "H"),
    { ...row(cell({ colspan: 7 }, i("Kidney"))), shade: "#F2F2F2" },
    lab("Creatinine", "mg/dL", "0.50 to 1.10", "1.08", "1.12", "1.15", "H"),
    lab("eGFR", "mL/min/1.73 m²", "60 or more", "58", "55", "52", "L"),
    lab("Urine albumin to creatinine", "mg/g", "under 30", "41", "56", "74", "H"),
    lab("Potassium", "mmol/L", "3.5 to 5.1", "4.4", "4.6", "4.7"),
    { ...row(cell({ colspan: 7 }, i("Lipids"))), shade: "#F2F2F2" },
    lab("LDL cholesterol", "mg/dL", "under 100", "84", "79", "81"),
    lab("HDL cholesterol", "mg/dL", "50 or more", "47", "49", "46", "L"),
    lab("Triglycerides", "mg/dL", "under 150", "162", "171", "188", "H"),
    { ...row(cell({ colspan: 7 }, i("Blood count"))), shade: "#F2F2F2" },
    lab("Hemoglobin", "g/dL", "12.0 to 15.5", "12.9", "12.6", "12.4"),
    lab("Ferritin", "ng/mL", "15 to 150", "48", "44", "51"),
  ),
  h(1, "5. Vital signs"),
  table(
    { label: "Table 4.", caption: ["Vital signs by visit"], layout: { rules: "booktabs", align: "lrrrrr", widths: [1.6, 1.3, 1, 1, 1, 1] } },
    hrow(b("Visit"), b("Blood pressure (mmHg)"), b("Pulse (per min)"), b("Weight (kg)"), b("BMI (kg/m²)"), b("SpO₂ (%)")),
    row("12 February 2026", "142/86", "76", "81.4", "31.0", "97"),
    row("20 May 2026", "138/84", "74", "82.0", "31.2", "98"),
    row("14 August 2026", "136/82", "78", "82.9", "31.6", "97"),
    row("12 November 2026", "144/88", "80", "83.6", "31.8", "97"),
  ),
  h(1, "6. Visit notes"),
  h(2, "12 November 2026, follow-up visit"),
  p(b("Reason for visit. "), "Follow-up of diabetes after the laboratory results of 5 November. The patient reports two episodes of shakiness and sweating before lunch in October; both went away after she drank juice. She has not checked her blood sugar at home since August because her meter broke."),
  p(b("Examination. "), "Alert and comfortable. Heart sounds regular, no murmur. Lungs clear. No swelling of the ankles. Foot examination: skin intact, pulses present, sensation to the 10 g monofilament normal at all ten sites."),
  p(b("Assessment. "), "Type 2 diabetes above target (HbA1c 8.2%, up from 7.1% in February) with likely low blood sugar from glipizide. Kidney function is falling slowly (eGFR 58, then 55, then 52) and the urine albumin is rising (41, then 56, then 74 mg/g). Blood pressure is above the target of 130/80."),
  p(b("Plan. "), "Stop glipizide. Start empagliflozin 10 mg each morning, which lowers blood sugar without causing low blood sugar by itself and slows kidney disease. Explained the signs of a urinary or genital infection and asked her to drink enough water. New glucose meter prescribed. Repeat the kidney tests in 4 weeks."),
  h(2, "14 August 2026, routine visit"),
  p(b("Reason for visit. "), "Routine three-month visit. The patient feels well. She walks 20 minutes on most days and finished physical therapy for the right knee in April; the knee hurts on stairs only."),
  p(b("Assessment and plan. "), "Blood pressure 136/82 on lisinopril 20 mg and amlodipine 5 mg; no change. Asked for laboratory tests before the next visit. Influenza vaccine given in the left arm (lot FL-2291, expires June 2027). Referred to the eye clinic for the yearly retinal examination."),
  h(1, "7. Care plan"),
  list(
    li("1.", b("Diabetes: "), "HbA1c under 7.5% by May 2027."),
    li1("a.", "Check blood sugar before breakfast three days a week and write the result in the booklet."),
    li1("b.", "Dietitian visit on 3 December 2026."),
    li("2.", b("Kidney: "), "repeat creatinine, eGFR, and potassium on 10 December 2026; refer to the kidney clinic if eGFR falls under 45."),
    li("3.", b("Blood pressure: "), "home readings twice a week; raise amlodipine to 10 mg if the average stays above 135/85 in January."),
    li("4.", b("Prevention: "), "retinal examination due; pneumococcal vaccine due in 2027; colon screening done in 2024, next in 2034."),
  ),
  p(i("Next visit: 10 December 2026 at 9:40 with Dr. Solberg. This sample record was written for testing and describes no real person.")),
];

const css = `
@page { size: letter; margin: 0.8in 0.75in 0.85in; @top-right { content: "Marisol Quintero-Vance · HS-0048217"; font: 8.5pt "Liberation Sans", sans-serif; color: #555; } @bottom-left { content: "Harbor Street Family Clinic · Patient Profile"; font: 8.5pt "Liberation Sans", sans-serif; color: #555; } @bottom-right { content: "Page " counter(page) " of " counter(pages); font: 8.5pt "Liberation Sans", sans-serif; color: #555; } }
body { font: 10pt/1.4 "Liberation Sans", sans-serif; color: #111; }
p.title { font: bold 22pt/1.2 "Liberation Sans", sans-serif; margin: 0 0 2pt; }
p.role-subtitle { font: 9.5pt "Liberation Sans", sans-serif; text-align: center; color: #444; border-bottom: 1.5px solid #2f5d3a; padding-bottom: 5pt; margin: 0 0 10pt; }
h1 { font: bold 13pt "Liberation Sans", sans-serif; color: #2f5d3a; margin: 12pt 0 5pt; break-after: avoid; }
h2 { font: bold 11pt "Liberation Sans", sans-serif; margin: 9pt 0 4pt; break-after: avoid; }
p { margin: 0 0 6pt; }
table { width: 100%; margin: 4pt 0 8pt; }
table.grid th, table.grid td { border: 0.75px solid #777; padding: 3pt 5pt; }
th { text-align: left; }
.caption { font: bold 9.5pt "Liberation Sans", sans-serif; text-align: left; margin: 6pt 0 2pt; }
tr { break-inside: avoid; }
p.footnote { font-size: 8.5pt; border-top: 0.75px solid #777; padding-top: 4pt; margin-top: 16pt; }
`;

export const patient: Spec = {
  name: "patient",
  title: "Patient Profile",
  category: "report",
  blocks,
  renderings: {
    html: { css, bands: { top: 50, bottom: 52 } },
    docx: {
      font: "Arial",
      size: 10,
      headingFont: "Arial",
      headingColor: "2F5D3A",
      headingSizes: { 0: 22, 1: 13, 2: 11 },
      after: 6,
      header: { right: "Marisol Quintero-Vance · HS-0048217" },
      footer: { left: "Harbor Street Family Clinic · Patient Profile", right: "{PAGE}" },
      bands: { top: 60, bottom: 60 },
    },
  },
  notes: "A made-up patient record. The details grid has no header row: a label cell beside its value, two pairs a row, and one value across three columns. The laboratory table names its groups in shaded rows across all seven columns and sets abnormal results in bold.",
};
