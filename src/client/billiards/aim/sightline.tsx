/**
 * The aim, drawn on the cloth: a short line from the cue ball along the
 * bearing, longer and warmer with more power. Feedback only — nothing on the
 * table is grabbed to aim; the shot deck under the view sets the shot.
 */
import { Line } from '@react-three/drei';

import type { BallState } from '@shared/billiards/physics';

import { powerColor, speedToPower } from './model';

export function AimSightline({
  cue,
  directionDeg,
  speed,
  ballRadius,
}: {
  /** The cue ball, at rest, in table coordinates. */
  cue: BallState;
  directionDeg: number;
  speed: number;
  ballRadius: number;
}) {
  const power = speedToPower(speed);
  const rad = (directionDeg * Math.PI) / 180;
  const reach = 0.16 + power * 0.5;
  return (
    <group position={[cue.position.x, 0.003, -cue.position.y]}>
      <Line
        points={[
          [Math.cos(rad) * ballRadius, 0, -Math.sin(rad) * ballRadius],
          [Math.cos(rad) * reach, 0, -Math.sin(rad) * reach],
        ]}
        color={powerColor(power)}
        lineWidth={3}
        transparent
        opacity={0.9}
      />
    </group>
  );
}
