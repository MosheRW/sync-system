import { brotliDecompressSync } from 'node:zlib';

/**
 * A minimal WOFF2 reader for tests (#176): header, table directory, the
 * Brotli stream (`node:zlib`), `cmap` formats 4 and 12 and the GPOS feature
 * tags. No dependency. Every offset and length is bounds-checked; anything
 * out of range throws (security C11 note). Only untransformed tables are
 * read (`cmap` and `GPOS` are never transformed).
 */

/** WOFF2 known table tags, by index (WOFF2 spec, section 5.1). */
const KNOWN_TAGS = [
  'cmap', 'head', 'hhea', 'hmtx', 'maxp', 'name', 'OS/2', 'post', 'cvt ', 'fpgm', 'glyf', 'loca',
  'prep', 'CFF ', 'VORG', 'EBDT', 'EBLC', 'gasp', 'hdmx', 'kern', 'LTSH', 'PCLT', 'VDMX', 'vhea',
  'vmtx', 'BASE', 'GDEF', 'GPOS', 'GSUB', 'EBSC', 'JSTF', 'MATH', 'CBDT', 'CBLC', 'COLR', 'CPAL',
  'SVG ', 'sbix', 'acnt', 'avar', 'bdat', 'bloc', 'bsln', 'cvar', 'fdsc', 'feat', 'fmtx', 'fvar',
  'gvar', 'hsty', 'just', 'lcar', 'mort', 'morx', 'opbd', 'prop', 'trak', 'Zapf', 'Silf', 'Glat',
  'Gloc', 'Feat', 'Sill',
]; // prettier-ignore

const WOFF2_SIGNATURE = 0x774f4632; // 'wOF2'
const HEADER_BYTES = 48;
/** Largest decompressed font accepted (the bundled files are far smaller). */
const MAX_SFNT_BYTES = 16 * 1024 * 1024;

class Reader {
  constructor(
    private readonly buf: Buffer,
    private pos = 0,
  ) {}
  get offset(): number {
    return this.pos;
  }
  private need(bytes: number): void {
    if (this.pos < 0 || this.pos + bytes > this.buf.length)
      throw new RangeError('read out of range');
  }
  u8(): number {
    this.need(1);
    return this.buf.readUInt8(this.pos++);
  }
  u16(): number {
    this.need(2);
    const value = this.buf.readUInt16BE(this.pos);
    this.pos += 2;
    return value;
  }
  i16(): number {
    this.need(2);
    const value = this.buf.readInt16BE(this.pos);
    this.pos += 2;
    return value;
  }
  u32(): number {
    this.need(4);
    const value = this.buf.readUInt32BE(this.pos);
    this.pos += 4;
    return value;
  }
  tag(): string {
    this.need(4);
    const value = this.buf.toString('latin1', this.pos, this.pos + 4);
    this.pos += 4;
    return value;
  }
  /** UIntBase128 (WOFF2 spec 4.1). */
  base128(): number {
    let value = 0;
    for (let i = 0; i < 5; i += 1) {
      const byte = this.u8();
      if (i === 0 && byte === 0x80) throw new RangeError('UIntBase128 with a leading zero');
      if (value & 0xfe000000) throw new RangeError('UIntBase128 overflow');
      value = (value << 7) | (byte & 0x7f);
      if ((byte & 0x80) === 0) return value >>> 0;
    }
    throw new RangeError('UIntBase128 longer than 5 bytes');
  }
}

function slice(buf: Buffer, offset: number, length: number): Buffer {
  if (offset < 0 || length < 0 || offset + length > buf.length) {
    throw new RangeError('table out of range');
  }
  return buf.subarray(offset, offset + length);
}

export interface Woff2Font {
  /** Table tags in directory order. */
  tags: string[];
  /** Untransformed tables, by tag. */
  table(tag: string): Buffer | undefined;
}

