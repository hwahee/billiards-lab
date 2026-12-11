/**
 * One billiards room — /billiards/lab/:id or /billiards/game/:id.
 *
 * The strike variables (initial velocity vector, spin axis / rate) and the
 * physical coefficients fully determine the evolution; because the engine is
 * a fixed-step pure function, the "predicted paths" overlay is not an
 * approximation but exactly what the live run will do.
 *
 * A lab shows every control; a game shows only the shot controls, with the
 * seats and the turn above the table (the first thing a phone shows), and
 * an invite button that shares the room's address.
 */
import { ArrowLeft } from 'lucide-react';
import { useMemo, useState } from 'react';
import { useLocation, useParams } from 'react-router';

import { DEFAULT_PARAMS, type BallState } from '@shared/billiards/physics';
import type { RoomKind } from '@shared/billiards/room';

import { AIM_SCHEMES, activeAimCue } from '../billiards/aim';
import { useAimScheme } from '../billiards/aim/use-aim-scheme';
import { ballLabel, ballSpec, PRESETS } from '../billiards/config';
import { HudLayer, HudPanel } from '../billiards/ui';
import { BilliardsControls } from '../billiards/controls';
import { BilliardsScene } from '../billiards/scene';
import type { SimEvent } from '@shared/billiards/game-state';

import { authApi } from '../api/endpoints';
import { GameStatus } from '../billiards/game-status';
import { ShareRoomButton } from '../billiards/share-room-button';
import { useBilliardsSim, type RoomLoadState } from '../billiards/use-billiards';
import { usePredictedPaths } from '../billiards/use-predicted-paths';
import { useI18n } from '../i18n/locale-context';
import { TESTID } from '../testing/testids';
import { useTheme } from '../theme/theme-context';
import { Alert } from '../ui/alert';
import { Button } from '../ui/button';
import { Spinner } from '../ui/spinner';

function BallReadout({ ball }: { ball: BallState }) {
  const { t } = useI18n();
  const spec = ballSpec(ball.id);
  const speed = Math.hypot(ball.velocity.x, ball.velocity.y);
  const spin = Math.hypot(ball.spin.x, ball.spin.y, ball.spin.z);
  return (
    <li className="billiards-readout__row" data-testid={TESTID.billiards.ballState(ball.id)}>
      <span className="billiards-readout__dot" style={{ background: spec.color }} aria-hidden />
      <span className="billiards-readout__name">{ballLabel(t, ball.id)}</span>
      <code>
        {ball.potted ? (
          t('billiards.potted')
        ) : (
          <>
            v {speed.toFixed(2)} m/s · ω {spin.toFixed(0)} rad/s
          </>
        )}
      </code>
    </li>
  );
}

function EventLog({ events }: { events: SimEvent[] }) {
  const { t } = useI18n();
  return (
    <div data-testid={TESTID.billiards.eventLog}>
      <h4 className="billiards-readout__subtitle">{t('billiards.events')}</h4>
      {events.length === 0 ? (
        <p className="muted billiards-readout__empty">{t('billiards.events.empty')}</p>
      ) : (
        <ol className="billiards-events">
          {events
            .slice()
            .reverse()
            .map((entry, index) => {
              const { event } = entry;
              const text =
                event.type === 'ball'
                  ? t('billiards.event.ball', {
                      ball: ballLabel(t, event.ballId),
                      other: ballLabel(t, event.otherId),
                    })
                  : event.type === 'cushion'
                    ? t('billiards.event.cushion', { ball: ballLabel(t, event.ballId) })
                    : t('billiards.event.pocket', { ball: ballLabel(t, event.ballId) });
              return (
                <li key={`${entry.time}-${index}`}>
                  <code>{entry.time.toFixed(2)}s</code> {text}
                </li>
              );
            })}
        </ol>
      )}
    </div>
  );
}

/** Why a room cannot be shown, and what the visitor can do about it. */
function RoomUnavailable({ load }: { load: Extract<RoomLoadState, { status: 'error' }> }) {
  const { t, locale } = useI18n();
  const { theme, design } = useTheme();
  const location = useLocation();
  const message =
    load.httpStatus === 401
      ? t('billiards.room.signInNeeded')
      : load.httpStatus === 403
        ? t('billiards.room.notYours')
        : load.httpStatus === 404
          ? t('billiards.room.notFound')
          : t('billiards.room.loadFailed');
  return (
    <div className="billiards-unavailable">
      <Alert
        tone={load.httpStatus === 401 ? 'info' : 'error'}
        testId={TESTID.billiards.unavailable}
      >
        {message}
      </Alert>
      <div className="billiards-unavailable__actions">
        {load.httpStatus === 401 && (
          <Button
            testId={TESTID.billiards.signIn}
            onClick={() =>
              window.location.assign(
                authApi.signInUrl(location.pathname + location.search, { theme, design, locale }),
              )
            }
          >
            {t('auth.signIn')}
          </Button>
        )}
        {load.httpStatus === null && (
          <Button
            variant="secondary"
            testId={TESTID.billiards.retry}
            onClick={() => window.location.reload()}
          >
            {t('common.retry')}
          </Button>
        )}
        <Button variant="secondary" to="/billiards" testId={TESTID.billiards.lobbyLink}>
          {t('billiards.room.backToLobby')}
        </Button>
      </div>
    </div>
  );
}

