# Billiards Lab (`/billiards`)

A deterministic billiards simulation rendered with three.js /
@react-three/fiber / @react-three/drei, with two selectable presets: carom
(pocketless, 4 balls) and pool (6 pockets, 15 numbered balls + cue ball).

The goal is **not** a realistic "feel of hitting a ball" but a variable
laboratory: you set the strike vector, the spin axis / rate and the physical
coefficients, and the entire evolution — position, cushion reflections,
ball–ball interactions, momentum loss — is computed deterministically and
played back in 3D. Because the engine is a fixed-timestep pure function, the
"predicted paths" overlay is exactly the trajectory the live run will follow.

## Where things live

| Piece                                                           | Path                                                                       |
| --------------------------------------------------------------- | -------------------------------------------------------------------------- |
| Physics engine (pure TS, no rendering deps), incl. pockets      | `src/shared/billiards/physics.ts`                                          |
| Engine tests (determinism, draw/follow, cushions, pockets)      | `src/shared/billiards/physics.test.ts`                                     |
| Bit-identity checks + the pre-optimisation reference            | `src/shared/billiards/physics.determinism.test.ts`, `physics.reference.ts` |
| Prediction benchmark / golden fixture regeneration              | `scripts/billiards-bench.ts`, `scripts/billiards-golden.ts`                |
| Serializable game state, presets, placement, tray               | `src/shared/billiards/game-state.ts`                                       |
| Game-state tests (JSON round-trip, collision log, rack)         | `src/shared/billiards/game-state.test.ts`                                  |
| Room wire protocol (kinds, snapshots, per-kind commands, lobby) | `src/shared/billiards/room.ts`                                             |
| Match rules (4-ball, 8-ball shot judgement; pure)               | `src/shared/billiards/rules.ts`                                            |
| Room-free table state (tagged with the table kind)              | `src/shared/billiards/table-state.ts`                                      |
| Room timeline (anchored records, materialize, commands)         | `src/server/services/billiards/room-timeline.ts`                           |
| Shared room store (memory / redis, compare-and-set)             | `src/server/services/billiards/room-store*.ts`                             |
| Rooms service (create/read/command, access, rest broadcast)     | `src/server/services/billiards/room-service.ts`                            |
| Room HTTP surface (`/api/billiards/rooms`)                      | `src/server/routes/billiards.ts`                                           |
| Room integration tests (HTTP, `/ws`, two instances)             | `src/server/http/billiards*.integration.test.ts`                           |
| Presentation config (ball specs/colours, default shot)          | `src/client/billiards/config.ts`                                           |
| Client room state (commands, local shot replay)                 | `src/client/billiards/use-billiards.ts`                                    |
| Fullscreen (native, immersive fallback)                         | `src/client/billiards/use-stage-fullscreen.ts`                             |
| Game HUD (seats/turn, invite)                                   | `src/client/billiards/game-status.tsx`, `share-room-button.tsx`            |
| Scoreboard, last call, game over                                | `src/client/billiards/match-board.tsx`                                     |
| Shot deck (spin pad, aim pad, Strike)                           | `src/client/billiards/shot-deck.tsx`                                       |
| Spin pad and its model (square pad, swerve)                     | `src/client/billiards/spin/`                                               |
| Aim pad (wheel + hub), sightline, cue, aim model                | `src/client/billiards/aim/`                                                |
| UI substrate (HUD layer, scene drag, fine-adjust drag)          | `src/client/billiards/ui/`                                                 |
| 3D scene (table, pockets, balls, sightline, prediction lines)   | `src/client/billiards/scene.tsx`                                           |
| Lab panel (table, simulation, physics)                          | `src/client/billiards/controls.tsx`                                        |
| Lobby / room pages                                              | `src/client/pages/billiards-lobby-page.tsx`, `billiards-page.tsx`          |

## Rooms

Every game of billiards runs in a **room**, and a server holds many of them
(protocol: `src/shared/billiards/room.ts`). A room is:

