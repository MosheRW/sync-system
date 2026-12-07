import { type PublicConfig, publicConfig } from '../src/config/schema.js';
import {
  LIBRARY_ELEMENT_ID,
  type RuntimeIndex,
  runtimeIndex,
} from '../src/library/runtime-index.js';

/** Placeholder in `index.html` replaced by the config block (ADR 0005 E1). */
export const CONFIG_PLACEHOLDER = '<!--reader-config-->';
/** Placeholder in `index.html` replaced by the font `<link>` tags (ADR 0034). */
export const FONTS_PLACEHOLDER = '<!--reader-fonts-->';
/** Placeholder in `index.html` replaced by the runtime library block (ADR 0035 A1). */
export const LIBRARY_PLACEHOLDER = '<!--reader-library-->';

/** Characters that could end the `<script>` block or break JS parsers (security C5). */
const UNSAFE_IN_SCRIPT = /[<>&\u{2028}\u{2029}]/gu;

function jsonEscape(char: string): string {
  return `\\u${char.charCodeAt(0).toString(16).padStart(4, '0')}`;
}

/**
 * A value as JSON that is safe inside `<script>`: after `JSON.stringify`,
 * `<`, `>`, `&`, U+2028 and U+2029 become JSON `\u` escapes (never HTML
 * entities, which are not decoded inside `<script>`). The one escape for
 * every server-filled JSON block (security C5, #177 S8).
 */
export function scriptSafeJson(value: unknown): string {
  return JSON.stringify(value).replace(UNSAFE_IN_SCRIPT, jsonEscape);
}

/**
 * The public config as JSON that is safe inside `<script>`: after
 * `JSON.stringify`, `<`, `>`, `&`, U+2028 and U+2029 become JSON `\u` escapes
 * (never HTML entities, which are not decoded inside `<script>`). Built from
 * an explicit field list (`publicConfig`), never from the env.
 */
export function serialiseConfig(config: PublicConfig): string {
  return scriptSafeJson(publicConfig(config));
}

function placeholderAt(template: string, placeholder: string): number {
  const at = template.indexOf(placeholder);
  if (at === -1 || template.indexOf(placeholder, at + 1) !== -1) {
    throw new Error(`index.html must contain ${placeholder} exactly once`);
  }
  return at;
}

/**
 * The runtime library block (ADR 0035 A1, S8): the index rebuilt from its
 * explicit fields and checked against the browser's schema, then escaped
 * like the config block.
 */
export function libraryBlock(index: RuntimeIndex): string {
  const value = runtimeIndex(index.mode, index.entries);
  return `<script type="application/json" id="${LIBRARY_ELEMENT_ID}">${scriptSafeJson(value)}</script>`;
}

/**
 * `index.html` with the font `<link>` tags, the config block and (with a
 * mounted folder) the library block in place of their placeholders (#176
 * security C6, #177 S8): each is located in the original template, exactly
 * once, and spliced with `slice`, so inserted text is never searched again
 * and never goes through `String.replace` patterns. Without a library the
 * library placeholder is removed, so the page is what it was before #177.
 */
export function renderIndexHtml(
  template: string,
  config: PublicConfig,
  fontLinks: string,
  library: RuntimeIndex | null = null,
): string {
  const block = `<script type="application/json" id="reader-config">${serialiseConfig(config)}</script>`;
  const parts = [
    { placeholder: FONTS_PLACEHOLDER, text: fontLinks },
    { placeholder: CONFIG_PLACEHOLDER, text: block },
    { placeholder: LIBRARY_PLACEHOLDER, text: library === null ? '' : libraryBlock(library) },
  ]
    .map((part) => ({
      at: placeholderAt(template, part.placeholder),
      length: part.placeholder.length,
      text: part.text,
    }))
    .sort((a, b) => a.at - b.at);
  for (let i = 1; i < parts.length; i += 1) {
    if (parts[i - 1]!.at + parts[i - 1]!.length > parts[i]!.at) {
      throw new Error('index.html placeholders overlap');
    }
  }
  let html = '';
  let from = 0;
  for (const part of parts) {
    html += template.slice(from, part.at) + part.text;
    from = part.at + part.length;
  }
  return html + template.slice(from);
}
