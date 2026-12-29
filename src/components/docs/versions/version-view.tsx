"use client";

import type { Editor } from "@tiptap/react";
import { DOMSerializer } from "@tiptap/pm/model";
import katex from "katex";
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { useAuthor } from "@/components/collab/collab-context";
import { useLang, useT } from "@/components/lang-provider";
import { MoreHorizIcon } from "@/components/docs/icons";
import { importedOf, type FigureMediaView } from "@/components/docs/insert/figure";
import { ArrowBackIcon, ArrowDownIcon, ArrowUpIcon } from "@/components/docs/insert/icons";
import { flushDocument } from "@/components/docs/layer/flush";
import { DropdownPanel, MenuItem } from "@/components/docs/menu";
import { pageFrame, pagelessWidth, scrollParent } from "@/components/docs/page/geometry";
import { pageStore, useDrawnSetup, usePageState } from "@/components/docs/page/store";
import { DialogButton } from "@/components/docs/toolbar/dialog";
import { namedStyleSheet, STYLE_BASE_ATTR, styleBaseOf, withStyleBase } from "@/components/docs/toolbar/styles";
import { CHANGE_VAR, markChanges } from "@/components/docs/versions/diff";
import { api, ApiError } from "@/lib/api";
import { setVersionsOpen } from "@/lib/assistant/side-chat-open";
import type { PageSetup, RichNode } from "@/lib/docs/schema";
import { KATEX_MACROS } from "@/lib/katex";
import { personColor, type Person } from "@/lib/person";

// Version history (SPEC.md §29), Google Docs' view: the top bar, the version
// drawn read-only on its page, and the panel of versions.

type Version = { id: string; rev: number; savedAt: string; userId: string | null; name: string | null };
/** One row of the history (SPEC.md §12): who changed a paragraph, and when. */
type Edit = { blockId: string; userId: string; at: string };
type History = { current: Omit<Version, "id" | "name">; versions: Version[]; edits?: Edit[]; people: Record<string, Person> };
/** A row of the list: a kept version, or the live document (id ""). */
type Entry = Version & { current: boolean };

const SCOPE = 'html .docs-prose[data-docs-styles="version"]';
/** A pane narrower than this stacks the list under the page. */
const NARROW_BELOW = 600;

function entriesOf(history: History): Entry[] {
  const kept = history.versions.map((v, i) => ({ ...v, current: i === 0 && v.rev === history.current.rev }));
  return kept[0]?.current ? kept : [{ ...history.current, id: "", name: null, current: true }, ...kept];
}

/** A save stamps the version a moment after its history rows. */
const SAVE_SLACK_MS = 5000;

/** The history rows of one version: the edits after the version before it,
    up to its own save; the live document's run to now. Oldest first. */
function editsOf(history: History, entry: Entry, prior: Entry | undefined): Edit[] {
  const from = prior ? new Date(prior.savedAt).getTime() + SAVE_SLACK_MS : -Infinity;
  const to = entry.current ? Infinity : new Date(entry.savedAt).getTime() + SAVE_SLACK_MS;
  return (history.edits ?? [])
    .filter((e) => {
      const at = new Date(e.at).getTime();
      return at > from && at <= to;
    })
    .reverse();
}

/** The changes drawn in the page, in reading order: each a run of changed
    words with no unchanged word between them. */
function changeRuns(root: HTMLElement): HTMLElement[][] {
  const runs: HTMLElement[][] = [];
  let run: HTMLElement[] | null = null;
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    const mark = node.parentElement?.closest<HTMLElement>(`[style*="${CHANGE_VAR}"]`);
    if (mark) {
      if (!run) runs.push((run = []));
      if (!run.includes(mark)) run.push(mark);
    } else if ((node.nodeValue ?? "").trim()) {
      run = null;
    }
  }
  return runs;
}

const dayOf = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();

