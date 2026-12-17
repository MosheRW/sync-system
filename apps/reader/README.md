# Reading app (`@mosherw/sync-system-reader`)

A JSON-driven reading app: it shows one text at a time as a sequence of pages,
handles right-to-left, left-to-right and mixed-direction text, and identifies
each text by its content ID and a fingerprint so a group can check it reads the
same thing. React 19 + Vite, served by a small Node server
([ADR 0001](../../docs/decisions/0001-reading-app-framework.md)).

Item 7 of the roadmap: content, direction and fingerprint. Group sync (joining,
following the leader, mismatch screens) comes in item 8.

## Run

Development (Vite dev server on `http://localhost:5173`, loopback only):

```sh
pnpm install
pnpm --filter @mosherw/sync-system-reader dev
READER_UI_LANG=he pnpm --filter @mosherw/sync-system-reader dev      # Hebrew interface
```

Production build and server (from the repo root):

```sh
pnpm --filter @mosherw/sync-system-reader build    # dist/ (app) and dist-server/ (server)
PORT=8081 pnpm --filter @mosherw/sync-system-reader start
pnpm --filter @mosherw/sync-system-reader preview  # vite preview with the same config and headers
```

Docker (the `reader` service in the root `compose.yaml`, loopback port 8081):

```sh
docker compose up --build           # the reader and the sync server its groups use
docker compose ps reader            # STATUS shows (healthy)
open http://127.0.0.1:8081/         # the library
```

The dev server, `preview` and the production server all validate the
configuration at startup with the same rules; a bad value stops them with
`Config error: ...` lines (the server exits with code 1).

### Pages

| URL                  | Shows                                                           |
| -------------------- | --------------------------------------------------------------- |
| `/?book=<contentId>` | a bundled book, e.g. `/?book=samples%2Fpsalms-he`               |
| `/?src=<url>`        | a text fetched by the browser from an allowed origin            |
| `/library`           | the list of bundled books (only when `READER_LIBRARY=on`)       |
| `/`                  | depends on `READER_ENTRY` (library, "No book selected", a book) |
| `/health`            | `{"status":"ok","version":"X.Y.Z"}` (liveness, JSON)            |

Each reading page shows exactly one book and has no link to other books. A
link with both `book` and `src` (or one of them twice) is an invalid link.
An unknown `?book` always shows "Book not found", never the default book.
In `single-book` mode every URL parameter is ignored and the configured book
opens.

The current page is not kept across a reload (item 8 will sync it).

### HTTPS is required

The fingerprint uses Web Crypto (`crypto.subtle`), which browsers offer only in
a secure context: HTTPS, or `localhost`/`127.0.0.1`. Served over plain HTTP on
a LAN address, every text is refused with "This app needs a secure (HTTPS)
connection". Put the server behind a TLS-terminating reverse proxy, and set
`Strict-Transport-Security` there (the reader server does not send HSTS
because it does not terminate TLS).

## Public image

The reader is published as a Docker image with its own version
([ADR 0023](../../docs/decisions/0023-reader-version-tag-and-image.md)):

| Registry                     | Image                                   |
| ---------------------------- | --------------------------------------- |
| GitHub (canonical)           | `ghcr.io/mosherw/sync-system-reader`    |
| Docker Hub (the same images) | `docker.io/moshewin/sync-system-reader` |

These two are the only official names. Anything else, for example the same
image name under the `mosherw` namespace on Docker Hub (only GHCR uses
`mosherw`), is not this project.

For the reader and the sync server on one domain behind nginx with Let's
Encrypt (the reader connects to `wss://<domain>/ws`), use the production
compose: see [`docs/production.md`](../../docs/production.md).

