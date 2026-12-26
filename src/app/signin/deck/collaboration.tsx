"use client";

import { useReducer, useRef } from "react";
import { PersonBadge } from "@/components/collab/person-badge";
import { CheckIcon, ChevronDownIcon, MicIcon, ReplyIcon, TrashIcon } from "@/components/icons";
import type { Person } from "@/lib/person";
import { AppHeader, CardHead, DANIEL, MAYA, Workspace } from "./app";
import { PaperArticle, type PassageId } from "./paper";
import { TourCursor, TourStage, useTour, type Director } from "./tour";

// The Collaboration screen of the tour: Share, an email, Add; the
// collaborator's badge shows in the header; the cursor opens a comment, reads
// the collaborator's reply, and replies.

const EMAIL = "daniel@example.com";
const COMMENT = "Is this better than the older models?";
const THEIRS = "Yes, by over 2 BLEU. Table 2 has the numbers.";
const REPLY = "Thanks. It goes in the essay.";

type State = { share: boolean; field: "email" | "reply" | null; email: string; added: boolean; here: boolean; card: boolean; composing: boolean; reply: string; sent: boolean; pressed: string | null };
const FIRST: State = { share: false, field: null, email: "", added: false, here: false, card: false, composing: false, reply: "", sent: false, pressed: null };
const LAST: State = { ...FIRST, added: true, here: true, card: true, sent: true, reply: REPLY };
const reduce = (s: State, p: Partial<State>): State => ({ ...s, ...p });

const MARKS: PassageId[] = ["highlight", "simplify", "comment"];

export function CollaborationFrame({ active, onDone }: { active: boolean; onDone: () => void }) {
  const stage = useRef<HTMLDivElement>(null);
  const cursor = useRef<HTMLDivElement>(null);
  const [s, set] = useReducer(reduce, FIRST);

  const script = async (d: Director) => {
    await d.sleep(700);
    await d.press("share", {}, () => set({ pressed: "share" }));
    set({ share: true, pressed: null });
    await d.drawn();
    await d.sleep(500);
    await d.press("email", { ax: 0.3 }, () => set({ field: "email" }));
    await d.type(EMAIL, (email) => set({ email }), 42);
    await d.sleep(200);
    await d.press("invite");
    set({ added: true, field: null, email: "" });
    await d.sleep(1300);
    await d.press("share", {}, () => set({ pressed: "share" }));
    set({ share: false, pressed: null });
    await d.sleep(400);
    set({ here: true });
    await d.sleep(1000);
    await d.press("chip-comment");
    set({ card: true });
    await d.sleep(1300);
    await d.press("reply");
    set({ composing: true, field: "reply" });
    await d.drawn();
    await d.type(REPLY, (reply) => set({ reply }), 40);
    await d.sleep(200);
    await d.press("reply-send");
    set({ composing: false, field: null, sent: true });
    await d.sleep(2400);
  };

  useTour(active, stage, cursor, script, () => set(FIRST), () => set(LAST), onDone);

  return (
    <TourStage stageRef={stage} label="Collaboration">
      <Workspace header={<AppHeader person={s.here ? DANIEL : null} pressed={s.pressed} />}>
        <PaperArticle marks={MARKS} open={s.card ? "comment" : null} left={s.card ? 12 : 124} />
        {s.card && (
          <div className="kind-card bubble-in absolute top-[270px] right-2 z-40 flex w-[260px] flex-col rounded-[20px] border bg-card p-4 shadow-float" style={{ ["--kind" as string]: "var(--kind-comment)" }}>
            <CardHead kind="comment">
              <span className="flex size-6 items-center justify-center text-sand-600">
                <TrashIcon size={13} />
              </span>
              <span className="flex size-6 items-center justify-center text-sand-600">
                <CheckIcon size={14} />
              </span>
            </CardHead>
            <span className="rounded-xl bg-sand-100 px-2.5 py-2 text-[13px]">{COMMENT}</span>
            <div className="mt-2.5 flex flex-col gap-2 border-t border-line pt-2.5">
              <Reply person={DANIEL} when="10:46 AM" text={THEIRS} />
              {s.sent && <Reply person={MAYA} when="10:48 AM" text={REPLY} />}
              {s.composing ? (
                <span className="flex items-end gap-1.5">
                  <span className="min-w-0 flex-1 rounded-2xl bg-sand-100 px-3 py-1.5 text-[12.5px]">
                    <span className="si-t-caret">{s.reply}</span>
                  </span>
                  <span className="flex size-7 items-center justify-center text-sand-600">
                    <MicIcon size={13} />
                  </span>
                  <span data-t="reply-send" className="rounded-full bg-clay px-3 py-1.5 text-[11px] font-semibold text-clay-fg">
                    Send
                  </span>
                </span>
              ) : (
                <span data-t="reply" className="flex w-fit items-center gap-1.5 rounded-full border border-sand-300 bg-card px-3 py-1 text-[12.5px] font-semibold text-sand-800">
                  <ReplyIcon size={13} />
                  Reply
                </span>
              )}
            </div>
          </div>
        )}
      </Workspace>

      {s.share && (
        <div className="menu-in absolute top-[62px] right-[190px] z-[60] w-[380px] rounded-2xl bg-card p-4 shadow-float">
          <p className="text-xs text-sand-600">Collaborators open this project from their own account. Editors change it like you do; viewers read only.</p>
          <div className="mt-3 flex gap-1.5">
            <span data-t="email" className="min-w-0 flex-1 truncate rounded-full bg-sand-100 px-3.5 py-1.5 text-[13px]">
              {s.field === "email" ? <span className="si-t-caret">{s.email}</span> : <span className="text-sand-500">email@example.com</span>}
            </span>
            <span className="flex items-center gap-1 rounded-full bg-sand-100 px-3 py-1.5 text-[13px]">
              Editor
              <ChevronDownIcon size={11} />
            </span>
            <span data-t="invite" className={`rounded-full bg-clay px-3.5 py-1.5 text-[13px] font-semibold text-clay-fg${s.email ? "" : " opacity-40"}`}>
              Add
            </span>
          </div>
          <div className="mt-3 flex flex-col gap-2">
            <Member person={MAYA} email="maya@example.com" role="Owner" />
            {s.added && (
              <div className="si-t-rise">
                <Member person={DANIEL} email={EMAIL} role="Editor" />
              </div>
            )}
          </div>
        </div>
      )}
      <TourCursor cursorRef={cursor} />
    </TourStage>
  );
}

function Member({ person, email, role }: { person: Person; email: string; role: string }) {
  return (
    <div className="flex items-center gap-2.5">
      <PersonBadge person={person} size={26} />
      <span className="min-w-0 flex-1 leading-tight">
        <span className="block text-[13px] font-semibold">{person.name}</span>
        <span className="block text-[11px] text-sand-500">{email}</span>
      </span>
      <span className="text-[11px] text-sand-500">{role}</span>
    </div>
  );
}

function Reply({ person, when, text }: { person: Person; when: string; text: string }) {
  return (
    <div className="si-t-fade flex items-start gap-2">
      <PersonBadge person={person} size={16} />
      <div className="min-w-0 flex-1">
        <div className="flex items-baseline gap-2">
          <span className="text-[11px] font-semibold text-sand-700">{person.name}</span>
          <span className="text-[10px] text-sand-500">{when}</span>
          <span className="ml-auto text-[10px] font-semibold text-sand-500">Resolve</span>
        </div>
        <p className="text-[12.5px] leading-relaxed">{text}</p>
      </div>
    </div>
  );
}
