// @vitest-environment jsdom

import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { getMessageAnchorId } from "@/lib/message-navigation";
import { useMessageNavigation } from "./use-message-navigation";

const frames = new Map<number, FrameRequestCallback>();
let frameId = 0;
let root: Root | null = null;

class ResizeObserverMock {
  static instances: ResizeObserverMock[] = [];
  readonly elements = new Set<Element>();

  constructor(private callback: ResizeObserverCallback) {
    ResizeObserverMock.instances.push(this);
  }

  observe(element: Element) {
    this.elements.add(element);
  }

  disconnect() {
    this.elements.clear();
  }

  notify(elements: Element[]) {
    const entries = elements
      .filter((element) => this.elements.has(element))
      .map((target) => ({ target }) as ResizeObserverEntry);
    if (entries.length > 0) {
      this.callback(entries, this as unknown as ResizeObserver);
    }
  }
}

function resize(...elements: Element[]) {
  for (const observer of ResizeObserverMock.instances) {
    observer.notify(elements);
  }
}

async function flushFrame() {
  await act(async () => {
    for (const [id, callback] of [...frames]) {
      if (frames.delete(id)) callback(0);
    }
  });
}

async function mountNavigation() {
  const scroll = document.createElement("div");
  const content = document.createElement("div");
  const messageList = document.createElement("div");
  const streaming = document.createElement("div");
  scroll.append(content);
  content.append(messageList, streaming);
  document.body.append(scroll);

  const positions = [24, 700, 1500];
  let contentHeight = 2400;
  let viewportHeight = 600;
  Object.defineProperties(scroll, {
    scrollHeight: { get: () => contentHeight },
    clientHeight: { get: () => viewportHeight },
  });
  const scrollTo = vi.fn((options?: ScrollToOptions | number, y?: number) => {
    const top = typeof options === "number" ? (y ?? 0) : (options?.top ?? 0);
    scroll.scrollTop = Math.max(
      0,
      Math.min(top, contentHeight - viewportHeight),
    );
  });
  scroll.scrollTo = scrollTo as typeof scroll.scrollTo;
  vi.spyOn(scroll, "getBoundingClientRect").mockImplementation(
    () => new DOMRect(0, 50, 800, viewportHeight),
  );
  const anchors = positions.map((_, index) => ({
    id: `question-${index + 1}`,
    label: `Question ${index + 1}`,
  }));
  const targets = anchors.map((anchor, index) => {
    const element = document.createElement("div");
    element.id = getMessageAnchorId(anchor.id);
    element.tabIndex = -1;
    messageList.append(element);
    const readPosition = vi
      .spyOn(element, "getBoundingClientRect")
      .mockImplementation(
        () => new DOMRect(0, 50 + positions[index] - scroll.scrollTop, 800, 40),
      );
    return { element, readPosition };
  });
  const stopScroll = vi.fn();
  const options = {
    anchors,
    scrollRef: { current: scroll },
    contentRef: { current: content },
    messageListRef: { current: messageList },
    stopScroll,
  };
  let navigation!: ReturnType<typeof useMessageNavigation>;
  function Harness({ conversationKey }: { conversationKey: string }) {
    navigation = useMessageNavigation({ ...options, conversationKey });
    return null;
  }
  const container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
  const mountedRoot = root;
  async function render(conversationKey = "conversation") {
    await act(async () => {
      mountedRoot.render(createElement(Harness, { conversationKey }));
    });
  }
  await render();

  return {
    scroll,
    content,
    messageList,
    positions,
    targets,
    scrollTo,
    stopScroll,
    render,
    get navigation() {
      return navigation;
    },
    setContentHeight(height: number) {
      contentHeight = height;
    },
    setViewportHeight(height: number) {
      viewportHeight = height;
    },
    async unmount() {
      await act(async () => mountedRoot.unmount());
      root = null;
    },
  };
}

beforeEach(() => {
  frames.clear();
  frameId = 0;
  ResizeObserverMock.instances = [];
  vi.useFakeTimers();
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("ResizeObserver", ResizeObserverMock);
  vi.stubGlobal("requestAnimationFrame", (callback: FrameRequestCallback) => {
    const id = ++frameId;
    frames.set(id, callback);
    return id;
  });
  vi.stubGlobal("cancelAnimationFrame", (id: number) => frames.delete(id));
  vi.stubGlobal("matchMedia", () => ({ matches: false }));
});

