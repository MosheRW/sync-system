import { type PublicConfig, publicConfig } from '../src/config/schema.js';

/** Placeholder in `index.html` replaced by the config block (ADR 0005 E1). */
export const CONFIG_PLACEHOLDER = '<!--reader-config-->';
/** Placeholder in `index.html` replaced by the font `<link>` tags (ADR 0034). */
export const FONTS_PLACEHOLDER = '<!--reader-fonts-->';

/** Characters that could end the `<script>` block or break JS parsers (security C5). */
const UNSAFE_IN_SCRIPT = /[<>&\u{2028}\u{2029}]/gu;

function jsonEscape(char: string): string {
  return `\\u${char.charCodeAt(0).toString(16).padStart(4, '0')}`;
}

/**
 * The public config as JSON that is safe inside `<script>`: after
 * `JSON.stringify`, `<`, `>`, `&`, U+2028 and U+2029 become JSON `\u` escapes
 * (never HTML entities, which are not decoded inside `<script>`). Built from
 * an explicit field list (`publicConfig`), never from the env.
 */
export function serialiseConfig(config: PublicConfig): string {
  return JSON.stringify(publicConfig(config)).replace(UNSAFE_IN_SCRIPT, jsonEscape);
}

function placeholderAt(template: string, placeholder: string): number {
  const at = template.indexOf(placeholder);
  if (at === -1 || template.indexOf(placeholder, at + 1) !== -1) {
    throw new Error(`index.html must contain ${placeholder} exactly once`);
  }
  return at;
}

/**
 * `index.html` with the font `<link>` tags and the config block in place of
 * their placeholders (#176 security C6): both are located in the original
 * template, each exactly once, and spliced with `slice`, so inserted text is
 * never searched again and never goes through `String.replace` patterns.
 */
export function renderIndexHtml(template: string, config: PublicConfig, fontLinks: string): string {
  const configAt = placeholderAt(template, CONFIG_PLACEHOLDER);
  const fontsAt = placeholderAt(template, FONTS_PLACEHOLDER);
  const block = `<script type="application/json" id="reader-config">${serialiseConfig(config)}</script>`;
  const parts = [
    { at: fontsAt, length: FONTS_PLACEHOLDER.length, text: fontLinks },
    { at: configAt, length: CONFIG_PLACEHOLDER.length, text: block },
  ].sort((a, b) => a.at - b.at);
  if (parts[0]!.at + parts[0]!.length > parts[1]!.at) {
    throw new Error('index.html placeholders overlap');
  }
  let html = '';
  let from = 0;
  for (const part of parts) {
    html += template.slice(from, part.at) + part.text;
    from = part.at + part.length;
  }
  return html + template.slice(from);
}
