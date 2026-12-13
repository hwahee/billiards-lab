/**
 * Press-and-drag with a built-in fine adjustment, for the shot deck's
 * controls (spin pad, aim pad).
 *
 *   - Press and move straight away: the value follows the finger
 *     (ABSOLUTE). Releasing without moving — a tap — sets the value under
 *     the finger too.
 *   - Press and hold still for a moment, then move: FINE. The value starts
 *     from where it was and moves by a fraction of the drag, so a big,
 *     comfortable finger movement makes a small change.
 *
 * The pointer is captured for the whole gesture, the browser's own reaction
 * to a long press (text selection, the callout menu) is suppressed by
 * preventing the press's default action, and the element is focused by
 * hand instead, so keyboard users land on what they touched.
 */
import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent,
} from 'react';

export const FINE_DRAG = {
  /** Movement (px) that tells "drag now" from "holding still". */
  slopPx: 6,
  /** Holding still this long (ms) switches to fine adjustment. */
  holdMs: 400,
  /** Fine adjustment moves by this share of the drag. */
  gain: 0.25,
  /** …and a dial by this share of the turn. */
  dialGain: 0.2,
} as const;

export type FineDragMode = 'idle' | 'waiting' | 'absolute' | 'fine';

/** The mode after the pointer has moved `distance` px from where it went down. */
export function modeAfterMove(mode: FineDragMode, distance: number): FineDragMode {
  if (mode === 'waiting' && distance >= FINE_DRAG.slopPx) return 'absolute';
  return mode;
}

/** The mode once the pointer has been held still for `FINE_DRAG.holdMs`. */
export function modeAfterHold(mode: FineDragMode): FineDragMode {
  return mode === 'waiting' ? 'fine' : mode;
}

interface DragPoint {
  x: number;
  y: number;
}

/** A fine-mode move: from the value and pointer at the moment fine mode began. */
interface FineMove<S> {
  start: S;
  from: DragPoint;
  to: DragPoint;
  rect: DOMRect;
}

export interface FineDragOptions<S> {
  /** False: presses are ignored. */
  enabled: boolean;
  /** The current value; read when fine mode begins. */
  read: () => S;
  /** A press has begun at `at` (before any move). */
  begin?: (at: DragPoint, rect: DOMRect) => void;
  /** Set the value under the pointer (absolute mode, and a tap unless `tap` is given). */
  absolute: (at: DragPoint, rect: DOMRect) => void;
  /** A press released without moving; defaults to `absolute`. */
  tap?: (at: DragPoint, rect: DOMRect) => void;
  /** Set the value for a fine-mode move. */
  fine: (move: FineMove<S>) => void;
  /** Told whenever fine mode starts or ends (for a shared "fine" indicator). */
  onFineChange?: (fine: boolean) => void;
}

export interface FineDragHandlers {
  onPointerDown: (event: ReactPointerEvent<HTMLElement>) => void;
  onPointerMove: (event: ReactPointerEvent<HTMLElement>) => void;
  onPointerUp: (event: ReactPointerEvent<HTMLElement>) => void;
  onPointerCancel: (event: ReactPointerEvent<HTMLElement>) => void;
}

interface Gesture<S> {
  pointerId: number;
  mode: FineDragMode;
  down: DragPoint;
  last: DragPoint;
  start: S | null;
  from: DragPoint;
  timer: ReturnType<typeof setTimeout>;
  element: HTMLElement;
}

const point = (event: ReactPointerEvent<HTMLElement>): DragPoint => ({
  x: event.clientX,
  y: event.clientY,
});

