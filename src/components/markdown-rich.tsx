"use client";

import type { Element as HastElement } from "hast";
import { lazy, Suspense, useEffect, useRef, useState } from "react";
import type { ExtraProps } from "react-markdown";
import { CheckIcon, CopyIcon } from "@/components/icons";
import { useT } from "@/components/lang-provider";
import { openVisualization } from "@/components/reader/visualization-viewer";
import { mathOfCode } from "@/lib/markdown-math";

// What an answer draws beyond words (SPEC.md §7): a formula with KaTeX, code
// in a code box with syntax colors and Copy, and a picture the assistant
// drew as SVG. The overrides of pre and code in components/markdown.tsx.

const HighlightedCode = lazy(() => import("@/components/markdown-highlight"));
const MathView = lazy(() => import("@/components/markdown-math-view"));

function textOf(node: { type: string; value?: string; children?: unknown[] } | undefined): string {
  if (!node) return "";
  if (node.type === "text" && typeof node.value === "string") return node.value;
  return Array.isArray(node.children) ? node.children.map((c) => textOf(c as { type: string })).join("") : "";
}

/** Inline code. A formula stands in the text as code (lib/markdown-math.ts). */
export function InlineCode({ node, children, ...props }: React.JSX.IntrinsicElements["code"] & ExtraProps) {
  const math = mathOfCode(textOf(node));
  if (!math) return <code {...props}>{children}</code>;
  return (
    <Suspense fallback={<span>{math.raw}</span>}>
      <MathView tex={math.tex} display={math.display} raw={math.raw} />
    </Suspense>
  );
}

function CopyButton({ text }: { text: string }) {
  const t = useT();
  const [copied, setCopied] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => void (timer.current && clearTimeout(timer.current)), []);
  return (
    <button
      type="button"
      data-track="code-copy"
      data-tip={copied ? t("reader.copied") : t("reader.copy")}
      aria-label={t("reader.copy")}
      className="code-box-copy"
      onClick={() => {
        void navigator.clipboard?.writeText(text).then(() => {
          setCopied(true);
          if (timer.current) clearTimeout(timer.current);
          timer.current = setTimeout(() => setCopied(false), 1500);
        });
      }}
    >
      {copied ? <CheckIcon size={14} /> : <CopyIcon size={14} />}
    </button>
  );
}

/** The SVG of a picture the assistant drew, as an image address. An image
    runs no script and loads nothing from outside the file. */
function svgAddress(svg: string): string | null {
  const from = svg.indexOf("<svg");
  const to = svg.lastIndexOf("</svg>");
  if (from === -1 || to === -1) return null;
  let file = svg.slice(from, to + 6);
  if (!/^<svg[^>]*\sxmlns=/.test(file)) file = file.replace("<svg", '<svg xmlns="http://www.w3.org/2000/svg"');
  // Words with no font named draw in the app's sans face, not the browser's serif.
  if (!/^<svg[^>]*\sfont-family=/.test(file)) file = file.replace("<svg", '<svg font-family="system-ui, -apple-system, sans-serif"');
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(file)}`;
}

function Picture({ svg }: { svg: string }) {
  const t = useT();
  const src = svgAddress(svg);
  // The picture is still being written: its place, held.
  if (!src) return <div className="md-picture md-picture-wait" aria-hidden />;
  return (
    <button
      type="button"
      data-track="answer-picture-open"
      data-tip={t("reader.openVisualizationTitle")}
      className="md-picture"
      onClick={() => openVisualization({ src, caption: "" })}
    >
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src={src} alt="" draggable={false} />
    </button>
  );
}

/** A fenced block: a picture when its language is svg, else a code box. */
export function CodeBox({ node }: React.JSX.IntrinsicElements["pre"] & ExtraProps) {
  const inner = node?.children.find((c): c is HastElement => c.type === "element" && c.tagName === "code");
  const classes = inner?.properties.className;
  const lang =
    (Array.isArray(classes) ? classes : [])
      .map(String)
      .find((c) => c.startsWith("language-"))
      ?.slice(9)
      .toLowerCase() ?? "";
  const code = textOf(inner ?? node).replace(/\n$/, "");
  if (lang === "svg" || (lang === "" && code.trimStart().startsWith("<svg"))) return <Picture svg={code} />;
  return (
    <div className="code-box not-prose">
      <div className="code-box-head">
        <span>{lang}</span>
        <CopyButton text={code} />
      </div>
      <pre>
        <Suspense fallback={<code>{code}</code>}>
          <HighlightedCode code={code} lang={lang} />
        </Suspense>
      </pre>
    </div>
  );
}
