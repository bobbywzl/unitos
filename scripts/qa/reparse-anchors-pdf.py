# The PDF scripts/qa/reparse-anchors-check.ts re-parses: two pages, paragraphs,
# and one diagram with a caption. Run: python3 scripts/qa/reparse-anchors-pdf.py out.pdf
from reportlab.lib.pagesizes import letter
from reportlab.pdfgen import canvas
import sys
import textwrap
c = canvas.Canvas(sys.argv[1] if len(sys.argv) > 1 else "reparse-anchors.pdf", pagesize=letter)
W,H = letter
def para(y, text, size=11):
    c.setFont("Times-Roman", size)
    for line in textwrap.wrap(text, 92):
        c.drawString(72, y, line); y -= 15
    return y - 8
y = H-80
c.setFont("Times-Bold", 16); c.drawString(72, y, "Introduction to Category Theory and the Yoneda Lemma"); y -= 34
y = para(y, "Category theory studies objects and the arrows between them, and it does so without looking inside the objects. This short note walks through the product of two sets and then states the Yoneda lemma in plain words.")
y = para(y, "What this is actually telling us is that in a Cartesian Product, if we have two functions which each go to one factor, there is one function that goes to the product. We can easily construct a new function h so that both triangles commute.")
# diagram: two rows of boxes and arrows
def box(x, y0, label):
    c.rect(x, y0, 60, 28); c.setFont("Times-Italic", 12); c.drawCentredString(x+30, y0+9, label)
top = y-40
box(270, top, "Z")
c.line(300, top, 200, top-52); c.line(300, top, 400, top-52); c.line(300, top, 300, top-52)
box(170, top-80, "X"); box(270, top-80, "X x Y"); box(370, top-80, "Y")
c.line(270, top-66, 230, top-66); c.line(330, top-66, 370, top-66)
y = top-110
c.setFont("Times-Roman", 10); c.drawCentredString(W/2, y, "Figure 1. The product of X and Y with its two projections."); y -= 30
y = para(y, "The Yoneda lemma says that an object is known by the arrows into it, which is why the Hom functor matters so much here. Each natural transformation out of the Hom functor is fixed by where it sends the identity arrow.")
y = para(y, "While the result may seem rather simple, we can use the logic here to define products in a variety of categories, and the same proof works in each of them without change.")
c.showPage()
y = H-80
y = para(y, "On the second page we restate the claim for groups. A group is a category with one object, and its arrows from that object to itself are exactly the elements of the group.")
y = para(y, "This means that every group is a subgroup of a group of permutations, which is the theorem of Cayley, and the Yoneda lemma gives it to us in two lines.")
c.save()