/** Bind the returned handlers to the control's element; `mode` styles it. */
export function useFineDrag<S>(options: FineDragOptions<S>): {
  mode: FineDragMode;
  handlers: FineDragHandlers;
} {
  const [mode, setMode] = useState<FineDragMode>('idle');
  // The callbacks close over the latest value; the handlers stay stable.
  const optionsRef = useRef(options);
  useEffect(() => {
    optionsRef.current = options;
  });
  const gestureRef = useRef<Gesture<S> | null>(null);

  useEffect(
    () => () => {
      const gesture = gestureRef.current;
      if (gesture) clearTimeout(gesture.timer);
    },
    [],
  );

  const handlers = useMemo<FineDragHandlers>(() => {
    const enter = (gesture: Gesture<S>, next: FineDragMode) => {
      const wasFine = gesture.mode === 'fine';
      gesture.mode = next;
      setMode(next);
      if (next === 'fine' && !wasFine) optionsRef.current.onFineChange?.(true);
    };

    const end = (gesture: Gesture<S>) => {
      clearTimeout(gesture.timer);
      if (gesture.mode === 'fine') optionsRef.current.onFineChange?.(false);
      gestureRef.current = null;
      setMode('idle');
    };

    return {
      onPointerDown: (event) => {
        if (!optionsRef.current.enabled || gestureRef.current) return;
        if (event.pointerType === 'mouse' && event.button !== 0) return;
        // No text selection, no callout menu, no focus shuffle on a long press.
        event.preventDefault();
        const element = event.currentTarget;
        // Focused for the keyboard, but this was a touch: no focus ring.
        element.focus({ preventScroll: true, focusVisible: false });
        try {
          element.setPointerCapture(event.pointerId);
        } catch {
          // The pointer is already gone (released before this ran): the
          // gesture still works, it just isn't captured.
        }
        const at = point(event);
        const gesture: Gesture<S> = {
          pointerId: event.pointerId,
          mode: 'waiting',
          down: at,
          last: at,
          start: null,
          from: at,
          element,
          timer: setTimeout(() => {
            if (gestureRef.current !== gesture || gesture.mode !== 'waiting') return;
            gesture.start = optionsRef.current.read();
            gesture.from = gesture.last;
            enter(gesture, modeAfterHold(gesture.mode));
            try {
              navigator.vibrate?.(12);
            } catch {
              // Vibration is a nicety; some browsers throw without a user gesture.
            }
          }, FINE_DRAG.holdMs),
        };
        gestureRef.current = gesture;
        setMode('waiting');
        optionsRef.current.begin?.(at, element.getBoundingClientRect());
      },
      onPointerMove: (event) => {
        const gesture = gestureRef.current;
        if (gesture?.pointerId !== event.pointerId) return;
        const at = point(event);
        gesture.last = at;
        if (gesture.mode === 'waiting') {
          const next = modeAfterMove(
            gesture.mode,
            Math.hypot(at.x - gesture.down.x, at.y - gesture.down.y),
          );
          if (next === 'waiting') return;
          clearTimeout(gesture.timer);
          enter(gesture, next);
        }
        const rect = gesture.element.getBoundingClientRect();
        if (gesture.mode === 'absolute') optionsRef.current.absolute(at, rect);
        else if (gesture.mode === 'fine' && gesture.start !== null) {
          optionsRef.current.fine({ start: gesture.start, from: gesture.from, to: at, rect });
        }
      },
      onPointerUp: (event) => {
        const gesture = gestureRef.current;
        if (gesture?.pointerId !== event.pointerId) return;
        // A tap: the value under the finger, unless the control says otherwise.
        if (gesture.mode === 'waiting') {
          const { tap, absolute } = optionsRef.current;
          (tap ?? absolute)(point(event), gesture.element.getBoundingClientRect());
        }
        end(gesture);
      },
      onPointerCancel: (event) => {
        const gesture = gestureRef.current;
        if (gesture?.pointerId === event.pointerId) end(gesture);
      },
    };
  }, []);

  return { mode, handlers };
}

/** The class names a control gets for its drag mode. */
export function fineDragClass(base: string, mode: FineDragMode): string {
  if (mode === 'fine') return `${base} ${base}--fine`;
  if (mode === 'waiting') return `${base} ${base}--pressed`;
  return base;
}
