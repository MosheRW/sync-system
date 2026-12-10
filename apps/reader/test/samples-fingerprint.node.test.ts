// @vitest-environment node
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { computeFingerprint } from '../src/content/fingerprint.js';
import { parseContentText } from '../src/content/parse.js';

/**
 * The v1 samples' fingerprints as computed on `main` before content schema v2
 * (#123 AC2, security C1). They must never change: a v1 file fingerprints
 * exactly as before, whatever later schema versions add. Cross-checked with
 * Python `json.dumps(sort_keys=True, separators=(",", ":"), ensure_ascii=False)`
 * + SHA-256.
 */
const PINNED: Record<string, string> = {
  'mixed-en-he.json': '1798421e49cbfffe2ac113f4d45b47e472a3904c1be69619749ca593a0999f8f',
  'mixed-he-en.json': '53cc0519508b6d752d75fd3312fa89ec1908d192fd8c199626ca9d5852eb4190',
  // Added by #176 (pointed Hebrew for the font checks); cross-checked with Python.
  'pointed-he.json': 'c17e30d00d33da1829b596863cd6951f0da13747229917880c228a6d1a077d16',
  'pride-and-prejudice-en.json': '2ed2b26e5e8d56d39541519e6ae343586a0bd85923dab819879ebd2c02fac9c7',
  'psalms-he.json': '90d2fb2605455ff12e691d6fd36d9aaf07e2e7481efdacf5985535749ae35658',
  'untitled.json': '88d5eb4ec69f62a9712533388192a8d7eb420a60d36a13050903b720820a24e0',
};

const samples = join(import.meta.dirname, '..', 'content', 'samples');

describe('v1 sample fingerprints (#123 AC2)', () => {
  it.each(Object.entries(PINNED))('%s keeps its fingerprint', async (file, expected) => {
    const result = parseContentText(readFileSync(join(samples, file), 'utf8'));
    if (!result.ok) throw new Error(JSON.stringify(result.error));
    expect(result.document.schemaVersion).toBe(1);
    expect(await computeFingerprint(result.document)).toBe(expected);
  });
});

/**
 * The #123 v2 sample's fingerprint, computed before the verse `repeat` field
 * was added (#124 AC2, security C12). A file that doesn't use `repeat` keeps
 * its fingerprint. Cross-checked with Python as above.
 */
const PINNED_V2: Record<string, string> = {
  'verses-he.json': 'e31cda7e7b7be45ae31809e9ffc0d6747531efc7c3479e2bc3263dc82ded7940',
};

describe('v2 sample fingerprints (#124 AC2)', () => {
  it.each(Object.entries(PINNED_V2))('%s keeps its fingerprint', async (file, expected) => {
    const result = parseContentText(readFileSync(join(samples, file), 'utf8'));
    if (!result.ok) throw new Error(JSON.stringify(result.error));
    expect(result.document.schemaVersion).toBe(2);
    expect(await computeFingerprint(result.document)).toBe(expected);
  });
});

/**
 * The #186 v3 sample with inline emphasis (ADR 0037): the fingerprint hashes
 * the raw strings, markers included. Cross-checked with Python as above.
 */
const PINNED_V3_INLINE: Record<string, string> = {
  'emphasis-mixed.json': '7132bee36ddf027603cfa16bc5ddde3cd75578fe6da0fcad315d6618512f919e',
};

/**
 * The #184 v3 sample with page notes (ADR 0038): invented English and
 * Hebrew text. Cross-checked with Python as above.
 */
const PINNED_V3_NOTES: Record<string, string> = {
  'notes-mixed.json': '75f9178e572b13e2facab18275494331c181ebeffddd5a9e74bf2e6d07c100b9',
};

describe('v3 notes sample fingerprint (#184)', () => {
  it.each(Object.entries(PINNED_V3_NOTES))('%s has its fingerprint', async (file, expected) => {
    const result = parseContentText(readFileSync(join(samples, file), 'utf8'));
    if (!result.ok) throw new Error(JSON.stringify(result.error));
    expect(result.document.schemaVersion).toBe(3);
    expect(await computeFingerprint(result.document)).toBe(expected);
  });
});

describe('v3 inline emphasis sample fingerprint (#186)', () => {
  it.each(Object.entries(PINNED_V3_INLINE))('%s has its fingerprint', async (file, expected) => {
    const result = parseContentText(readFileSync(join(samples, file), 'utf8'));
    if (!result.ok) throw new Error(JSON.stringify(result.error));
    expect(result.document.schemaVersion).toBe(3);
    expect(await computeFingerprint(result.document)).toBe(expected);
  });
});

/**
 * The #190 v3 sample with counted sections (ADR 0040): invented English and
 * Hebrew text. Cross-checked with Python as above.
 */
const PINNED_V3_SECTIONS: Record<string, string> = {
  'sections-mixed.json': 'f774fc0637d0b7e0143d8cabb60014a293273a79a1ff169692104ddf00aa785c',
};

describe('v3 counted sections sample fingerprint (#190)', () => {
  it.each(Object.entries(PINNED_V3_SECTIONS))('%s has its fingerprint', async (file, expected) => {
    const result = parseContentText(readFileSync(join(samples, file), 'utf8'));
    if (!result.ok) throw new Error(JSON.stringify(result.error));
    expect(result.document.schemaVersion).toBe(3);
    expect(await computeFingerprint(result.document)).toBe(expected);
  });
});