- **room info** — id (10 hex chars), kind, the owning member of a lab;
- **settings** — variant, physics coefficients, playback speed;
- **table state** — a `TableState` (`src/shared/billiards/table-state.ts`):
  the balls, sim clock and collision log, tagged with the kind of table they
  were laid out on (`carom` / `pocket`). It belongs to no room — a room only
  holds one — so a layout can later be copied between rooms on the same
  table (JSON export/import is planned, not built). `fitsVariant` refuses a
  layout from the other table;
- **match** (game rooms only) — the two seats, whose turn it is, and the
  score of the match (see "Match rules" below).

The two kinds differ in what may change after creation:

|                     | lab (`/billiards/lab/:id`)                                                                 | game (`/billiards/game/:id`)                                        |
| ------------------- | ------------------------------------------------------------------------------------------ | ------------------------------------------------------------------- |
| Who                 | the member who created it, nobody else (guest 401, other member 403); later admins only    | anyone, guests included                                             |
| Settings            | variant, coefficients, speed: any time                                                     | fixed at creation (variant chosen, default coefficients, speed 1)   |
| Commands            | strike, reset, variant, params, simSpeed, togglePause, stepOnce, placeBall, settleIntoTray | join (a seat), leave, strike, placeCueBall, settleIntoTray, rematch |
| Listed in the lobby | only to its owner ("my labs")                                                              | to everyone                                                         |

A command the room's kind does not accept fails validation (400).

Rooms live in a **store shared by every server instance**, chosen like
presence by `PUBSUB_DRIVER`: `redis` keeps each room as one JSON record
(`billiards:room:<id>`, written with a version compare-and-set) plus lobby
indexes; `memory` keeps them in the process (one instance, dev, tests). No
database table is involved. A room expires 30 minutes after its last write,
and every instance keeps extending the rooms its sockets are watching — so a
room disappears half an hour after the last person leaves.

## Server-authoritative architecture

The authority is the server, but **no server runs a timer to roll the
balls**. A room record stores a timeline anchor — the table state at some
moment, that moment's wall-clock time, the leftover fixed-step accumulator,
the playback speed and the phase. Because the engine is deterministic, the
state at any later time is a pure function of the anchor:
`materialize(record, now)` advances the anchored state by
`floor((accumulator + elapsed × speed) / SIM_DT)` steps through the shared
`advanceUntilRest`, and if the balls come to rest on the way the room is idle
from that step on (and, in a game, the turn has passed). Any instance can do
this for any room, so no instance owns a room and an instance dying mid-shot
changes nothing.

Every command is `load → materialize(now) → apply → re-anchor at now →
compare-and-set`, retried on a version conflict. Pausing, stepping, changing
coefficients or speed mid-shot, and settling a ball into the tray are all the
same move: bring the timeline to now, change it, anchor again. A `GET`
materializes without writing.

Clients never integrate the live game on the server's behalf. Every input is
a command POSTed to `/api/billiards/rooms/:id`, and every response is the
full authoritative `BilliardsRoomSnapshot`. Commands illegal in the current
phase (strike while running, …) are no-ops that still return the
authoritative state.

Realtime fan-out: every applied command publishes the room's snapshot on the
pub/sub bus (`CHANNELS.billiardsUpdated`, payload `{roomId, snapshot}`), and
the `/ws` bridge publishes it to that room's topic; with
`PUBSUB_DRIVER=redis` this crosses instances. The feed is strictly opt-in per
socket and per room (`{type:'subscribe',channel:'billiards',roomId}` over
`/ws`, validated; a socket follows one room at a time, and a lab only for its
owner), because pages that don't render that table must not receive it.

**The rolling balls are not streamed.** A whole shot needs exactly two
broadcasts: the strike echo (phase `running`, velocities just set — the
initial conditions) and the at-rest snapshot (authoritative final positions

- the turn flip). The instance that leaves a room running works out, by
  simulating ahead, when it will come to rest and sets a timer for that
  moment; when it fires it materializes, writes the idle state and publishes
  it. If that instance is gone, nothing is lost: the next read or command
  materializes the same rest state, and clients replay the shot locally
  anyway. Cross-engine floating point (Bun/JSC vs. V8) agrees to ~1e-15 m over
  a full break shot, so a client can replay the identical trajectory locally.

