import { Fragment, type Mark, type Node as PMNode, type Schema } from "@tiptap/pm/model";
import { OBJECT_CHAR } from "@/components/docs/typing/chars";
import { diffSegments } from "@/lib/anchors/remap";

// Show changes in version history (SPEC.md §29): a version against the one
// before it, drawn with the document's own marks, so it keeps the page's look.
// Each change takes the color of the person who made it.

type Paint = (marks: readonly Mark[]) => readonly Mark[];
type Kind = "added" | "removed" | "formatted";

/** The custom property every change's color is written through, so the
    view finds the changes in the page it draws (version-view.tsx). */
export const CHANGE_VAR = "--docs-change";

/** A letter or digit of a word the diff keeps whole: Chinese and Japanese
    characters stand alone. */
const WORD = /[^\s\p{P}\p{S}\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]/u;

const inWord = (s: string, i: number) => i > 0 && i < s.length && WORD.test(s[i - 1]) && WORD.test(s[i]);

/** How much of a replaced stretch the old and new words share at the start
    and at the end, never cutting a word. */
function shared(a: string, b: string): [number, number] {
  let head = 0;
  while (head < a.length && head < b.length && a[head] === b[head]) head++;
  while (head > 0 && (inWord(a, head) || inWord(b, head))) head--;
  let tail = 0;
  while (tail < a.length - head && tail < b.length - head && a[a.length - 1 - tail] === b[b.length - 1 - tail]) tail++;
  while (tail > 0 && (inWord(a, a.length - tail) || inWord(b, b.length - tail))) tail--;
  return [head, tail];
}

/** Every blockId in a node, its own first. */
function ids(node: PMNode): string[] {
  const out: string[] = node.attrs.blockId ? [node.attrs.blockId as string] : [];
  node.descendants((d) => {
    if (d.attrs.blockId) out.push(d.attrs.blockId as string);
  });
  return out;
}

/** The marks of each letter of a paragraph, as one key per letter. */
function lettersMarks(node: PMNode): string[] {
  const out: string[] = [];
  node.forEach((child) => {
    const key = child.marks
      .map((m) => `${m.type.name}:${JSON.stringify(m.attrs)}`)
      .sort()
      .join("|");
    for (let i = 0; i < child.nodeSize; i++) out.push(key);
  });
  return out;
}

/** A node's attributes, its paragraph index id aside. */
const lookOf = (node: PMNode) => JSON.stringify({ ...node.attrs, blockId: null });

/** The version `doc` with its changes since `before` drawn; with no version
    before it, every word is new. `colorOf` answers the color of the person
    who changed a paragraph, by its blockId. */
export function markChanges(
  schema: Schema,
  doc: PMNode,
  before: PMNode | null,
  colorOf: (blockId: string | null) => string,
): PMNode {
  const tint = (kind: Kind, blockId: string | null): Paint => {
    const color = `var(${CHANGE_VAR}, ${colorOf(blockId)})`;
    const extra = kind === "added" ? schema.marks.underline.create() : kind === "removed" ? schema.marks.strike.create() : null;
    return (marks) => {
      const style = marks.find((m) => m.type.name === "textStyle");
      const tinted = schema.marks.textStyle.create({ ...style?.attrs, color }).addToSet(marks);
      return extra ? extra.addToSet(tinted) : tinted;
    };
  };

  // Each paragraph takes the color of the person who changed it; a node
  // with no id of its own takes the color of the node it is in.
  const paint = (node: PMNode, kind: Kind, blockId: string | null = null): PMNode => {
    const id = (node.attrs.blockId as string | null | undefined) ?? blockId;
    if (node.isText) return node.mark(tint(kind, id)(node.marks));
    if (node.isLeaf) return node;
    const out: PMNode[] = [];
    node.forEach((child) => out.push(paint(child, kind, id)));
    return node.copy(Fragment.fromArray(out));
  };

  const words = (node: PMNode) => node.textBetween(0, node.content.size, "", OBJECT_CHAR);

  const inline = (next: PMNode, prev: PMNode): PMNode => {
    const a = words(prev);
    const b = words(next);
    const id = (next.attrs.blockId as string | null | undefined) ?? null;
    const out: PMNode[] = [];
    const take = (node: PMNode, from: number, to: number, kind?: Kind) => {
      if (to > from) node.content.cut(from, to).forEach((child) => out.push(kind ? paint(child, kind, id) : child));
    };
    if (a === b) {
      // The same words: the letters whose format changed take the color,
      // and the whole paragraph when its own look changed (a heading's
      // level, an alignment).
      if (lookOf(next) !== lookOf(prev)) return paint(next, "formatted");
      const was = lettersMarks(prev);
      const now = lettersMarks(next);
      if (was.length !== now.length) return next;
      let from = 0;
      for (let i = 1; i <= now.length; i++) {
        if (i < now.length && (now[i] === was[i]) === (now[from] === was[from])) continue;
        take(next, from, i, now[from] === was[from] ? undefined : "formatted");
        from = i;
      }
      return next.copy(Fragment.fromArray(out));
    }
    for (const seg of diffSegments(a, b)) {
      if (seg.matched) {
        take(next, seg.newStart, seg.newEnd);
        continue;
      }
      const [head, tail] = shared(a.slice(seg.oldStart, seg.oldEnd), b.slice(seg.newStart, seg.newEnd));
      take(next, seg.newStart, seg.newStart + head);
      take(prev, seg.oldStart + head, seg.oldEnd - tail, "removed");
      take(next, seg.newStart + head, seg.newEnd - tail, "added");
      take(next, seg.newEnd - tail, seg.newEnd);
    }
    return next.copy(Fragment.fromArray(out));
  };

  // A node's children against the old node's: each new child pairs with the
  // old child that holds one of its blockIds; an old child left without a
  // pair comes back struck where it stood (an image or a line cannot be
  // struck, so it stays out).
  const children = (next: PMNode, prev: PMNode): PMNode => {
    const owner = new Map<string, number>();
    prev.forEach((child, _, j) => {
      for (const id of ids(child)) owner.set(id, j);
    });
    const used = new Set<number>();
    const pairs: number[] = [];
    next.forEach((child) => {
      const j = ids(child)
        .map((id) => owner.get(id))
        .find((k): k is number => k !== undefined && !used.has(k));
      if (j !== undefined) used.add(j);
      pairs.push(j ?? -1);
    });
    const out: PMNode[] = [];
    let p = 0;
    const gone = (upTo: number) => {
      for (; p < upTo; p++) if (!used.has(p) && !prev.child(p).isLeaf) out.push(paint(prev.child(p), "removed"));
    };
    next.forEach((child, _, i) => {
      const j = pairs[i];
      if (j < 0) {
        out.push(paint(child, "added"));
        return;
      }
      gone(j);
      p = Math.max(p, j + 1);
      out.push(pair(child, prev.child(j)));
    });
    gone(prev.childCount);
    return next.copy(Fragment.fromArray(out));
  };

  const pair = (next: PMNode, prev: PMNode): PMNode => {
    if (next.eq(prev) || next.isLeaf) return next;
    if (next.isTextblock && prev.isTextblock) return inline(next, prev);
    // A paragraph that became a list, or the other way: its words are new.
    if (next.isTextblock || prev.isTextblock || prev.isLeaf) return paint(next, "added");
    return children(next, prev);
  };

  return before ? children(doc, before) : paint(doc, "added");
}
