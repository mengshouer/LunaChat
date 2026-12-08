"use client";

import { useEffect, useRef, useState } from "react";
import { List } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
  SheetTrigger,
} from "@/components/ui/sheet";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip";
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

export function MessageNavigation({
  anchors,
  activeMessageId,
  onJump,
}: MessageNavigationProps) {
  const [open, setOpen] = useState(false);
  const isDesktop = useMediaQuery("(min-width: 1024px)");
  const railRef = useRef<HTMLElement>(null);
  const activeButtonRef = useRef<HTMLButtonElement>(null);
  const activeListButtonRef = useRef<HTMLButtonElement>(null);
  const pendingMessageRef = useRef<string | null>(null);
  const activeIndex = anchors.findIndex(
    (anchor) => anchor.id === activeMessageId,
  );

  useEffect(() => {
    if (isDesktop) setOpen(false);
  }, [isDesktop]);

  useEffect(() => {
    const rail = railRef.current;
    const button = activeButtonRef.current;
    if (!rail || !button || !isDesktop) return;
    const railRect = rail.getBoundingClientRect();
    const buttonRect = button.getBoundingClientRect();
    if (buttonRect.top < railRect.top || buttonRect.bottom > railRect.bottom) {
      rail.scrollTo({
        top:
          rail.scrollTop +
          buttonRect.top -
          railRect.top -
          (rail.clientHeight - buttonRect.height) / 2,
        behavior: "auto",
      });
    }
  }, [activeMessageId, anchors, isDesktop]);

  if (anchors.length === 0) return null;

  return (
    <>
      <aside className="hidden min-h-0 w-12 shrink-0 flex-col items-center justify-center lg:flex">
        <nav
          ref={railRef}
          aria-label="User message anchors"
          className="flex max-h-[60dvh] min-h-0 w-full flex-col items-center overflow-y-auto overscroll-contain py-2 [scrollbar-width:thin]"
        >
          {anchors.map((anchor, index) => {
            const active = anchor.id === activeMessageId;
            return (
              <Tooltip key={anchor.id}>
                <TooltipTrigger asChild>
                  <button
                    ref={active ? activeButtonRef : undefined}
                    type="button"
                    aria-label={`Jump to question ${index + 1}: ${anchor.label}`}
                    aria-controls={getMessageAnchorId(anchor.id)}
                    aria-current={active ? "location" : undefined}
                    onClick={() => onJump(anchor.id)}
                    className="group flex h-8 w-10 shrink-0 items-center justify-center rounded-md hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring [@media(pointer:coarse)]:h-11 [@media(pointer:coarse)]:w-11"
                  >
                    <span
                      aria-hidden="true"
                      className={cn(
                        "h-0.5 rounded-full transition-[width,background-color] motion-reduce:transition-none",
                        active
                          ? "w-6 bg-primary"
                          : "w-3 bg-muted-foreground/40 group-hover:w-5 group-hover:bg-foreground group-focus-visible:w-5",
                      )}
                    />
                  </button>
                </TooltipTrigger>
                <TooltipContent
                  side="left"
                  sideOffset={8}
                  className="max-w-64 motion-reduce:animate-none"
                >
                  <span className="mb-1 block text-[10px] opacity-70">
                    Question {index + 1} of {anchors.length}
                  </span>
                  <span className="line-clamp-3 break-words">
                    {anchor.label}
                  </span>
                </TooltipContent>
              </Tooltip>
            );
          })}
        </nav>
      </aside>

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
            if (activeListButtonRef.current) {
              event.preventDefault();
              activeListButtonRef.current.focus();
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
              {anchors.length} {anchors.length === 1 ? "question" : "questions"}{" "}
              in this conversation
            </SheetDescription>
          </SheetHeader>
          <nav
            aria-label="User messages"
            className="min-h-0 overflow-y-auto overscroll-contain px-3 pb-3"
          >
            {anchors.map((anchor, index) => (
              <button
                key={anchor.id}
                ref={
                  anchor.id === activeMessageId
                    ? activeListButtonRef
                    : undefined
                }
                type="button"
                aria-current={
                  anchor.id === activeMessageId ? "location" : undefined
                }
                aria-controls={getMessageAnchorId(anchor.id)}
                onClick={() => {
                  pendingMessageRef.current = anchor.id;
                  setOpen(false);
                }}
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
        </SheetContent>
      </Sheet>
    </>
  );
}
