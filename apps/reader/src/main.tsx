// `./content/zod.js` (imported through the modules below) switches zod's JIT
// off before any schema is built, so the CSP needs no 'unsafe-eval' (C7).
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { entries, loaders } from 'virtual:reader-library';
import { App } from './app/App.js';
import { boot, readInjectedConfig } from './app/boot.js';
import { createContentLoader } from './content/loader.js';
import { stripLaterTickets, takeQrTicket } from './group/deep-link.js';
import { createPastedLinkSignal } from './group/pasted-link.js';
import { safeLocalStorage, safeSessionStorage } from './group/session-store.js';
import { readLibrarySource } from './library/library-source.js';
import './styles/tokens.css';
import './styles/global.css';

// First, before the config, the book, any request or any error screen: take
// a QR ticket out of the fragment and the session history (#24 R3). It is
// kept only in memory and handed to the app once.
const qrLanding = takeQrTicket(window.location, window.history);
// A link pasted later is stripped too; the app only learns that it happened (#25 AC57).
const pastedLinks = createPastedLinkSignal();
stripLaterTickets(window, pastedLinks.notify);

// The library: the build-time one, or the server's runtime index when a
// folder is mounted (#177, ADR 0035).
const injected = readInjectedConfig(document);
const library = readLibrarySource(document, entries, loaders, {
  origin: window.location.origin,
  fetchTimeoutSeconds: injected.ok ? injected.config.fetchTimeoutSeconds : 15,
});

const { config, configIssue, uiLang, route } = boot(
  document,
  navigator.languages,
  window.location,
  library.entries.map((entry) => entry.contentId),
  library.issue,
);

const loader = config
  ? createContentLoader({
      bundled: library.loaders,
      config: {
        srcOrigins: config.srcOrigins,
        fetchTimeoutSeconds: config.fetchTimeoutSeconds,
        srcMaxBytes: config.srcMaxBytes,
      },
    })
  : null;

// One guarded localStorage for the flag choices and the theme (ADR 0027, 0036).
const local = safeLocalStorage();

const container = document.getElementById('root');
if (container) {
  createRoot(container).render(
    <StrictMode>
      <App
        config={config}
        configIssue={configIssue}
        uiLang={uiLang}
        route={route}
        entries={library.entries}
        loader={loader}
        storage={safeSessionStorage()}
        flagStorage={local}
        themeStorage={local}
        qrLanding={qrLanding}
        pastedLinks={pastedLinks}
      />
    </StrictMode>,
  );
}
