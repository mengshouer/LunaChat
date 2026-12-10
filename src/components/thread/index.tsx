"use client";

import { AnimatePresence } from "framer-motion";
import { Settings } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import { useStickToBottom } from "use-stick-to-bottom";
import { SettingsPanel } from "@/components/settings";
import { PassphraseDialog } from "@/components/settings/passphrase-dialog";
import { SecurityDialog } from "@/components/settings/security-dialog";
import { UnlockDialog } from "@/components/settings/unlock-dialog";
import { Button } from "@/components/ui/button";
import { useMediaQuery } from "@/hooks/useMediaQuery";
import type { Message as DBMessage } from "@/lib/db";
import {
  getMessageAnchorId,
  getMessageAnchors,
} from "@/lib/message-navigation";
import { cn } from "@/lib/utils";
import { useChat } from "@/providers/chat";
import { useSettings } from "@/providers/SettingsProvider";
import { useThreads } from "@/providers/ThreadProvider";
import { Composer } from "./composer";
import { ExportPanel } from "./export-panel";
import { ThreadHeader } from "./header";
import ThreadHistory from "./history";
import { MobileMessageNavigation } from "./message-navigation";
import {
  AssistantMessage,
  AssistantMessageLoading,
  StreamingMessage,
} from "./messages/ai";
import { CompactionCard } from "./messages/compaction-card";
import { HumanMessage } from "./messages/human";
import { useConfigTransfer } from "./use-config-transfer";
import { useMessageNavigation } from "./use-message-navigation";

