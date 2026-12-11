/**
 * Invite someone to this room: the phone's share sheet where there is one
 * (`navigator.share`), otherwise the link goes to the clipboard and the
 * button says so for a moment. The room's address is the invitation —
 * there is nothing else to send.
 */
import { Check, Share2 } from 'lucide-react';
import { useEffect, useState } from 'react';

import { useI18n } from '../i18n/locale-context';
import { TESTID } from '../testing/testids';
import { Button } from '../ui/button';

const COPIED_FEEDBACK_MS = 2000;

export function ShareRoomButton() {
  const { t } = useI18n();
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    if (!copied) return;
    const timer = setTimeout(() => setCopied(false), COPIED_FEEDBACK_MS);
    return () => clearTimeout(timer);
  }, [copied]);

  const share = async () => {
    const url = window.location.href;
    if (typeof navigator.share === 'function') {
      try {
        await navigator.share({ title: t('billiards.room.shareTitle'), url });
        return;
      } catch (error) {
        // Closing the share sheet is not a failure; anything else falls back.
        if (error instanceof DOMException && error.name === 'AbortError') return;
      }
    }
    try {
      await navigator.clipboard.writeText(url);
      setCopied(true);
    } catch (error) {
      console.error('could not copy the room link', error);
    }
  };

  return (
    <Button variant="secondary" testId={TESTID.billiards.share} onClick={() => void share()}>
      {copied ? <Check aria-hidden size="1em" /> : <Share2 aria-hidden size="1em" />}
      <span aria-live="polite">
        {copied ? t('billiards.room.linkCopied') : t('billiards.room.share')}
      </span>
    </Button>
  );
}