**A game strike winds up first.** So that the other player and the
spectators see a shot coming, a game's strike anchors the timeline
`STRIKE_WINDUP_MS` (700 ms) in the future: the cue ball gets its velocity at
once, but `materialize` leaves a room alone until the anchor (it must not
re-anchor to "now", or the windup would never end), and `restAtMs` already
counts from the anchor. Every snapshot carries `windupMs`, the windup left at
the moment it was taken. A client holds its replay until then — keeping the
earliest end when the same shot's snapshot arrives again — and every screen
plays the cue's stroke meanwhile (`aim/cue-stick.tsx`). Labs strike at once.

**The shooter's aim is relayed live, never stored.** While it is a game
tab's turn and the table waits, it sends its shot settings over `/ws`
(`{type:'aim',channel:'billiards',roomId,playerId,aim}`) when they change, at
most every 100 ms, and every 2 s as a heartbeat for screens that join. The
server accepts an aim only from a socket that follows that room, drops a
socket's aims closer than 50 ms, and fans it out over the pub/sub bus
(`CHANNELS.billiardsAim`) as an aim frame next to the snapshot frames. It
does not check `playerId`; receivers show an aim only while its player has
the turn (it names a seat, it is not proof of who sent it). The other screens
draw that aim as the sightline and the cue at the cue ball.

Rendering (input replication / local replay): each client adopts arriving
snapshots — command echoes, `/ws` pushes, and a watchdog poll while
`running` (~0.7 Hz with a healthy socket, 4 Hz without) — and, while the
phase is `running`, advances the same fixed-step engine locally — through the shared
`advanceUntilRest`, so it stops on exactly the step the server's timeline
declares the shot over — from the
adopted state inside the frame loop (`renderBalls(now)`), giving full
600 Hz smoothness with zero streaming latency. Reconciliation rules: a
running snapshot behind the local replay clock (params change, tray
settling, poll response) is adopted and fast-forwarded to the local clock —
deterministic, hence seamless; one ahead of it is adopted as-is (a skip
bounded by one network latency, only when a mid-shot command occurred); the
at-rest snapshot is held until the local replay reaches rest (or it lags by
more than one second), so the tail of the shot plays out before the
invisible ~1e-15 m correction. Drags apply locally first (the same shared
placement rules), sync on a trailing throttle, and briefly ignore pushed
snapshots (own echoes), so the pointer never fights the authority. The
strike _preview_ (`predictPaths`) also runs client-side — like the replay,
it is a pure function of the last snapshot. Aiming changes its input on
every pointer move, and pointer events arrive at the mouse's polling rate
rather than the display's, so `usePredictedPaths` records the inputs during
render and does the work from a `requestAnimationFrame` callback: a burst of
moves computes once, for the newest values. `PredictionLines` likewise
derives its scene-space point arrays once per result, because a fat line
rebuilds its whole geometry whenever it is handed a new array.

## Game rooms: seats and turns

Anyone can create a game from the lobby, guests included (CLAUDE.md records
this as an exception to the guest rule). Each browser tab generates a
per-tab player identity (`sessionStorage`); it names a seat but is **not**
proof of identity — guest identity will come from the member server later.

- A visitor picks a free seat (`{type:'join',playerId,seat}`); a taken seat
  or an already-seated caller is a no-op. Everyone else watches.
- Striking needs **both seats taken**, and only the active seat's player may
  strike; anyone else gets **403 FORBIDDEN** and nothing moves.
- When the shot comes to rest the server judges it (see "Match rules") and
  decides whether the same seat shoots again or the turn passes.
- **Ball in hand** (pool): after a foul the next player gets ball in hand
  (`match.ballInHand`). Until they strike, only
  they may move the cue ball, anywhere on the table and as often as they like
  (`{type:'placeCueBall',playerId,x,y}`, same placement rules as the lab's
  `placeBall`). Striking clears it. Other balls never move by hand in a game.
- Leaving (`{type:'leave'}`, sent best-effort on `pagehide` with `keepalive`)
  frees the seat. The identity survives per tab, so a reload can take the
  seat back if it is still free.

### Match rules

