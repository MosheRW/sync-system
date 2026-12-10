import type { SyncClientLike } from '@mosherw/sync-system-react';
import { useMemo } from 'react';
import type { PublicConfig } from '../config/schema.js';
import type { ContentLoader, ContentSource } from '../content/loader.js';
import { LoadingScreen, StatusScreen } from '../components/StatusScreen.js';
import { type StatusInput, statusView } from '../components/status-screens.js';
import { GroupLibrary } from '../group/GroupLibrary.js';
import { GroupReading } from '../group/GroupReading.js';
import { SyncRoot } from '../group/SyncRoot.js';
import type { QrLanding } from '../group/deep-link.js';
import type { PastedLinkSignal } from '../group/pasted-link.js';
import { type FlagStore, createFlagStore } from '../flags/flag-store.js';
import { type PageStore, type StorageLike, createPageStore } from '../group/session-store.js';
import { I18nProvider, type UiLanguage, useI18n } from '../i18n/index.js';
import type { LibraryEntry } from '../library/types.js';
import { ThemeProvider } from '../theme/ThemeProvider.js';
import type { Route } from './resolve-entry.js';
import { useContent } from './use-content.js';

export interface AppProps {
  config: PublicConfig | null;
  /** Why `config` is `null` (#24 AC1): `sync` shows the sync settings details. */
  configIssue?: 'sync' | 'config' | null;
  uiLang: UiLanguage;
  route: Route | null;
  entries: readonly LibraryEntry[];
  loader: ContentLoader | null;
  /**
   * This tab's `sessionStorage`, already guarded (`safeSessionStorage()`),
   * for the reading position and the group pointer (ADR 0009). `null` or
   * absent: nothing is kept across reloads.
   */
  storage?: StorageLike | null;
  /**
   * The guarded `localStorage` (`safeLocalStorage()`), only for the reader's
   * flag choices (ADR 0027). `null` or absent: choices last until the page
   * closes.
   */
  flagStorage?: StorageLike | null;
  /**
   * The same guarded `localStorage`, for the theme setting (ADR 0036 E1).
   * `null` or absent: the setting lasts until the page closes.
   */
  themeStorage?: StorageLike | null;
  /**
   * A QR ticket this page load arrived with, already removed from the URL
   * (#24 R3). Memory only; ignored when sync is off.
   */
  qrLanding?: QrLanding | null;
  /** Pasted QR links that were stripped and not used (#25 AC57): a counter only. */
  pastedLinks?: PastedLinkSignal;
  /** Tests only: a scripted sync client instead of the provider-owned one. */
  syncClient?: SyncClientLike;
}

function Status({ input, libraryOn }: { input: StatusInput; libraryOn: boolean }) {
  const i18n = useI18n();
  return <StatusScreen view={statusView(input, i18n, libraryOn)} />;
}

function ReadingRoute({
  loader,
  source,
  config,
  pages,
  flags,
}: {
  loader: ContentLoader;
  source: ContentSource;
  config: PublicConfig;
  pages: PageStore;
  flags: FlagStore;
}) {
  const i18n = useI18n();
  const { state, retry } = useContent(loader, source, config.fetchTimeoutSeconds);
  const libraryOn = config.library === 'on' && config.entry !== 'single-book';

  switch (state.status) {
    case 'loading':
      return state.showIndicator ? (
        <LoadingScreen stillLoading={state.stillLoading} />
      ) : (
        <main aria-busy="true" />
      );
    case 'error':
      return (
        <StatusScreen
          view={statusView({ kind: 'content-error', error: state.error }, i18n, libraryOn)}
          onRetry={retry}
          retrying={state.retrying}
        />
      );
    case 'ready': {
      // Nothing from a refused file ever reaches this point (AC3, AC4).
      const { metadata, document: doc } = state.content;
      const restored = pages.read(metadata.contentId, metadata.fingerprint, doc.pages.length);
      return (
        <GroupReading
          source={source}
          content={state.content}
          focusContent={state.afterRetry}
          // This tab's page for this exact text (#24 AC36, Decision Q3).
          initialIndex={restored ?? 0}
          restoredPage={restored !== null}
          onPageChange={(index) => pages.write(metadata.contentId, metadata.fingerprint, index)}
          flagStore={flags}
        />
      );
    }
  }
}

function Routes({
  config,
  configIssue,
  route,
  entries,
  loader,
  storage = null,
  flagStorage = null,
  qrLanding = null,
  pastedLinks,
  syncClient,
}: Omit<AppProps, 'uiLang' | 'themeStorage'>) {
  const pages = useMemo(() => createPageStore(storage), [storage]);
  const flags = useMemo(() => createFlagStore(flagStorage), [flagStorage]);
  const bundledIds = useMemo(() => entries.map((entry) => entry.contentId), [entries]);
  if (!config || !route || !loader) {
    return (
      <Status
        input={{ kind: 'not-configured', syncInvalid: configIssue === 'sync' }}
        libraryOn={false}
      />
    );
  }
  const routes = (
    <RouteView
      config={config}
      route={route}
      entries={entries}
      loader={loader}
      pages={pages}
      flags={flags}
    />
  );
  // Sync off: item 7's solo reader, no group control and no connection (AC2).
  if (config.sync === null) return routes;
  return (
    <SyncRoot
      sync={config.sync}
      storage={storage}
      landing={qrLanding}
      {...(pastedLinks !== undefined ? { pastedLinks } : {})}
      libraryOn={config.library === 'on' && config.entry !== 'single-book'}
      singleBook={config.entry === 'single-book'}
      bundledIds={bundledIds}
      srcOrigins={config.srcOrigins}
      {...(syncClient !== undefined ? { client: syncClient } : {})}
    >
      {routes}
    </SyncRoot>
  );
}

function RouteView({
  config,
  route,
  entries,
  loader,
  pages,
  flags,
}: {
  config: PublicConfig;
  route: Route;
  entries: readonly LibraryEntry[];
  loader: ContentLoader;
  pages: PageStore;
  flags: FlagStore;
}) {
  switch (route.kind) {
    case 'reading':
      return (
        <ReadingRoute
          loader={loader}
          source={route.source}
          config={config}
          pages={pages}
          flags={flags}
        />
      );
    case 'library':
      return <GroupLibrary entries={entries} />;
    case 'book-not-found':
      return (
        <Status
          input={{ kind: 'book-not-found', contentId: route.contentId }}
          libraryOn={route.libraryLink}
        />
      );
    case 'no-book':
    case 'invalid-link':
      return <Status input={{ kind: route.kind }} libraryOn={route.libraryLink} />;
  }
}

/** The reading app: one route per page load (architecture P4). */
export function App({ uiLang, themeStorage = null, ...rest }: AppProps) {
  return (
    <ThemeProvider storage={themeStorage}>
      <I18nProvider lang={uiLang}>
        <Routes {...rest} />
      </I18nProvider>
    </ThemeProvider>
  );
}
