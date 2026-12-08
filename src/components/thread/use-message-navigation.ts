import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type RefObject,
} from "react";
import {
  getActiveMessageIndex,
  getMessageAnchorId,
  MESSAGE_ANCHOR_OFFSET,
  type MessageAnchor,
} from "@/lib/message-navigation";

interface MessageNavigationOptions {
  anchors: MessageAnchor[];
  conversationKey: string;
  scrollRef: RefObject<HTMLElement | null>;
  contentRef: RefObject<HTMLElement | null>;
  stopScroll: () => void;
}

export function useMessageNavigation({
  anchors,
  conversationKey,
  scrollRef,
  contentRef,
  stopScroll,
}: MessageNavigationOptions) {
  const [activeMessageId, setActiveMessageId] = useState<string | null>(null);
  const [highlightedMessageId, setHighlightedMessageId] = useState<
    string | null
  >(null);
  const highlightTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pendingTargetRef = useRef<{ id: string; top: number } | null>(null);

  useEffect(() => {
    setActiveMessageId(null);
    setHighlightedMessageId(null);
    pendingTargetRef.current = null;
    return () => {
      if (highlightTimerRef.current) clearTimeout(highlightTimerRef.current);
    };
  }, [conversationKey]);

  useEffect(() => {
    const scroll = scrollRef.current;
    const content = contentRef.current;
    if (!scroll || !content || anchors.length === 0) {
      setActiveMessageId(null);
      return;
    }

    const targets = anchors.flatMap((anchor) => {
      const element = document.getElementById(getMessageAnchorId(anchor.id));
      return element && scroll.contains(element)
        ? [{ ...anchor, element }]
        : [];
    });
    let positions: number[] = [];
    let frame = 0;

    const updateActiveMessage = () => {
      const index = getActiveMessageIndex(
        positions,
        scroll.scrollTop,
        scroll.clientHeight,
        scroll.scrollHeight,
      );
      setActiveMessageId(targets[index]?.id ?? null);
    };
    const measure = () => {
      const origin = scroll.getBoundingClientRect().top;
      positions = targets.map(
        ({ element }) =>
          element.getBoundingClientRect().top - origin + scroll.scrollTop,
      );

      // Keep a recent destination aligned if an image above it finishes loading.
      const pending = pendingTargetRef.current;
      if (pending) {
        const index = targets.findIndex((target) => target.id === pending.id);
        if (index < 0) {
          pendingTargetRef.current = null;
        } else {
          const top = Math.max(0, positions[index] - MESSAGE_ANCHOR_OFFSET);
          if (Math.abs(top - pending.top) > 1) {
            pending.top = top;
            stopScroll();
            scroll.scrollTo({ top, behavior: "auto" });
          }
        }
      }
      updateActiveMessage();
    };
    const onScroll = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(updateActiveMessage);
    };
    const cancelAlignment = () => {
      pendingTargetRef.current = null;
    };

    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(content);
    observer.observe(scroll);
    scroll.addEventListener("scroll", onScroll, { passive: true });
    scroll.addEventListener("wheel", cancelAlignment, { passive: true });
    scroll.addEventListener("touchstart", cancelAlignment, { passive: true });
    scroll.addEventListener("pointerdown", cancelAlignment, { passive: true });
    scroll.addEventListener("keydown", cancelAlignment);
    return () => {
      cancelAnimationFrame(frame);
      observer.disconnect();
      scroll.removeEventListener("scroll", onScroll);
      scroll.removeEventListener("wheel", cancelAlignment);
      scroll.removeEventListener("touchstart", cancelAlignment);
      scroll.removeEventListener("pointerdown", cancelAlignment);
      scroll.removeEventListener("keydown", cancelAlignment);
    };
  }, [anchors, contentRef, conversationKey, scrollRef, stopScroll]);

  const jumpToMessage = useCallback(
    (id: string) => {
      const scroll = scrollRef.current;
      const target = document.getElementById(getMessageAnchorId(id));
      if (!scroll || !target || !scroll.contains(target)) return;

      stopScroll();
      target.focus({ preventScroll: true });
      const top = Math.max(
        0,
        target.getBoundingClientRect().top -
          scroll.getBoundingClientRect().top +
          scroll.scrollTop -
          MESSAGE_ANCHOR_OFFSET,
      );
      pendingTargetRef.current = { id, top };
      setActiveMessageId(id);
      setHighlightedMessageId(id);
      const reduceMotion = window.matchMedia(
        "(prefers-reduced-motion: reduce)",
      ).matches;
      const nearby = Math.abs(scroll.scrollTop - top) <= scroll.clientHeight * 3;
      scroll.scrollTo({
        top,
        behavior: reduceMotion || !nearby ? "auto" : "smooth",
      });

      if (highlightTimerRef.current) clearTimeout(highlightTimerRef.current);
      highlightTimerRef.current = setTimeout(() => {
        setHighlightedMessageId(null);
        pendingTargetRef.current = null;
      }, 1800);
    },
    [scrollRef, stopScroll],
  );

  return { activeMessageId, highlightedMessageId, jumpToMessage };
}
