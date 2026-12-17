/**
 * The cue: a short plain stick behind the cue ball, pointing along the shot —
 * so everyone at the table can see what is about to be played (game rooms).
 * Deliberately not a lifelike cue: small enough to stay out of the way.
 *
 *   - Lining up: it rests a little behind the ball, further back the harder
 *     the shot; its tip sits where the spin pad says it will meet the ball.
 *   - Stroke (`stroke` set): it draws back (the first 65 % of the windup,
 *     easing out), then drives through (easing in) to meet the ball exactly
 *     at `stroke.endMs` — when the balls start to move — and fades.
 *
 * Seen from above it is a plain line along the bearing; it is lifted only a
 * little at the back.
 */
import { useFrame } from '@react-three/fiber';
import { useRef } from 'react';
import { Quaternion, Vector3, type Group, type MeshStandardMaterial } from 'three';

import { SPIN_LIMIT } from '../spin/model';
import { speedToPower } from './model';

/** Length and radius of the stick (m) — about 3.7 ball diameters long. */
const LENGTH = 0.24;
const RADIUS = 0.005;
const COLOR = '#f4efe2';
/** The back end is lifted this far above the tip's line (rad). */
const ELEVATION = (3 * Math.PI) / 180;
/** How far from the centre the tip can meet the ball, as a share of its radius. */
const TIP_REACH = 0.55;
/** Share of the stroke spent drawing back. */
const DRAW_SHARE = 0.65;
/** How long the cue takes to fade after it meets the ball (ms). */
const FADE_MS = 250;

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
  const materialRef = useRef<MeshStandardMaterial>(null);

  const power = speedToPower(speed);
  const restGap = 0.012 + power * 0.03;
  const drawBack = 0.03 + power * 0.07;

  // Table (x, y) → scene (x, height, −y).
  const forward = new Vector3(Math.cos(directionRad), 0, -Math.sin(directionRad));
  const right = new Vector3(-forward.z, 0, forward.x);
  // From the tip towards the back end: back along the shot, and up a little.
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
    const material = materialRef.current;
    if (material) {
      material.opacity = opacity;
      material.transparent = opacity < 1;
    }
  });

  return (
    <group ref={groupRef} quaternion={orientation}>
      {/* Local +y runs from the tip back. */}
      <mesh position={[0, LENGTH / 2, 0]} castShadow>
        <cylinderGeometry args={[RADIUS, RADIUS, LENGTH, 16]} />
        <meshStandardMaterial ref={materialRef} color={COLOR} roughness={0.6} />
      </mesh>
    </group>
  );
}
