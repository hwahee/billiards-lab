/**
 * Full screen for a room's stage: the element holding the 3D view and its HUD.
 *
 * There are two ways to fill the screen, and the hook hides which one is in
 * use:
 *
 *   - native: `element.requestFullscreen()`, which also hides the browser's
 *     own chrome. Android Chrome and desktop browsers have it.
 *   - immersive: the stage covers the viewport from inside the page
 *     (`position: fixed`, `100dvh`, above the site header and footer, page
 *     scroll locked — see `.billiards-canvas--immersive` in main.css). iPhone
 *     Safari has no element fullscreen (only `<video>`), so this is the
 *     fallback there.
 *
 * Which one is available is feature-detected (`document.fullscreenEnabled`),
 * never guessed from the user agent.
 *
 * A game room is always immersive (`alwaysImmersive`): the view IS the game
 * UI. There the toggle only adds or removes native fullscreen on top, and is
 * not offered where native fullscreen does not exist — immersive already is
 * the whole screen.
 *
 * Toggling changes classes on the stage, never the tree under it, so the
 * Canvas, its renderer and the room's state survive; the renderer follows the
 * new size through its own resize observer.
 */
import { useCallback, useEffect, useMemo, useState, type RefObject } from 'react';

/** Put on <html> while the immersive stage is up: locks the page scroll. */
const IMMERSIVE_ROOT_CLASS = 'billiards-immersive';

export interface StageFullscreen {
  /** The browser can put the stage itself in fullscreen. */
  nativeAvailable: boolean;
  /** The stage is the document's fullscreen element. */
  native: boolean;
  /** The stage covers the viewport from inside the page. */
  immersive: boolean;
  /** Either of the two: the view fills the screen. */
  active: boolean;
  /** The toggle would leave fullscreen (it is in one the toggle can undo). */
  toggleLeaves: boolean;
  /** What the fullscreen button does: in when out, out when in. */
  toggle: () => void;
}

export function useStageFullscreen(
  stageRef: RefObject<HTMLElement | null>,
  { alwaysImmersive = false }: { alwaysImmersive?: boolean } = {},
): StageFullscreen {
  const [nativeAvailable] = useState(
    () => typeof document !== 'undefined' && document.fullscreenEnabled === true,
  );
  const [native, setNative] = useState(false);
  const [immersiveByChoice, setImmersiveByChoice] = useState(false);
  const immersive = alwaysImmersive || immersiveByChoice;

  // The browser's own exits (Esc, the back gesture, the system UI) end native
  // fullscreen without asking us, so the state follows the event, not the
  // button.
  useEffect(() => {
    const onChange = () => {
      setNative(
        document.fullscreenElement !== null && document.fullscreenElement === stageRef.current,
      );
    };
    document.addEventListener('fullscreenchange', onChange);
    return () => document.removeEventListener('fullscreenchange', onChange);
  }, [stageRef]);

  useEffect(() => {
    if (!immersive) return;
    const root = document.documentElement;
    root.classList.add(IMMERSIVE_ROOT_CLASS);
    return () => root.classList.remove(IMMERSIVE_ROOT_CLASS);
  }, [immersive]);

  // Esc leaves an immersive stage the user chose, as it leaves native
  // fullscreen. Not while a dialog is open: that Esc is the dialog's.
  useEffect(() => {
    if (!immersiveByChoice) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.defaultPrevented) return;
      if (event.target instanceof Element && event.target.closest('dialog')) return;
      setImmersiveByChoice(false);
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [immersiveByChoice]);

  const toggle = useCallback(() => {
    const stage = stageRef.current;
    if (!stage) return;
    if (document.fullscreenElement === stage) {
      void document.exitFullscreen().catch(() => undefined);
      return;
    }
    if (immersiveByChoice) {
      setImmersiveByChoice(false);
      return;
    }
    if (nativeAvailable) {
      // Refused (no user activation, a permissions policy): fall back rather
      // than leave the button doing nothing.
      stage.requestFullscreen({ navigationUI: 'hide' }).catch(() => {
        if (!alwaysImmersive) setImmersiveByChoice(true);
      });
      return;
    }
    if (!alwaysImmersive) setImmersiveByChoice(true);
  }, [stageRef, immersiveByChoice, nativeAvailable, alwaysImmersive]);

  return useMemo(
    () => ({
      nativeAvailable,
      native,
      immersive,
      active: native || immersive,
      toggleLeaves: native || immersiveByChoice,
      toggle,
    }),
    [nativeAvailable, native, immersive, immersiveByChoice, toggle],
  );
}