The judgement is a pure function, `judgeShot` in `src/shared/billiards/rules.ts`.
It reads a **shot log**: who struck which ball, what that ball touched first and
after, whether a ball reached a cushion after the first contact, and what was
potted. The server keeps the log on the room record (`record.shot`, never in a
snapshot). It is started by the strike and folded from the collision events of
every `materialize`, so it survives a shot that runs across instances. Labs keep
no log and have no rules.

**4-ball (carom).** Seat 1 strikes the white ball, seat 2 the yellow; each is
the other's "opponent ball".

- The cue ball touches both reds and not the opponent ball: **+1**, and the
  same player shoots again.
- It touches the opponent ball, or nothing at all: **−1** (never below 0), and
  the turn passes.
- Anything else: no points, the turn passes.
- The first to 10 points wins.

**8-ball (pool)**, no called shots.

- **Break** (the first shot): the table stays open. An 8 potted on the break is
  spotted back on the foot spot (pushed toward the foot cushion while that spot
  is taken) and does not lose. Potting any ball without a scratch keeps the
  table.
- **Groups**: on an open table, a legal shot that pots balls of only one group
  (solids 1–7, stripes 9–15) gives that group to the shooter.
- A **legal shot** hits the right ball first (on an open table anything but
  the 8; otherwise your group, or the 8 once your group is cleared), then pots a
  ball or sends some ball to a cushion, and does not scratch.
- Potting your own group (any non-8 on an open table) on a legal shot keeps the
  table. Otherwise the turn passes.
- **Foul** (scratch, no contact, wrong ball first, no cushion after contact):
  the turn passes and the opponent gets ball in hand anywhere. Balls potted on
  a foul stay down.
- **The 8**: potted on a legal shot after your group was cleared — you win.
  Potted before that, or on a foul — you lose.

**Game over.** `match.winner` is set and `match.lastShot` says why. Strike and
`placeCueBall` are then no-ops. A seated player may send `{type:'rematch'}`:
the table is re-racked, scores and groups reset, `generation` is bumped, the
seats stay, and the other seat breaks this time.

## Physics model

Coordinates: table plane x/y, z up, SI units. Equal-mass uniform spheres,
`I = 2/5·m·R²`. Fixed step `SIM_DT = 1/600 s` — determinism requires that the
step never varies, so the render loop feeds an accumulator, never `dt`.

Rotation is quaternion-based: every ball starts at the identity quaternion
and carries its orientation as part of the physics state. Each step advances
it by `q ← Δq(ω·dt) ⊗ q` from the angular velocity ω, so rolling, cushion
rebounds and ball–ball impacts (which change ω) all flow into the visible
rotation through the same quaternion integration. ω itself stays a vector —
an instantaneous rotation _rate_ is a vector, the quaternion is the
accumulated rotation _state_. Rendering only converts the quaternion into
three.js axes (`(x, y, z, w) → (x, z, −y, w)`).

- **Strike** (`strike()`): one aim quaternion (rotation about ẑ by the
  direction) carries the aim frame onto the table. In the aim frame
  forward = x̂, left = ŷ, up = ẑ, so `v = (speed, lateralSpeed, ·)` and
  `ω = (−rollspin, topspin, sidespin)`; both are rotated by the quaternion
  into world space. Topspin > 0 matches natural forward roll; sidespin > 0
  bends the rebound to the left of travel; lateralSpeed > 0 starts the ball
  moving left of the aim; rollspin > 0 (spin around the travel axis) curves
  the path to the left.
- **Sliding regime**: cloth friction `−μs·m·g·û` acts opposite the
  contact-point slip `u = v + ω×(−R·ẑ)`; `|u|` decays at `3.5·μs·g`.
  This converts topspin/backspin into follow/draw, and converts rollspin
  into a sideways slip → a laterally curving path. The curve lasts only
  while the ball slides; once pure rolling is reached the path is straight
  again (massé-like behaviour).
- **Rolling regime**: once slip vanishes, rolling resistance `μr·g`
  decelerates `v` under the no-slip constraint (`ωx = −vy/R, ωy = vx/R`).
