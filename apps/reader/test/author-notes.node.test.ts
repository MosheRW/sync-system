// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { parseNoteLine } from '../tools/author/notes.js';

describe('parseNoteLine (#194 Q1, AC5)', () => {
  it('splits id, title and text, without the caret or the separator', () => {
    expect(parseNoteLine('^w1 The wind | It blows from the west.')).toEqual({
      id: 'w1',
      title: 'The wind',
      text: 'It blows from the west.',
      textStart: 15,
    });
  });

  it('splits at the first " | " only: a later one belongs to the text', () => {
    expect(parseNoteLine('^n Title | a | b')).toMatchObject({ title: 'Title', text: 'a | b' });
  });

  it('trims spaces and tabs around title and text and points at the text', () => {
    const note = parseNoteLine('^n   Title \t |  \tText');
    expect(note).toMatchObject({ id: 'n', title: 'Title', text: 'Text' });
    expect(note!.textStart).toBe('^n   Title \t |  \t'.length);
  });

  it('keeps asterisks, backslashes and markers as written', () => {
    expect(parseNoteLine('^n *T* \\x | **a** \\* [^m]')).toMatchObject({
      title: '*T* \\x',
      text: '**a** \\* [^m]',
    });
  });

  it('does not check the id shape (the reader does)', () => {
    expect(parseNoteLine('^__proto__ t | x')).toMatchObject({ id: '__proto__' });
    expect(parseNoteLine('^-bad! t | x')).toMatchObject({ id: '-bad!' });
  });

  it.each([
    '^',
    '^ x | y',
    '^w1',
    '^w1 title',
    '^w1 title |',
    '^w1 | text',
    '^w1  | text',
    '^w1 title|text',
    'w1 title | text',
  ])('refuses %j', (line) => {
    expect(parseNoteLine(line)).toBeNull();
  });
});
