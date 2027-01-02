from reportlab.lib.pagesizes import letter
from reportlab.platypus import SimpleDocTemplate, Paragraph, Spacer, Table, TableStyle, PageBreak
from reportlab.lib.styles import getSampleStyleSheet
from reportlab.lib import colors
from reportlab.graphics.shapes import Drawing, Rect, String
import sys
st = getSampleStyleSheet()
doc = SimpleDocTemplate(sys.argv[1], pagesize=letter)
P = lambda t: Paragraph(t, st["BodyText"])
story = [Paragraph("Housing Supply and Interest Rates", st["Title"]),
 P("Higher interest rates slow the housing market within months. Buyers face larger monthly payments, so demand for new homes falls and builders delay projects that were planned during cheaper credit."),
 Spacer(1, 10),
 P("Supply responds far more slowly than demand. A new apartment block takes about two years from permit to completion, which means the homes finished today reflect decisions made under very different conditions."),
 Spacer(1, 10),
 Paragraph("The lock-in effect", st["Heading2"]),
 P("Owners with a fixed mortgage at three percent refuse to sell when the market rate is seven percent. This lock-in effect removes existing homes from the market and keeps prices high even as sales volume collapses."),
 Spacer(1, 10),
 P("Rental markets absorb the households that cannot buy. Rents rise fastest in cities where zoning rules already limit construction, and vacancy rates fall below four percent in most coastal metros."),
 Spacer(1, 14)]
d = Drawing(400, 150)
for i, (h, lab) in enumerate([(40, "2021"), (70, "2022"), (120, "2023"), (95, "2024")]):
    d.add(Rect(40 + i * 85, 20, 50, h, fillColor=colors.HexColor("#4a7fb5")))
    d.add(String(50 + i * 85, 5, lab, fontSize=10))
d.add(String(120, 138, "Mortgage rate index by year", fontSize=11))
story += [d, Spacer(1, 14),
 Table([["Metro", "Vacancy", "Rent growth"], ["Boston", "3.1%", "6.4%"], ["Austin", "7.8%", "-2.0%"], ["Seattle", "3.9%", "5.1%"]],
       style=TableStyle([("GRID", (0, 0), (-1, -1), 0.5, colors.grey), ("BACKGROUND", (0, 0), (-1, 0), colors.lightgrey)])),
 PageBreak(),
 Paragraph("Policy options", st["Heading2"]),
 P("Zoning reform is the cheapest lever a city controls. Allowing four units on any residential lot raised permits by a third in Minneapolis within three years of the change."),
 Spacer(1, 10),
 P("Subsidies for buyers raise demand without adding supply, so they mostly lift prices. Economists across the spectrum prefer direct support for construction or vouchers that follow the renter.")]
doc.build(story)
