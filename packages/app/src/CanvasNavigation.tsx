import { useEffect, useEffectEvent, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { ControlButton, Controls, useReactFlow, useStore, useStoreApi } from "@xyflow/react";
import { CANVAS_MAX_ZOOM, FIT_MIN_ZOOM, panCanvasViewport, stepCanvasZoom, touchCanvasViewport, wheelCanvasViewport, zoomCanvasViewport, type CanvasViewport, type TouchFrame, type ZoomAction } from "./canvasViewport";

type NavigationMode = "idle" | "ready" | "dragging";
type Drag = { pointerId: number; x: number; y: number };
type Gesture = Event & { scale?: number; clientX?: number; clientY?: number };

function elementTarget(target: EventTarget | null): Element | null {
  return target instanceof Element ? target : null;
}

function editableTarget(target: EventTarget | null): boolean {
  const element = elementTarget(target);
  return Boolean(element?.closest('input, textarea, select, [role="textbox"], [contenteditable]:not([contenteditable="false"])'));
}

function canvasControl(target: EventTarget | null): boolean {
  return Boolean(elementTarget(target)?.closest(".react-flow__controls, .react-flow__panel, [data-canvas-navigation-ignore]"));
}

function keyboardControl(target: EventTarget | null): boolean {
  const control = elementTarget(target)?.closest('button, a[href], summary, [role="button"], [role="tab"], [role="checkbox"], [role="switch"]');
  return editableTarget(target) || Boolean(control && !control.classList.contains("react-flow__node"));
}

function isSpace(event: KeyboardEvent): boolean {
  return event.code === "Space" || event.key === " " || event.key === "Spacebar";
}

function selectionBox(canvas: Element, pane: DOMRect) {
  const selected = canvas.querySelector(".group-node.selected .group-title, .em-node.selected, .em-chip.selected");
  if (!selected) return;
  // A title's block can span the entire Story, far beyond the text on screen.
  const range = document.createRange();
  range.selectNodeContents(selected);
  const heading = selected.matches(".group-title");
  const rect = heading ? range.getBoundingClientRect() : selected.getBoundingClientRect();
  return { heading, x: rect.left - pane.left, y: rect.top - pane.top, width: rect.width, height: rect.height };
}

export function CanvasControls({ onFit, onFocus }: { onFit: () => void; onFocus?: () => void }) {
  const canvas = useStore((state) => state.domNode);
  const minZoom = useStore((state) => state.minZoom);
  const zoom = useStore((state) => state.transform[2]);
  const { getViewport, setViewport } = useReactFlow();
  const step = (action: ZoomAction) => {
    if (!canvas) return;
    const pane = canvas.getBoundingClientRect();
    void setViewport(stepCanvasZoom(getViewport(), action, pane, selectionBox(canvas, pane), minZoom));
  };
  const handleKey = useEffectEvent((event: KeyboardEvent) => {
    if (!canvas || canvas.closest("[inert]") || event.defaultPrevented || event.isComposing || event.keyCode === 229 || event.altKey || event.ctrlKey || event.metaKey) return;
    const target = elementTarget(event.target);
    if (target !== document.body && !canvas.closest(".canvas")?.contains(target)) return;
    if (keyboardControl(target) && !target?.closest(".react-flow__controls")) return;
    if (event.key === "+") step("in");
    else if (event.key === "-") step("out");
    else if (event.shiftKey && event.code === "Digit1") onFit();
    else if (event.shiftKey && event.code === "Digit2" && onFocus) onFocus();
    else return;
    event.preventDefault();
    event.stopPropagation();
  });
  useEffect(() => {
    const keydown = (event: KeyboardEvent) => handleKey(event);
    window.addEventListener("keydown", keydown, true);
    return () => window.removeEventListener("keydown", keydown, true);
  }, []);

  const level = zoom < FIT_MIN_ZOOM ? "<1%" : `${Math.round(zoom * 100)}%`;
  return <Controls showZoom={false} showFitView={false}>
    <ControlButton className="react-flow__controls-zoomin" aria-label="Zoom In" title="Zoom In (+)" disabled={zoom >= CANVAS_MAX_ZOOM} onClick={() => step("in")}>+</ControlButton>
    <ControlButton className="zoom-level" aria-label={`Reset zoom to 100% (now ${level})`} title="Reset zoom to 100%" onClick={() => step("reset")}>{level}</ControlButton>
    <ControlButton className="react-flow__controls-zoomout" aria-label="Zoom Out" title="Zoom Out (−)" disabled={zoom <= minZoom} onClick={() => step("out")}>−</ControlButton>
    <ControlButton className="react-flow__controls-fitview" aria-label="Fit View" title="Fit View (Shift+1)" onClick={onFit}>
      <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 9V4h5v2H6v3H4zm11-5h5v5h-2V6h-3V4zM4 15h2v3h3v2H4v-5zm14 0h2v5h-5v-2h3v-3z" /></svg>
    </ControlButton>
  </Controls>;
}

/** A `covered` canvas stays mounted and measured under another one, and takes no input. */
export function CanvasNavigation({ children, inDiff, label = "Event model diagram", covered }: { children: ReactNode; inDiff: boolean; label?: string; covered?: boolean }) {
  const store = useStoreApi();
  const canvasRef = useRef<HTMLElement>(null);
  const [mode, setMode] = useState<NavigationMode>("idle");
  const { getViewport, setViewport } = useReactFlow();

  // The camera is measured from the Canvas's left edge, which the Diff panel moves. Half of that move keeps the same nodes centered.
  useLayoutEffect(() => {
    if (!inDiff || !canvasRef.current) return;
    const shift = canvasRef.current.offsetLeft / 2;
    void setViewport(panCanvasViewport(getViewport(), { x: -shift, y: 0 }));
    return () => { void setViewport(panCanvasViewport(getViewport(), { x: shift, y: 0 })); };
  }, [inDiff, getViewport, setViewport]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    let spacePressed = false;
    let drag: Drag | null = null;
    let suppressClick = false;
    let touch: { view: CanvasViewport; start: TouchFrame } | undefined;
    let gestureStartZoom: number | null = null;

    const stopDrag = () => {
      const pointerId = drag?.pointerId;
      drag = null;
      if (pointerId !== undefined && canvas.hasPointerCapture(pointerId)) canvas.releasePointerCapture(pointerId);
      setMode(spacePressed ? "ready" : "idle");
    };
    const reset = () => {
      touch = undefined;
      spacePressed = false;
      gestureStartZoom = null;
      stopDrag();
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        reset();
        return;
      }
      if (!isSpace(event) || event.isComposing || event.altKey || event.ctrlKey || event.metaKey || keyboardControl(event.target)) return;
      const target = elementTarget(event.target);
      if (target && target !== document.body && target !== document.documentElement && !canvas.contains(target)) return;
      event.preventDefault();
      event.stopPropagation();
      spacePressed = true;
      if (!drag) setMode("ready");
    };
    const onKeyUp = (event: KeyboardEvent) => {
      if (!isSpace(event)) return;
      if (spacePressed) event.preventDefault();
      reset();
    };
    const onFocusIn = (event: FocusEvent) => {
      if (!canvas.contains(elementTarget(event.target)) || keyboardControl(event.target)) reset();
    };
    const onVisibility = () => { if (document.hidden) reset(); };
    const onPointerDown = (event: PointerEvent) => {
      if (!drag) suppressClick = false;
      if (!spacePressed || drag || event.button !== 0 || event.isPrimary === false || event.pointerType === "touch" || editableTarget(event.target) || canvasControl(event.target)) return;
      event.preventDefault();
      event.stopImmediatePropagation();
      drag = { pointerId: event.pointerId, x: event.clientX, y: event.clientY };
      suppressClick = true;
      setMode("dragging");
      // Window listeners still end the gesture if capture is unavailable or lost.
      try { canvas.setPointerCapture(event.pointerId); } catch { /* Detached/synthetic pointers cannot be captured. */ }
    };
    const onPointerMove = (event: PointerEvent) => {
      if (!drag || drag.pointerId !== event.pointerId) return;
      event.preventDefault();
      event.stopImmediatePropagation();
      if ((event.buttons & 1) === 0) { stopDrag(); return; }
      const delta = { x: event.clientX - drag.x, y: event.clientY - drag.y };
      drag.x = event.clientX;
      drag.y = event.clientY;
      void setViewport(panCanvasViewport(getViewport(), delta));
    };
    const onPointerEnd = (event: PointerEvent) => {
      if (!drag || drag.pointerId !== event.pointerId) return;
      event.preventDefault();
      event.stopImmediatePropagation();
      stopDrag();
    };
    const onLostCapture = (event: PointerEvent) => {
      if (drag?.pointerId === event.pointerId) stopDrag();
    };
    const onClick = (event: MouseEvent) => {
      if (!suppressClick || event.detail === 0) return;
      suppressClick = false;
      event.preventDefault();
      event.stopImmediatePropagation();
    };
    // React Flow ignores a second touch on a nopan edge. Capture the whole sequence so it cannot pan the first finger twice.
    const onTouch = (event: TouchEvent) => {
      if (editableTarget(event.target) || canvasControl(event.target)) return;
      event.stopPropagation();
      const [first, second] = Array.from(event.touches).filter((point) => canvas.contains(elementTarget(point.target)) && !canvasControl(point.target));
      if (!first || event.type === "touchcancel") {
        touch = undefined;
        return;
      }
      const rect = canvas.getBoundingClientRect();
      const dx = second ? second.clientX - first.clientX : 0;
      const dy = second ? second.clientY - first.clientY : 0;
      const frame = { x: first.clientX + dx / 2 - rect.left, y: first.clientY + dy / 2 - rect.top, distance: Math.hypot(dx, dy) };
      if (event.type !== "touchmove") {
        gestureStartZoom = null;
        touch = { view: getViewport(), start: frame };
        if (second) event.preventDefault();
        return;
      }
      if (!touch || (!second && elementTarget(event.target)?.closest(".nowheel"))) return;
      event.preventDefault();
      void setViewport(touchCanvasViewport(touch.view, touch.start, frame, store.getState().minZoom));
    };
    const onWheel = (event: WheelEvent) => {
      if (editableTarget(event.target) || canvasControl(event.target)) return;
      event.preventDefault();
      event.stopImmediatePropagation();
      // Safari may emit wheel events during its separate native gesture sequence.
      if (touch || gestureStartZoom !== null) return;
      const rect = canvas.getBoundingClientRect();
      const anchor = { x: event.clientX - rect.left, y: event.clientY - rect.top };
      void setViewport(wheelCanvasViewport(getViewport(), event, rect, anchor, store.getState().minZoom));
    };
    const onGestureStart = (event: Event) => {
      if (editableTarget(event.target) || canvasControl(event.target)) return;
      event.preventDefault();
      event.stopImmediatePropagation();
      if (!touch) gestureStartZoom = getViewport().zoom;
    };
    const onGestureChange = (event: Event) => {
      if (gestureStartZoom === null) return;
      event.preventDefault();
      event.stopImmediatePropagation();
      const gesture = event as Gesture;
      if (!Number.isFinite(gesture.scale) || !gesture.scale || gesture.scale <= 0) return;
      const rect = canvas.getBoundingClientRect();
      const anchor = {
        x: typeof gesture.clientX === "number" ? gesture.clientX - rect.left : rect.width / 2,
        y: typeof gesture.clientY === "number" ? gesture.clientY - rect.top : rect.height / 2
      };
      void setViewport(zoomCanvasViewport(getViewport(), anchor, gestureStartZoom * gesture.scale, store.getState().minZoom));
    };
    const onGestureEnd = (event: Event) => {
      if (gestureStartZoom === null) return;
      event.preventDefault();
      event.stopImmediatePropagation();
      gestureStartZoom = null;
    };

    window.addEventListener("keydown", onKeyDown, true);
    window.addEventListener("keyup", onKeyUp, true);
    window.addEventListener("blur", reset);
    window.addEventListener("focusin", onFocusIn);
    document.addEventListener("visibilitychange", onVisibility);
    canvas.addEventListener("pointerdown", onPointerDown, true);
    window.addEventListener("pointermove", onPointerMove, { capture: true, passive: false });
    window.addEventListener("pointerup", onPointerEnd, true);
    window.addEventListener("pointercancel", onPointerEnd, true);
    canvas.addEventListener("lostpointercapture", onLostCapture);
    canvas.addEventListener("click", onClick, true);
    canvas.addEventListener("touchstart", onTouch, { capture: true, passive: false });
    canvas.addEventListener("touchmove", onTouch, { capture: true, passive: false });
    canvas.addEventListener("touchend", onTouch, { capture: true, passive: false });
    canvas.addEventListener("touchcancel", onTouch, { capture: true, passive: false });
    canvas.addEventListener("wheel", onWheel, { capture: true, passive: false });
    canvas.addEventListener("gesturestart", onGestureStart, { capture: true, passive: false });
    canvas.addEventListener("gesturechange", onGestureChange, { capture: true, passive: false });
    canvas.addEventListener("gestureend", onGestureEnd, { capture: true, passive: false });
    return () => {
      window.removeEventListener("keydown", onKeyDown, true);
      window.removeEventListener("keyup", onKeyUp, true);
      window.removeEventListener("blur", reset);
      window.removeEventListener("focusin", onFocusIn);
      document.removeEventListener("visibilitychange", onVisibility);
      canvas.removeEventListener("pointerdown", onPointerDown, true);
      window.removeEventListener("pointermove", onPointerMove, true);
      window.removeEventListener("pointerup", onPointerEnd, true);
      window.removeEventListener("pointercancel", onPointerEnd, true);
      canvas.removeEventListener("lostpointercapture", onLostCapture);
      canvas.removeEventListener("click", onClick, true);
      canvas.removeEventListener("touchstart", onTouch, true);
      canvas.removeEventListener("touchmove", onTouch, true);
      canvas.removeEventListener("touchend", onTouch, true);
      canvas.removeEventListener("touchcancel", onTouch, true);
      canvas.removeEventListener("wheel", onWheel, true);
      canvas.removeEventListener("gesturestart", onGestureStart, true);
      canvas.removeEventListener("gesturechange", onGestureChange, true);
      canvas.removeEventListener("gestureend", onGestureEnd, true);
      const pointerId = drag?.pointerId;
      drag = null;
      if (pointerId !== undefined && canvas.hasPointerCapture(pointerId)) canvas.releasePointerCapture(pointerId);
    };
  }, [getViewport, setViewport, store]);

  return (
    <main ref={canvasRef} className="canvas" tabIndex={-1} inert={covered} aria-label={label} aria-description="Hold Space and drag to pan. Scroll to pan, Shift scroll to pan horizontally, Command on Mac or Control on Windows and Linux with scroll to zoom. Pinch or press + or - to zoom. Shift+1 fits the view. Shift+2 focuses the selection." data-navigation-mode={mode}>
      {children}
    </main>
  );
}
