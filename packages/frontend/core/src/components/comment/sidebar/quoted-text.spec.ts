/**
 * @vitest-environment happy-dom
 */
import { afterEach, describe, expect, test, vi } from 'vitest';

import { getQuotedText } from './quoted-text';

function setup(text: string, inHost = true) {
  const host = document.createElement('div');
  const inside = document.createTextNode('a');
  host.append(inside);
  const outside = document.createTextNode('b');
  const node = inHost ? inside : outside;
  vi.spyOn(document, 'getSelection').mockReturnValue({
    anchorNode: node,
    focusNode: node,
    toString: () => text,
  } as unknown as Selection);
  return host;
}

afterEach(() => vi.restoreAllMocks());

describe('getQuotedText', () => {
  test('cleans the selected text', () => {
    expect(getQuotedText(setup('\u200B one\n two \uFEFF'))).toBe('one two');
  });

  test('is empty without a selection in the doc', () => {
    expect(getQuotedText(setup(' \u200B'))).toBeUndefined();
    expect(getQuotedText(setup('text', false))).toBeUndefined();
  });

  test('shortens long text', () => {
    expect(getQuotedText(setup('x'.repeat(300)))).toBe(`${'x'.repeat(200)}...`);
  });
});
