"use client";

import { useState, type CSSProperties } from "react";
import {
  ChevronDown,
  ChevronRight,
  Minimize2,
  Pencil,
  Trash2,
} from "lucide-react";
import type { Message } from "@/lib/db";
import { Button } from "@/components/ui/button";
import { MarkdownText } from "../markdown-text";
import { TooltipIconButton } from "../tooltip-icon-button";
import { toast } from "sonner";

function formatTokens(tokens: number): string {
  if (tokens >= 1000) {
    return `~${(tokens / 1000).toFixed(1)}k tokens`;
  }
  return `~${tokens} tokens`;
}

export function CompactionCard({
  message,
  isStreaming,
  onEditSummary,
  onRemove,
}: {
  message: Message;
  isStreaming: boolean;
  onEditSummary: (summary: string) => Promise<void>;
  onRemove: () => Promise<void>;
}) {
  const compaction = message.compaction;
  const [expanded, setExpanded] = useState(false);
  const [isEditing, setIsEditing] = useState(false);
  const [draft, setDraft] = useState("");
  const [saving, setSaving] = useState(false);

  if (!compaction) return null;

  const startEdit = () => {
    setDraft(compaction.summary);
    setIsEditing(true);
    setExpanded(true);
  };

  const handleSave = async () => {
    const trimmed = draft.trim();
    if (isStreaming || !trimmed || saving) return;
    setSaving(true);
    try {
      await onEditSummary(trimmed);
      setIsEditing(false);
      toast.success("Compaction summary updated");
    } catch (error) {
      toast.error(
        error instanceof Error ? error.message : "Failed to update summary",
      );
    } finally {
      setSaving(false);
    }
  };

  const handleRemove = async () => {
    if (isStreaming || saving) return;
    try {
      await onRemove();
      toast.success("Compaction checkpoint removed");
    } catch (error) {
      toast.error(
        error instanceof Error ? error.message : "Failed to remove compaction",
      );
    }
  };

  return (
    <div className="my-2 flex flex-col gap-2">
      <div className="flex items-center gap-3">
        <div className="h-px flex-1 bg-border" />
        <button
          type="button"
          onClick={() => setExpanded((v) => !v)}
          className="inline-flex items-center gap-1.5 rounded-full border bg-muted/50 px-3 py-1 text-xs text-muted-foreground hover:bg-muted hover:text-foreground transition-colors"
        >
          <Minimize2 className="size-3.5 shrink-0" />
          <span>
            Context compacted ({formatTokens(compaction.tokensBefore)}
            {compaction.source === "auto"
              ? ", auto"
              : compaction.source === "overflow"
                ? ", overflow recovery"
                : ""}
            )
          </span>
          {expanded ? (
            <ChevronDown className="size-3.5 shrink-0" />
          ) : (
            <ChevronRight className="size-3.5 shrink-0" />
          )}
        </button>
        <div className="h-px flex-1 bg-border" />
      </div>

      {expanded && (
        <div className="rounded-xl border bg-muted/30 px-4 py-3 text-sm">
          <div className="mb-2 flex items-center justify-between gap-2 border-b pb-2">
            <div className="text-xs text-muted-foreground truncate">
              {compaction.customInstructions
                ? `Focus: ${compaction.customInstructions}`
                : "Compacted conversation checkpoint"}
            </div>
            {!isEditing && (
              <div className="flex items-center gap-1 shrink-0">
                <TooltipIconButton
                  tooltip="Edit summary"
                  disabled={isStreaming}
                  onClick={startEdit}
                >
                  <Pencil className="size-3.5" />
                </TooltipIconButton>
                <TooltipIconButton
                  tooltip="Remove compaction (restore full context)"
                  disabled={isStreaming}
                  onClick={() => void handleRemove()}
                >
                  <Trash2 className="size-3.5" />
                </TooltipIconButton>
              </div>
            )}
          </div>

          {isEditing ? (
            <div className="flex flex-col gap-2">
              <textarea
                autoFocus
                value={draft}
                disabled={saving || isStreaming}
                onChange={(e) => setDraft(e.target.value)}
                rows={6}
                className="w-full resize-y rounded-lg border bg-background px-3 py-2 text-sm focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring min-h-[120px]"
                style={{ fieldSizing: "content" } as CSSProperties}
              />
              <div className="flex justify-end gap-2">
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  disabled={saving}
                  onClick={() => setIsEditing(false)}
                >
                  Cancel
                </Button>
                <Button
                  type="button"
                  size="sm"
                  disabled={saving || isStreaming || !draft.trim()}
                  onClick={() => void handleSave()}
                >
                  {saving ? "Saving..." : "Save"}
                </Button>
              </div>
            </div>
          ) : (
            <MarkdownText>{compaction.summary}</MarkdownText>
          )}
        </div>
      )}
    </div>
  );
}
