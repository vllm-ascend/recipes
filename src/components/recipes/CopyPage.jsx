"use client";

// "Copy page" for AI assistants: the recipe as Markdown, rendered for the
// configuration the builder has selected (the `/<hf_id>.md?<query>` route,
// the same text an agent fetching that URL reads), plus links to view it (or
// its JSON), a prompt to hand a coding agent, and the API docs. No assistant
// is named: vLLM is vendor-neutral, and the prompt works in any of them —
// including a model the reader serves with vLLM.

import { useEffect, useRef, useState } from "react";
import { track } from "@vercel/analytics";
import { Bot, Braces, Check, ChevronDown, Copy, ExternalLink, FileText } from "lucide-react";
import { useSelection } from "@/lib/selection-store";
import { sitePath } from "@/lib/site-path";
import Link from "next/link";

const COPIED_MS = 2000;

export function CopyPage({ hfId, labels, staticInputs }) {
  const sel = useSelection(hfId);
  const [open, setOpen] = useState(false);
  const [status, setStatus] = useState(null); // null | "copied" | "failed"
  const [promptCopied, setPromptCopied] = useState(false);
  const root = useRef(null);

  // Before the builder mounts (or without JS) the recipe default renders.
  const query = sel?.query ? `?${sel.query}` : "";
  const mdPath = sitePath(`/${hfId}.md${query}`);
  const jsonPath = sitePath(`/${hfId}.json${query}`);

  async function renderLocal(format) {
    const { recipe, strategies, taxonomy } = staticInputs;
    const [{ resolveSelection }, { selectionMarkdown, selectionUrls }] = await Promise.all([
      import("@/lib/recipe-render"),
      import("@/lib/recipe-markdown"),
    ]);
    const params = new URLSearchParams(sel?.query || "");
    const resolved = resolveSelection(recipe, params, strategies, taxonomy);
    const staticSiteUrl = window.location.origin + sitePath("");
    const urls = selectionUrls(staticSiteUrl, hfId, params, resolved.selection.hardware);
    return format === "json"
      ? JSON.stringify({ hf_id: hfId, ...resolved.rendering, selection: resolved.selection }, null, 2)
      : selectionMarkdown(recipe, resolved, { strategies, taxonomy, urls, staticSiteUrl });
  }

  async function viewLocal(event, format) {
    if (!staticInputs) return;
    event.preventDefault();
    const tab = window.open("about:blank", "_blank");
    if (!tab) return;
    tab.opener = null;
    try {
      const text = await renderLocal(format);
      const type = format === "json" ? "application/json" : "text/plain";
      const url = URL.createObjectURL(new Blob([text], { type }));
      tab.location.replace(url);
      setTimeout(() => URL.revokeObjectURL(url), 60000);
    } catch {
      tab.close();
      setStatus("failed");
    }
  }

  useEffect(() => {
    if (!open) return;
    const onDown = (e) => { if (!root.current?.contains(e.target)) setOpen(false); };
    const onKey = (e) => { if (e.key === "Escape") setOpen(false); };
    document.addEventListener("pointerdown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("pointerdown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  useEffect(() => {
    if (!status) return;
    const t = setTimeout(() => setStatus(null), COPIED_MS);
    return () => clearTimeout(t);
  }, [status]);

  async function copyPage() {
    track("copy_page", { action: "copy", hfId });
    const text = staticInputs ? renderLocal("md") : fetch(mdPath).then((r) => {
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      return r.text();
    });
    try {
      // Safari only writes the clipboard inside the click: hand it a
      // ClipboardItem whose content is still being fetched.
      if (typeof ClipboardItem !== "undefined" && navigator.clipboard?.write) {
        await navigator.clipboard.write([
          new ClipboardItem({ "text/plain": text.then((t) => new Blob([t], { type: "text/plain" })) }),
        ]);
      } else {
        await navigator.clipboard.writeText(await text);
      }
      setStatus("copied");
    } catch {
      setStatus("failed");
    }
  }

  const summary = sel && [
    labels.hardware[sel.hwId] || sel.hwId,
    labels.strategies[sel.strategy] || sel.strategy,
    labels.variants[sel.variant] || sel.variant,
  ].filter(Boolean).join(" · ");

  // An instruction for a coding agent on the GPU host: it fetches the
  // Markdown itself, so the prompt stays short and the recipe stays current.
  async function copyPrompt() {
    track("copy_page", { action: "copy_prompt", hfId });
    // The URL sits on its own line, so no punctuation is read as part of it.
    const heading = `Deploy ${hfId} with vLLM on this machine, following this recipe${summary ? ` (rendered for ${summary})` : ""}:`;
    const prompt = [
      heading,
      `${window.location.origin}${mdPath}`,
      "",
      "Fetch it, check that the GPUs here match that configuration, then run the commands under \"Install\" and \"Serve\". "
        + "If the hardware differs, change the URL's query string (the recipe lists the options under \"Other configurations\") and fetch it again.",
    ].join("\n");
    try {
      if (staticInputs && typeof ClipboardItem !== "undefined" && navigator.clipboard?.write) {
        const text = renderLocal("md").then((md) => new Blob([heading, "\n\n", md], { type: "text/plain" }));
        await navigator.clipboard.write([new ClipboardItem({ "text/plain": text })]);
      } else {
        await navigator.clipboard.writeText(staticInputs ? heading + "\n\n" + await renderLocal("md") : prompt);
      }
      setPromptCopied(true);
      setTimeout(() => { setPromptCopied(false); setOpen(false); }, 1200);
    } catch {
      setOpen(false);
    }
  }

  const item = "flex w-full items-center gap-2 px-3 py-2 text-left text-sm hover:bg-muted/60 focus-visible:bg-muted/60 outline-none";

  return (
    <div ref={root} className="relative shrink-0">
      <div className="inline-flex rounded-lg border border-border text-xs font-medium overflow-hidden">
        <button
          type="button"
          onClick={copyPage}
          className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 transition-colors hover:bg-muted/60 ${status === "copied" ? "text-green-600 dark:text-green-400" : ""}`}
          title="Copy this recipe as Markdown, for the configuration selected below"
          aria-label="Copy page"
        >
          {status === "copied" ? <Check size={13} /> : <Copy size={13} />}
          {/* Icon only on phones, where the title needs the width. */}
          <span className="hidden sm:inline">{status === "copied" ? "Copied" : status === "failed" ? "Copy failed" : "Copy page"}</span>
        </button>
        <button
          type="button"
          onClick={() => setOpen((o) => !o)}
          aria-haspopup="menu"
          aria-expanded={open}
          aria-label="More ways to use this page with AI"
          className="border-l border-border px-1.5 transition-colors hover:bg-muted/60"
        >
          <ChevronDown size={13} className={`transition-transform ${open ? "rotate-180" : ""}`} />
        </button>
      </div>
      {open && (
        <div role="menu" className="absolute right-0 z-40 mt-1.5 w-64 rounded-xl border border-border bg-card py-1 shadow-xl">
          {summary && (
            <div className="px-3 pt-1.5 pb-2 text-[11px] text-muted-foreground border-b border-border mb-1">
              For the selected configuration: <span className="text-foreground">{summary}</span>
            </div>
          )}
          <a role="menuitem" href={mdPath} target="_blank" rel="noopener" className={item}
            onClick={(event) => { track("copy_page", { action: "view_markdown", hfId }); viewLocal(event, "md"); setOpen(false); }}>
            <FileText size={14} className="text-muted-foreground" /> View as Markdown
            <ExternalLink size={11} className="ml-auto opacity-50" />
          </a>
          <a role="menuitem" href={jsonPath} target="_blank" rel="noopener" className={item}
            onClick={(event) => { track("copy_page", { action: "view_json", hfId }); viewLocal(event, "json"); setOpen(false); }}>
            <Braces size={14} className="text-muted-foreground" /> View as JSON
            <ExternalLink size={11} className="ml-auto opacity-50" />
          </a>
          <button role="menuitem" type="button" className={item} onClick={copyPrompt}
            title="A deployment instruction with this configuration's Markdown link, for any coding agent">
            {promptCopied ? <Check size={14} className="text-green-600 dark:text-green-400" /> : <Bot size={14} className="text-muted-foreground" />}
            {promptCopied ? "Prompt copied" : "Copy prompt for agents"}
          </button>
          <Link role="menuitem" href="/api" className="mt-1 block border-t border-border px-3 pt-2 pb-1.5 text-xs text-muted-foreground hover:text-foreground">
            API docs →
          </Link>
        </div>
      )}
    </div>
  );
}