/**
 * The route element: one room per id. Keyed by id so moving to another room
 * starts from a clean slate instead of carrying the last room's local state.
 */
export function BilliardsPage({ kind }: { kind: RoomKind }) {
  const { id = '' } = useParams();
  return <BilliardsRoom key={`${kind}:${id}`} kind={kind} roomId={id} />;
}

function BilliardsRoom({ kind, roomId }: { kind: RoomKind; roomId: string }) {
  const { t } = useI18n();
  const sim = useBilliardsSim({ roomId, kind });
  const [showPrediction, setShowPrediction] = useState(true);
  const [aimScheme, setAimScheme] = useAimScheme();
  const AimOverlay = AIM_SCHEMES[aimScheme].Overlay;
  const aimCue = activeAimCue(sim);
  const preset = PRESETS[sim.variant];

  // Exact preview: the current strike applied to a clone of the current
  // layout and run to rest by the same deterministic engine. Aiming changes
  // its input on every pointer move, so it runs on a frame callback rather
  // than here — see usePredictedPaths.
  const prediction = usePredictedPaths({
    // Only for whoever is about to shoot: a spectator's or the waiting
    // player's default shot would just be noise over the table.
    enabled: showPrediction && aimCue !== null,
    balls: sim.snapshot,
    cueBallId: preset.cueBallId,
    table: preset.table,
    physics: sim.physics,
    shot: sim.shot,
  });

  // Derived once per snapshot: the readout list below is rebuilt whenever
  // this array is, and aiming re-renders this page dozens of times a second
  // without touching the snapshot at all.
  const orderedSnapshot = useMemo(
    () =>
      preset.ballSpecs
        .map((spec) => sim.snapshot.find((ball) => ball.id === spec.id))
        .filter((ball): ball is BallState => ball !== undefined),
    [preset, sim.snapshot],
  );

  const title =
    kind === 'lab'
      ? t('billiards.title')
      : t('billiards.room.gameTitle', { variant: t(preset.labelKey) });

  return (
    <section className="billiards-page" data-testid={TESTID.billiards.page}>
      <header className="billiards-header">
        <div className="billiards-header__bar">
          <Button variant="ghost" to="/billiards" testId={TESTID.billiards.lobbyLink}>
            <ArrowLeft aria-hidden size="1.1em" />
            {t('billiards.room.backToLobby')}
          </Button>
          {kind === 'game' && sim.load.status === 'ready' && <ShareRoomButton />}
        </div>
        <h2>{title}</h2>
        <p className="muted billiards-header__description">
          {kind === 'lab' ? t('billiards.description') : t('billiards.room.gameDescription')}
        </p>
      </header>
      {sim.load.status === 'error' ? (
        <RoomUnavailable load={sim.load} />
      ) : sim.load.status === 'loading' ? (
        <p className="billiards-loading">
          <Spinner size="sm" /> <span className="muted">{t('common.loading')}</span>
        </p>
      ) : (
        <>
          {kind === 'game' && <GameStatus sim={sim} />}
          <div className="billiards-layout">
            <div className="billiards-canvas" data-testid={TESTID.billiards.canvas}>
              <BilliardsScene
                sim={sim}
                prediction={prediction}
                aimScheme={aimScheme}
                strikeLabel={t('billiards.strike')}
              />
              {/* Screen-space widgets over the 3D view. The layer owns the
                  geography; each widget just names an anchor, so the aim HUD and
                  the status hint coexist without knowing about each other. */}
              <HudLayer>
                {AimOverlay && aimCue && (
                  <AimOverlay
                    cue={aimCue}
                    shot={sim.shot}
                    onShotChange={sim.setShot}
                    ballRadius={DEFAULT_PARAMS.ballRadius}
                  />
                )}
                {sim.canPlaceBalls && sim.phase === 'idle' && (
                  <HudPanel
                    anchor="top-left"
                    testId={TESTID.billiards.hudHint}
                    className="hud-hint"
                  >
                    {t('billiards.dragHint')}
                  </HudPanel>
                )}
              </HudLayer>
            </div>
            <div className="billiards-side">
              <BilliardsControls
                sim={sim}
                showPrediction={showPrediction}
                onShowPredictionChange={setShowPrediction}
                aimScheme={aimScheme}
                onAimSchemeChange={setAimScheme}
              />
              <section className="billiards-group billiards-readout">
                <h3>{t('billiards.group.state')}</h3>
                <p className="muted billiards-readout__time">
                  {t('billiards.simTime')}: <code>{sim.simTime.toFixed(2)}s</code>
                </p>
                <ul className="billiards-readout__list">
                  {orderedSnapshot.map((ball) => (
                    <BallReadout key={ball.id} ball={ball} />
                  ))}
                </ul>
                <EventLog events={sim.events} />
              </section>
            </div>
          </div>
        </>
      )}
    </section>
  );
}
