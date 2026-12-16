/**
 * The cue, behind the cue ball, pointing along the shot — so everyone at the
 * table can see what is about to be played (game rooms).
 *
 *   - Lining up: it rests a little behind the ball, further back the harder
 *     the shot; its tip sits where the spin pad says it will meet the ball.
 *   - Stroke (`stroke` set): it draws back (the first 65 % of the windup,
 *     easing out), then drives through (easing in) to meet the ball exactly
 *     at `stroke.endMs` — when the balls start to move — and fades.
 *
 * Seen from above it is a plain line along the bearing; the slight lift at
 * the butt only makes it read as a cue from the side.
 */
import { useFrame } from '@react-three/fiber';
import { useRef } from 'react';
import { Quaternion, Vector3, type Group, type MeshStandardMaterial } from 'three';

import { SPIN_LIMIT } from '../spin/model';
import { speedToPower } from './model';

/** Full length (m) and the radii at the tip and the butt. */
const LENGTH = 1.45;
const TIP_RADIUS = 0.0065;
const BUTT_RADIUS = 0.0145;
/** The butt is lifted this far above the tip's line (rad). */
const ELEVATION = (6 * Math.PI) / 180;
/** How far from the centre the tip can meet the ball, as a share of its radius. */
const TIP_REACH = 0.55;
/** Share of the stroke spent drawing back. */
const DRAW_SHARE = 0.65;
/** How long the cue takes to fade after it meets the ball (ms). */
const FADE_MS = 250;

/** The cue's pieces from the tip back: length (m) and colour. */
const PIECE_SPECS: readonly { length: number; color: string }[] = [
  { length: 0.012, color: '#3d6fd1' }, // chalked tip
  { length: 0.025, color: '#f1ede4' }, // ferrule
  { length: 0.93, color: '#d9b77e' }, // maple shaft
  { length: 0.03, color: '#1c1c1c' }, // joint
  { length: 0.453, color: '#4a2716' }, // butt
];
/** The same, each with where it starts, measured from the tip (m). */
const PIECES = PIECE_SPECS.map((piece, index) => ({
  ...piece,
  start: PIECE_SPECS.slice(0, index).reduce((sum, before) => sum + before.length, 0),
}));

const radiusAt = (fromTip: number) => TIP_RADIUS + ((BUTT_RADIUS - TIP_RADIUS) * fromTip) / LENGTH;

const UP = new Vector3(0, 1, 0);

export interface CueStickProps {
  /** The cue ball's centre, in table coordinates (m). */
  ball: { x: number; y: number };
  ballRadius: number;
  /** Bearing of the shot, radians, 0 = +x, counter-clockwise from above. */
  directionRad: number;
  /** m/s — how far it draws back. */
  speed: number;
  /** rad/s, as in the shot: where the tip meets the ball. */
  topspin: number;
  sidespin: number;
  /** The stroke's timing (performance.now()); absent while lining up. */
  stroke?: { startMs: number; endMs: number } | null;
}

export function CueStick({
  ball,
  ballRadius,
  directionRad,
  speed,
  topspin,
  sidespin,
  stroke,
}: CueStickProps) {
  const groupRef = useRef<Group>(null);
  const materialRefs = useRef<(MeshStandardMaterial | null)[]>([]);

  const power = speedToPower(speed);
  const restGap = 0.02 + power * 0.06;
  const drawBack = 0.06 + power * 0.16;

  // Table (x, y) → scene (x, height, −y).
  const forward = new Vector3(Math.cos(directionRad), 0, -Math.sin(directionRad));
  const right = new Vector3(-forward.z, 0, forward.x);
  // From the tip towards the butt: back along the shot, and up a little.
  const back = forward
    .clone()
    .multiplyScalar(-Math.cos(ELEVATION))
    .addScaledVector(UP, Math.sin(ELEVATION));
  const top = Math.max(-1, Math.min(1, topspin / SPIN_LIMIT));
  const side = Math.max(-1, Math.min(1, sidespin / SPIN_LIMIT));
  // Where the tip meets the ball: behind its centre, nudged by the spin
  // (left side spin is struck left of centre).
  const contact = new Vector3(ball.x, ballRadius, -ball.y)
    .addScaledVector(forward, -ballRadius * Math.sqrt(1 - (TIP_REACH * TIP_REACH) / 2))
    .addScaledVector(UP, ballRadius * TIP_REACH * top)
    .addScaledVector(right, -ballRadius * TIP_REACH * side);
  const orientation = new Quaternion().setFromUnitVectors(UP, back);

  useFrame(() => {
    const group = groupRef.current;
    if (!group) return;
    let gap = restGap;
    let opacity = 1;
    if (stroke) {
      const now = performance.now();
      const span = Math.max(1, stroke.endMs - stroke.startMs);
      const t = (now - stroke.startMs) / span;
      if (t < DRAW_SHARE) {
        const k = Math.max(0, t) / DRAW_SHARE;
        gap = restGap + drawBack * (1 - (1 - k) * (1 - k)); // ease out
      } else if (t < 1) {
        const k = (t - DRAW_SHARE) / (1 - DRAW_SHARE);
        gap = (restGap + drawBack) * (1 - k * k); // ease in, to the ball
      } else {
        gap = 0;
        opacity = Math.max(0, 1 - (now - stroke.endMs) / FADE_MS);
      }
    }
    group.position.copy(contact).addScaledVector(back, gap);
    group.visible = opacity > 0;
    for (const material of materialRefs.current) {
      if (!material) continue;
      material.opacity = opacity;
      material.transparent = opacity < 1;
    }
  });

  return (
    <group ref={groupRef} quaternion={orientation}>
      {PIECES.map((piece, index) => {
        const { start } = piece;
        return (
          <mesh key={piece.color} position={[0, start + piece.length / 2, 0]} castShadow>
            {/* Local +y runs from the tip to the butt (radiusTop is the butt end). */}
            <cylinderGeometry
              args={[radiusAt(start + piece.length), radiusAt(start), piece.length, 20]}
            />
            <meshStandardMaterial
              ref={(material) => {
                materialRefs.current[index] = material;
              }}
              color={piece.color}
              roughness={0.5}
            />
          </mesh>
        );
      })}
    </group>
  );
}
