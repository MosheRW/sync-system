// Authoring aid for verse texts (#125): converts the plain-text verse format
// to a schema v2 book. Run with
//   pnpm --filter @mosherw/sync-system-reader author <input.txt> [--out <file>|-] [--force]

const USAGE = 'usage: author <input.txt | -> [--out <file> | -] [--force]\n';

process.stdout.write(USAGE);
