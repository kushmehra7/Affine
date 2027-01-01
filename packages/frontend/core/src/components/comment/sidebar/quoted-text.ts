const MAX_LENGTH = 200;

/** The text selected inside `host`, short enough to quote in a comment. */
export function getQuotedText(host: HTMLElement): string | undefined {
  const selection = host.ownerDocument.getSelection();
  if (
    !selection ||
    !host.contains(selection.anchorNode) ||
    !host.contains(selection.focusNode)
  ) {
    return undefined;
  }
  // editors put zero-width characters around inline text
  const text = selection
    .toString()
    .replace(/[\u200B\u200C\uFEFF]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  if (!text) return undefined;
  return text.length > MAX_LENGTH ? `${text.slice(0, MAX_LENGTH)}...` : text;
}