- **Vertical spin** (english) decays independently at `2.5·μsp·g/R`.
- **Cushion**: normal component restituted by `e`; a tangential friction
  impulse (capped at `μc·|Jn|`) acts on the contact slip `vt − R·ωz`, so
  sidespin visibly changes the rebound angle and the cushion eats spin.
- **Ball–ball**: equal-mass normal restitution impulse plus a tangential
  friction impulse (capped at `μb·|Jn|`) on the horizontal contact slip,
  which produces deterministic "throw" and spin transfer. Follow/draw after
  impact emerges naturally: the cue ball keeps its ω through the impact and
  cloth friction re-converts it into motion.
- **Pockets** (pool only): the table carries six circular pocket mouths —
  the 4 corners plus the middle of each long rail. Each step, a ball not yet
  potted is checked against every pocket; if its centre lies inside the
  mouth's radius and its speed is at or below `pocketCaptureSpeed`, it is
  flagged `potted`, its velocity/spin are zeroed, and it rests at the
  pocket's own coordinates. Potted balls are frozen: skipped entirely by
  friction, cushion and ball–ball collision from then on. A ball moving
  faster than `pocketCaptureSpeed` passes straight over the mouth instead of
  dropping — the deliberate stand-in for modelling real pocket-jaw geometry.
  Where the ball ends up visually from there (shrinking away, reappearing in
  a tray) is a client-only concern — see "Pocketed-ball tray" below.

## Presets

- **Carom** (`CAROM_TABLE`, `createInitialGameState`): 4 balls (white and
  yellow cue balls — one per seat in a game — plus two reds), no pockets.
- **Pool** (`POOL_TABLE`, `createPoolGameState`): cue ball behind the head
  string plus 15 numbered balls racked in the standard triangle at the foot
  spot — apex is the 1-ball, the 8-ball sits at the centre of the middle
  row, and the back row's two corners are one solid (7) and one stripe (15).
  Six pockets as described above.

Switching the **Game** selector in the Table group re-racks the layout via
the preset's `createState()` and resets the sim clock/collision log.

## Pocketed-ball tray

A captured ball doesn't just vanish: `scene.tsx`'s `BallMeshes` runs a
client-only, wall-clock-driven animation on top of the physics state (which
already parked the ball at the pocket, inert) — it shrinks in place at the
pocket mouth (`POT_ANIM_SHRINK`), disappears for a beat (`POT_ANIM_HIDDEN`),
then calls `sim.settleIntoTray(ballId)` to move it into the tray (see below)
and grows back in (`POT_ANIM_GROW`). None of this is simulated physics; it's
purely presentational, tracked per ball in a small phase state machine
(`shrinking → hidden → growing`) so a mid-flight ball is neither draggable
nor rendered from stale physics state.

The tray itself (`config.ts`) is one dedicated area just outside a short
(vertical) edge of the table — a small wooden shelf, flush with the frame's
top surface — laid out as an 8×2 slot grid (`traySlotPosition`) rather than
a single point, so several balls potted in succession land spaced apart
instead of piling on top of each other. `settleIntoTray` hands each newly
captured ball the first slot not already sat in by another potted ball
(`nextFreeTraySlot`, comparing against every other ball still resting past
the felt); dragging a ball back onto the table frees its slot for reuse.

Once settled, a tray ball can be dragged like any other (`sim.placeBall`):
moved within the tray freely, or dropped back onto the felt — which clears
`potted` and lets it rejoin play, subject to the same bounds/overlap rules
as any other placement. `strikeCue()` refuses to fire while the cue ball is
potted, and the shot deck's Strike says "place the cue ball" instead for the
same reason: a potted cue ball must be dragged back onto the table
before it can be struck again.

## Free ball placement

In a lab, while idle, any ball can be picked up and dropped anywhere on the
table — useful for setting up a specific practice shot. Game rooms do not
accept `placeBall`, so the drag is off there. `sim.placeBall(ballId, x, y)`
(`use-billiards.ts`) clamps the target inside the rails and rejects it
outright if it would overlap another ball (the ball simply stops following
the cursor at the point of contact). The drag itself (`scene.tsx`) is
tracked by an invisible plane raised above every ball, so pointer moves keep
hitting the plane — not whatever ball is currently under the cursor — for
the whole gesture; `OrbitControls` is disabled for the duration so orbiting
the camera and dragging a ball never fight over the same pointer.

