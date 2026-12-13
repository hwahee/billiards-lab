/**
 * Drag ownership for everything in the 3D view.
 *
 * Dragging a ball to a new spot wants the pointer, and while it holds it
 * the camera controls have to stand down — otherwise a drag also orbits the
 * view.
 *
 * So ownership is explicit and singular: a widget claims the drag by name,
 * everyone can see whether anything is being dragged, and releasing is
 * handled centrally — including the case the widgets always get wrong,
 * where the pointer comes up outside the canvas and no local handler ever
 * fires.
 */
import { useEffect, useMemo, useState } from 'react';
import type { ThreeEvent } from '@react-three/fiber';

export interface DragScope {
  /** Name of whatever currently holds the pointer, or null. */
  owner: string | null;
  claim: (id: string) => void;
  release: (id: string) => void;
}

/**
 * Owns the drag state. Call it in the component that renders the camera
 * controls, so they can read `owner` too, and pass the result down.
 */
export function useDragScope(): DragScope {
  const [owner, setOwner] = useState<string | null>(null);

  // The safety net every widget forgets: a pointer released off-canvas, or
  // cancelled by the browser, must still end the drag.
  useEffect(() => {
    if (owner === null) return;
    const end = () => setOwner(null);
    window.addEventListener('pointerup', end);
    window.addEventListener('pointercancel', end);
    return () => {
      window.removeEventListener('pointerup', end);
      window.removeEventListener('pointercancel', end);
    };
  }, [owner]);

  return useMemo(
    () => ({
      owner,
      claim: (id: string) => setOwner(id),
      release: (id: string) => setOwner((current) => (current === id ? null : current)),
    }),
    [owner],
  );
}

/**
 * Invisible ground-plane that swallows pointer moves for the duration of a
 * drag. Without it, moving the pointer off the widget and over a ball hands
 * the drag to whatever happens to be under the cursor. Render it only while
 * the drag is active.
 *
 * `y` places the capture plane at the height the dragged thing lives at, so
 * the hit point maps 1:1 onto what is drawn.
 */
export function DragSurface({
  y = 0,
  onMove,
  onRelease,
}: {
  y?: number;
  onMove: (event: ThreeEvent<PointerEvent>) => void;
  onRelease: () => void;
}) {
  return (
    <mesh
      position={[0, y, 0]}
      rotation={[-Math.PI / 2, 0, 0]}
      onPointerMove={(event: ThreeEvent<PointerEvent>) => {
        event.stopPropagation();
        onMove(event);
      }}
      onPointerUp={(event: ThreeEvent<PointerEvent>) => {
        event.stopPropagation();
        onRelease();
      }}
    >
      <planeGeometry args={[40, 40]} />
      <meshBasicMaterial transparent opacity={0} depthWrite={false} />
    </mesh>
  );
}