/** The pane the page editor scrolls in: the view covers it, not the app. */
function usePaneRect(editor: Editor) {
  const [rect, setRect] = useState<{ top: number; left: number; width: number; height: number } | null>(null);
  useLayoutEffect(() => {
    const pane = scrollParent(editor.view.dom);
    if (!pane) return;
    const measure = () => {
      const r = pane.getBoundingClientRect();
      setRect({ top: r.top, left: r.left, width: r.width, height: r.height });
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(pane);
    window.addEventListener("resize", measure);
    return () => {
      observer.disconnect();
      window.removeEventListener("resize", measure);
    };
  }, [editor]);
  return rect;
}

export function VersionView({
  editor,
  documentId,
  pageSetup,
  canEdit,
  onClose,
}: {
  editor: Editor;
  documentId: string;
  pageSetup: PageSetup;
  canEdit: boolean;
  onClose: () => void;
}) {
  const t = useT();
  const lang = useLang();
  const authorOf = useAuthor();
  const store = pageStore(editor, documentId, pageSetup);
  // A version draws as the page does.
  const setup = useDrawnSetup(store);
  const textWidth = usePageState(store, (s) => s.textWidth);
  const rect = usePaneRect(editor);
  // The notes tray folds while the view is open, so the page has the room.
  useEffect(() => {
    setVersionsOpen(true);
    return () => setVersionsOpen(false);
  }, []);
  const [live] = useState(() => editor.getJSON() as RichNode);
  const [history, setHistory] = useState<History | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [selected, setSelected] = useState("");
  const [texts, setTexts] = useState<Record<string, RichNode>>({});
  const [namedOnly, setNamedOnly] = useState(false);
  const [showChanges, setShowChanges] = useState(true);
  // The changes drawn in the page, and the one the arrows stand on.
  const [runs, setRuns] = useState<HTMLElement[][]>([]);
  const [at, setAt] = useState(-1);
  const [naming, setNaming] = useState<string | null>(null);
  const [menu, setMenu] = useState<string | null>(null);
  // The version ⋯ › Restore this version picked: it restores once that
  // version's text is in. Another pick clears the wish.
  const restoreWanted = useRef<string | null>(null);
  const menuAnchor = useRef<HTMLButtonElement | null>(null);
  const rootRef = useRef<HTMLDivElement>(null);
  const proseRef = useRef<HTMLDivElement>(null);
  const styleRef = useRef<HTMLStyleElement>(null);
  const fetching = useRef(new Set<string>());

  const fail = useCallback((err: unknown) => setError(err instanceof Error ? err.message : t("common.requestFailed")), [t]);
  const read = useCallback(
    async <T,>(path: string): Promise<T> => {
      const res = await fetch(path);
      if (!res.ok) throw new Error(t("common.requestFailedStatus", { status: res.status }));
      return (await res.json()) as T;
    },
    [t],
  );
  // Only the latest list lands: an older one answering later (the view's
  // first load, still out when a version is named) never covers it.
  const loads = useRef(0);
  const load = useCallback(() => {
    const n = ++loads.current;
    return read<History>(`/api/documents/${documentId}/versions`).then((h) => {
      if (n === loads.current) setHistory(h);
    }, fail);
  }, [documentId, read, fail]);
  // The typing waiting to be saved is saved first, so the list holds it.
  useEffect(() => {
    void flushDocument(documentId).then(load);
  }, [documentId, load]);
  // The view takes the focus from the page once it stands over it.
  const placed = rect !== null;
  useEffect(() => {
    if (placed) rootRef.current?.focus();
  }, [placed]);
  // Escape closes the view as Back does. An open menu or dialog takes its
  // own Escape first, and a version's name field puts its old name back.
  const closeRef = useRef(onClose);
  useEffect(() => {
    closeRef.current = onClose;
  });
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || e.defaultPrevented || e.isComposing) return;
      if (document.querySelector("[data-docs-menu], [role='dialog']")) return;
      if (e.target instanceof HTMLInputElement && rootRef.current?.contains(e.target)) return;
      e.preventDefault();
      closeRef.current();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, []);

  const entries = history ? entriesOf(history) : [];
  const index = Math.max(0, entries.findIndex((e) => e.id === selected));
  const entry: Entry | undefined = entries[index];
  const prior: Entry | undefined = entries[index + 1];
  const textOf = (e: Entry) => (e.current ? live : texts[e.id]);
  const doc = entry && textOf(entry);
  const before = showChanges && prior ? textOf(prior) : null;

  // The versions the page needs: the one shown, and the one before it.
  const wantedKey = [entry, showChanges ? prior : undefined].flatMap((e) => (e && !e.current ? [e.id] : [])).join(" ");
  useEffect(() => {
    for (const id of wantedKey.split(" ").filter(Boolean)) {
      if (fetching.current.has(id)) continue;
      fetching.current.add(id);
      read<{ richText: RichNode; figures?: Record<string, FigureMediaView> }>(`/api/documents/${documentId}/versions/${id}`).then(
        (body) => {
          // The page holds the media of the text as it stands (SPEC.md
          // §30); a version's figure objects bring their own, which stay
          // for Restore.
          const figures = importedOf(editor)?.figures;
          for (const [mediaId, view] of Object.entries(body.figures ?? {})) {
            if (figures && !Object.hasOwn(figures, mediaId)) figures[mediaId] = view;
          }
          setTexts((all) => ({ ...all, [id]: body.richText }));
        },
        fail,
      );
    }
  }, [wantedKey, documentId, read, fail, editor]);

  const person = (userId: string | null) => (userId ? (history?.people[userId] ?? authorOf(userId)) : undefined);
  const colorOfPerson = (userId: string | null) => person(userId)?.color ?? personColor(userId ?? "");
  const colorOf = (e: Entry) => colorOfPerson(e.userId);
  // Who changed each paragraph of the version shown: the last person to
  // change it since the version before. A change with no history row (a
  // version from before the rows named their person) is its saver's.
  const editsKey = history && entry ? editsOf(history, entry, prior).map((e) => `${e.blockId}:${e.userId}`).join(" ") : "";
  const color = `${entry ? colorOf(entry) : ""} ${editsKey
    .split(" ")
    .filter(Boolean)
    .map((pair) => `${pair.split(":")[0]}:${colorOfPerson(pair.split(":")[1])}`)
    .join(" ")}`;
  /** Everyone who changed something in a version, its saver first. */
  const peopleOf = (e: Entry, i: number): string[] => {
    const ids = history ? editsOf(history, e, entries[i + 1]).map((x) => x.userId) : [];
    return [...new Set([...(e.userId ? [e.userId] : []), ...ids])];
  };

  // The version as the page draws it, its changes marked when they show; a
  // copy with no paragraph index ids, so nothing takes it for the page's text.
  const ready = Boolean(doc) && before !== undefined;
  useLayoutEffect(() => {
    const el = proseRef.current;
    if (!el || !doc || before === undefined) return;
    const schema = editor.schema;
    try {
      // A version kept before the document named its base draws on the
      // base the page draws with.
      const node = schema.nodeFromJSON(withStyleBase(doc, styleBaseOf(editor.state.doc)));
      // The oldest version has nothing before it to show changes against.
      const [fallback, ...pairs] = color.split(" ");
      const byBlock = new Map(pairs.filter(Boolean).map((pair) => [pair.slice(0, pair.indexOf(":")), pair.slice(pair.indexOf(":") + 1)]));
      const shown =
        showChanges && before
          ? markChanges(schema, node, schema.nodeFromJSON(before), (blockId) => (blockId && byBlock.get(blockId)) || fallback)
          : node;
      const html = DOMSerializer.fromSchema(schema).serializeFragment(shown.content);
      html.querySelectorAll("[data-block-id]").forEach((n) => n.removeAttribute("data-block-id"));
      // A blank line is as tall as a line, as the page editor draws it: a
      // paragraph with no words gets the line break the editor gives it.
      html.querySelectorAll("p, h1, h2, h3, h4, h5, h6").forEach((n) => {
        if (!n.firstChild) n.appendChild(document.createElement("br"));
      });
      html.querySelectorAll<HTMLElement>("[data-latex]").forEach((n) =>
        katex.render(n.dataset.latex ?? "", n, {
          displayMode: n.dataset.type === "block-math",
          throwOnError: false,
          macros: { ...KATEX_MACROS },
        }),
      );
      el.replaceChildren(html);
      // The changes, counted as the page draws them; the page opens on the
      // first one.
      const found = showChanges && before ? changeRuns(el) : [];
      setRuns(found);
      setAt(found.length > 0 ? 0 : -1);
      if (styleRef.current) styleRef.current.textContent = namedStyleSheet(node, SCOPE);
    } catch {
      // A version the editor's schema no longer reads.
      el.replaceChildren();
      setRuns([]);
      setAt(-1);
    }
  }, [editor, doc, before, showChanges, color]);

  // The change the arrows stand on is drawn on a band and scrolled into view.
  useEffect(() => {
    const run = runs[at];
    if (!run) return;
    for (const el of run) el.classList.add("docs-versions-change-at");
    run[0].scrollIntoView({ block: "center" });
    return () => {
      for (const el of run) el.classList.remove("docs-versions-change-at");
    };
  }, [runs, at]);
  const step = (by: number) => setAt((n) => (runs.length === 0 ? -1 : (n + by + runs.length) % runs.length));

  const locale = lang === "zh" ? "zh-CN" : undefined;
  const thisYear = new Date().getFullYear();
  const dateOf = (d: Date) =>
    d.toLocaleDateString(locale, { month: "long", day: "numeric", year: d.getFullYear() === thisYear ? undefined : "numeric" });
  const timeOf = (iso: string) => {
    const d = new Date(iso);
    return t("docsVersions.dateTime", { date: dateOf(d), time: d.toLocaleTimeString(locale, { hour: "numeric", minute: "2-digit" }) });
  };
  const groupOf = (iso: string) => {
    const d = new Date(iso);
    const days = Math.round((dayOf(new Date()) - dayOf(d)) / 86_400_000);
    return days === 0 ? t("docsVersions.today") : days === 1 ? t("docsVersions.yesterday") : dateOf(d);
  };

  const saveName = async (e: Entry, value: string) => {
    setNaming(null);
    const name = value.trim();
    if (name === (e.name ?? "")) return;
    try {
      if (e.id) await api(`/api/documents/${documentId}/versions/${e.id}`, "PATCH", { name: name || null });
      else if (name) {
        if (!(await flushDocument(documentId))) throw new Error(t("docsVersions.notSaved"));
        await api(`/api/documents/${documentId}/versions`, "POST", { name });
      }
      await load();
    } catch (err) {
      fail(err);
    }
  };

  // Restore this version, at once: the text on screen is saved and kept as
  // a version first, then the version's text becomes the document's, one
  // change to undo (Ctrl+Z), and the replaced text is the newest version in
  // the list. When the text cannot be kept (offline, a refused save),
  // nothing is restored: the page keeps its text and the panel says why.
  const [restoring, setRestoring] = useState(false);
  const restore = async () => {
    if (!doc || restoring) return;
    setRestoring(true);
    setError(null);
    try {
      if (!(await flushDocument(documentId))) throw new Error("not saved");
      if (!editor.isEmpty) {
        await api(`/api/documents/${documentId}/versions`, "POST", {}).catch((err: unknown) => {
          // A text with no words has nothing to keep.
          const empty = err instanceof ApiError && (err.detail as { reason?: string } | null)?.reason === "empty";
          if (!empty) throw err;
        });
      }
    } catch {
      setError(t("docsVersions.restoreNotKept"));
      setRestoring(false);
      return;
    }
    if (editor.isDestroyed) return;
    const node = editor.schema.nodeFromJSON(doc);
    const tr = editor.state.tr.replaceWith(0, editor.state.doc.content.size, node.content);
    for (const [name, value] of Object.entries(node.attrs)) {
      // A version that names no base keeps the base the page draws with.
      if (name === STYLE_BASE_ATTR && value == null) continue;
      tr.setDocAttribute(name, value);
    }
    editor.view.dispatch(tr);
    onClose();
    editor.commands.focus("start");
  };
  const restoreRef = useRef(restore);
  useEffect(() => {
    restoreRef.current = restore;
  });
  const shownId = entry?.id;
  useEffect(() => {
    if (!restoreWanted.current || !doc || shownId !== restoreWanted.current) return;
    restoreWanted.current = null;
    void restoreRef.current();
  }, [shownId, doc]);
  const pick = (id: string) => {
    restoreWanted.current = null;
    setSelected(id);
  };

  if (!rect) return null;
  const frame = pageFrame(setup);
  // A narrow pane (a phone) stacks the list under the page, each the pane's
  // width; a wider one has the panel at the right.
  const narrow = rect.width < NARROW_BELOW;
  const panelWidth = narrow ? undefined : Math.min(320, rect.width / 2);
  const canvasWidth = rect.width - (panelWidth ?? 0);
  // The page fits the canvas, down to half its size (on a narrow pane, down
  // to the pane's width); a narrower canvas scrolls.
  const fit = (canvasWidth - (narrow ? 24 : 64)) / frame.width;
  const scale = Math.min(1, narrow ? fit : Math.max(0.5, fit));
  // What the page is an import of, as the page editor's shell says it.
  const importKind = editor.view.dom.closest(".docs-shell")?.getAttribute("data-import") ?? undefined;
  const white = setup.pageless || /^#f{3}(f{3})?$/i.test(setup.color);
  const pageStyle: React.CSSProperties = setup.pageless
    ? { width: pagelessWidth(canvasWidth, 1, textWidth) }
    : {
        width: frame.width,
        minHeight: frame.height,
        padding: `${frame.top}px ${frame.right}px ${frame.bottom}px ${frame.left}px`,
        background: white ? undefined : setup.color,
        ...(white ? {} : { "--docs-ground": setup.color }),
        zoom: scale < 1 ? scale : undefined,
      };
  const visible = namedOnly ? entries.filter((e) => e.current || e.name) : entries;
  const menuEntry = entries.find((e) => e.id === menu);
  const restorable = canEdit && entry && !entry.current;

  return (
    <div
      ref={rootRef}
      tabIndex={-1}
      className="docs-versions"
      data-narrow={narrow || undefined}
      data-edit-control
      style={{ top: rect.top, left: rect.left, width: rect.width, height: rect.height }}
    >
      <div className="docs-versions-main">
        <div className="docs-versions-bar">
          <button
            type="button"
            className="docs-icon-btn"
            aria-label={t("docsVersions.back")}
            data-tip={t("docsVersions.back")}
            onClick={onClose}
          >
            <ArrowBackIcon size={24} />
          </button>
          {entry && (
            <div className="docs-versions-heading">
              <div className="docs-versions-heading-title">{entry.name ?? timeOf(entry.savedAt)}</div>
              {entry.name && <div className="docs-versions-heading-time">{timeOf(entry.savedAt)}</div>}
            </div>
          )}
          {showChanges && prior && ready && (
            <div className="docs-versions-edits" data-version-edits={runs.length}>
              <span>{t(runs.length === 1 ? "docsVersions.totalEdit" : "docsVersions.totalEdits", { n: runs.length })}</span>
              <button
                type="button"
                className="docs-icon-btn"
                aria-label={t("docsVersions.previousEdit")}
                data-tip={t("docsVersions.previousEdit")}
                disabled={runs.length === 0}
                onClick={() => step(-1)}
              >
                <ArrowUpIcon size={20} />
              </button>
              <button
                type="button"
                className="docs-icon-btn"
                aria-label={t("docsVersions.nextEdit")}
                data-tip={t("docsVersions.nextEdit")}
                disabled={runs.length === 0}
                onClick={() => step(1)}
              >
                <ArrowDownIcon size={20} />
              </button>
            </div>
          )}
          {restorable && (
            <DialogButton primary disabled={restoring} onClick={() => void restore()}>
              {t("docsVersions.restore")}
            </DialogButton>
          )}
        </div>
        <div className="docs-versions-canvas">
          {ready ? (
            <article className="docs-versions-page" data-pageless={setup.pageless || undefined} data-white={white || undefined} style={pageStyle}>
              <style ref={styleRef} />
              {/* The page editor's shell by name, so the rules a page draws
                  with (a table's header cells, an import's headings) draw a
                  version too. */}
              <div className="docs-shell docs-versions-shell" data-import={importKind}>
                <div ref={proseRef} className="docs-prose" data-docs-styles="version" />
              </div>
            </article>
          ) : (
            !error && <p className="docs-versions-status">{t("common.loading")}</p>
          )}
        </div>
      </div>
      <aside className="docs-versions-panel" style={{ width: panelWidth }}>
        <h2 className="docs-versions-panel-title">{t("docsVersions.versionHistory")}</h2>
        <label className="docs-versions-check">
          <input type="checkbox" checked={namedOnly} onChange={(e) => setNamedOnly(e.target.checked)} />
          {t("docsVersions.namedOnly")}
        </label>
        {error && <p className="docs-versions-error">{error}</p>}
        <div className="docs-versions-list">
          {visible.map((e, i) => {
            const group = groupOf(e.savedAt);
            const who = peopleOf(e, entries.indexOf(e)).flatMap((id) => {
              const p = person(id);
              return p ? [{ id, name: p.name }] : [];
            });
            return (
              <div key={e.id || "current"}>
                {(i === 0 || groupOf(visible[i - 1].savedAt) !== group) && <div className="docs-versions-day">{group}</div>}
                <div className={`docs-versions-tile${e.id === entry?.id ? " docs-versions-tile-selected" : ""}`}>
                  {naming === e.id ? (
                    <input
                      autoFocus
                      className="docs-tb-field docs-versions-name"
                      defaultValue={e.name ?? ""}
                      maxLength={100}
                      aria-label={t("docsVersions.nameThis")}
                      onBlur={(ev) => void saveName(e, ev.currentTarget.value)}
                      onKeyDown={(ev) => {
                        if (ev.key === "Enter") ev.currentTarget.blur();
                        else if (ev.key === "Escape") {
                          ev.currentTarget.value = e.name ?? "";
                          ev.currentTarget.blur();
                        }
                      }}
                    />
                  ) : (
                    <button type="button" className="docs-versions-pick" onClick={() => pick(e.id)}>
                      {e.name ?? timeOf(e.savedAt)}
                    </button>
                  )}
                  {e.name && <div className="docs-versions-note">{timeOf(e.savedAt)}</div>}
                  {e.current && <div className="docs-versions-note docs-versions-current">{t("docsVersions.current")}</div>}
                  {who.map((p) => (
                    <div key={p.id} className="docs-versions-author" data-version-person={p.id}>
                      <span className="docs-versions-dot" style={{ background: colorOfPerson(p.id) }} />
                      {p.name}
                    </div>
                  ))}
                  {canEdit && (
                    <button
                      type="button"
                      className="docs-icon-btn docs-versions-more"
                      aria-label={t("docsVersions.moreActions")}
                      data-tip={t("docsVersions.moreActions")}
                      aria-expanded={menu === e.id}
                      onClick={(ev) => {
                        menuAnchor.current = ev.currentTarget;
                        setMenu(menu === e.id ? null : e.id);
                      }}
                    >
                      <MoreHorizIcon size={20} />
                    </button>
                  )}
                </div>
              </div>
            );
          })}
        </div>
        <label className="docs-versions-check docs-versions-foot">
          <input type="checkbox" checked={showChanges} onChange={(e) => setShowChanges(e.target.checked)} />
          {t("docsVersions.showChanges")}
        </label>
      </aside>
      <DropdownPanel open={menuEntry !== undefined} anchorRef={menuAnchor} onClose={() => setMenu(null)} placement="below-right" className="docs-menu-plain">
        {menuEntry && !menuEntry.current && (
          <MenuItem
            onSelect={() => {
              setSelected(menuEntry.id);
              setMenu(null);
              restoreWanted.current = menuEntry.id;
            }}
          >
            {t("docsVersions.restore")}
          </MenuItem>
        )}
        <MenuItem
          onSelect={() => {
            setNaming(menu);
            setMenu(null);
          }}
        >
          {t("docsVersions.nameThis")}
        </MenuItem>
      </DropdownPanel>
    </div>
  );
}
