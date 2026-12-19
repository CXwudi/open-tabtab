import { Eye, PenLine, StickyNote } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import ReactMarkdown, { type Components } from "react-markdown";
import remarkGfm from "remark-gfm";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Textarea } from "@/components/ui/textarea";
import { isSafeMarkdownHref } from "@/lib/markdown";
import type { SavedNoteItem } from "@/types/schema";

export type NoteModalMode = "write" | "preview";

export interface NoteModalProps {
  note: SavedNoteItem | null;
  open: boolean;
  isCreating?: boolean;
  sessionKey: string;
  initialMode: NoteModalMode;
  onSave: (patch: { title: string; content: string }) => void | Promise<void>;
  onClose: () => void;
}

const MARKDOWN_COMPONENTS: Components = {
  a: ({ node: _node, href, children, ...props }) => {
    if (!isSafeMarkdownHref(href)) {
      return (
        <span
          className="text-muted-foreground underline decoration-dotted"
          title="Blocked unsafe link"
        >
          {children}
        </span>
      );
    }

    return (
      <a href={href} target="_blank" rel="noopener noreferrer" {...props}>
        {children}
      </a>
    );
  },
};

function NoteModalSession({
  initialTitle,
  initialContent,
  isCreating,
  initialMode,
  onSave,
  onClose,
}: {
  initialTitle: string;
  initialContent: string;
  isCreating: boolean;
  initialMode: NoteModalMode;
  onSave: (patch: { title: string; content: string }) => void | Promise<void>;
  onClose: () => void;
}) {
  const [title, setTitle] = useState(initialTitle);
  const [content, setContent] = useState(initialContent);
  const [mode, setMode] = useState<NoteModalMode>(initialMode);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);

  const draftRef = useRef({ title: initialTitle, content: initialContent });
  const baselineRef = useRef({ title: initialTitle, content: initialContent });
  const committedRef = useRef(false);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);

  useEffect(() => {
    if (mode !== "write") {
      return undefined;
    }
    const frame = requestAnimationFrame(() => {
      textareaRef.current?.focus();
    });
    return () => cancelAnimationFrame(frame);
  }, [mode]);

  const commitAndClose = useCallback(() => {
    if (committedRef.current) {
      return;
    }
    committedRef.current = true;
    setSaveError(null);

    const baseline = baselineRef.current;
    const draft = draftRef.current;
    const hasContent = draft.title.trim().length > 0 || draft.content.trim().length > 0;
    const shouldSave = isCreating
      ? hasContent
      : draft.title !== baseline.title || draft.content !== baseline.content;

    if (!shouldSave) {
      onClose();
      return;
    }

    setSaving(true);
    void Promise.resolve(onSave({ title: draft.title, content: draft.content }))
      .then(() => {
        onClose();
      })
      .catch((error) => {
        committedRef.current = false;
        setSaving(false);
        setSaveError(
          error instanceof Error ? error.message : "Could not save note. Please try again.",
        );
      });
  }, [isCreating, onClose, onSave]);

  const handleTitleChange = (nextTitle: string) => {
    setTitle(nextTitle);
    draftRef.current.title = nextTitle;
  };

  const handleContentChange = (nextContent: string) => {
    setContent(nextContent);
    draftRef.current.content = nextContent;
  };

  return (
    <Dialog
      open
      onOpenChange={(nextOpen) => {
        if (!nextOpen) {
          commitAndClose();
        }
      }}
    >
      <DialogContent
        className="max-w-2xl gap-0 overflow-hidden p-0"
        onKeyDown={(event) => {
          if ((event.metaKey || event.ctrlKey) && event.key === "Enter") {
            event.preventDefault();
            commitAndClose();
          }
        }}
      >
        <DialogTitle className="sr-only">{title.trim() || "Note"}</DialogTitle>

        <Tabs
          value={mode}
          onValueChange={(nextValue) => {
            if (nextValue === "write" || nextValue === "preview") {
              setMode(nextValue);
            }
          }}
        >
          <div className="flex flex-wrap items-center gap-3 border-b border-border bg-amber-50/45 px-5 py-3.5 pr-12 dark:bg-amber-950/20">
            <div className="flex size-8 shrink-0 items-center justify-center rounded-md bg-amber-200/65 text-amber-800 dark:bg-amber-900/50 dark:text-amber-300">
              <StickyNote className="size-4" aria-hidden="true" />
            </div>

            <Input
              aria-label="Note title"
              value={title}
              onChange={(event) => handleTitleChange(event.target.value)}
              placeholder="Note title..."
              className="h-8 flex-1 border-transparent bg-transparent px-1.5 text-base font-semibold shadow-none focus-visible:border-input focus-visible:bg-background"
            />

            <TabsList className="shrink-0">
              <TabsTrigger value="write">
                <PenLine className="size-3.5" aria-hidden="true" />
                Write
              </TabsTrigger>
              <TabsTrigger value="preview">
                <Eye className="size-3.5" aria-hidden="true" />
                Preview
              </TabsTrigger>
            </TabsList>
          </div>

          <div className="min-h-[340px] max-h-[65vh] overflow-y-auto px-5 py-4">
            <TabsContent value="write" className="h-full">
              <Textarea
                ref={textareaRef}
                aria-label="Note content"
                value={content}
                onChange={(event) => handleContentChange(event.target.value)}
                placeholder="Write Markdown notes, checklists (- [ ] task), links, or code snippets..."
                className="min-h-[308px] resize-y border-border/70 bg-background font-mono text-sm leading-relaxed"
              />
            </TabsContent>

            <TabsContent value="preview" className="h-full">
              {content.trim().length > 0 ? (
                <div className="markdown-prose">
                  <ReactMarkdown remarkPlugins={[remarkGfm]} components={MARKDOWN_COMPONENTS}>
                    {content}
                  </ReactMarkdown>
                </div>
              ) : (
                <div className="flex min-h-[280px] flex-col items-center justify-center gap-2 text-center text-sm text-muted-foreground">
                  <p>Nothing to preview yet.</p>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() => setMode("write")}
                  >
                    <PenLine className="size-3.5" aria-hidden="true" />
                    Start writing
                  </Button>
                </div>
              )}
            </TabsContent>
          </div>
        </Tabs>

        <div className="flex items-center justify-between gap-3 border-t border-border bg-muted/25 px-5 py-2.5 text-xs text-muted-foreground">
          {saveError ? (
            <span role="alert" className="min-w-0 flex-1 truncate font-medium text-destructive">
              {saveError}
            </span>
          ) : (
            <span>Auto-saves on close · Cmd/Ctrl + Enter or Esc to save &amp; close</span>
          )}
          <Button type="button" size="sm" disabled={saving} onClick={commitAndClose}>
            {saving ? "Saving..." : "Done"}
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}

/**
 * Click-to-open Markdown editor & preview modal for Note cards.
 *
 * Security & persistence invariants:
 * - Renders Markdown with `react-markdown` + `remark-gfm` and intentionally omits
 *   `rehype-raw` so raw HTML is always escaped as plain text (XSS-safe).
 * - Custom link renderer permits only `http:`, `https:`, and `mailto:` via
 *   `isSafeMarkdownHref` and enforces `target="_blank" rel="noopener noreferrer"`.
 * - Mounts a fresh keyed session per open so draft state initializes without
 *   effect-driven `setState`, and auto-saves dirty changes on close, `Escape`,
 *   or `Cmd/Ctrl + Enter` while skipping no-op saves.
 */
export function NoteModal({
  note,
  open,
  isCreating = false,
  sessionKey,
  initialMode,
  onSave,
  onClose,
}: NoteModalProps) {
  if (!open || (!isCreating && !note)) {
    return null;
  }

  return (
    <NoteModalSession
      key={sessionKey}
      initialTitle={note?.title ?? ""}
      initialContent={note?.content ?? ""}
      isCreating={isCreating}
      initialMode={initialMode}
      onSave={onSave}
      onClose={onClose}
    />
  );
}
