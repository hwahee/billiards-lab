/**
 * One billiards room — /billiards/lab/:id or /billiards/game/:id.
 *
 * The strike variables (initial velocity vector, spin axis / rate) and the
 * physical coefficients fully determine the evolution; because the engine is
 * a fixed-step pure function, the "predicted paths" overlay is not an
 * approximation but exactly what the live run will do.
 *
 * The stage is two parts: the VIEW (the 3D table with the HUD layer over
 * it) and the SHOT DECK under it — spin, direction, power, Strike — which
 * a phone held sideways splits into columns either side of the view. Every
 * other control sits at the top of the view:
 *
 *   top-left   back to the lobby and the room's title, then (games) the
 *              turn — the pill that opens the seats sheet — and any hint
 *   top-right  the prediction toggle, invite (games), fullscreen, and in a
 *              fullscreen lab the lab panel
 *
 * A LAB is a page: the stage, then the lab panel under it (beside it from
 * 64rem). A fullscreen button puts the stage alone on the screen, with the
 * panel a bottom sheet away.
 *
 * A GAME is the stage and nothing else: it always fills the viewport
 * (immersive: above the site header and footer, no page scroll). Sheets
 * from ui/overlay sit above it, so they count as in it. Only a room that
 * cannot be shown (401/403/404) falls back to a plain page.
 */
import { ArrowLeft, Eye, EyeOff, Maximize2, Minimize2, SlidersHorizontal } from 'lucide-react';
import { useMemo, useRef, useState } from 'react';
import { useLocation, useParams } from 'react-router';

import type { BilliardsVariant, SimEvent } from '@shared/billiards/game-state';
import type { BallState } from '@shared/billiards/physics';
import type { RoomKind } from '@shared/billiards/room';
import type { MessageKey } from '@shared/i18n';

import { authApi } from '../api/endpoints';
import { ballLabel, ballSpec, PRESETS } from '../billiards/config';
import { BilliardsControls } from '../billiards/controls';
import { SeatPicker, TurnButton } from '../billiards/game-status';
import { GameOver, ScoreBoard, ShotCallLine } from '../billiards/match-board';
import { BilliardsScene } from '../billiards/scene';
import { ShareRoomButton } from '../billiards/share-room-button';
import { ShotDeck } from '../billiards/shot-deck';
import { HudLayer, HudPanel } from '../billiards/ui';
import { activeAimCue, useBilliardsSim, type RoomLoadState } from '../billiards/use-billiards';
import { usePredictedPaths } from '../billiards/use-predicted-paths';
import { useStageFullscreen, type StageFullscreen } from '../billiards/use-stage-fullscreen';
import { useI18n } from '../i18n/locale-context';
import { TESTID } from '../testing/testids';
import { useTheme } from '../theme/theme-context';
import { Alert } from '../ui/alert';
import { Button } from '../ui/button';
// eslint-disable-next-line @typescript-eslint/no-restricted-imports -- live state: the seats and the lab panel keep re-rendering from the room while their sheet is open
import { BottomSheet } from '../ui/overlay/declarative';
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

/** Short variant names, for a title that must fit one phone row. */
const SHORT_VARIANT_LABEL: Record<BilliardsVariant, MessageKey> = {
  carom: 'billiards.preset.carom.short',
  pool: 'billiards.preset.pool.short',
};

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

/** In when out, out when in — the same corner either way. */
function FullscreenButton({ fullscreen }: { fullscreen: StageFullscreen }) {
  const { t } = useI18n();
  // A game is immersive already; there the button only adds the browser's
  // own fullscreen on top.
  const exiting = fullscreen.toggleLeaves;
  const label = exiting ? t('billiards.fullscreen.exit') : t('billiards.fullscreen.enter');
  return (
    <Button
      variant="secondary"
      testId={TESTID.billiards.fullscreen}
      onClick={fullscreen.toggle}
      aria-label={label}
      title={label}
    >
      {exiting ? <Minimize2 aria-hidden size="1.25em" /> : <Maximize2 aria-hidden size="1.25em" />}
    </Button>
  );
}