afterEach(async () => {
  if (root) await act(async () => root?.unmount());
  root = null;
  document.body.replaceChildren();
  vi.restoreAllMocks();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("message navigation layout tracking", () => {
  it("reuses anchor positions as a streaming reply grows but updates the active question", async () => {
    const fixture = await mountNavigation();
    fixture.scroll.scrollTop = 1800;
    fixture.scroll.dispatchEvent(new Event("scroll"));
    await flushFrame();
    expect(fixture.navigation.activeMessageId).toBe("question-3");
    fixture.targets.forEach((target) => target.readPosition.mockClear());

    fixture.setContentHeight(3000);
    fixture.scroll.scrollTop = 1000;
    resize(fixture.content);
    resize(fixture.content);
    fixture.scroll.dispatchEvent(new Event("scroll"));
    expect(frames.size).toBe(1);
    await flushFrame();

    expect(fixture.navigation.activeMessageId).toBe("question-2");
    for (const target of fixture.targets) {
      expect(target.readPosition).not.toHaveBeenCalled();
    }
  });

  it("remeasures positions when the historical message area changes size", async () => {
    const fixture = await mountNavigation();
    fixture.targets.forEach((target) => target.readPosition.mockClear());
    fixture.positions[1] += 400;
    fixture.positions[2] += 400;
    resize(fixture.messageList);
    resize(fixture.messageList);
    fixture.scroll.dispatchEvent(new Event("scroll"));
    expect(frames.size).toBe(1);
    await flushFrame();

    for (const target of fixture.targets) {
      expect(target.readPosition).toHaveBeenCalledTimes(1);
    }
  });

  it("remeasures positions when the scroll viewport resizes", async () => {
    const fixture = await mountNavigation();
    fixture.targets.forEach((target) => target.readPosition.mockClear());
    fixture.setViewportHeight(400);
    resize(fixture.scroll, fixture.content);
    await flushFrame();

    for (const target of fixture.targets) {
      expect(target.readPosition).toHaveBeenCalledTimes(1);
    }
  });

  it("keeps a jumped-to message aligned after content above it changes size", async () => {
    const fixture = await mountNavigation();
    await act(async () => fixture.navigation.jumpToMessage("question-2"));
    expect(document.activeElement).toBe(fixture.targets[1].element);
    expect(fixture.scrollTo).toHaveBeenLastCalledWith({
      top: 676,
      behavior: "smooth",
    });
    expect(fixture.navigation.highlightedMessageId).toBe("question-2");

    fixture.positions[1] += 300;
    fixture.positions[2] += 300;
    resize(fixture.messageList, fixture.content);
    await flushFrame();
    expect(fixture.scrollTo).toHaveBeenLastCalledWith({
      top: 976,
      behavior: "auto",
    });
    expect(fixture.navigation.activeMessageId).toBe("question-2");

    await act(async () => vi.advanceTimersByTime(1800));
    expect(fixture.navigation.highlightedMessageId).toBeNull();
  });

  it.each(["wheel", "touchstart", "pointerdown", "keydown"])(
    "stops destination realignment on %s input",
    async (eventName) => {
      const fixture = await mountNavigation();
      await act(async () => fixture.navigation.jumpToMessage("question-2"));
      fixture.scrollTo.mockClear();
      fixture.scroll.dispatchEvent(new Event(eventName));
      fixture.positions[1] += 300;
      resize(fixture.messageList);
      await flushFrame();
      expect(fixture.scrollTo).not.toHaveBeenCalled();
    },
  );

  it("cleans up queued frames, timers, observers, and listeners on unmount", async () => {
    const fixture = await mountNavigation();
    const setTimeoutSpy = vi.spyOn(globalThis, "setTimeout");
    const clearTimeoutSpy = vi.spyOn(globalThis, "clearTimeout");
    await act(async () => fixture.navigation.jumpToMessage("question-2"));
    const timerCallIndex = setTimeoutSpy.mock.calls.findIndex(
      ([, delay]) => delay === 1800,
    );
    expect(timerCallIndex).toBeGreaterThanOrEqual(0);
    const highlightTimer = setTimeoutSpy.mock.results[timerCallIndex].value;
    resize(fixture.messageList);
    fixture.scroll.dispatchEvent(new Event("scroll"));
    expect(frames.size).toBe(1);

    await fixture.unmount();
    expect(frames.size).toBe(0);
    expect(clearTimeoutSpy).toHaveBeenCalledWith(highlightTimer);
    fixture.scroll.dispatchEvent(new Event("scroll"));
    resize(fixture.content, fixture.messageList);
    expect(frames.size).toBe(0);
  });

  it("clears a pending jump when the conversation changes", async () => {
    const fixture = await mountNavigation();
    const setTimeoutSpy = vi.spyOn(globalThis, "setTimeout");
    const clearTimeoutSpy = vi.spyOn(globalThis, "clearTimeout");
    await act(async () => fixture.navigation.jumpToMessage("question-2"));
    const timerCallIndex = setTimeoutSpy.mock.calls.findIndex(
      ([, delay]) => delay === 1800,
    );
    expect(timerCallIndex).toBeGreaterThanOrEqual(0);
    const highlightTimer = setTimeoutSpy.mock.results[timerCallIndex].value;
    resize(fixture.messageList);
    fixture.positions[1] += 300;
    fixture.scrollTo.mockClear();

    await fixture.render("other-conversation");
    await flushFrame();
    expect(fixture.navigation.highlightedMessageId).toBeNull();
    expect(fixture.scrollTo).not.toHaveBeenCalled();
    expect(clearTimeoutSpy).toHaveBeenCalledWith(highlightTimer);
  });
});
