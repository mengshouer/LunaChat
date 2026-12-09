"use client";

import { List } from "lucide-react";
import { type RefObject, useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
  SheetTrigger,
} from "@/components/ui/sheet";
import { useMediaQuery } from "@/hooks/useMediaQuery";
import {
  getMessageAnchorId,
  type MessageAnchor,
} from "@/lib/message-navigation";
import { cn } from "@/lib/utils";

interface MessageNavigationProps {
  anchors: MessageAnchor[];
  activeMessageId: string | null;
  onJump: (id: string) => void;
}

interface MessageOutlineItemsProps {
  anchors: MessageAnchor[];
  activeMessageId: string | null;
  activeButtonRef: RefObject<HTMLButtonElement | null>;
  onSelect: (id: string) => void;
  navLabel: string;
}

function MessageOutlineItems({
  anchors,
  activeMessageId,
  activeButtonRef,
  onSelect,
  navLabel,
}: MessageOutlineItemsProps) {
  return (
    <nav
      aria-label={navLabel}
      className="max-h-[min(70dvh,28rem)] overflow-y-auto overscroll-contain p-1"
    >
      {anchors.map((anchor, index) => (
        <button
          key={anchor.id}
          ref={
            anchor.id === activeMessageId ? activeButtonRef : undefined
          }
          type="button"
          aria-current={
            anchor.id === activeMessageId ? "location" : undefined
          }
          aria-controls={getMessageAnchorId(anchor.id)}
          onClick={() => onSelect(anchor.id)}
          className={cn(
            "flex min-h-11 w-full items-start gap-3 rounded-lg px-3 py-3 text-left text-sm hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring",
            anchor.id === activeMessageId && "bg-muted font-medium",
          )}
        >
          <span className="w-6 shrink-0 text-xs leading-5 text-muted-foreground tabular-nums">
            {String(index + 1).padStart(2, "0")}
          </span>
          <span className="line-clamp-2 min-w-0 break-words">
            {anchor.label}
          </span>
        </button>
      ))}
    </nav>
  );
}

export function MessageNavigation({
  anchors,
  activeMessageId,
  onJump,
}: MessageNavigationProps) {
  const [open, setOpen] = useState(false);
  const isDesktop = useMediaQuery("(min-width: 1024px)");
  const activeButtonRef = useRef<HTMLButtonElement>(null);
  const pendingMessageRef = useRef<string | null>(null);
  const activeIndex = anchors.findIndex(
    (anchor) => anchor.id === activeMessageId,
  );

  useEffect(() => {
    if (!isDesktop) setOpen(false);
  }, [isDesktop]);

  if (anchors.length < 2) return null;

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button
          type="button"
          variant="outline"
          size="sm"
          aria-label={`Open message outline, question ${Math.max(1, activeIndex + 1)} of ${anchors.length}`}
          title="Message outline"
          className="hidden h-8 shrink-0 gap-1.5 lg:mr-2 lg:inline-flex"
        >
          <List className="size-4" />
          <span className="text-xs tabular-nums">
            {Math.max(1, activeIndex + 1)} / {anchors.length}
          </span>
        </Button>
      </PopoverTrigger>
      <PopoverContent
        align="end"
        sideOffset={8}
        className="w-[min(22rem,calc(100vw-2rem))] p-0"
        onOpenAutoFocus={(event) => {
          if (activeButtonRef.current) {
            event.preventDefault();
            activeButtonRef.current.focus();
          }
        }}
        onCloseAutoFocus={(event) => {
          const id = pendingMessageRef.current;
          if (id) {
            event.preventDefault();
            pendingMessageRef.current = null;
            onJump(id);
          }
        }}
      >
        <div className="border-b px-4 py-3">
          <p className="text-sm font-medium">Message outline</p>
          <p className="text-xs text-muted-foreground">
            {anchors.length} questions in this conversation
          </p>
        </div>
        <MessageOutlineItems
          anchors={anchors}
          activeMessageId={activeMessageId}
          activeButtonRef={activeButtonRef}
          navLabel="User messages"
          onSelect={(id) => {
            pendingMessageRef.current = id;
            setOpen(false);
          }}
        />
      </PopoverContent>
    </Popover>
  );
}

export function MobileMessageNavigation({
  anchors,
  activeMessageId,
  onJump,
}: MessageNavigationProps) {
  const [open, setOpen] = useState(false);
  const isDesktop = useMediaQuery("(min-width: 1024px)");
  const activeButtonRef = useRef<HTMLButtonElement>(null);
  const pendingMessageRef = useRef<string | null>(null);
  const activeIndex = anchors.findIndex(
    (anchor) => anchor.id === activeMessageId,
  );

  useEffect(() => {
    if (isDesktop) setOpen(false);
  }, [isDesktop]);

  if (anchors.length < 2) return null;

  return (
    <Sheet open={open} onOpenChange={setOpen}>
      <SheetTrigger asChild>
        <Button
          type="button"
          variant="outline"
          aria-label={`Open message outline, question ${Math.max(1, activeIndex + 1)} of ${anchors.length}`}
          className="absolute right-3 bottom-3 z-10 h-11 gap-1.5 rounded-full bg-background px-3 shadow-md lg:hidden"
        >
          <List className="size-4" />
          <span className="text-xs tabular-nums">
            {Math.max(1, activeIndex + 1)} / {anchors.length}
          </span>
        </Button>
      </SheetTrigger>
      <SheetContent
        side="bottom"
        className="max-h-[70dvh] gap-0 rounded-t-2xl pb-[env(safe-area-inset-bottom)] motion-reduce:animate-none motion-reduce:transition-none [&>button]:top-1.5 [&>button]:right-1.5 [&>button]:grid [&>button]:size-11 [&>button]:place-items-center"
        onOpenAutoFocus={(event) => {
          if (activeButtonRef.current) {
            event.preventDefault();
            activeButtonRef.current.focus();
          }
        }}
        onCloseAutoFocus={(event) => {
          const id = pendingMessageRef.current;
          if (id) {
            event.preventDefault();
            pendingMessageRef.current = null;
            onJump(id);
          }
        }}
      >
        <SheetHeader className="shrink-0 pr-12">
          <SheetTitle>Message outline</SheetTitle>
          <SheetDescription>
            {anchors.length} questions in this conversation
          </SheetDescription>
        </SheetHeader>
        <MessageOutlineItems
          anchors={anchors}
          activeMessageId={activeMessageId}
          activeButtonRef={activeButtonRef}
          navLabel="User messages"
          onSelect={(id) => {
            pendingMessageRef.current = id;
            setOpen(false);
          }}
        />
      </SheetContent>
    </Sheet>
  );
}
