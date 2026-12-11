/**
 * /billiards — the lobby every game of billiards starts from.
 *
 * Every table is a room on the server (shared by every instance), so the
 * lobby is where rooms are listed and opened:
 *   - games: open to everyone, guests included. A game's variant is chosen
 *     here and fixed for good; anyone may enter, take a free seat or watch.
 *   - labs: personal practice rooms, members only for now (admins only
 *     later). The lobby lists only the caller's own. With sign-in turned
 *     off (`AUTH_DRIVER=none`) everyone gets them.
 *
 * Laid out for a phone first: one column of full-width, thumb-sized
 * targets; wider screens put the two halves side by side.
 */
import { ChevronRight, RefreshCw } from 'lucide-react';
import { useState } from 'react';
import { Link, useNavigate } from 'react-router';

import type { BilliardsVariant } from '@shared/billiards/game-state';
import type { BilliardsRoomSnapshot, BilliardsRoomSummary } from '@shared/billiards/room';
import { parseUtcIso } from '@shared/time';

import { useBilliardsLobby, useCaller, useCreateBilliardsRoom } from '../api/queries';
import { PRESETS } from '../billiards/config';
import { useI18n } from '../i18n/locale-context';
import { TESTID } from '../testing/testids';
import { Alert } from '../ui/alert';
import { Badge } from '../ui/badge';
import { Button } from '../ui/button';
import { Spinner } from '../ui/spinner';

const VARIANTS: readonly BilliardsVariant[] = ['carom', 'pool'];

/** The page a room lives on. */
export function billiardsRoomPath(room: { id: string; kind: 'lab' | 'game' }): string {
  return `/billiards/${room.kind}/${room.id}`;
}

function VariantChoice({
  value,
  onChange,
}: {
  value: BilliardsVariant;
  onChange: (variant: BilliardsVariant) => void;
}) {
  const { t } = useI18n();
  return (
    <fieldset className="billiards-choice">
      <legend className="visually-hidden">{t('billiards.preset.label')}</legend>
      {VARIANTS.map((variant) => (
        <label key={variant} className="billiards-choice__option">
          <input
            type="radio"
            name="billiards-variant"
            value={variant}
            checked={value === variant}
            onChange={() => onChange(variant)}
            data-testid={TESTID.billiards.lobby.variant(variant)}
          />
          <span className="billiards-choice__label">{t(PRESETS[variant].labelKey)}</span>
        </label>
      ))}
    </fieldset>
  );
}

/**
 * "3 minutes ago": short enough for a phone row, and zone-free (a duration,
 * not a wall-clock time). `now` is when the list was fetched, which keeps
 * rendering pure and is never more than one refresh old.
 */
function openedAgo(createdAt: string, now: number, locale: string): string {
  const minutes = Math.round((parseUtcIso(createdAt).getTime() - now) / 60_000);
  const format = new Intl.RelativeTimeFormat(locale, { numeric: 'auto' });
  return Math.abs(minutes) < 60
    ? format.format(minutes, 'minute')
    : format.format(Math.round(minutes / 60), 'hour');
}

function RoomRow({ room, now }: { room: BilliardsRoomSummary; now: number }) {
  const { t, locale } = useI18n();
  const taken = room.takenSeats.length;
  return (
    <li>
      {/* A whole-row link: one big target to thumb, rather than a small button. */}
      <Link
        to={billiardsRoomPath(room)}
        data-testid={TESTID.billiards.lobby.room(room.id)}
        className="billiards-room-row"
      >
        <span className="billiards-room-row__main">
          <span className="billiards-room-row__title">{t(PRESETS[room.variant].labelKey)}</span>
          <span className="billiards-room-row__meta muted">
            {t('billiards.lobby.createdAt', { time: openedAgo(room.createdAt, now, locale) })}
          </span>
        </span>
        {room.kind === 'game' && (
          <span className="billiards-room-row__seats">
            <Badge tone={taken < 2 ? 'success' : 'neutral'}>
              {taken < 2 ? t('billiards.lobby.seatOpen') : t('billiards.lobby.full')}
            </Badge>
            <span className="muted">{t('billiards.lobby.seats', { taken })}</span>
          </span>
        )}
        <ChevronRight aria-hidden size="1.25em" className="billiards-room-row__chevron" />
      </Link>
    </li>
  );
}

