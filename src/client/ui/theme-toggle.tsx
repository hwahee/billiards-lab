/**
 * Light/dark switch, an icon button in the header. It shows the theme the
 * click switches TO (a moon while light, a sun while dark); the other global
 * preferences (design variant, language) stay in the footer.
 */
import { Moon, Sun } from 'lucide-react';

import { useI18n } from '../i18n/locale-context';
import { TESTID } from '../testing/testids';
import { useTheme } from '../theme/theme-context';
import { Button } from './button';

export function ThemeToggle() {
  const { t } = useI18n();
  const { theme, toggleTheme } = useTheme();

  return (
    <Button
      variant="ghost"
      onClick={toggleTheme}
      aria-label={theme === 'light' ? t('common.theme.dark') : t('common.theme.light')}
      testId={TESTID.app.themeToggle}
    >
      {theme === 'light' ? <Moon aria-hidden size="1em" /> : <Sun aria-hidden size="1em" />}
    </Button>
  );
}
