/**
 * App shell: providers (query cache, theme, locale, overlays), router, and the layout
 * with the shared footer, which routes can opt out of one group at a time.
 * The header is the service name (a link home), the light/dark switch and the
 * account controls. Page links live in the footer's link columns, and the
 * other global preference switches (design variant / language) in its
 * identity row — see ./ui/footer.tsx and ./ui/app-controls.tsx.
 */
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { BrowserRouter, Link, Navigate, Outlet, Route, Routes } from 'react-router';

import { isRetryableError } from './api/http';
import { AccountControls } from './auth/account-controls';
import { LOGO, resolveBrand } from './brand';
import { LocaleProvider, useI18n } from './i18n/locale-context';
import { BilliardsLobbyPage } from './pages/billiards-lobby-page';
import { BilliardsPage } from './pages/billiards-page';
import { DesignSystemPage } from './pages/design-system-page';
import { HomePage } from './pages/home-page';
import { NotFoundPage } from './pages/not-found-page';
import { SignInFailedPage } from './pages/sign-in-failed-page';
import { TESTID } from './testing/testids';
import { ThemeProvider } from './theme/theme-context';
import { BrandLogo, brandClass } from './ui/brand-logo';
import { Footer } from './ui/footer';
import { ThemeToggle } from './ui/theme-toggle';
import { useBrandCollapse } from './ui/use-brand-collapse';
import { OverlayProvider } from './ui/overlay';

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 30_000,
      // One retry, and only when it could change the answer (never on a 4xx).
      retry: (failureCount, error) => failureCount < 1 && isRetryableError(error),
    },
  },
});

function Header() {
  const { t } = useI18n();
  const brand = resolveBrand(t('app.title'), t('app.tagline'), LOGO);
  const { ref, collapsed } = useBrandCollapse(!!LOGO, brand.title + brand.tagline);

  return (
    <header className="app-header" data-testid={TESTID.app.header}>
      <div ref={ref} className={brandClass(!!LOGO, collapsed)}>
        {/* Decorative: the title link beside it is the way home for keyboards
            and screen readers. */}
        {LOGO && (
          <Link to="/" className="brand__logo" tabIndex={-1} aria-hidden="true">
            <BrandLogo />
          </Link>
        )}
        <div className="brand__text">
          {/* With no nav row, the service name is the way home (billiards) from any page. */}
          <h1 className="app-header__title">
            <Link to="/" data-testid={TESTID.app.homeLink}>
              <span className={brand.titleVisible ? undefined : 'visually-hidden'}>
                {brand.title}
              </span>
            </Link>
          </h1>
          {brand.tagline && <p className="app-header__tagline muted">{brand.tagline}</p>}
        </div>
      </div>

      {/* Theme switch first, so the account controls stay at the row's end. */}
      <div className="app-controls">
        <ThemeToggle />
        <AccountControls />
      </div>
    </header>
  );
}

/**
 * The chrome wrapped around a routed page.
 *
 * `footer` is the per-route switch for the shared footer. It defaults to
 * `true`, so a new route keeps the footer unless it explicitly opts out —
 * the exception has to be declared, never the rule.
 */
function AppLayout({ footer = true }: { footer?: boolean }) {
  const { t } = useI18n();
  return (
    <div className="app-shell">
      <a className="skip-link" href="#main">
        {t('common.skipToContent')}
      </a>
      <Header />
      <main id="main" className="app-main">
        <Outlet />
      </main>
      {footer && <Footer />}
    </div>
  );
}

/**
 * Route table. Chrome is expressed with layout routes rather than a flag
 * consulted inside the pages, so which routes carry the footer is readable
 * here in one place.
 *
 * Routes are ranked by specificity, not by source order, so the `*` fallback
 * below never shadows a concrete path declared in another group.
 */
function AppRoutes() {
  return (
    <Routes>
      {/* Standard chrome: header + footer. */}
      <Route element={<AppLayout />}>
        {/* Billiards is what this app is for, so the root goes straight
            there rather than to the Todos demo. `replace`, so Back leaves
            the site instead of bouncing off the redirect. */}
        <Route path="/" element={<Navigate to="/billiards" replace />} />
        <Route path="/billiards" element={<BilliardsLobbyPage />} />
        <Route path="/billiards/lab/:id" element={<BilliardsPage kind="lab" />} />
        <Route path="/billiards/game/:id" element={<BilliardsPage kind="game" />} />
        {/* The boilerplate's home (todos demo + home chat) lives here. */}
        <Route path="/todos" element={<HomePage />} />
        <Route path="/design-system" element={<DesignSystemPage />} />
        <Route path="/sign-in-failed" element={<SignInFailedPage />} />
        <Route path="*" element={<NotFoundPage />} />
      </Route>

      {/* Pages that own the whole viewport — full-screen editors, embedded
          widgets, kiosk views — go in their own group with the footer off:

      <Route element={<AppLayout footer={false} />}>
        <Route path="/embed/:id" element={<EmbedPage />} />
      </Route> */}
    </Routes>
  );
}

export function App() {
  return (
    <QueryClientProvider client={queryClient}>
      <ThemeProvider>
        <LocaleProvider>
          <BrowserRouter>
            {/* Inside every provider and the router: overlays opened through
                useOverlay() render here, so they see exactly these contexts
                and nothing from the subtree that opened them. */}
            <OverlayProvider>
              <AppRoutes />
            </OverlayProvider>
          </BrowserRouter>
        </LocaleProvider>
      </ThemeProvider>
    </QueryClientProvider>
  );
}