## The shot deck

Everything a shot needs is on one card under the view, the **shot deck**
(`shot-deck.tsx`):

```
┌──────────┐  ╭──────╮
│   spin   │  │wheel │  aim pad: the outer wheel turns the
│   pad    │  │ (2.5)│  direction, the hub sets the power
│          │  ╰──────╯
│          │  [Strike]
└──────────┘
```

- The **spin pad** (`spin/spin-pad.tsx`) is the largest control, at the left
  end, because a point _inside_ it is picked. It is a square: up is follow
  (topspin), down is draw (backspin), left/right is side spin, ±250 rad/s on
  each axis, and every corner is reachable. Its value is not printed beside
  it — that would cost the pad room — but floats above the finger while the
  pad is held; a badge on its corner (or a double tap) returns it to the
  centre.
- The **aim pad** (`aim/aim-pad.tsx`) sets direction and power in one
  circle with two parts. The outer **wheel** turns the direction: grab it
  anywhere and turn, and the direction turns by as much — it never jumps to
  the finger, and one drag can go round more than once; a tap on the wheel
  points the shot that way. The **hub** inside sets the power: drag up for
  harder, down for softer, the circle's height covering the whole range; it
  shows the speed and fills from the bottom, and a bubble above repeats the
  speed while the finger covers it. Where the press lands (wheel from 62 %
  of the radius out) decides what it drives for the whole press, so turning
  never changes power and vice versa. Near the centre (inside 30 % of the
  radius) a finger's bearing swings wildly, so it does not turn the wheel.
  There is no angle readout.
- **Strike** is a small, flat button under the aim pad that says only
  "Strike"; its bottom edge shows the power colour. When this tab cannot strike it says why — their turn, rolling, place the
  cue ball, game over — and the other controls dim.