/** Shows or hides the predicted paths; pressed while they are shown. */
function PredictionToggle({
  shown,
  onChange,
}: {
  shown: boolean;
  onChange: (shown: boolean) => void;
}) {
  const { t } = useI18n();
  const label = t('billiards.showPrediction');
  return (
    <Button
      variant="secondary"
      testId={TESTID.billiards.showPrediction}
      onClick={() => onChange(!shown)}
      aria-pressed={shown}
      aria-label={label}
      title={label}
    >
      {shown ? <Eye aria-hidden size="1.25em" /> : <EyeOff aria-hidden size="1.25em" />}
    </Button>
  );
}

type Sheet = 'seats' | 'controls' | null;

function BilliardsRoom({ kind, roomId }: { kind: RoomKind; roomId: string }) {
  const { t } = useI18n();
  const sim = useBilliardsSim({ roomId, kind });
  const [showPrediction, setShowPrediction] = useState(true);
  const [sheet, setSheet] = useState<Sheet>(null);
  const aimCue = activeAimCue(sim);
  const preset = PRESETS[sim.variant];
  const isGame = kind === 'game';
  // Watching a game: no seat, so nothing to aim or strike with — only the
  // table, the score and a way to sit down while a seat is free.
  const spectator = isGame && sim.mySeat === null;
  const ready = sim.load.status === 'ready';

  const stageRef = useRef<HTMLDivElement>(null);
  const fullscreen = useStageFullscreen(stageRef, { alwaysImmersive: isGame && ready });

  // Exact preview: the current strike applied to a clone of the current
  // layout and run to rest by the same deterministic engine. Aiming changes
  // its input on every pointer move, so it runs on a frame callback rather
  // than here — see usePredictedPaths.
  const prediction = usePredictedPaths({
    // Only for whoever is about to shoot: a spectator's or the waiting
    // player's default shot would just be noise over the table.
    enabled: showPrediction && aimCue !== null,
    balls: sim.snapshot,
    cueBallId: sim.cueBallId,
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

  const title = isGame
    ? t('billiards.room.gameTitle', { variant: t(SHORT_VARIANT_LABEL[sim.variant]) })
    : t('billiards.title');

  const controls = <BilliardsControls sim={sim} />;
  const closeSheet = () => setSheet(null);

  if (!ready) {
    return (
      <section className="billiards-page" data-testid={TESTID.billiards.page}>
        <header className="billiards-header">
          <div className="billiards-header__bar">
            <Button
              variant="ghost"
              to="/billiards"
              testId={TESTID.billiards.lobbyLink}
              aria-label={t('billiards.room.backToLobby')}
            >
              <ArrowLeft aria-hidden size="1.25em" />
              <span className="billiards-header__back-text" aria-hidden>
                {t('billiards.room.backToLobby')}
              </span>
            </Button>
            <h2 className="billiards-header__title">{title}</h2>
          </div>
        </header>
        {sim.load.status === 'error' ? (
          <RoomUnavailable load={sim.load} />
        ) : (
          <p className="billiards-loading">
            <Spinner size="sm" /> <span className="muted">{t('common.loading')}</span>
          </p>
        )}
      </section>
    );
  }

  const stage = (
    <div
      ref={stageRef}
      className={[
        'billiards-canvas',
        isGame ? 'billiards-canvas--game' : '',
        fullscreen.immersive ? 'billiards-canvas--immersive' : '',
        fullscreen.active ? 'billiards-canvas--fullscreen' : '',
      ]
        .filter(Boolean)
        .join(' ')}
      data-fullscreen={
        fullscreen.native ? 'native' : fullscreen.immersive ? 'immersive' : undefined
      }
      data-testid={TESTID.billiards.canvas}
    >
      <div className="billiards-view">
        <BilliardsScene sim={sim} prediction={prediction} />
        {/* Screen-space widgets over the 3D view. The layer owns the
            geography; each widget just names an anchor, so they coexist
            without knowing about each other. */}
        <HudLayer>
          {isGame && (
            <HudPanel anchor="top-left" className="hud-room-bar">
              <Button
                variant="secondary"
                to="/billiards"
                testId={TESTID.billiards.lobbyLink}
                aria-label={t('billiards.room.backToLobby')}
                title={t('billiards.room.backToLobby')}
              >
                <ArrowLeft aria-hidden size="1.25em" />
              </Button>
              <h2 className="hud-room-bar__title">{title}</h2>
            </HudPanel>
          )}
          {isGame && (
            <HudPanel anchor="top-left">
              <TurnButton sim={sim} onOpen={() => setSheet('seats')} />
            </HudPanel>
          )}
          {isGame && (
            <HudPanel anchor="top-left">
              <ScoreBoard sim={sim} />
            </HudPanel>
          )}
          {isGame && (
            <HudPanel anchor="top-left">
              <ShotCallLine sim={sim} />
            </HudPanel>
          )}
          {sim.canPlaceBalls && sim.phase === 'idle' && (
            <HudPanel anchor="top-left" testId={TESTID.billiards.hudHint} className="hud-hint">
              {t('billiards.dragHint')}
            </HudPanel>
          )}
          {isGame && !spectator && sim.phase === 'idle' && sim.ballInHand && (
            <HudPanel anchor="top-left" testId={TESTID.billiards.hudHint} className="hud-hint">
              {sim.isMyTurn ? t('billiards.ballInHandHint') : t('billiards.ballInHandOpponentHint')}
            </HudPanel>
          )}
          <HudPanel anchor="top-right" className="hud-toolbar">
            {/* The prediction is only ever drawn for the shooter. */}
            {!spectator && <PredictionToggle shown={showPrediction} onChange={setShowPrediction} />}
            {isGame && <ShareRoomButton iconOnly />}
            {(!isGame || fullscreen.nativeAvailable) && (
              <FullscreenButton fullscreen={fullscreen} />
            )}
            {!isGame && fullscreen.active && (
              <Button
                variant="secondary"
                testId={TESTID.billiards.controlsButton}
                onClick={() => setSheet('controls')}
                aria-haspopup="dialog"
                aria-label={t('billiards.hud.controls')}
                title={t('billiards.hud.controls')}
              >
                <SlidersHorizontal aria-hidden size="1.25em" />
              </Button>
            )}
          </HudPanel>
          {spectator && sim.players.length < 2 && (
            <HudPanel anchor="bottom-center">
              <Button
                variant="primary"
                onClick={() => setSheet('seats')}
                aria-haspopup="dialog"
                testId={TESTID.billiards.takeSeat}
              >
                {t('billiards.turn.pickSeat')}
              </Button>
            </HudPanel>
          )}
        </HudLayer>
        {isGame && <GameOver sim={sim} />}
      </div>
      {!spectator && <ShotDeck sim={sim} />}
    </div>
  );

  return (
    <section
      className={isGame ? 'billiards-page billiards-page--game' : 'billiards-page'}
      data-testid={TESTID.billiards.page}
    >
      {isGame ? (
        stage
      ) : (
        <>
          <header className="billiards-header">
            <div className="billiards-header__bar">
              <Button
                variant="ghost"
                to="/billiards"
                testId={TESTID.billiards.lobbyLink}
                aria-label={t('billiards.room.backToLobby')}
              >
                <ArrowLeft aria-hidden size="1.25em" />
                <span className="billiards-header__back-text" aria-hidden>
                  {t('billiards.room.backToLobby')}
                </span>
              </Button>
              <h2 className="billiards-header__title">{title}</h2>
            </div>
            <p className="muted billiards-header__description">{t('billiards.description')}</p>
          </header>
          <div className="billiards-layout">
            {stage}
            {/* While the view has the whole screen the controls live in the
                sheet instead, and exactly one copy of them is mounted. */}
            {!fullscreen.active && (
              <div className="billiards-side">
                {controls}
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
            )}
          </div>
        </>
      )}
      {isGame && (
        <BottomSheet
          open={sheet === 'seats'}
          onClose={closeSheet}
          title={t('billiards.seat.group')}
          testId={TESTID.billiards.seatsSheet}
        >
          <SeatPicker sim={sim} onDone={closeSheet} />
        </BottomSheet>
      )}
      {!isGame && fullscreen.active && (
        <BottomSheet
          open={sheet === 'controls'}
          onClose={closeSheet}
          title={t('billiards.hud.controls')}
          testId={TESTID.billiards.controlsSheet}
          snapPoint="full"
        >
          {controls}
        </BottomSheet>
      )}
    </section>
  );
}