export function Thread() {
  const {
    messages,
    isStreaming,
    streamingContent,
    streamingThinking,
    thinkingStartTime,
    streamingToolCalls,
    streamingBuiltinStatus,
    regenerate,
    editMessage,
    editCompactionSummary,
    removeCompaction,
    switchBranch,
    branchInfo,
    forkThreadFromMessage,
    isConfigured,
    keysLocked,
    profileMissing,
  } = useChat();
  const {
    currentThreadId,
    currentConversationId,
    draftThreadId,
    draftProfileId,
    openNewChat,
    bindCurrentThreadProfile,
    threads,
  } = useThreads();
  const { profiles, activeProfileId, switchProfile } = useSettings();
  const [hideToolCalls, setHideToolCalls] = useState(false);
  // Keep desktop History visible by default, but never carry its open state into mobile.
  const isLargeScreen = useMediaQuery("(min-width: 1024px)");
  const [historyOpen, setHistoryOpen] = useState(false);
  useEffect(() => {
    setHistoryOpen(isLargeScreen);
  }, [isLargeScreen]);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [securityOpen, setSecurityOpen] = useState(false);
  const [unlockOpen, setUnlockOpen] = useState(false);
  const [openSettingsAfterUnlock, setOpenSettingsAfterUnlock] = useState(false);

  const transfer = useConfigTransfer({
    onRequireUnlock: () => setUnlockOpen(true),
  });

  const { isAtBottom, scrollToBottom, scrollRef, contentRef, stopScroll } =
    useStickToBottom();
  const messageListRef = useRef<HTMLDivElement>(null);
  const messageAnchors = useMemo(() => getMessageAnchors(messages), [messages]);
  const { activeMessageId, highlightedMessageId, jumpToMessage } =
    useMessageNavigation({
      anchors: messageAnchors,
      conversationKey: currentConversationId,
      scrollRef,
      contentRef,
      messageListRef,
      stopScroll,
    });

  const toolResultByCallId = useMemo(() => {
    return messages.reduce<Record<string, DBMessage>>((acc, m) => {
      if (m.role === "tool" && m.toolCallId) {
        acc[m.toolCallId] = m;
      }
      return acc;
    }, {});
  }, [messages]);

  const currentThreadTitle = useMemo(
    () => threads.find((t) => t.id === currentThreadId)?.title ?? "",
    [threads, currentThreadId],
  );
  const currentThread = useMemo(
    () => threads.find((thread) => thread.id === currentThreadId),
    [currentThreadId, threads],
  );
  const selectedProfileId =
    currentThread?.configId ??
    (currentThreadId ? activeProfileId : (draftProfileId ?? activeProfileId));
  const validConversationIds = useMemo(
    () => [...threads.map((thread) => thread.id), draftThreadId],
    [draftThreadId, threads],
  );

  const openProfileSettings = () => {
    if (keysLocked) {
      setOpenSettingsAfterUnlock(true);
      setUnlockOpen(true);
      return;
    }
    setSettingsOpen(true);
  };

  const handleRegenerate = async () => {
    if (isStreaming) return;
    try {
      await regenerate();
    } catch (error) {
      toast.error(
        error instanceof Error
          ? error.message
          : "Failed to regenerate response",
      );
    }
  };

  return (
    <div className="flex h-dvh w-full overflow-hidden">
      <AnimatePresence>
        <ThreadHistory
          isOpen={historyOpen}
          onToggle={() => setHistoryOpen((o) => !o)}
        />
      </AnimatePresence>

      <div className="flex flex-col flex-1 min-w-0">
        <ThreadHeader
          historyOpen={historyOpen}
          onOpenHistory={() => setHistoryOpen(true)}
          onNewThread={openNewChat}
          title={currentThreadTitle}
          hideToolCalls={hideToolCalls}
          onToggleHideToolCalls={() => setHideToolCalls((v) => !v)}
          onOpenSettings={openProfileSettings}
          onOpenSecurity={() => setSecurityOpen(true)}
          profiles={profiles}
          selectedProfileId={selectedProfileId}
          defaultProfileId={activeProfileId}
          onSelectProfile={(id) =>
            void bindCurrentThreadProfile(id).catch((error) =>
              toast.error(
                error instanceof Error
                  ? error.message
                  : "Failed to select profile",
              ),
            )
          }
          onSetDefaultProfile={(id) =>
            void switchProfile(id).catch((error) =>
              toast.error(
                error instanceof Error
                  ? error.message
                  : "Failed to set default profile",
              ),
            )
          }
          transfer={transfer}
          messageAnchors={messageAnchors}
          activeMessageId={activeMessageId}
          onJumpToMessage={jumpToMessage}
          conversationKey={currentConversationId}
        />

        {transfer.showExportPanel && <ExportPanel transfer={transfer} />}

        {/* Messages area */}
        <div className="relative flex min-h-0 flex-1">
          <div ref={scrollRef} className="min-w-0 flex-1 overflow-y-auto">
            <div
              ref={contentRef}
              className={cn(
                "w-full px-4 py-6",
                messageAnchors.length > 1 && "pb-20 lg:pb-6",
              )}
            >
              {!currentThreadId && messages.length === 0 && !isStreaming && (
                <div className="flex items-center justify-center h-full min-h-[50vh]">
                  <div className="text-center text-muted-foreground">
                    <h2 className="text-2xl font-semibold mb-2">LunaChat</h2>
                    <p className="text-sm">
                      {isConfigured
                        ? "Start a conversation"
                        : "Set Base URL and Model to get started"}
                    </p>
                    {!isConfigured && (
                      <Button
                        variant="outline"
                        className="mt-4"
                        onClick={openProfileSettings}
                      >
                        <Settings className="size-4 mr-2" /> Open Settings
                      </Button>
                    )}
                  </div>
                </div>
              )}

              <div className="flex flex-col gap-4">
                <div ref={messageListRef} className="flex flex-col gap-4">
                  {messages.map((msg, idx) => {
                    if (msg.compaction) {
                      return (
                        <CompactionCard
                          key={msg.id}
                          message={msg}
                          isStreaming={isStreaming}
                          onEditSummary={(summary) =>
                            editCompactionSummary(msg.id, summary)
                          }
                          onRemove={() => removeCompaction(msg.id)}
                        />
                      );
                    }

                    if (msg.role === "user") {
                      return (
                        <div
                          key={msg.id}
                          id={getMessageAnchorId(msg.id)}
                          tabIndex={-1}
                          className={cn(
                            "min-w-0 scroll-mt-6 rounded-2xl outline-none transition-shadow motion-reduce:transition-none",
                            highlightedMessageId === msg.id &&
                              "ring-2 ring-primary/40 ring-offset-4 ring-offset-background",
                          )}
                        >
                          <HumanMessage
                            message={msg}
                            isStreaming={isStreaming}
                            onEditSubmit={(newContent, attachmentEdit) =>
                              editMessage(msg.id, newContent, attachmentEdit)
                            }
                            branchIndex={branchInfo[msg.id]?.index}
                            branchCount={branchInfo[msg.id]?.count}
                            onSwitchBranch={(direction) =>
                              switchBranch(msg.id, direction)
                            }
                          />
                        </div>
                      );
                    }

                    if (
                      msg.role === "tool" &&
                      msg.toolCallId &&
                      toolResultByCallId[msg.toolCallId]
                    ) {
                      return null;
                    }

                    return (
                      <AssistantMessage
                        key={msg.id}
                        message={msg}
                        isLoading={isStreaming}
                        isLastMessage={
                          idx === messages.length - 1 && !isStreaming
                        }
                        handleRegenerate={handleRegenerate}
                        handleFork={() => forkThreadFromMessage(msg.id)}
                        hideToolCalls={hideToolCalls}
                        toolResultByCallId={toolResultByCallId}
                      />
                    );
                  })}
                </div>

                {isStreaming &&
                  (streamingContent ||
                    streamingThinking ||
                    streamingToolCalls.length > 0) && (
                    <StreamingMessage
                      content={streamingContent}
                      toolCalls={streamingToolCalls}
                      thinkingContent={streamingThinking}
                      thinkingStartTime={thinkingStartTime}
                    />
                  )}

                {isStreaming &&
                  !streamingContent &&
                  !streamingThinking &&
                  streamingToolCalls.length === 0 && (
                    <AssistantMessageLoading status={streamingBuiltinStatus} />
                  )}
              </div>
            </div>
          </div>
          <MobileMessageNavigation
            key={currentConversationId}
            anchors={messageAnchors}
            activeMessageId={activeMessageId}
            onJump={jumpToMessage}
          />
        </div>

        {profileMissing && (
          <div className="border-t px-4 py-2 text-sm text-destructive bg-destructive/5">
            This thread references a missing profile. Select a replacement in
            the header before sending.
          </div>
        )}

        <Composer
          conversationKey={currentConversationId}
          validConversationIds={validConversationIds}
          isAtBottom={isAtBottom}
          onScrollToBottom={scrollToBottom}
          onOpenSettings={openProfileSettings}
          onRequireUnlock={() => setUnlockOpen(true)}
        />
      </div>

      <SettingsPanel
        open={settingsOpen}
        onOpenChange={setSettingsOpen}
        profileId={selectedProfileId}
      />
      <SecurityDialog open={securityOpen} onOpenChange={setSecurityOpen} />
      <UnlockDialog
        open={unlockOpen}
        onOpenChange={(open) => {
          setUnlockOpen(open);
          if (!open && !keysLocked) return;
          if (!open) setOpenSettingsAfterUnlock(false);
        }}
        onUnlocked={() => {
          if (openSettingsAfterUnlock) setSettingsOpen(true);
          setOpenSettingsAfterUnlock(false);
        }}
      />
      <PassphraseDialog
        open={transfer.exportPassOpen}
        onOpenChange={transfer.setExportPassOpen}
        title="Encrypt backup"
        description="Set a passphrase for this backup file. It is required to import the file later and cannot be recovered."
        confirmEntry
        submitLabel="Export"
        onSubmit={transfer.handleEncryptedExport}
      />
      <PassphraseDialog
        open={transfer.importPassOpen}
        onOpenChange={(o) => {
          transfer.setImportPassOpen(o);
          if (!o) transfer.setPendingImport(null);
        }}
        title="Encrypted backup"
        description="This file is encrypted. Enter its passphrase to import."
        submitLabel="Import"
        onSubmit={transfer.handleImportPassphrase}
      />
    </div>
  );
}
