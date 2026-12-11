/**
 * One billiards room — /billiards/lab/:id or /billiards/game/:id.
 *
 * The strike variables (initial velocity vector, spin axis / rate) and the
 * physical coefficients fully determine the evolution; because the engine is
 * a fixed-step pure function, the "predicted paths" overlay is not an
 * approximation but exactly what the live run will do.
 *
 * A LAB is a page: the table, then every control under it (beside it from
 * 64rem). A fullscreen button on the view puts the view alone on the screen,
 * with the controls a bottom sheet away.
 *
 * A GAME is the view and nothing else. The stage always fills the viewport
 * (immersive: above the site header and footer, no page scroll), and every
 * piece of game UI lives in it — in the world (the aim schemes, the in-scene
 * Strike) or on the HUD layer's anchors:
 *
 *   top-left      back to the lobby, the room's title, the cue-potted hint
 *   top-right     invite, native fullscreen (where the browser has it),
 *                 shot settings (a bottom sheet: aim scheme, prediction)
 *   bottom-right  the turn — the button that opens the seats sheet
 *   bottom-left   spin (hit-point pad + curve) while a shot can be taken,
 *                 under the aim HUD when the screen-hud scheme is chosen
 *
 * Sheets from ui/overlay sit above the view, so they count as in it. Only a
 * room that cannot be shown (401/403/404) falls back to a plain page.
 */
import { ArrowLeft, Maximize2, Minimize2, SlidersHorizontal } from 'lucide-react';
import { useMemo, useRef, useState } from 'react';
import { useLocation, useParams } from 'react-router';

import type { BilliardsVariant, SimEvent } from '@shared/billiards/game-state';
import { DEFAULT_PARAMS, type BallState } from '@shared/billiards/physics';
import type { RoomKind } from '@shared/billiards/room';
import type { MessageKey } from '@shared/i18n';

import { authApi } from '../api/endpoints';
import { AIM_SCHEMES, activeAimCue } from '../billiards/aim';
import { useAimScheme } from '../billiards/aim/use-aim-scheme';
import { ballLabel, ballSpec, PRESETS } from '../billiards/config';
import { BilliardsControls } from '../billiards/controls';
import { SeatPicker, TurnButton } from '../billiards/game-status';
import { BilliardsScene } from '../billiards/scene';
import { ShareRoomButton } from '../billiards/share-room-button';
import { SpinHud } from '../billiards/spin/spin-hud';
import { HudLayer, HudPanel } from '../billiards/ui';
import { useBilliardsSim, type RoomLoadState } from '../billiards/use-billiards';
import { usePredictedPaths } from '../billiards/use-predicted-paths';
import { useStageFullscreen, type StageFullscreen } from '../billiards/use-stage-fullscreen';
import { useI18n } from '../i18n/locale-context';
import { TESTID } from '../testing/testids';
import { useTheme } from '../theme/theme-context';
import { Alert } from '../ui/alert';
import { Button } from '../ui/button';
// eslint-disable-next-line @typescript-eslint/no-restricted-imports -- live state: the seats and the shot controls keep re-rendering from the room while their sheet is open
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

type Sheet = 'seats' | 'controls' | null;

function BilliardsRoom({ kind, roomId }: { kind: RoomKind; roomId: string }) {
  const { t } = useI18n();
  const sim = useBilliardsSim({ roomId, kind });
  const [showPrediction, setShowPrediction] = useState(true);
  const [aimScheme, setAimScheme] = useAimScheme();
  const [sheet, setSheet] = useState<Sheet>(null);
  const AimOverlay = AIM_SCHEMES[aimScheme].Overlay;
  const aimCue = activeAimCue(sim);
  const preset = PRESETS[sim.variant];
  const isGame = kind === 'game';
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

  const title = isGame
    ? t('billiards.room.gameTitle', { variant: t(SHORT_VARIANT_LABEL[sim.variant]) })
    : t('billiards.title');
  const cueIsPotted = sim.snapshot.find((ball) => ball.id === preset.cueBallId)?.potted ?? false;

  const controls = (
    <BilliardsControls
      sim={sim}
      showPrediction={showPrediction}
      onShowPredictionChange={setShowPrediction}
      aimScheme={aimScheme}
      onAimSchemeChange={setAimScheme}
    />
  );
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
      <BilliardsScene
        sim={sim}
        prediction={prediction}
        aimScheme={aimScheme}
        strikeLabel={t('billiards.strike')}
      />
      {/* Screen-space widgets over the 3D view. The layer owns the
          geography; each widget just names an anchor, so they coexist
          without knowing about each other. */}
      <HudLayer>
        {AimOverlay && aimCue && (
          <AimOverlay
            cue={aimCue}
            shot={sim.shot}
            onShotChange={sim.setShot}
            ballRadius={DEFAULT_PARAMS.ballRadius}
          />
        )}
        {aimCue && <SpinHud shot={sim.shot} onShotChange={sim.setShot} />}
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
        {sim.canPlaceBalls && sim.phase === 'idle' && (
          <HudPanel anchor="top-left" testId={TESTID.billiards.hudHint} className="hud-hint">
            {t('billiards.dragHint')}
          </HudPanel>
        )}
        {isGame && sim.phase === 'idle' && cueIsPotted && (
          <HudPanel anchor="top-left" testId={TESTID.billiards.hudHint} className="hud-hint">
            {/* No free placement in a game, and no ball-in-hand rule yet. */}
            {t('billiards.cuePottedGameHint')}
          </HudPanel>
        )}
        <HudPanel anchor="top-right" className="hud-toolbar">
          {isGame && <ShareRoomButton iconOnly />}
          {(!isGame || fullscreen.nativeAvailable) && <FullscreenButton fullscreen={fullscreen} />}
          {isGame && (
            <Button
              variant="secondary"
              testId={TESTID.billiards.controlsButton}
              onClick={() => setSheet('controls')}
              aria-haspopup="dialog"
              aria-label={t('billiards.hud.shotSettings')}
              title={t('billiards.hud.shotSettings')}
            >
              <SlidersHorizontal aria-hidden size="1.25em" />
            </Button>
          )}
        </HudPanel>
        {isGame && (
          <HudPanel anchor="bottom-right">
            <TurnButton sim={sim} onOpen={() => setSheet('seats')} />
          </HudPanel>
        )}
        {!isGame && fullscreen.active && (
          <HudPanel anchor="bottom-right" className="hud-toolbar">
            <Button
              variant="secondary"
              testId={TESTID.billiards.controlsButton}
              onClick={() => setSheet('controls')}
              aria-haspopup="dialog"
            >
              <SlidersHorizontal aria-hidden size="1.1em" />
              {t('billiards.hud.controls')}
            </Button>
          </HudPanel>
        )}
      </HudLayer>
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
      {(isGame || fullscreen.active) && (
        <BottomSheet
          open={sheet === 'controls'}
          onClose={closeSheet}
          title={isGame ? t('billiards.hud.shotSettings') : t('billiards.hud.controls')}
          testId={TESTID.billiards.controlsSheet}
          snapPoint={isGame ? 'content' : 'full'}
        >
          {controls}
        </BottomSheet>
      )}
    </section>
  );
}