/** Parses a WOFF2 file's header, directory and Brotli stream. */
export function readWoff2(file: Buffer): Woff2Font {
  const r = new Reader(file);
  if (file.length < HEADER_BYTES || r.u32() !== WOFF2_SIGNATURE) throw new Error('not WOFF2');
  const flavor = r.u32();
  if (flavor === 0x74746366) throw new Error('font collections are not supported');
  const length = r.u32();
  if (length !== file.length) throw new Error('WOFF2 length does not match the file');
  const numTables = r.u16();
  r.u16(); // reserved
  r.u32(); // totalSfntSize
  const totalCompressedSize = r.u32();
  if (numTables === 0 || numTables > 64) throw new RangeError('table count out of range');

  r.u16(); // majorVersion
  r.u16(); // minorVersion
  r.u32(); // metaOffset
  r.u32(); // metaLength
  r.u32(); // metaOrigLength
  r.u32(); // privOffset
  r.u32(); // privLength

  const entries: Array<{ tag: string; length: number; transformed: boolean }> = [];
  for (let i = 0; i < numTables; i += 1) {
    const flags = r.u8();
    const index = flags & 0x3f;
    const tag = index === 0x3f ? r.tag() : KNOWN_TAGS[index];
    if (tag === undefined) throw new RangeError('unknown table tag index');
    const version = (flags >> 6) & 0x3;
    const origLength = r.base128();
    const isGlyfLoca = tag === 'glyf' || tag === 'loca';
    const transformed = isGlyfLoca ? version !== 3 : version !== 0;
    const length = transformed ? r.base128() : origLength;
    entries.push({ tag, length, transformed });
  }

  const compressed = slice(file, r.offset, totalCompressedSize);
  const stream = brotliDecompressSync(compressed, { maxOutputLength: MAX_SFNT_BYTES });
  const tables = new Map<string, Buffer>();
  let at = 0;
  for (const entry of entries) {
    const body = slice(stream, at, entry.length);
    at += entry.length;
    if (!entry.transformed) tables.set(entry.tag, body);
  }
  if (at !== stream.length) throw new Error('Brotli stream length does not match the directory');
  return { tags: entries.map((entry) => entry.tag), table: (tag) => tables.get(tag) };
}

/** The code points a `cmap` maps to a glyph other than `.notdef` (formats 4 and 12, Unicode subtables). */
export function cmapCodePoints(cmap: Buffer): Set<number> {
  const r = new Reader(cmap);
  r.u16(); // version
  const numTables = r.u16();
  const offsets: Array<{ format: number; offset: number }> = [];
  for (let i = 0; i < numTables; i += 1) {
    const platform = r.u16();
    const encoding = r.u16();
    const offset = r.u32();
    const unicode = platform === 0 || (platform === 3 && (encoding === 1 || encoding === 10));
    if (!unicode) continue;
    const format = new Reader(cmap, offset).u16();
    offsets.push({ format, offset });
  }
  const best = offsets.find((o) => o.format === 12) ?? offsets.find((o) => o.format === 4);
  if (best === undefined) throw new Error('no Unicode cmap subtable of format 4 or 12');
  return best.format === 12 ? format12(cmap, best.offset) : format4(cmap, best.offset);
}

function format4(cmap: Buffer, offset: number): Set<number> {
  const r = new Reader(cmap, offset);
  r.u16(); // format
  r.u16(); // length
  r.u16(); // language
  const segCount = r.u16() / 2;
  r.u16();
  r.u16();
  r.u16();
  const ends: number[] = [];
  for (let i = 0; i < segCount; i += 1) ends.push(r.u16());
  r.u16(); // reservedPad
  const starts: number[] = [];
  for (let i = 0; i < segCount; i += 1) starts.push(r.u16());
  const deltas: number[] = [];
  for (let i = 0; i < segCount; i += 1) deltas.push(r.i16());
  const rangeOffsetsAt = r.offset;
  const rangeOffsets: number[] = [];
  for (let i = 0; i < segCount; i += 1) rangeOffsets.push(r.u16());

  const points = new Set<number>();
  for (let i = 0; i < segCount; i += 1) {
    const start = starts[i]!;
    const end = ends[i]!;
    if (start > end) throw new RangeError('bad cmap segment');
    for (let code = start; code <= end && code !== 0xffff; code += 1) {
      let glyph: number;
      if (rangeOffsets[i] === 0) glyph = (code + deltas[i]!) & 0xffff;
      else {
        const at = rangeOffsetsAt + 2 * i + rangeOffsets[i]! + 2 * (code - start);
        const raw = new Reader(cmap, at).u16();
        glyph = raw === 0 ? 0 : (raw + deltas[i]!) & 0xffff;
      }
      if (glyph !== 0) points.add(code);
    }
  }
  return points;
}

function format12(cmap: Buffer, offset: number): Set<number> {
  const r = new Reader(cmap, offset);
  r.u16(); // format
  r.u16(); // reserved
  r.u32(); // length
  r.u32(); // language
  const groups = r.u32();
  if (groups > 0x10000) throw new RangeError('too many cmap groups');
  const points = new Set<number>();
  for (let i = 0; i < groups; i += 1) {
    const start = r.u32();
    const end = r.u32();
    const glyph = r.u32();
    if (start > end || end > 0x10ffff) throw new RangeError('bad cmap group');
    for (let code = start; code <= end; code += 1) {
      if (glyph + (code - start) !== 0) points.add(code);
    }
  }
  return points;
}

/** The feature tags of a GPOS (or GSUB) table's FeatureList. */
export function layoutFeatureTags(table: Buffer): Set<string> {
  const r = new Reader(table);
  r.u16(); // major
  r.u16(); // minor
  r.u16(); // scriptList
  const featureListOffset = r.u16();
  const list = new Reader(table, featureListOffset);
  const count = list.u16();
  const tags = new Set<string>();
  for (let i = 0; i < count; i += 1) {
    tags.add(list.tag());
    list.u16();
  }
  return tags;
}