**Releases:** each reader version has a git tag `reader-vX.Y.Z` and a
section in [`CHANGELOG.md`](CHANGELOG.md) (read its upgrade notes before
moving to a new minor or major). The version on `main` may be ahead of the
newest published image until the maintainer releases it; to run `main`,
build it locally with `docker compose up --build reader` (see [Run](#run)).

Tags: `X.Y.Z`, `X.Y`, `X` and `latest`, each for `linux/amd64` and
`linux/arm64`. The reader's `latest` is the reader's newest release, not the
sync server's. **In production pin `X.Y.Z` or a digest** and check the
digest against the GitHub release notes of `reader-vX.Y.Z`; `latest`, `X`
and `X.Y` move with every release.

To run it (pinned, published on the host's loopback only, behind your TLS
proxy):

```sh
docker run -d --name reader --restart unless-stopped \
  -p 127.0.0.1:8081:8080 \
  --read-only --cap-drop ALL --security-opt no-new-privileges \
  -e READER_SYNC_URL=wss://sync.example.org/ws \
  -e READER_SYNC_API_KEY='<the reader app key from the sync server apps file>' \
  ghcr.io/mosherw/sync-system-reader:1.1.0
```

The same from Docker Hub: replace the last line with
`docker.io/moshewin/sync-system-reader:1.1.0`. Without any `-e` the image
starts the library of bundled books with groups off.

- **Settings.** Every setting is an environment variable, all optional:
  the reader variables, `PORT` (default `8080`) and `HOST` (default
  `0.0.0.0`) in [Configuration](#configuration), and the `READER_SYNC_*`
  variables in [Sync settings](#sync-settings), each with its default and an
  example. A bad value stops the container with `Config error: ...` lines.
- **Pointing at a sync server.** Set `READER_SYNC_URL` to the sync server's
  public `wss://` address and `READER_SYNC_API_KEY` to the key of the
  reader's own registration in that server's apps file. The visitor's
  browser connects to that URL, not the container, so it must be reachable
  from the browser and use TLS. The reader page itself must be served over
  HTTPS as well ([HTTPS is required](#https-is-required)): run it behind a
  TLS-terminating reverse proxy.
- **No secret in the image or its settings.** The image holds only the
  built app, its small Node server and its one runtime dependency (zod);
  no key, token or configuration is baked in, and the configuration comes
  only from the environment at startup. **Every `READER_*` value is sent to
  every visitor's browser** (it is injected into the page), so never put a
  secret there, and never reuse the sync server's or another app's API key.
- **The API key is public by design.** It ships in every page and identifies
  the app; it grants nothing on its own. Give the reader its **own** app
  registration with tight per-app limits (`maxConnections`, join budgets),
  and put **per-IP connection and message rate limits at the reverse
  proxy** (see [Sync settings](#sync-settings)).
- **Keep `?src` off on public deployments.** It is off by default
  (`READER_SRC_ORIGINS` empty). Turning it on lets any link make visitors'
  browsers fetch a text from the listed origins, with the risks in
  [ADR 0006](../../docs/decisions/0006-fetched-content-policy.md) and
  [Fetched content](#fetched-content-src).
- **Port and health.** The container listens on `8080` (`PORT`) as the
  unprivileged `node` user. `/health` is the only health endpoint (liveness;
  there is no `/ready`): it answers `200` with
  `{"status":"ok","version":"X.Y.Z"}`, the image's version. The image's
  `HEALTHCHECK` and the release check both use it. Anyone who reaches it
  sees the version; deny `/health` at the proxy, except from your
  monitoring, if that matters to you.

## Configuration

All settings are environment variables, all optional. Values are trimmed;
empty means unset. The browser receives only the public part (entry, book,
library, interface language, source origins, timeout, size cap) inside
`index.html`; `PORT` and `HOST` never leave the server, and no reader setting
is a secret. Never add a secret to the reader's environment. The sync
settings are under [Groups](#groups).

| Variable                       | Values                                                  | Default                            | Example                       |
| ------------------------------ | ------------------------------------------------------- | ---------------------------------- | ----------------------------- |
| `READER_ENTRY`                 | `library` \| `error` \| `default-book` \| `single-book` | `library`                          | `default-book`                |
| `READER_BOOK`                  | a bundled content ID                                    | none                               | `samples/psalms-he`           |
| `READER_LIBRARY`               | `on` \| `off`                                           | `off` for `single-book`, else `on` | `off`                         |
| `READER_UI_LANG`               | `auto` \| `en` \| `he`                                  | `auto` (browser languages)         | `he`                          |
| `READER_FONTS`                 | `self` \| `google` \| `system`                          | `self` (bundled fonts)             | `google`                      |
| `READER_FONT_UI`               | a bundled or mounted font family name                   | the manifest's UI font             | `Noto Sans Hebrew`            |
| `READER_FONT_READING`          | a bundled or mounted font family name                   | the manifest's reading font        | `My Serif`                    |
| `READER_RESOURCES_DIR`         | absolute path of a mounted folder                       | unset (image: `/resources`)        | `/resources`                  |
| `READER_RESOURCES_MODE`        | `add` \| `replace`                                      | `add`                              | `replace`                     |
| `READER_SRC_ORIGINS`           | comma-separated exact origins                           | empty: `?src` disabled             | `https://content.example.org` |
| `READER_FETCH_TIMEOUT_SECONDS` | integer 1-120                                           | `15`                               | `30`                          |
| `READER_SRC_MAX_BYTES`         | integer 1024-52428800                                   | `5242880` (5 MiB)                  | `1048576`                     |
| `PORT`                         | integer 0-65535                                         | `8080`                             | `8081`                        |
| `HOST`                         | listen address                                          | `0.0.0.0`                          | `127.0.0.1`                   |

Rules (each violation is a startup error naming the variable):

- `READER_ENTRY` decides what `/` with no parameter shows: `library` the
  library, `error` the "No book selected" page, `default-book` the book in
  `READER_BOOK`. `single-book` serves only `READER_BOOK` and ignores every URL
  parameter.
- `READER_BOOK` is required for `default-book` and `single-book`, must be a
  bundled book, and must not be set with `library` or `error` (it would be
  silently unused).
- `READER_LIBRARY=on` serves `/library` and shows "Go to library" / "Back to
  library" links on status pages. `READER_ENTRY=library` needs it `on`;
  `single-book` needs it `off`; `on` with zero bundled books is an error.
- `READER_SRC_ORIGINS` entries must be exact origins as browsers write them:
  `https://host` or `https://host:port`, lowercase, no trailing slash, path,
  query, user name, wildcard or default port (`:443`), and a plain host name
  or IPv4 address (no IPv6 literals, which a CSP source can't hold). `http:`
  is accepted only for `localhost` and `127.0.0.1`, **for development only**: with
  `NODE_ENV=production` the server prints a warning, because any `?src` link
  could then make readers' browsers call that port on their own machine.
- `READER_FONTS` picks where the web fonts come from
  ([ADR 0034](../../docs/decisions/0034-reader-web-fonts-and-delivery-modes.md),
  see [Fonts and licences](#fonts-and-licences)). `self` (default) serves the
  bundled fonts from the reader itself: no third-party request, works
  offline. `google` loads them from Google Fonts instead. **Privacy:** every
  visitor's browser then sends its IP address and user agent (and which
  subsets the page needs) to Google; in the EU this is personal data sent to
  a third party and is likely to need the visitors' consent under the GDPR
  (for example LG München I, 3 O 17493/20, 2022, was about exactly Google
  Fonts). There is no Subresource Integrity for Google's CSS (it differs per
  browser), so `google` also means trusting Google with the page's styling.
  Offline or with Google blocked, the page falls back to the system fonts.
  `system` loads no web font at all (the look before #176, and a kill switch
  if a font ever misbehaves). The values are exact and case-sensitive.
- `READER_SRC_MAX_BYTES`: keep the default unless you need more. A large
  file is parsed, validated and hashed on the reader's device; tens of
  megabytes can freeze a phone's browser tab.
- Every set `READER_*` name must be one of the reader's variables (this table
  and [Sync settings](#sync-settings)): an unknown one, such as the typo
  `READER_SYNC_ULR` (which would silently turn groups off), is a startup error
  naming it, with a "did you mean" for a near miss
  ([ADR 0015](../../docs/decisions/0015-unknown-environment-variables.md)).
  Names that Kubernetes or Docker inject for a service named `reader`
  (`READER_SERVICE_HOST`, `READER_PORT`, `READER_PORT_8080_TCP`, ...) are
  never flagged. `HOST` and `NODE_ENV` have no invalid value; a `HOST` that
  cannot be bound gives `Startup error: cannot listen on port ...`.

The reader checks every variable before it stops and prints one
`Config error: ...` line per problem, then exits 1. A message shows the
offending value of a non-secret variable, cut at 40 characters, so you can see
what the reader read; in a URL everything up to the last `@` is replaced by
`***`, and `READER_SYNC_API_KEY` is never shown. Every message and its fix is
in [`docs/startup-errors.md`](../../docs/startup-errors.md).

### Interface language

The interface ships in English and Hebrew
([ADR 0003](../../docs/decisions/0003-interface-languages.md)). With `auto`
the first browser language whose primary subtag is `en` or `he` wins, else
English. The interface direction (`<html dir>`) follows the interface
language; the content keeps its own direction.

## Fonts and licences

The reader ships two free fonts
([ADR 0034](../../docs/decisions/0034-reader-web-fonts-and-delivery-modes.md)),
both covering Hebrew (with niqqud and cantillation) and Latin:

| Role                         | Family            | Licence                                                                                          |
| ---------------------------- | ----------------- | ------------------------------------------------------------------------------------------------ |
| Interface (`--font-ui`)      | Noto Sans Hebrew  | SIL Open Font License 1.1 ([`fonts/noto-sans-hebrew/OFL.txt`](fonts/noto-sans-hebrew/OFL.txt))   |
| Book text (`--font-reading`) | Noto Serif Hebrew | SIL Open Font License 1.1 ([`fonts/noto-serif-hebrew/OFL.txt`](fonts/noto-serif-hebrew/OFL.txt)) |

- Weights 400 and 700 only, no italic. Each family and weight is split into a
  `hebrew` and a `latin` file by `unicode-range`, so a page downloads only
  what its text uses. All eight WOFF2 files together are **71,124 bytes**
  (a test fails above 300 KiB). Characters outside the subsets (for example
  `±` or `½`) fall back to the system fonts per character.
- With `READER_FONTS=self` the server renders one stylesheet at startup,
  `/assets/fonts/fonts-<hash>.css` (the `@font-face` rules with
  `font-display: swap`, and the two role variables), and links it from
  `index.html`. The font files are at
  `/assets/fonts/<family>-<weight>-<subset>-<hash>.woff2` (cached for a
  year); the licence texts at `/fonts/noto-sans-hebrew/OFL.txt` and
  `/fonts/noto-serif-hebrew/OFL.txt`. Text shows in the system fonts while
  the fonts load, and stays in them if they fail.
- With `google` the same families come from Google Fonts; the served
  stylesheet then only sets the role variables. With `system` nothing is
  linked and the CSS uses `--font-fallback`, the system stack.
- The image's `org.opencontainers.image.licenses` label is
  `GPL-3.0-only AND OFL-1.1`.

The font files are made by a pinned, offline tool from the
[google/fonts](https://github.com/google/fonts) sources; see
[`fonts/README.md`](fonts/README.md) for their provenance, how to rebuild
and verify them, and how to switch to another pairing.

## Your own books and fonts

The production server can add your own books and fonts from one folder
mounted read-only into the container
([ADR 0035](../../docs/decisions/0035-reader-host-mounted-books-and-fonts.md)).
The image looks at `/resources` (`READER_RESOURCES_DIR`); nothing changes
when no folder is mounted there. The folder is read **once at startup**:
restart the container to pick up changes. `pnpm dev` and `pnpm preview`
never read it.

```text
my-resources/
  books/
    my-org/                    # the content ID's namespace
      morning-prayer.json      # content ID my-org/morning-prayer
  fonts/
    My_Serif.woff2             # family "My Serif", weight 400
    My_Serif-700.woff2         # family "My Serif", weight 700
```

```sh
chmod -R a+rX my-resources     # readable by the image's user (uid 1000); never 777
docker run -d -p 8080:8080 --read-only \
  -v "$PWD/my-resources:/resources:ro" \
  -e READER_FONT_READING="My Serif" \
  ghcr.io/mosherw/sync-system-reader:X.Y.Z
```

With compose, uncomment the reader's `volumes:` example in `compose.yaml`
(`./my-resources:/resources:ro`) or `compose.production.yaml`, and set the
variables in the env file ([production](../../docs/production.md#variables)).

**Everything in the folder is public.** Every book and font is served to
every visitor without a login; mount only what you may publish.
`READER_LIBRARY=off` and `READER_ENTRY=single-book` do not hide mounted
books: the library index is in every page, so each book in it can be
downloaded.

### Books

- `books/<namespace>/<slug>.json`, one book per file, at most 5 MiB each:
  the same document as a bundled book (schema version 1 or 2, the same
  limits). Its `contentId` must be `<namespace>/<slug>`, the path it is
  stored at; names use `a-z`, `0-9`, `.` and `-`.
- `READER_RESOURCES_MODE=add` (default): your books are listed next to the
  bundled ones. A mounted book with the ID of a bundled one replaces it
  (one log line). `replace`: the library lists only your books, and a
  missing folder is a startup error. In `add` mode an empty or missing
  folder is the same as no folder.
- `READER_BOOK` may name a mounted book. `READER_LIBRARY=on` with no book
  at all in `replace` mode is a `Config error`.
- A book is served at `/assets/books/<hash>.json` (32 hex characters of its
  SHA-256), cached for a year; the library index is in the page.
- Changing a book changes its text, so groups that compare the
  [fingerprint](#fingerprint) see a new version: restart all readers with
  the same folder.

### Fonts

- `fonts/<Family_Name>[-<weight>].woff2`: `_` stands for a space in the
  family name (letters, digits and spaces, up to 64), the weight is 100-900
  in hundreds (none means 400). At most 2 MiB per file. Only real WOFF2
  files are accepted; one file per family and weight.
- `READER_FONT_UI` and `READER_FONT_READING` pick the family for the
  interface and the book text, by name, from the bundled or mounted
  families. An unknown name is a `Config error`.
- A mounted family with the name of a bundled one (`Noto Serif Hebrew`)
  replaces it (one log line).
- `READER_FONTS=self` and `google`: mounted fonts are served by the reader
  itself at `/assets/fonts/mounted-<weight>-<hash>.woff2` (with `google`,
  a replaced family is no longer asked from Google). `system`: mounted
  fonts are ignored (one log line) and the role settings only warn.
- Mounted fonts cover every character they have, so they can change how
  any text looks. A font that replaces a bundled family by name is used
  for the bundled books too, and its glyphs can draw other letters than
  the text holds: the page can show different words than the book's
  bytes. **You are responsible for the fonts' licences**; the stylesheet
  says so in a comment.

### Limits and logs

|         | Per file | Files read | Bytes read | Folder entries looked at |
| ------- | -------- | ---------- | ---------- | ------------------------ |
| `books` | 5 MiB    | 500        | 32 MiB     | 2,000                    |
| `fonts` | 2 MiB    | 20         | 16 MiB     | 200                      |

The limits count every file opened, valid or not, and keep the reader
under the production memory limit; they are not settings. Past a limit
nothing more is read, and one line says so.

- Symlinks are refused, whatever they point to; FIFOs, devices and other
  non-regular files are skipped. Names starting with `.` are ignored
  without a line; other names that don't fit are skipped.
- Every skipped file is one line on stderr,
  `Resources: books/my-org/bad.json skipped: <reason>` (at most 100 per
  subfolder, then a count), followed by a summary,
  `Resources: 2 of 3 books and 1 of 1 fonts loaded from /resources (mode add)`.
  A bad file never stops the reader; an unreadable folder does
  ([startup errors](../../docs/startup-errors.md)).
- `/health` then also shows the counts (never names or paths), for example
  `"resources":{"mode":"add","books":{"loaded":2,"rejected":1},"fonts":{"loaded":1,"rejected":0}}`.

The container check is
[`tools/smoke/mounted-resources.sh`](tools/smoke/mounted-resources.sh): it
runs the image read-only with `--memory 256m` and checks `/health`, the
served bytes, the CSP, symlinks, a FIFO, and the memory peak of a folder at
the limits (167 MiB measured, gate 200 MiB).

## Fetched content (`?src`)

`?src` is **off by default**
([ADR 0006](../../docs/decisions/0006-fetched-content-policy.md)). To enable it,
list each content host in `READER_SRC_ORIGINS`. Then:

- The `?src` value is parsed as an absolute URL (relative URLs, `javascript:`,
  `data:`, `blob:`, `file:` and URLs with a user name or password are
  refused). Its origin must equal a listed origin exactly; anything else shows
  "This text can't be opened here" and nothing is fetched.
- The browser fetches the file itself (the reader server never fetches
  anything) with `credentials: 'omit'`, `redirect: 'error'`,
  `referrerPolicy: 'no-referrer'` and `cache: 'no-store'`. A host that
  redirects (short links) must be listed by its final origin and linked
  directly.
- **CORS:** the content host must answer with
  `Access-Control-Allow-Origin` for the reader's origin (or `*`). Without it
  the browser blocks the response and the reader shows a network error.
- The body is read as a stream and refused past `READER_SRC_MAX_BYTES`
  (counting the decompressed bytes), and it must be UTF-8. The request and the
  body read share one timeout, `READER_FETCH_TIMEOUT_SECONDS`.
- The listed origins are also the only ones in the CSP `connect-src`, so the
  browser enforces the list as well.

Response headers on every response: a strict `Content-Security-Policy`
(`default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self';
font-src 'self'; connect-src 'self' <READER_SRC_ORIGINS> <sync origin>; manifest-src 'self';
base-uri 'none'; form-action 'none'; frame-ancestors 'none'; object-src
'none'; require-trusted-types-for 'script'; trusted-types 'none'`), `X-Content-Type-Options: nosniff`, `Referrer-Policy: no-referrer`,
`Cross-Origin-Opener-Policy: same-origin`,
`Cross-Origin-Resource-Policy: same-origin` and
`Permissions-Policy: camera=(), microphone=(), geolocation=()`. The server
logs nothing per request (query strings carry URLs).

The CSP depends on `READER_FONTS` in exactly two directives:

| `READER_FONTS`   | `style-src`                                | `font-src`                         |
| ---------------- | ------------------------------------------ | ---------------------------------- |
| `self` (default) | `'self'`                                   | `'self'`                           |
| `system`         | `'self'`                                   | `'self'`                           |
| `google`         | `'self' https://fonts.googleapis.com/css2` | `'self' https://fonts.gstatic.com` |

`self` and `system` send the same CSP as before #176, byte for byte. In
`google` mode nothing else widens: `script-src`, `img-src` and
`connect-src` stay as above, and Trusted Types stay enforced in every mode
(the font `<link>` tags are written by the server into `index.html`; no
script creates them).

### Trusted Types

The CSP enforces [Trusted Types](https://developer.mozilla.org/docs/Web/API/Trusted_Types_API)
(#21): `require-trusted-types-for 'script'` makes the browser refuse plain
strings at DOM XSS sinks (`innerHTML`, `script.src`, `eval` and the like),
and `trusted-types 'none'` makes `trustedTypes.createPolicy()` throw for
every name, including `default`. The app needs **no policy**, and none
exists: it renders all text as React text children, never renders a
`<script>` element and never uses `dangerouslySetInnerHTML` (ESLint bans
it), and zod runs in `jitless` mode (`src/content/zod.ts`, `buildJitless` in
`@mosherw/sync-system-protocol`) so it never probes `Function`. Keep it that way.
Browsers without Trusted Types support ignore both directives. Inline
emphasis (#186) needs no policy either: the parsed text becomes React text
children and constant `<strong>`/`<em>` elements, never an HTML string. Notes
(#184) are the same: titles and texts are React text, and a marker is a
constant `<a href="#note-...">` whose fragment is built from the checked note
ID.

One classic (non-module) script runs before the app: `/theme-init.js`
(`public/theme-init.js`, #183,
[ADR 0036](../../docs/decisions/0036-content-schema-v3-layout-and-theme-setting.md)
F1). It is a static same-origin file loaded by
`<script src="/theme-init.js"></script>` first in `<head>`, so `script-src
'self'` allows it with no CSP change, no inline script, hash or nonce. It
reads the saved theme and sets `data-theme` on `<html>` before the first
paint, so a dark choice never flashes light. It uses no sink (no HTML, no
`eval`, no network) and writes nothing; `test/build-output.node.test.ts`
pins the exact tag, its place, its bytes and its size.

To add a policy anyway (say a new dependency needs one): name it in the
CSP (`trusted-types <name>`; never `*`, `default` or `'allow-duplicates'`),
describe it here, and get a security plan review first. The bundle
tripwire in `test/build-output.node.test.ts` and the e2e guard fail until
then.

## Content schema (version 1)

A content file is UTF-8 JSON
([ADR 0004](../../docs/decisions/0004-content-schema-v1-and-fingerprint.md)):

```ts
interface ContentDocument {
  schemaVersion: 1; // integer
  contentId: string; // "<namespace>/<slug>", see below
  title?: string; // 1-200 characters; line breaks collapse to spaces when shown
  lang?: string; // BCP 47 tag, e.g. "he", "en", "ar"
  dir?: 'ltr' | 'rtl'; // default "ltr"
  pages: Page[]; // 1-5000
}
interface Page {
  dir?: 'ltr' | 'rtl';
  lang?: string;
  blocks: Block[]; // 1-1000: a page with no blocks is invalid
}
interface Block {
  text: string; // 0-20000 characters; "\n" is a line break
  dir?: 'ltr' | 'rtl' | 'auto';
  lang?: string;
  type?: 'paragraph' | 'heading'; // default "paragraph"
}
```

Example:

```json
{
  "schemaVersion": 1,
  "contentId": "acme/psalms-he",
  "title": "תהילים",
  "lang": "he",
  "dir": "rtl",
  "pages": [
    {
      "blocks": [
        { "type": "heading", "text": "מזמור כ\"ג" },
        { "text": "מזמור לדוד, ה' רעי לא אחסר.\nבנאות דשא ירביצני." },
        { "dir": "ltr", "lang": "en", "text": "An English note inside a Hebrew book." }
      ]
    }
  ]
}
```

Limits (fixed per schema version, the same for bundled and fetched content):

| Limit                       | Value                  |
| --------------------------- | ---------------------- |
| Pages per file              | 1-5000                 |
| Blocks per page             | 1-1000                 |
| Characters per block `text` | 0-20000                |
| Characters in `title`       | 1-200                  |
| Characters in a `lang` tag  | 35                     |
| Content ID namespace / slug | 1-64 / 1-128           |
| Fetched file size (`?src`)  | `READER_SRC_MAX_BYTES` |

Characters are UTF-16 code units, as in JavaScript.

Validation is **strict**: any field not listed above (at any level, including
`__proto__`) makes the file invalid, as do unknown `dir` or `type` values,
wrong types, an empty `pages` list and a page with no blocks. Text containing
a lone UTF-16 surrogate (`"\ud800"` escapes without a pair) is invalid too.
If a key appears twice in one object, the last value wins (JSON parsing),
which also decides the fingerprint.

### Content ID

`<namespace>/<slug>`, both parts made of lowercase `a-z`, digits, `-` and `.`,
each starting and ending with a letter or digit, no `..` anywhere; namespace
1-64 characters, slug 1-128. A lowercase UUID is a valid slug
(`acme/123e4567-e89b-12d3-a456-426614174000`); uppercase is refused.

```
^(?!.*\.\.)[a-z0-9](?:[a-z0-9.-]{0,62}[a-z0-9])?/[a-z0-9](?:[a-z0-9.-]{0,126}[a-z0-9])?$
```

### Schema-version policy

The app declares the schema versions it can render: currently **1 to 3**. The
version is checked before anything else in the file:

| `schemaVersion`                         | Result                                  |
| --------------------------------------- | --------------------------------------- |
| missing                                 | refused: "Missing schema version"       |
| not an integer >= 1 (`"1"`, `1.5`, `0`) | refused: "Schema version is not valid"  |
| above the supported range               | refused: "This text needs a newer app"  |
| below the supported range               | refused: "This text uses an old format" |
| in range                                | validated against that version's schema |

Nothing from a refused file is shown. Any change to the schema (a new field,
value or limit), and any change to the fingerprint algorithm, means a new
schema version; an app that does not know it refuses the file with "needs a
newer app" instead of silently ignoring what the author relies on.

## Content schema version 2

Version 2 ([ADR 0028](../../docs/decisions/0028-content-schema-v2-verses-and-flags.md))
adds verses, instruction lines, three display options and conditional blocks.
Everything in version 1 stays as it is; a version 1 file keeps its meaning and
its fingerprint. A version 1 file that uses any field or value below is
refused.

```ts
interface ContentDocumentV2 {
  schemaVersion: 2;
  contentId: string; // as version 1
  title?: string; // as version 1
  lang?: string;
  dir?: 'ltr' | 'rtl';
  firstWordEmphasis?: boolean; // display options: document, page or verse
  quoteMarks?: boolean;
  justify?: boolean;
  flags?: Flag[]; // 1-32 when present; IDs unique
  pages: Page[]; // 1-5000
}
interface Flag {
  id: string; // 1-32: a-z, 0-9 and "-", starting and ending with a letter or digit
  label: string; // 1-100, shown on one line
}
interface Page {
  dir?: 'ltr' | 'rtl';
  lang?: string;
  firstWordEmphasis?: boolean;
  quoteMarks?: boolean;
  justify?: boolean;
  blocks: Block[]; // 1-1000
}
// Every block may also have `dir`, `lang` and `when` (a declared flag ID).
type Block =
  | { type?: 'paragraph' | 'heading'; text: string } // 0-20000, as version 1
  | {
      type: 'verse';
      label?: string; // 1-32
      text?: string; // 1-20000; exactly one of text and parts
      parts?: [string, string]; // two halves, each 1-10000, not only whitespace
      firstWordEmphasis?: boolean;
      quoteMarks?: boolean;
      justify?: boolean;
      repeat?: number; // 2-1000: recited N times, a repeat counter (#124)
    }
  | { type: 'instruction'; text: string }; // 1-500
```

Example:

```json
{
  "schemaVersion": 2,
  "contentId": "acme/psalm-136",
  "lang": "he",
  "dir": "rtl",
  "flags": [{ "id": "evening", "label": "ערב" }],
  "pages": [
    {
      "firstWordEmphasis": true,
      "blocks": [
        { "type": "instruction", "text": "קוראים בקול:" },
        { "type": "verse", "parts": ["הודו לה' כי טוב", "כי לעולם חסדו."] },
        { "type": "verse", "label": "ט", "text": "את הירח וכוכבים...", "when": "evening" }
      ]
    }
  ]
}
```

How the reader shows them:

- **Verse**: one paragraph. A `label` comes first, in the accent colour and
  bold, then a space (an author who wants "א." or "(12)" writes it). Two
  `parts` are shown as `A – B`: a no-break space, an en dash and a space
  between them, so the dash stays at the end of the first half's line.
- **Display options**, at document, page or verse level; the closest level
  wins and `false` switches off an inherited `true`:
  - `firstWordEmphasis`: the first word (up to the first whitespace, of the
    first half for two parts) in the accent colour and bold. Never on a
    verse with a label.
  - `quoteMarks`: quote marks around the verse text (not the label), drawn
    by CSS by the verse's language (`„…”` for Hebrew and Yiddish, `«…»` for
    Arabic, `“…”` otherwise); they are not part of the text or of a copy.
  - `justify`: justified, the last line at the verse's start side, at every
    width.
  - They apply to verses only. Paragraphs, headings and instructions ignore
    them.
- **Instruction**: a smaller, muted line with a bar at its start side. Screen
  readers hear "Instruction:" (in the interface language) before it.
- `dir: "auto"` on a two-part verse takes its direction from the first half.
- **Repeat counter** (`repeat`, [ADR 0032](../../docs/decisions/0032-verse-repeat-counts-on-the-group-position.md)):
  a verse recited N times gets a badge `c/N` beside it (`0/N` at first).
  Tapping it, or Enter or Space on it, counts one; it stops at `N` (a check,
  "done") and never wraps. **Reset** next to it sets it back to 0. On its own
  the count lives only in memory: it survives page turns and is gone after a
  reload. In a group only the leader counts and everyone sees the same count
  (see [Repeat counters in a group](#repeat-counters-in-a-group)). The badge
  is never part of the verse text or of a copy. Example:
  `{ "type": "verse", "parts": ["הודו לה' כי טוב,", "כי לעולם חסדו."], "repeat": 3 }`.
- **Flags and `when`**: a block with `when` is shown only while the reader has
  that flag turned on (a book with `flags` gets a **Sections** button in the
  header; flags start off). A hidden block takes no space. A page whose
  blocks are all hidden still counts as a page; it shows "Nothing to show on
  this page" with a button to show it. Every `when` must name a declared
  flag. Flag choices stay on the device and are never sent to a group (see
  [Reloads, phone locks and storage](#reloads-phone-locks-and-storage)).

Limits for version 2 (on top of the version 1 ones, which are unchanged):

| Limit                        | Value   |
| ---------------------------- | ------- |
| Paragraph and heading `text` | 0-20000 |
| Verse `text`                 | 1-20000 |
| Each verse half (`parts`)    | 1-10000 |
| Verse `label`                | 1-32    |
| Instruction `text`           | 1-500   |
| Entries in `flags`           | 1-32    |
| Flag `id` (and `when`)       | 1-32    |
| Flag `label`                 | 1-100   |
| Verse `repeat`               | 2-1000  |
| Verses with `repeat`         | 0-256   |

Validation is strict as in version 1, per block type: a field a type doesn't
allow (a `label` on a paragraph, `parts` on an instruction) is an unknown
field. Also refused: a verse with neither or both of `text` and `parts`,
`parts` that is not a list of two texts, a half with only whitespace, an
empty `flags` list, a repeated flag ID and a `when` that names no declared
flag. `repeat` must be a whole number from 2 to 1000 (`2.0` counts as 2;
`2.5`, `"3"`, `1`, `1001` and `null` are refused), is allowed on verses only,
and a file may have at most 256 verses with `repeat` (the 257th is refused as
too many). Files without `repeat` keep their fingerprints. The verse `label` and the flag `label` refuse bidi control characters
(U+061C, U+200E, U+200F, U+202A-U+202E, U+2066-U+2069), so two labels can't
look alike or show in a misleading order; body text keeps them.

## Content schema version 3

Version 3 ([ADR 0036](../../docs/decisions/0036-content-schema-v3-layout-and-theme-setting.md),
#183) is version 2 plus one optional field, `layout`, that turns on the
**spread** reading layout for a book, a page or a block. Every version 2
field, rule and limit applies unchanged, and there are no new limits. A
version 1 or 2 file that uses `layout` is refused (unknown field); a version 2
file keeps its meaning and its fingerprint.

```ts
type Layout = 'standard' | 'spread';
interface ContentDocumentV3 extends Omit<ContentDocumentV2, 'schemaVersion' | 'pages'> {
  schemaVersion: 3;
  layout?: Layout; // the header and the column, and the default for pages and blocks
  pages: PageV3[];
}
interface PageV3 extends Omit<PageV2, 'blocks'> {
  layout?: Layout; // the gap between this page's blocks, and the default for its blocks
  blocks: BlockV3[];
}
// `layout?: Layout` is allowed on paragraph, heading and verse blocks; on an
// instruction it is refused as an unknown field.
```

`layout` follows the placement rule of the display options: the block's own
value, else its page's, else the document's, else `"standard"`. A
`"standard"` at a lower level switches an inherited `"spread"` off. What each
level controls:

| Level                    | Controls                                                                                                                                                                                                          |
| ------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Document `layout`        | The header becomes a centred banner (book title over the page's first visible heading; no heading, no second line) and the reading column is 567px (35.4375rem) wide with 4vw padding at every width.             |
| Effective page `layout`  | The gap between the page's blocks is `clamp(0.5rem, 3vh, 3rem)`; a verse run (verse after verse or after an instruction) gets a third of it.                                                                      |
| Effective block `layout` | Verse and paragraph text is fully justified, last line included, with 0.5vmin extra word spacing; verse, paragraph and heading text is 150% from 430px wide up (100% below); a two-part verse spreads its halves. |

In a spread block, full justify is **on by default**; an explicit
`"justify": false` on the verse, its page or the document turns it off
(closest wins). A last line shorter than half the line stays at the start
side instead of being stretched. Headings and instruction lines are never
justified, and instructions and repeat counters keep their size. A two-part
verse puts its first half (with its label and the dash) at the start edge
and its second half at the end edge, and wraps the second half under the
first when both don't fit. The light/dark theme control is not part of the
layout: every book has it (see
[Reloads, phone locks and storage](#reloads-phone-locks-and-storage)).

Example (invented text; `samples/layout-mixed.json` is a longer one):

```json
{
  "schemaVersion": 3,
  "contentId": "acme/walk",
  "title": "A walk",
  "lang": "en",
  "layout": "spread",
  "pages": [
    {
      "blocks": [
        { "type": "heading", "text": "Morning" },
        { "type": "verse", "parts": ["The sky is clear", "and the road is long"] },
        { "type": "verse", "text": "Rain on the stones.", "justify": false }
      ]
    },
    { "layout": "standard", "blocks": [{ "text": "This page keeps the standard layout." }] }
  ]
}
```

Version 3 is still open: #186 and #184 add their fields to it in the same
release. No reader release is cut until the whole stack (up to #190) has
merged; after that release version 3 is frozen and any further change means
version 4. Readers up to version 2 refuse a version 3 file with "This text
needs a newer app". The authoring aid writes version 2 unless its header says
`schema: 3` (see [Authoring aid](#authoring-aid)).

### Inline emphasis

In a version 3 book, words can be **bold** or _italic_ inside the rich-text
fields (#186,
[ADR 0037](../../docs/decisions/0037-inline-emphasis-in-content-schema-v3.md)).
No field is added; the asterisks are part of the string. Version 1 and 2
books never read them: their asterisks stay literal text, and their
fingerprints don't change.

| Field                                                                    | Emphasis                                                         |
| ------------------------------------------------------------------------ | ---------------------------------------------------------------- |
| verse `text`                                                             | yes                                                              |
| verse `parts` (each half)                                                | yes, each half on its own: a marker never runs across the halves |
| paragraph `text`                                                         | yes                                                              |
| heading `text`, instruction `text`, verse `label`, `title`, flag `label` | no: plain text, `*` is shown as written                          |

| Write                   | Shows                     |
| ----------------------- | ------------------------- |
| `**word**`              | bold                      |
| `*word*`                | italic                    |
| `***word***`            | bold and italic           |
| `**bold *and italic***` | italic inside bold        |
| `\*`                    | a literal `*`             |
| `\\`                    | a literal `\`             |
| `\[`                    | a literal `[`             |
| `[^n1]`                 | a note marker (see below) |

The rules, in author terms:

- A run of one, two or three asterisks opens when the next character is not
  a space or line break, and closes when the previous character is not one.
  So `2 * 3`, `* *` and a lone `a*` stay as written, and emphasis inside a
  word works (`ab*cd*ef`). Hebrew geresh and gershayim count as letters:
  `*ת״א*` is italic.
- Bold can't open inside bold, nor italic inside italic. Mixing them works
  in either order; for `***` the first closer decides which one is inside.
- Four or more asterisks in a row, an opener that is never closed, and a `\`
  at the very end of a string are mistakes. A version 3 book with one is
  **refused** with the invalid-content screen, naming the page, the block,
  the field and the position, for example
  `Page 3, block 2: text: "**" at character 12 is never closed. Close it with "**", or write \*\* for literal asterisks.`
  (code `invalid-text`). The message never quotes the book's text. The app
  still renders any string literally if it ever gets one, and never fails
  on it.
- A `\` before any other character is an ordinary backslash.
- `[^id]` (an ID of 1 to 32 characters `a-z`, `0-9` and `-`, starting and
  ending with a letter or digit, the flag-ID shape) is a marker that links
  to one of the page's [notes](#notes). Anything else after `[^` is plain
  text; write `\[` to keep a `[^id]` from being read as a note.
- Length limits and the fingerprint count the raw string, markers and
  backslashes included: `**a**` and `a` fingerprint differently.

How it looks: bold is the real 700 weight in every script. Italic never
slants (the bundled fonts have no italic, and a faked slant reads badly in
Hebrew): it is upright, in the muted text colour, with 0.05em extra letter
spacing (`--emphasis-tracking`). In Arabic and the other cursive scripts
(Syriac, NKo, Mandaic, Adlam) letter spacing would break the joins, so
italic there is the muted colour only. The script is the italic run's first
letter, or the block's language when the run has no letter (digits in an
`ar` block). Inside a highlighted first word the emphasis keeps its element
but takes the first word's colour. The same styles apply with every
`READER_FONTS` mode. Copying text copies the words without the markers.

Example (invented text; `samples/emphasis-mixed.json` is a longer one):

```json
{
  "schemaVersion": 3,
  "contentId": "acme/rain",
  "lang": "en",
  "pages": [
    {
      "blocks": [
        { "type": "heading", "text": "Rain *" },
        { "type": "verse", "text": "The **wind** blows *between* the trees." },
        { "type": "verse", "parts": ["***The sky***", "is \\*not\\* clear"] },
        { "text": "We sat under a tree and ate **bread**." }
      ]
    }
  ]
}
```

### Notes

A page of a version 3 book can carry **notes**
([ADR 0038](../../docs/decisions/0038-page-notes-in-schema-v3-and-on-the-group-position.md),
#184): short explanations listed under the page's text, each with a title
the reader taps to open or close it. The text links to a note with a marker,
`[^id]`, in any field that takes inline emphasis (verse text, each verse
half, paragraph text). The marker shows as the note's number; selecting it
opens the note and moves focus to it, and the note's "Back to the text"
button returns to the marker used.

```ts
interface NoteV3 {
  id: string; // the flag-ID shape, unique on its page
  title: string; // plain text, one line
  text: string; // inline emphasis allowed, no markers
}
interface PageV3 {
  // ...as above, plus:
  notes?: NoteV3[]; // 1 to 20 notes; leave the field out for none
}
```

| Field   | Limit                                                                                                                                    |
| ------- | ---------------------------------------------------------------------------------------------------------------------------------------- |
| `notes` | 1 to 20 per page (an empty list is refused: leave the field out)                                                                         |
| `id`    | 1 to 32 characters `a-z`, `0-9` and `-`, starting and ending with a letter or digit (the flag-ID shape); no two notes of a page share it |
| `title` | 1 to 80 characters, plain text (`*` is shown as written), one line, no bidi controls                                                     |
| `text`  | 1 to 2000 characters, bold and italic allowed, line breaks allowed, no `[^id]` markers                                                   |

- **Numbering** is per page, 1 upwards, in the order of the first marker of
  each note in the page's text (blocks in order, the halves of a verse in
  order), counting blocks a flag hides, so the numbers never change when a
  flag is turned on or off. Notes no marker points to come after, in the
  order they are listed. Several markers may point to the same note.
- A marker must point to a note of **its own page**: a version 3 book with a
  marker to a missing note, or with a marker inside a note's text, is
  **refused** with the invalid-content screen naming the page, the block and
  the field, for example `Page 2, block 3: text: note "rain" is not in this page's notes`
  (code `invalid-text`; a note's own problems name it as `note 2`). The app
  still shows any other `[^...]` as written if it ever gets one. Write `\[`
  for a literal `[^id]`.
- A note no marker points to is allowed (a note for the whole page). It is
  listed without a "Back to the text" button, as is a note whose only
  markers are in blocks a flag hides.
- Notes start collapsed on every page, and turning the page closes them.
  Opening one never closes another. On your own, open notes are kept in
  memory only (see [Reloads, phone locks and storage](#reloads-phone-locks-and-storage)
  for a group).
- Length limits and the fingerprint count the raw strings, markers included.

Example (invented text; `samples/notes-mixed.json` is a longer one):

```json
{
  "schemaVersion": 3,
  "contentId": "acme/garden",
  "lang": "en",
  "pages": [
    {
      "blocks": [
        { "type": "heading", "text": "The garden" },
        { "type": "verse", "text": "The pear tree[^pear] leans over the wall." },
        { "text": "Beyond the gate[^gate] the path runs down to the pond[^pear]." }
      ],
      "notes": [
        { "id": "pear", "title": "The pear tree", "text": "Its fruit is *small* and sweet." },
        { "id": "gate", "title": "The gate", "text": "Painted **green** every spring." },
        { "id": "plan", "title": "A plan of the garden", "text": "Wall, tree, gate, pond." }
      ]
    }
  ]
}
```

### Counted sections

A version 3 page can group several blocks into a **counted section**
([ADR 0040](../../docs/decisions/0040-counted-sections-in-schema-v3.md),
#190): a passage recited a number of times as a whole, with one repeat
counter at its end. It works like a verse `repeat` (see
[Repeat counters in a group](#repeat-counters-in-a-group)), for a passage
instead of one verse.

```ts
interface SectionBlockV3 {
  type: 'section';
  repeat: number; // 2 to 1000
  blocks: ChildBlockV3[]; // 1 or more: paragraph, heading, verse or instruction
  label?: string; // 1 to 80 characters, never shown: the counter's name only
  when?: string; // a declared flag: the whole section is shown only while it is on
}
```

| Field    | Rule                                                                                                                         |
| -------- | ---------------------------------------------------------------------------------------------------------------------------- |
| `repeat` | Required, a whole number from 2 to 1000                                                                                      |
| `blocks` | Required, 1 or more blocks of any type but `section`; the page's blocks, counting the ones inside sections, are at most 1000 |
| `label`  | 1 to 80 characters, the short-label rules (no bidi controls); a verse `label` stays 1 to 32                                  |
| `when`   | A declared flag ID, as on any block                                                                                          |

- A section takes only these five fields. `dir`, `lang`, `layout`, `text`
  and the display options are refused on it (unknown field); its blocks
  inherit them from the page as if the section weren't there, and may set
  their own.
- Not allowed, each refused with its page, block and inner block, for
  example `Page 2, block 3, inner block 1`:
  - a section inside a section: `a section cannot contain another section`;
  - a verse with its own `repeat` inside a section: `a verse inside a counted section cannot have its own repeat`;
  - a `when` on a block inside a section: `a block inside a section cannot have its own condition; put "when" on the section`;
  - `blocks` on any block but a section: `unknown field "blocks"`;
  - more than 1000 blocks on a page, counting the blocks inside sections:
    `has more than 1000 blocks, counting the blocks inside sections`.
- Every other rule applies to a section's blocks as to any block: their
  fields, lengths, `layout`, bold and italic, and note markers.
- **Name.** The counter is named by the section's `label`; else by its first
  heading whose text isn't blank, anywhere in the section (cut to 80
  characters); else "section n" ("קטע n"), where n counts the page's
  sections in the file, hidden ones included.
- **Hidden.** A section whose flag is off shows nothing (no blocks, no line,
  no counter) and keeps its count.
- **One shared cap.** Verses with `repeat` and sections share one cap of 256
  counted items per book: `has more than 256 counted verses and sections`.
- On screen, a thin line in the margin marks the section's extent (accent
  coloured once the count is done) and the counter sits in its own row after
  the section's last block, at the end of the line. Before the first count
  the place of Reset is kept free, so the counter doesn't move under your
  finger.

Example (invented text, two passages recited 7 times each;
`samples/sections-mixed.json` is a longer one):

```json
{
  "schemaVersion": 3,
  "contentId": "acme/two-passages",
  "lang": "en",
  "pages": [
    {
      "blocks": [
        {
          "type": "section",
          "repeat": 7,
          "blocks": [
            { "type": "heading", "text": "Passage A" },
            { "text": "The kettle hums on the stove." }
          ]
        },
        {
          "type": "section",
          "repeat": 7,
          "label": "Garden lines",
          "blocks": [
            { "type": "verse", "text": "The gate is open." },
            { "type": "verse", "text": "The path is wet." }
          ]
        }
      ]
    }
  ]
}
```

## Fingerprint

The app computes the fingerprint of every text it loads; a file never declares
it.

1. Parse the file as JSON and validate it (above). Only a valid file gets a
   fingerprint.
2. Serialise the validated value in canonical form,
   [RFC 8785 (JSON Canonicalization Scheme)](https://www.rfc-editor.org/rfc/rfc8785):
   no whitespace; object keys sorted by UTF-16 code units; strings and numbers
   written exactly as ECMAScript `JSON.stringify` writes them.
3. Encode the canonical string as UTF-8 and hash it with SHA-256 (Web Crypto
   `crypto.subtle.digest`).
4. The fingerprint is the hash as 64 lowercase hexadecimal characters.

So the same content gives the same fingerprint whatever its whitespace or key
order, on any device. Every field counts, display hints included: changing
any text, `dir`, `lang`, `title`, `type`, page order or the schema version
changes the fingerprint. Text is **not** Unicode-normalised: a letter with a
combining mark (NFD) and its precomposed form (NFC) give different
fingerprints, as do a missing `dir` and an explicit `"dir": "ltr"`. The
fingerprint identifies the file, not how it looks.

The fingerprint is a consistency check, **not a signature**: anyone can
compute it, and a leader in a group can announce any value. Never use it to
grant or refuse access.

Test vector (`test/fixtures/fingerprint-vector.json`):

```json
{
  "schemaVersion": 1,
  "contentId": "acme/fingerprint-vector",
  "title": "שיר",
  "dir": "rtl",
  "lang": "he",
  "pages": [
    {
      "blocks": [
        { "text": "שלום, world.\nשורה שנייה", "type": "heading" },
        { "text": "English \"quoted\" text", "dir": "ltr", "lang": "en" }
      ]
    },
    { "blocks": [{ "text": "1948 - 2024.", "dir": "auto" }] }
  ]
}
```

Fingerprint: `a8672a8d9ccb84e903c9167de7dbe3d1a7b4cd42f00d53a3872687c1e7f58aee`

Version 2 uses the same algorithm. Every version 2 field counts, `flags`,
`when` and the display options included, and so do blocks hidden by a flag:
the fingerprint covers the whole file, whatever the reader shows. Test vector
(`test/fixtures/fingerprint-vector-v2.json`):

```json
{
  "schemaVersion": 2,
  "contentId": "acme/fingerprint-vector-v2",
  "title": "תהלים",
  "dir": "rtl",
  "lang": "he",
  "justify": true,
  "flags": [{ "id": "evening", "label": "ערב" }],
  "pages": [
    {
      "quoteMarks": true,
      "blocks": [
        { "type": "instruction", "text": "אומרים:", "when": "evening" },
        { "type": "verse", "label": "א", "text": "שיר המעלות" },
        { "type": "verse", "parts": ["הודו לה׳ כי טוב", "כי לעולם חסדו"], "justify": false }
      ]
    },
    {
      "dir": "ltr",
      "lang": "en",
      "firstWordEmphasis": true,
      "blocks": [
        { "type": "verse", "label": "1", "text": "The LORD is my shepherd; I shall not want." }
      ]
    }
  ]
}
```

Fingerprint: `0c6a8c82af2b61e57f36061c1e250e4d0084abcd6b08279ccdeeb3ce9ec9b126`

Version 3 uses the same algorithm; `layout` counts like every other field,
so adding, removing or changing it changes the fingerprint. Test vector
(`test/fixtures/fingerprint-vector-v3.json`, invented text):

```json
{
  "schemaVersion": 3,
  "contentId": "acme/fingerprint-vector-v3",
  "title": "טיול בגשם",
  "dir": "rtl",
  "lang": "he",
  "layout": "spread",
  "flags": [{ "id": "evening", "label": "ערב" }],
  "pages": [
    {
      "quoteMarks": true,
      "blocks": [
        { "type": "heading", "text": "בוקר" },
        { "type": "instruction", "text": "קוראים לאט:", "when": "evening" },
        { "type": "verse", "label": "א", "text": "הרוח נושבת בין העצים" },
        { "type": "verse", "parts": ["השמים בהירים", "והדרך ארוכה"], "justify": false }
      ]
    },
    {
      "dir": "ltr",
      "lang": "en",
      "layout": "standard",
      "blocks": [
        {
          "type": "paragraph",
          "text": "The path turns left at the old bridge.",
          "layout": "spread"
        },
        { "type": "verse", "label": "1", "text": "Rain falls softly on the stones.", "repeat": 3 }
      ]
    }
  ]
}
```

Fingerprint: `e8ce6d38d7a31f7a576eb1115f0c619cb3e5125dd92081c498c25bf2c989a424`

Inline emphasis changes nothing in the algorithm: the strings are hashed as
written, markers and backslashes included. Test vector
(`test/fixtures/fingerprint-vector-v3-inline.json`, invented text):

```json
{
  "schemaVersion": 3,
  "contentId": "acme/fingerprint-vector-v3-inline",
  "title": "*טיול* בגשם",
  "dir": "rtl",
  "lang": "he",
  "pages": [
    {
      "firstWordEmphasis": true,
      "blocks": [
        { "type": "heading", "text": "**בוקר**" },
        { "type": "verse", "label": "*1", "text": "**הרוח** נושבת *בין* העצים" },
        { "type": "verse", "parts": ["***השמים*** בהירים", "והדרך \\* ארוכה\\[^n1]"] }
      ]
    },
    {
      "dir": "ltr",
      "lang": "en",
      "blocks": [
        { "type": "paragraph", "text": "The path turns *left* at the \\\\ old **bridge**." },
        { "type": "verse", "text": "Rain falls \\[softly] on 2 * 3 stones." }
      ]
    }
  ]
}
```

Fingerprint: `3158949e7a93d81150c7ac44ce7bb2965f14371bf869576c31e7c27552903193`

Notes change nothing either: `notes` is one more page field, hashed like the
others. Test vector (`test/fixtures/fingerprint-vector-v3-notes.json`,
invented text):

```json
{
  "schemaVersion": 3,
  "contentId": "acme/fingerprint-vector-v3-notes",
  "title": "Notes on a walk",
  "lang": "en",
  "pages": [
    {
      "blocks": [
        { "type": "heading", "text": "Morning" },
        { "type": "verse", "text": "The oak[^oak] stands by the **gate**." },
        { "type": "verse", "parts": ["Rain[^rain] on the road", "and the oak[^oak] again"] }
      ],
      "notes": [
        { "id": "rain", "title": "Rain", "text": "It fell *softly*, then stopped." },
        { "id": "oak", "title": "The old oak", "text": "Planted long ago.\nStill green." },
        { "id": "map", "title": "A map", "text": "The path turns **left**." }
      ]
    },
    {
      "dir": "rtl",
      "lang": "he",
      "blocks": [{ "type": "paragraph", "text": "המטבח[^pot] חם." }],
      "notes": [{ "id": "pot", "title": "הסיר", "text": "מרק **ירקות**." }]
    }
  ]
}
```

Fingerprint: `44b11f4095d62ed2ac0d24e1f7973f2ac4343955bb634682d3d41d9dd7e534fb`

Counted sections change nothing either: a section and its `blocks` are
hashed like any block. Test vector
(`test/fixtures/fingerprint-vector-v3-sections.json`, invented text):

```json
{
  "schemaVersion": 3,
  "contentId": "acme/fingerprint-vector-v3-sections",
  "title": "Two passages",
  "lang": "en",
  "flags": [{ "id": "extra", "label": "Extra lines" }],
  "pages": [
    {
      "blocks": [
        { "type": "heading", "text": "A quiet morning" },
        {
          "type": "section",
          "repeat": 7,
          "blocks": [
            { "type": "heading", "text": "Passage A" },
            { "type": "paragraph", "text": "The kettle hums on the *stove*[^tea]." }
          ]
        },
        {
          "type": "section",
          "repeat": 7,
          "label": "Garden lines",
          "blocks": [
            { "type": "verse", "label": "1", "text": "The gate is open." },
            { "type": "verse", "parts": ["The path is wet", "and the grass is long."] },
            { "type": "instruction", "text": "Pause here." }
          ]
        },
        { "type": "verse", "text": "A bird on the fence.", "repeat": 3 },
        {
          "type": "section",
          "repeat": 2,
          "when": "extra",
          "blocks": [{ "type": "paragraph", "text": "One more line." }]
        }
      ],
      "notes": [{ "id": "tea", "title": "Tea", "text": "Mint, **no** sugar." }]
    },
    {
      "dir": "rtl",
      "lang": "he",
      "layout": "spread",
      "blocks": [
        {
          "type": "section",
          "repeat": 7,
          "blocks": [
            { "type": "heading", "text": "קטע הגשם" },
            { "type": "verse", "text": "הגשם יורד על הגג." },
            { "type": "verse", "text": "והרוח עוברת בחלון." }
          ]
        }
      ]
    }
  ]
}
```

Fingerprint: `f80630a2b9c43ad82fd22c166567289b930a864daa99a781261f63a65cef57df`

### Group metadata and comparison

A loaded text exposes `{ contentId, fingerprint, schemaVersion }`, the metadata
item 8 hands to `createGroup(metadata)`. Comparing a member's text with the
leader's metadata gives:

| Result               | When                                                                                  | Outcome |
| -------------------- | ------------------------------------------------------------------------------------- | ------- |
| `unsupported-schema` | the leader's metadata is malformed, or its schema version is outside this app's range | `block` |
| `different-content`  | content IDs differ                                                                    | `block` |
| `different-version`  | same content ID, different fingerprint                                                | `warn`  |
| `match`              | same content ID and fingerprint                                                       | `none`  |

Loading the leader's exact version by content ID and fingerprint is not
supported (the loader declares `versionLookup: false`).

## Direction rules

- Direction can be set on the document, a page and a block: `ltr` or `rtl`,
  plus `auto` on blocks only.
- A block's effective direction is its own, else its page's, else the
  document's, else `ltr`.
- `auto` takes the direction of the block's first strong character: a letter
  of a right-to-left script (Hebrew, Arabic, Syriac, Thaana, NKo, Samaritan,
  Mandaic and the right-to-left scripts outside the BMP) or an RLM/ALM mark
  gives `rtl`; any other letter or an LRM mark gives `ltr`. Text inside
  isolates (LRI/RLI/FSI ... PDI) is skipped. Empty text and text with only
  digits, punctuation and spaces falls back to the page/document direction.
  (The app resolves `auto` itself, by Unicode code-point ranges, so every
  browser shows the same result.)
- Every block is its own element with its effective direction, aligned to its
  own start side; punctuation lands at the end of the block in its direction.
- **Page turns follow the document direction**, never a page's or a block's:
  in an RTL document "Next" is on the left, the right arrow key goes back, and
  a finger swipe from left to right goes forward. Space/Page Down turn the page
  at the bottom of a long page; Home/End go to the first/last page.
- The interface (header, buttons, status pages) has its own direction from
  the interface language. Titles shown inside the interface are isolated with
  the book's own direction.
- Line breaks (`\n`, and `\r\n`) inside a block are kept: poems and addresses
  render line by line. Spaces at line starts and ends are dropped and runs of
  spaces collapse.

### Writing mixed-direction text

The direction of a whole block is set by `dir`. Inside one block, the browser
places words by the Unicode bidirectional algorithm, which is usually right
(an English name inside a Hebrew sentence). When it is not, for example a
sentence that ends with a word in the other direction, or a number range, add
Unicode controls to the text:

- FSI (U+2068) ... PDI (U+2069) around an embedded phrase isolates it;
- RLM (U+200F) or LRM (U+200E) next to punctuation attaches it to the right
  side.

Schema v1 has no inline markup or spans.

## Adding a bundled book

1. Save the file as `apps/reader/content/<namespace>/<slug>.json`; the path
   must equal its `contentId` (`content/acme/psalms-he.json` holds
   `"contentId": "acme/psalms-he"`).
2. Run `pnpm --filter @mosherw/sync-system-reader build` (or `dev`). Every bundled
   file is validated with the same code as at runtime; any invalid file,
   path mismatch or duplicate ID fails the build with a list of all problems,
   so a broken book is never shipped or listed.
3. It appears in the library (sorted by title) and at
   `/?book=<namespace>%2F<slug>`.

The samples in `content/samples/` are public domain (Psalms in Hebrew, the
opening of _Pride and Prejudice_, Psalm 23 in the King James Version) or
written for this project. `samples/verses-he` shows schema version 2: verse
labels, two-part lines, instructions, the display options and two flags,
`morning` and `evening`. `samples/repeat-he` (Psalm 136 in Hebrew) shows the
repeat counter: the first verse is counted 3 times, the last 7.
`samples/pointed-he` (Genesis 1:1-5 with niqqud, one verse with
cantillation, every Hebrew point and mixed Hebrew and English lines) is the
test book for the fonts.

To write a version 2 book from plain text instead of JSON, use the
[authoring aid](#authoring-aid), then follow the steps above with its output.

## Authoring aid

A local command that turns verse text in a simple line format into a schema
version 2 file (#125), or version 3 with a `schema: 3` header line (#186).
It checks the result with the reader's own parser, so it never writes a
file the app would refuse.

```sh
pnpm --filter @mosherw/sync-system-reader author psalm-121.txt              # writes psalm-121.json next to it
pnpm --filter @mosherw/sync-system-reader author psalm-121.txt --out book.json
pnpm --filter @mosherw/sync-system-reader author psalm-121.txt --out -      # JSON on stdout
pnpm --filter @mosherw/sync-system-reader author - < psalm-121.txt          # stdin to stdout
```

- Relative paths are taken from the directory you run the command in.
- It never replaces an existing file unless you add `--force`, never writes
  over its own input, and never creates directories. With `--force`, a
  symlink at the output path is replaced by a regular file; the file it
  pointed to is left alone.
- Nothing is written unless the whole conversion succeeds.
- It writes only where you tell it (or next to the input), never into
  `content/` by itself: copy the file there as in
  [Adding a bundled book](#adding-a-bundled-book).
- It is offline: no network, no external text source. The input is at most
  1 MiB of UTF-8 (a leading BOM is fine; invalid UTF-8 is refused).

### Example

`psalm-121.txt`:

```text
contentId: acme/psalm-121
title: שיר למעלות
lang: he
dir: rtl
flag: evening = ערב

!quotes
# שיר למעלות (תהילים קכ"א)
> קוראים בקול:
[א] אשא עיני אל ההרים, מאין יבא עזרי? | עזרי מעם ה', עשה שמים וארץ.
[ב] !no-quotes אל יתן למוט רגלך, אל ינום שמרך.
---
@evening x3 ה' ישמרך מכל רע | ישמר את נפשך.
```

`psalm-121.json`, exactly as written:

<!-- prettier-ignore -->
```json
{
  "schemaVersion": 2,
  "contentId": "acme/psalm-121",
  "title": "שיר למעלות",
  "lang": "he",
  "dir": "rtl",
  "flags": [
    {
      "id": "evening",
      "label": "ערב"
    }
  ],
  "pages": [
    {
      "quoteMarks": true,
      "blocks": [
        {
          "type": "heading",
          "text": "שיר למעלות (תהילים קכ\"א)"
        },
        {
          "type": "instruction",
          "text": "קוראים בקול:"
        },
        {
          "type": "verse",
          "label": "א",
          "parts": [
            "אשא עיני אל ההרים, מאין יבא עזרי?",
            "עזרי מעם ה', עשה שמים וארץ."
          ]
        },
        {
          "type": "verse",
          "label": "ב",
          "text": "אל יתן למוט רגלך, אל ינום שמרך.",
          "quoteMarks": false
        }
      ]
    },
    {
      "blocks": [
        {
          "type": "verse",
          "parts": [
            "ה' ישמרך מכל רע",
            "ישמר את נפשך."
          ],
          "when": "evening",
          "repeat": 3
        }
      ]
    }
  ]
}
```

The output is always the same for the same input: fixed key order, 2-space indent and a final newline, so diffs stay
readable.

### Format

The file is UTF-8 text, one item per line (`\n`, `\r\n` or `\r`). Spaces and
tabs at both ends of a line and of each value are removed; nothing else is
changed. There is no HTML or markdown inside text: `<b>`, `&amp;`, quotes
and backslashes are kept as written. With `schema: 3`, verse text and halves
may use [inline emphasis](#inline-emphasis); the text is still written to the
JSON exactly as typed.

**Header**, from the first line to the first blank line:

| Line                    | Sets                                                         |
| ----------------------- | ------------------------------------------------------------ |
| `contentId: acme/slug`  | `contentId` (required)                                       |
| `title: ...`            | `title` (split at the first `:`, so a title may hold colons) |
| `lang: he`              | `lang`                                                       |
| `dir: rtl`              | `dir`                                                        |
| `flag: <id> = <label>`  | one entry of `flags`, in file order                          |
| `schema: 3`             | `schemaVersion` 3 (`2`, the default, writes version 2)       |
| `!quotes`, `!justify`.. | book-level display options (below)                           |

Each key except `flag` may appear once; keys are case-sensitive. `dir` and
`lang` are never guessed. `dir: ltr` with a right-to-left language (`he`,
`yi`, `ar`, `fa`, `ur`) gives a warning.

**Body**, after the blank line:

| Line                   | Result                                                                                                                |
| ---------------------- | --------------------------------------------------------------------------------------------------------------------- |
| blank                  | ignored                                                                                                               |
| `---`                  | a new page                                                                                                            |
| only option tokens     | options of the current page, before its first block                                                                   |
| `# text`               | a heading                                                                                                             |
| `> text`               | an instruction                                                                                                        |
| any other text         | a verse with `text`                                                                                                   |
| `first half \| second` | a verse with two `parts` (space, `\|`, space); the separator is not kept                                              |
| `^id title \| text`    | a note of the page (`schema: 3` only, see [Notes](#notes) below)                                                      |
| `::: x3` ... `:::`     | a counted section (`schema: 3` only, see [Counted sections in the line format](#counted-sections-in-the-line-format)) |

**Modifiers** come before the line's text, separated by a space, in any
order, each at most once:

| Modifier       | Sets                                        | Allowed on                  |
| -------------- | ------------------------------------------- | --------------------------- |
| `@morning`     | `when` (the flag must be declared)          | heading, instruction, verse |
| `[א]`          | the verse `label` (up to the first `]`)     | verse                       |
| `x3`           | the verse `repeat` (`x` and a whole number) | verse                       |
| `!quotes` etc. | a verse display option                      | verse                       |

**Option tokens** (book, page or verse level): `!first-word` /
`!no-first-word` (`firstWordEmphasis`), `!quotes` / `!no-quotes`
(`quoteMarks`), `!justify` / `!no-justify` (`justify`).

**Escape:** a verse that starts with `#`, `>`, `@`, `[`, `!`, `x` and a
digit, `---` or `\` (and `^` or `:::` in a `schema: 3` book) needs a `\` in
front: `\# 1`, `\x2 is text`, `[1] \@home`, `\^ is text`, `\::: text`. The
`\` is removed. It is the only escape of the line format. In a `schema: 3` book, inline emphasis has its own escapes, read
after that one: a verse that starts with a literal asterisk is written
`\\*` (the first `\` is the line escape, `\*` the asterisk).

#### Notes

In a `schema: 3` book a page can carry notes (#194,
[ADR 0038](../../docs/decisions/0038-page-notes-in-schema-v3-and-on-the-group-position.md)).
A marker `[^id]` in a verse's text or either half links to the note with
that id on the same page; the note itself is one line:

```text
^<id> <title> | <text>
```

```text
# The Old Bridge
The path[^path] turns left | at the bridge[^bridge] by the mill
^path Path | A narrow track of *packed* earth.
^bridge Bridge | Three stone arches | the middle one is the oldest.
```

- The id runs up to the first space; title and text are split at the first
  `|` (a later one belongs to the text). Neither may be empty. The `^`
  and the separator are not written; title and text are kept as typed.
- A note belongs to the page it is written on and may stand anywhere
  among that page's lines, before or after its verses. Notes are written
  in file order, after the page's `blocks`, as `notes` (only on pages that
  have notes). The same id on another page is another note.
- The text is rich text like a verse (bold, italic, their escapes) but may
  not hold a marker. The title is plain text.
- A note line takes no modifiers. A verse that starts with `^` is written
  `\^`. A verse that starts with a marker is written `\[^id] ...`; without
  the `\` it would be a label, which is an error in a `schema: 3` book.
- Without `schema: 3`, lines starting with `^` stay verses as before,
  except one in the exact note shape, which is an error.

#### Counted sections in the line format

In a `schema: 3` book a run of blocks can be one
[counted section](#counted-sections) (#195): the group counts it as one
item, as many times as its `x<N>` says. A line `::: x<N>` opens it, a line
that is exactly `:::` closes it:

```text
# Rounds by the River
::: x3 | The ferry round
# The Ferry
[1] The ferry leaves the near bank.
[2] The oars dip | and the oars rise.
:::
x2 [3] The heron waits on one leg.
::: x4 @dusk | Lantern round
> Softly.
[4] A lantern sways on the far pier.
:::
```

- The opening line is `::: x<N> [@flag] [| label]`: `x<N>` is required,
  `@flag` is optional and may come before it, and the label is everything
  after a `|` that stands on its own, taken as written (it is plain text,
  the section's accessible name). An empty label after `|` is an error, and
  a section takes no `!option` and no `[label]`.
- It is written as a block with `"type": "section"` and the keys `repeat`,
  `label`, `when` and `blocks`, in that order; `label` and `when` only when
  given.
- Inside: headings, instructions and verses (with labels, display options
  and two halves) become the section's `blocks`, in order. A note line
  inside a section belongs to the page, as anywhere else, and a marker in a
  section's verse counts as a reference to it.
- Not inside: a verse's own `x<N>`, a block's own `@flag` (put the flag on
  the `:::` line), another section (sections don't nest), or a page break
  (close the section first). A section must hold at least one block.
- Page options go before the page's first block, and an open section counts
  as one.
- Modifiers go after `:::`: `@dusk ::: x4` is an error in a `schema: 3`
  book. A verse that starts with `:::` is written `\:::`.
- Without `schema: 3`, a line that is exactly `:::` or starts with `::: x`
  and a digit is an error (`sections need "schema: 3" in the header; ...`);
  every other line starting with `:::` stays a verse, as before.
- The aid does not check the repeat range, the label length or the flag:
  the reader does, and its message lands on the `:::` line (a child's
  problem on the child's line).

Not in this version: page- or block-level `dir`/`lang` (write those in the
JSON afterwards), paragraph blocks, comments. A `|` with a space on each
side can't be written inside a verse's text; `|` without spaces is ordinary
text, and headings and instructions are never split.

### Errors and warnings

Problems go to stderr as `<file>:<line>: error: <reason>`, or
`<file>: error: header: <reason>` for a document-level problem. Format
errors are all listed at once (up to 100), for example:

```text
psalm-121.txt:10: error: label "[" is never closed with "]"
psalm-121.txt:12: error: unknown option "!bold"
```

Once the format is right, problems the reader's parser finds (limits,
undeclared flags, bidi controls in labels, a `repeat` outside 2 to 1000, a
missing `contentId`) are reported one at a time, in the reader's own words,
on the line they come from:

```text
psalm-121.txt:13: error: unknown flag "evenning"
psalm-121.txt: error: header: missing content ID
psalm-121.txt:4: warning: "dir: ltr" with "lang: he", a right-to-left language; check the direction
```

- Control characters in text give a warning; they are kept as written.
- With `schema: 3`, each inline emphasis mistake in a verse is an error on
  its line, with the column in the input line:
  `book.txt:9: error: "**" at character 14 is never closed. Close it with "**", or write \*\* for literal asterisks.`
  (also `"*" ... is never closed`, `"\" at the end of the text escapes
nothing` and `"****" ...: use at most three asterisks`). A heading,
  instruction or label with emphasis markers gets the warning
  `heading is plain text: "*" is shown as written, not as emphasis.`
- Without `schema: 3`, a verse whose asterisks would be emphasis gets the
  warning
  `asterisks are literal in a schema 2 book; add "schema: 3" to the header for bold and italic`.
  The output is the same as before #186.
- `schema` with any value other than `2` or `3` is an error.
- Notes (`schema: 3`) are checked when their page ends, so these errors
  follow the page's other errors, each on its own line:
  - `[^w3] points to no note on this page. Add a note with id "w3" or remove the marker.`
    on the verse's line;
  - `note "w1" is declared twice on this page (first on line 12)`;
  - `a note cannot link to another note: remove [^x]`;
  - `a note is written "^<id> <title> | <text>"; ...` for a malformed note
    line, and `a note line takes no modifiers ...` after `@flag`, `[label]`,
    `x<N>` or `!option`;
  - `notes must be on a page with at least one verse, heading or instruction`;
  - `notes need "schema: 3" in the header; ...` for a note line in a schema
    2 book;
  - `a label cannot start with "^"; ...` for `[^id] text` in label position.

  A note no marker names gets the warning
  `note "w2" is not referenced on this page; check its id or add [^w2] to a verse`,
  and a title with emphasis markers or a marker gets
  `note title is plain text: ...`. The reader's own limits (id shape, title
  and text length, 20 notes per page) are reported on the note's line, or on
  the page's line for too many notes. Input that uses no notes converts to
  the same bytes as before #194.

- Sections (`schema: 3`) are checked line by line; a section that is never
  closed or has no block is reported on its `:::` line when it ends:
  - `section is never closed with ":::"` and `":::" closes no section`;
  - `a section has no blocks; add a verse, heading or instruction before ":::"`;
  - `a section cannot contain another section (section opened on line 7); close it with ":::" first`
    (the inner `:::` then closes the inner opening only);
  - `a page break inside a section: close the section with ":::" first (opened on line 7)`
    (the section ends there);
  - `a verse inside a section cannot have its own repeat count; ...` and
    `a block inside a section cannot have its own @flag; ...`;
  - `a section needs a repeat count: "::: x<N>"`,
    `a section label after "|" is empty; ...`, and the other opening-line
    mistakes;
  - `a section line is "::: x<N> [@flag] [| label]" or ":::"; ...` for
    `::::`, `:::x7` and similar;
  - `put the section's x<N> and @flag after ":::"; ...` for `@dusk ::: x4`;
  - `sections need "schema: 3" in the header; ...`.

  A label with emphasis markers gets
  `section label is plain text: "*" is shown as written, not as emphasis.`
  Input that uses no sections converts to the same bytes as before #195.

- Control and bidi characters in a message are shown as `\u{XXXX}`.
- Exit codes: `0` success (warnings allowed), `1` the text has errors, `2`
  usage, read or write errors.

## Groups

With a sync server configured, readers can start a group for the book they
are reading and others join and follow the leader's page (#24). Without
`READER_SYNC_URL` the reader is the solo reader: no group control, and it
never connects.

### Sync settings

| Variable                        | Values                                              | Default                  | Example                         |
| ------------------------------- | --------------------------------------------------- | ------------------------ | ------------------------------- |
| `READER_SYNC_URL`               | `wss://host[:port]/path` (`ws:` only for localhost) | unset: groups off        | `wss://sync.example.org/ws`     |
| `READER_SYNC_API_KEY`           | 32-256 visible ASCII characters                     | required with the URL    | the app's key in the apps file  |
| `READER_SYNC_APP_VERSION`       | semantic version, at most 64 characters             | the reader's own version | `1.4.0`                         |
| `READER_SYNC_LATE_JOIN_SECONDS` | integer 0-60                                        | `10`                     | `0` (late joiners jump at once) |

Rules (each violation is a startup error naming the variable):

- Sync is on exactly when `READER_SYNC_URL` is set; the other three are
  errors without it, and the key is required with it.
- The URL is parsed with no base: `wss:`, or `ws:` only for `localhost` and
  `127.0.0.1`; no user name, password, query or fragment; a plain host name
  or IPv4 address. With `NODE_ENV=production` a `ws:` URL prints a warning.
- **The API key is public.** It ships in every page (the browser sends it in
  the handshake), so it identifies the app; it grants nothing on its own:
  joining needs a code or a QR ticket and every leader action needs a token.
  Give the reader its own registration in the sync server's apps file with
  tight per-app limits (`maxConnections`, join budgets), put per-IP
  connection and message limits at the reverse proxy, never reuse a key meant
  to be private, and rotate it by changing the apps file and the reader's
  environment and restarting both (no rebuild). The key is never printed in
  an error. With `NODE_ENV=production` the public development key prints a
  warning: the sync server refuses it outside development.
- `READER_SYNC_APP_VERSION` is what the sync server checks against the app's
  `minAppVersion`; normally leave it unset.

The CSP's `connect-src` gains exactly the sync server's origin (scheme, host,
port; re-derived from the checked URL). Nothing else in the headers changes:
`Permissions-Policy` keeps `camera=()` (the QR code is scanned with the
phone's own camera app).

### Local setup

`docker compose up --build` starts the sync server and the reader wired
together: the reader uses `READER_SYNC_URL=ws://127.0.0.1:8080/ws` (the host's
loopback port of the sync server) and the public dev key of the `dev-app`
entry in `config/apps.dev.json`. The reader image runs with
`NODE_ENV=production`, so it prints the two warnings above; that is expected
locally. `config/apps.example.json` has a reader-shaped `reading-app` entry to
copy for a real deployment. For `pnpm --filter @mosherw/sync-system-reader dev`, set
the same variables in your shell and start the sync server with
`docker compose up sync-server`.

### Joining

The leader starts a group from a book (Group, Start a group) and chooses how
people join; every choice is preselected. The codes stay on the leader's
screen while leading (a strip under the header, a panel from 1024 px).

| Method | The joiner                                                                 |
| ------ | -------------------------------------------------------------------------- |
| A      | types the group code, then the door code the app asks for                  |
| B      | types the group code and waits for the leader to let them in               |
| C      | types one 8-character code (letters and digits; case, spaces, dashes free) |
| D      | scans the leader's QR code with the phone camera, which opens a link       |

The QR code is a link to this reader with the leader's book (`?book=<id>`, or
the allow-listed `?src=<url>`, nothing in single-book mode) and the ticket in
the URL **fragment**: `https://reader.example.org/?book=samples%2Fpsalms-he#t=<ticket>`.
The ticket is a bearer credential. The reader takes it out of the address bar
and the history entry before anything else runs and keeps it in memory for
one join; a ticket pasted later into an open tab is removed and ignored. Keep
the app's `qrTicketSeconds` short (default 300 s); Get new codes revokes the
current codes and QR codes. "Join a group" on the library page joins by code
and then opens the group's book when it is bundled.

A QR link opened in a tab that is already in a group asks once: "Leave your
current group and join this one?". Nothing is left without that answer.

### Following

Members on the group's page move with the leader. A member who turns a page
browses on their own ("Not following") and gets a prompt to go to the group's
page when the leader moves; it never moves them by itself. A joiner who was
already reading elsewhere gets a countdown (`READER_SYNC_LATE_JOIN_SECONDS`)
before the jump; someone who just opened the book jumps at once. Before any
position is followed the book is compared with the leader's (content ID,
fingerprint, schema version): a different book or format blocks following, a
different version asks first.

#### Group position format

The leader sends one of three versions; which one is chosen by the book
([ADR 0032](../../docs/decisions/0032-verse-repeat-counts-on-the-group-position.md),
[ADR 0038](../../docs/decisions/0038-page-notes-in-schema-v3-and-on-the-group-position.md)):

```
v1  { "v": 1, "pageIndex": 3 }                                    books without repeat or notes
v2  { "v": 2, "pageIndex": 3, "counts": [2, 0, 7] }               books with repeat, without notes
v3  { "v": 3, "pageIndex": 3, "notes": [0, 2] }                   books with notes, without repeat
v3  { "v": 3, "pageIndex": 3, "counts": [2, 0, 7], "notes": [] }  books with notes and repeat
```

`notes` lists the leader's open notes on that page, as zero-based indexes in
number order (note 1 is `0`), strictly increasing, at most 20. A book with
notes always sends v3, also on a page move (`"notes": []`); books without
notes send v1 or v2 exactly as before.

`pageIndex` is the zero-based page of the loaded book. `counts[k]` is the
count of the k-th counted item in the whole file: a verse with `repeat` or a
counted section (#190, one shared list), in document order (pages in order,
blocks in order), including items a flag hides. A book
without `repeat` always sends exactly v1, byte for byte as before, so nothing
changes for existing books or older readers. A book with `repeat` always
sends v2. This reader accepts all three.

A received position is checked in two steps. First its shape: a plain object
with exactly the keys of its version, `v` 1 or 2, a page inside the book, and
for v2 a real array of 1 to 256 whole numbers from 0 to 1000. Anything else is
ignored: no move, no prompt. Then the counts against the book: as many as the
book's counted verses and sections, and none above that item's `N`. If they don't
fit (a different version of the book) the page is still followed and the
counts are ignored; the last good counts stay. The same goes for `notes`:
each index must be below that page's note count in the member's book, or the
notes are ignored and the page is still followed. A v1 position for a book with
`repeat` moves the page and leaves the counts as they were. A change of the
format bumps `v`. This is the readers' contract with each other; the sync
server never reads it.

The largest v2 position (page 4999, 256 counts of 1000) is 1315 bytes and
the largest v3 (the same plus 20 open notes) is 1375 bytes, so a book with
`repeat`, counted sections or notes needs the app's `maxMessageBytes` to be **at least 1400**
on the sync server (the default is 4096). Below that every position of such a
book is refused: starting a group says the text's group data is too large for
the group service, and a leader's counts stay "not sent yet".

#### Repeat counters in a group

- Only the leader counts; members and the vice-leader see the leader's count
  as text, not a button, and it updates without a page turn. A late joiner or
  a member who reconnects or reloads gets the current counts with the page; a
  badge appears only once the counts are known.
- Reset in a group asks first ("Reset the counter?"), because everyone's
  count goes back to 0. On your own it resets at once.
- A leader who is offline can keep counting. The badge shows a small ring and
  its name says "Not sent yet" until the counts reach the sync client; when
  the connection is back the latest counts are sent (the leader's counts
  win). Counts that were never sent are lost on a reload, and dropped if the
  lead passed to someone else meanwhile.
- When the lead changes, the new leader continues from the group's counts.
  Starting a group starts it with your own counts; leaving or the end of the
  group keeps the last counts you saw.
- While previewing, the leader's badges are read-only and nothing is sent;
  Bring group here sends the page with the current counts.
- Changes made by the leader are announced to members at most once a second
  (a completion is never dropped), only for verses and sections on the page
  they view.
- A counted section's counter behaves exactly like a verse's, on your own and
  in a group (leader only, late joiners, offline counts, Reset). A count or a
  Reset is an update of the same page, so it keeps members' "Finished"
  marks.

#### Notes in a group

- The leader's notes are the group's: opening or closing a note on the
  leader's screen opens or closes it for every member on that page (the
  leader sees "Opening or closing a note here does it for everyone." under
  the notes heading).
- A member may open or close a note on their own screen; it is tagged "Only
  on your screen" and stays that way until the leader next opens or closes
  that same note, which wins. The leader's changes to other notes leave it
  alone.
- A late joiner, a member who reconnects or reloads, and a member coming
  back from browsing get the leader's open notes with the page; their own
  changes are kept only while they stay on that page.
- A page change closes every note, for everyone.
- When the leader opens a note a member can't see, the member gets a short
  "The leader opened a note: <title>" notice with a "Show" button that
  scrolls to the note and focuses it. Screen readers hear at most one note
  change a second.
- While previewing, the leader's notes are local and nothing is sent; Bring
  group here sends the page with every note closed.
- A note change does not clear a member's "Finished" mark: it is an update
  of the same page.

### Leader views and lifecycle prompts

Everything here follows the server's roles; the reader only shows them (#25).

- **People.** The leader sees who is in the group: a counter in the code strip
  ("5 here, 2 away": connected people other than the leader, and those away)
  that opens the list, and the full list as the last section of the panel from
  1024 px. The own row comes first, then everyone in the order they joined;
  rows never re-sort. Names are shown as text; a server-generated name reads
  "Guest 3" with an "Auto name" tag, so a chosen "Guest 3" can't pass for one.
  Members and the vice-leader never see the list.
- **Vice-leader, remove, lock.** From a row: Make vice-leader (only someone
  who is here), Remove as vice-leader, and Remove from group (with a
  confirmation naming the person; they can't come back, and all codes and QR
  codes change). Lock group stops all new joining until unlocked. Members get
  a short notice when they become or stop being the vice-leader and when the
  group is locked or unlocked.
- **Preview.** Preview pages lets the leader turn pages without moving the
  group: nothing is sent while previewing but a throttled "leader active"
  signal, and the preview page is never stored. The banner offers Return to
  group (nothing is sent) and Bring group here (one position update). A
  reload ends the preview.
- **Keep-alive.** When the server asks whether the leader is still there, a
  card counts down from the server's duration and is announced once,
  assertively. Turning a page or Keep going answers it. At zero the card says
  the group is paused and Keep going still resumes it; a leader who got the
  lead because the previous one was inactive is told the group would end
  instead.
- **Now leading, lost lead, take-back.** A member who gets the lead sees
  "You're leading the group now" with the reason; if they were on another
  page they start in preview there, so their next turn doesn't move everyone.
  A leader who loses the lead (also while away past the grace) gets a notice
  that stays until dismissed and keeps reading as a member, not following if
  they were previewing. After a handoff the original leader is offered Take
  the lead; the reader doesn't offer it after losing the lead to a take-back
  (the server refuses that take-back too). The offer goes away on any later
  leader change. Members see a short notice when the leader changes, never a
  name.
- **Pasted QR link.** A `#t=` link pasted into an open tab is removed from the
  address bar and never used; a notice says to open it in a new tab or scan
  the code again.

Notices share one slot at the top of the reading column (one at a time, by
priority). Leader-changed, vice-leader and lock notices hide after 15 s of
visible time; the others stay until dismissed. Nothing about groups is logged.

### Reloads, phone locks and storage

A tab keeps its group in `sessionStorage`
([ADR 0009](../../docs/decisions/0009-reader-group-session-storage.md)): the
sync client's tokens, a pointer `reader:v1:group@<sync host>` (group ID,
follow mode, version-warning answer, QR shown) and the page per book
`reader:v1:page:<contentId>:<fingerprint>`. A reload, or reopening a closed
tab, comes back to the same group, role and page without codes; a brand-new
tab doesn't. A stored group that is gone is forgotten with one notice. On a
**shared device, leave the group before walking away**: a restored tab can
otherwise resume as you while the group lives.

A leader whose connection drops for less than the app's
`disconnectGraceSeconds` (default 30) comes back still leading. Reconnecting
takes a few seconds, so a deployment that needs a full 30-second phone lock to
be safe sets `disconnectGraceSeconds` to 45.

Repeat counts are not stored by the reader. The sync client keeps the
leader's latest position in the tab's `sessionStorage` as recovery data for a
sync server restart (as above); for a book with `repeat` that position
includes the counts: whole numbers only, no names or text, only in the
leader's tab, removed with the group (leave, end, expiry). This is the one
place counts touch the device, accepted at Gate 2 of #124
([ADR 0032](../../docs/decisions/0032-verse-repeat-counts-on-the-group-position.md)).
On your own, counts are in memory only and a reload starts again from 0.
For a book with notes the same stored position also lists the leader's open
notes on that page (note indexes only, no IDs or text, #184,
[ADR 0038](../../docs/decisions/0038-page-notes-in-schema-v3-and-on-the-group-position.md));
the reader itself never stores notes.

The flags a reader turns on (schema version 2) are the one thing kept in
`localStorage`
([ADR 0027](../../docs/decisions/0027-reader-flag-choices-in-local-storage.md)):
one key per book, `reader:v1:flags:<contentId>`, holding
`{"v":1,"on":["<flag id>", ...]}`. It is written only when a flag is turned
on and removed when none is. Unlike the group state it **outlives the tab**,
so on a shared device the next reader sees the same parts shown, and the keys
name the books where a flag was used. The What to show sheet says
"Remembered on this device. Hide all clears it."; **Hide all** (or clearing
the site's data) removes the key. A stored value that is not valid is deleted.
When storage is blocked or full, flags still work until the page is closed,
and the sheet says they can't be saved. Flags are never sent to the sync
server, never put in a URL and never change the page index.

The theme setting (#183,
[ADR 0036](../../docs/decisions/0036-content-schema-v3-layout-and-theme-setting.md))
is the only other thing in `localStorage`: one key, `reader:v1:theme`,
holding exactly `light` or `dark`. Nothing else is stored for the theme.
The theme control in every reading header cycles **system**, **light** and
**dark**; choosing **system** removes the key, so a reader who never picks a
theme stores nothing and follows the device setting. The setting is
device-wide (every book, the library and status screens), applies before the
first paint (`/theme-init.js`, see [Trusted Types](#trusted-types)) and
follows other open tabs. Any other stored value is deleted. When storage is
blocked or full, the control still works until the page is closed, silently.
The theme is never sent to the sync server, never put in a URL and never
changes the page. To clear it, set the control to **system** or clear the
site's data.

### End-to-end checks

`pnpm test:e2e`, run inside `apps/reader`, runs Playwright (Chromium only,
[ADR 0008](../../docs/decisions/0008-end-to-end-browser-tests.md)) against the
built reader and sync servers on loopback: run `pnpm install`, `pnpm build`
and `pnpm exec playwright install chromium` first. In a git worktree nested
inside another checkout (such as `.claude/worktrees/`), install in the
worktree itself and run from its `apps/reader`: without its own
`node_modules`, Node and the tools load the outer checkout's packages
instead. It
measures opening a QR link and typing codes until Following (target under
15 s) and a leader move reaching members (under 1 s), reloads, a 25-second
leader connection drop, keyboard-only use and zero CSP and Trusted Types
violations (every `securitypolicyviolation` event, CSP or Trusted Types
console error and Trusted Types page error fails the test, reported as it
happens). `trusted-types.spec.ts` checks the header on a page, an asset and
a 404, proves Chromium enforces it, and tours the library, every bundled
book, paging, the error screens and the QR view. A second
stack (its own sync server on `e2e/fixtures/apps.lifecycle.json`: the dev key,
a 5 s grace and `auto` handoff) checks the leader lifecycle: preview doesn't
move a member and Bring group here does, a 12-second drop hands the lead to
the vice-leader, and the original leader takes it back. `repeat.spec.ts`
checks the repeat counter: the leader counts with Enter and Space, a member,
a late joiner and a reloaded member see the count, and a confirmed reset
reaches everyone. CI runs it in the
`e2e` job.

## Development

```sh
pnpm --filter @mosherw/sync-system-reader typecheck
pnpm --filter @mosherw/sync-system-reader test
pnpm lint
```

Layout: `src/content` (schema, parser, fingerprint, loader, `?src` policy),
`src/direction`, `src/navigation`, `src/config`, `src/app` (boot, routing),
`src/group` (sync root, follow reducer, phases, deep links, storage),
`src/components` (`group/` for the group UI), `src/i18n`, `e2e/` (Playwright), `plugins/library.ts` (build-time library index,
`virtual:reader-library`), `server/` (the production server), `tools/author`
(the [authoring aid](#authoring-aid), built by `tsconfig.tools.json` into
`dist-tools/`, never part of the app or the image). The app imports
the sync stack only through `@mosherw/sync-system-react`; ESLint enforces it and bans
HTML sinks (`dangerouslySetInnerHTML`, `innerHTML`, ...): every external text
is rendered as plain text.