export function BilliardsLobbyPage() {
  const { t } = useI18n();
  const navigate = useNavigate();
  const caller = useCaller();
  const lobby = useBilliardsLobby();
  const create = useCreateBilliardsRoom();
  const [variant, setVariant] = useState<BilliardsVariant>('carom');
  // Labs are members-only; with sign-in turned off there is no split.
  const canUseLabs = caller === 'member' || caller === 'anyone';

  const open = (snapshot: BilliardsRoomSnapshot) => void navigate(billiardsRoomPath(snapshot.room));

  return (
    <section className="billiards-lobby" data-testid={TESTID.billiards.lobby.page}>
      <header className="billiards-lobby__header">
        <h2>{t('billiards.lobby.title')}</h2>
        <p className="muted">{t('billiards.lobby.description')}</p>
      </header>

      {create.isError && <Alert tone="error">{t('billiards.lobby.createFailed')}</Alert>}

      <div className="billiards-lobby__columns">
        <section className="billiards-group billiards-lobby__new">
          <h3>{t('billiards.lobby.newGame')}</h3>
          <VariantChoice value={variant} onChange={setVariant} />
          <div className="billiards-lobby__cta">
            <Button
              testId={TESTID.billiards.lobby.createGame}
              loading={create.isPending && create.variables.kind === 'game'}
              disabled={create.isPending}
              onClick={() => create.mutate({ kind: 'game', variant }, { onSuccess: open })}
            >
              {t('billiards.lobby.createGame')}
            </Button>
          </div>
        </section>

        <section className="billiards-group billiards-lobby__list">
          <div className="billiards-lobby__list-header">
            <h3>
              {t('billiards.lobby.games')}
              {lobby.data && <span className="muted"> ({lobby.data.games.length})</span>}
            </h3>
            <Button
              variant="ghost"
              testId={TESTID.billiards.lobby.refresh}
              aria-label={t('billiards.lobby.refresh')}
              onClick={() => void lobby.refetch()}
              disabled={lobby.isFetching}
            >
              <RefreshCw aria-hidden size="1.1em" />
            </Button>
          </div>
          {lobby.isPending ? (
            <p className="billiards-lobby__status">
              <Spinner size="sm" /> <span className="muted">{t('common.loading')}</span>
            </p>
          ) : lobby.isError ? (
            <Alert
              tone="error"
              testId={TESTID.billiards.lobby.error}
              action={
                <Button
                  variant="secondary"
                  testId={TESTID.billiards.lobby.retry}
                  onClick={() => void lobby.refetch()}
                >
                  {t('common.retry')}
                </Button>
              }
            >
              {t('billiards.lobby.loadFailed')}
            </Alert>
          ) : lobby.data.games.length === 0 ? (
            <p className="muted billiards-lobby__status">{t('billiards.lobby.games.empty')}</p>
          ) : (
            <ul className="billiards-room-list" data-testid={TESTID.billiards.lobby.games}>
              {lobby.data.games.map((room) => (
                <RoomRow key={room.id} room={room} now={lobby.dataUpdatedAt} />
              ))}
            </ul>
          )}
        </section>

        {canUseLabs && (
          <section className="billiards-group billiards-lobby__labs">
            <h3>{t('billiards.lobby.labs')}</h3>
            <p className="muted billiards-lobby__hint">{t('billiards.lobby.labs.description')}</p>
            {lobby.data && lobby.data.labs.length > 0 ? (
              <ul className="billiards-room-list" data-testid={TESTID.billiards.lobby.labs}>
                {lobby.data.labs.map((room) => (
                  <RoomRow key={room.id} room={room} now={lobby.dataUpdatedAt} />
                ))}
              </ul>
            ) : (
              lobby.isSuccess && (
                <p className="muted billiards-lobby__status">{t('billiards.lobby.labs.empty')}</p>
              )
            )}
            <div className="billiards-lobby__cta">
              <Button
                variant="secondary"
                testId={TESTID.billiards.lobby.createLab}
                loading={create.isPending && create.variables.kind === 'lab'}
                disabled={create.isPending}
                onClick={() => create.mutate({ kind: 'lab' }, { onSuccess: open })}
              >
                {t('billiards.lobby.createLab')}
              </Button>
            </div>
          </section>
        )}
      </div>
    </section>
  );
}