The deck has its own row under the canvas, so it never covers a ball and
does not move when the turn changes. It is only for the players: a game's
spectator (no seat) gets no deck, no prediction toggle and no ball-in-hand
hint — just the table, the scoreboard and the last call, plus a "pick a seat"
button at the bottom of the view while a seat is free. A phone held sideways (landscape, at
most 30rem high) splits it into two columns either side of the view: spin
under the left thumb, the stroke under the right. A large screen shows the
same deck, bigger. The rest of the UI is at the top of the view (see the
page's header comment): the room bar and the turn pill top-left, the
prediction toggle, invite and fullscreen top-right.

### Press, or hold and then drag

Every deck control uses one gesture (`ui/fine-drag.ts`):

- press and **move straight away** (more than 6 px within 400 ms): the value
  follows the finger (the aim pad's wheel and hub move by the drag); a tap
  without moving sets the value under the finger;
- press and **hold still** for 400 ms, then move: **fine adjustment** — the
  value starts from where it was and moves by a quarter of the drag (a fifth
  of the turn for the aim pad's wheel). A yellow ring and a "fine adjust" chip show,
  and the device vibrates briefly where it can.

A long press must never select text or open the callout menu, so the stage
is `user-select: none` / `-webkit-touch-callout: none`, the deck cancels
`contextmenu`, and each control prevents the press's default action and
focuses itself by hand (without a focus ring) so the keyboard still lands
there. Every control is a focusable ARIA slider: arrows nudge, shift+arrows
jump.

### Spin and swerve

The shot carries only topspin and sidespin; the ball always starts along the
aim (`lateralSpeed` is never sent). Side spin also **swerves** the ball:
`toStrikeInput` adds `rollspin = SWERVE_RATIO · sidespin` (0.2,
`spin/model.ts`), which the engine's sliding model turns into a curving path
(see Strike above). How far it bends then follows from the engine — follow
shortens the slide and with it the bend, draw lengthens both. At 1.5 m/s
with full left spin the ball bends about 33 cm over its first metre without
follow, about 8 cm with follow 200. The protocol still accepts
`lateralSpeed`/`rollspin`, so the engine is unchanged.

### The HUD layer and the scene drag

`ui/hud.tsx` is the overlay above the 3D view: it owns the geography (five
anchors) and each widget merely names one, so several can share a corner
without knowing about each other. It is transparent to pointer events, so
orbiting and dragging the table keep working everywhere the HUD isn't.

In the scene, only ball placement wants the pointer; while it holds it the
camera controls stand down. `ui/drag.tsx` makes that explicit — a drag is
claimed by name, the scene reads whether anything is claimed to toggle
`OrbitControls`, and a release anywhere (even off the canvas) ends it. On
the cloth the aim is shown as a sightline from the cue ball
(`aim/sightline.tsx`), feedback only. In a game a short plain stick — the cue —
is drawn behind the cue ball too (`aim/cue-stick.tsx`), on every screen: it follows the live aim
— its tip where the spin will be struck, further back the harder the shot —
and on a strike it draws back and drives through to meet the ball exactly as
the windup ends.

## Engine cost (read before "tidying" the hot path)

A pool prediction rolls sixteen balls out to rest at 600 Hz, and it runs
while the player aims, so its cost lands directly in the interaction. Three
things in `stepPhysics` are shaped by that, and all three look like
over-cleverness until you know what they cost:

- **`Math.hypot` is avoided on rejection paths.** It costs ~33 ns a call
  against ~3 ns for `dx*dx + dy*dy`, and at one point it was ~77% of the
  engine. Where a call only answers a yes/no question about a threshold, the
  squared form decides it — but only outside a relative band
  (`COMPARE_BAND`) around the threshold, inside which the exact call still
  runs. So no decision is ever made by the cheaper form anywhere the two
  could disagree. Do not "simplify" these back, and do not widen them to
  replace a `Math.hypot` whose _value_ is used.
- **The pair pass rejects in the loop, not in the call.** It is 120 pairs
  per step for a full rack and almost none are near touching. The survivors
  still go through `collideBallPair` in ascending `(i, j)` order, which
  matters: the pass is Gauss–Seidel, de-penetrating positions that later
  pairs then measure against. Reordering it, or culling with a bound that is
  not provably conservative, changes results.
- **Balls that are standing perfectly still skip two steps.** For such a
  ball `integrateFriction` reduces to writing five zeros and
  `collideWithCushions` cannot write at all. The zeros are written rather
  than skipped, because they are also what normalises a `-0` left by an
  earlier step — and the engine does produce those. Pocket capture keeps
  running, since a ball at rest in a mouth must drop.

`scripts/billiards-bench.ts` measures it. As of the change that introduced
all this, p50 per prediction: carom 1.09 ms, pool 6.60 ms into the rack,
1.04 ms for a shot that misses it.

**Any change here has to be bit-identical**, or the preview stops matching
the live run and the client replay stops matching the server.
`physics.determinism.test.ts` is what enforces that. It replays a generated
corpus through both the engine and `physics.reference.ts` — a verbatim copy
of the engine before any of this — comparing every step component-wise with
`Object.is`, so `-0` is not quietly accepted as `0`, and comparing the event
sequences too. The corpus includes states the engine would not reach on its
own: balls parked in and beside pocket mouths, pairs exactly touching and
slightly overlapping, velocities just under the rest thresholds. A second
check replays `__fixtures__/golden-steps.json`, recorded before the
optimisation existed, so editing the engine and its reference together still
fails.

If the physics is ever meant to change, change it, watch both fail, and
regenerate the fixture deliberately (`bun run scripts/billiards-golden.ts`)
— saying so in the commit.

## UI variables

- **Shot**: everything is on the shot deck under the view (see above) —
  spin on the square pad (side spin also swerves the ball), direction on the
  aim pad's wheel, power on its hub, then Strike. The same deck serves labs and games.
- **Physics coefficients**: μs, μr, μsp, cushion restitution & friction,
  ball restitution & friction — all adjustable live; the prediction reruns
  on every change. Pool adds a pocket capture speed slider.
- **Simulation**: playback speed (0.1–3×), pause / resume, single-step
  (1/60 s), reset. The prediction overlay toggle is the eye at the top of
  the view.
- **Live state**: per-ball `|v|` and `|ω|`, sim clock, and a collision log
  (cushion / ball events with timestamps).
