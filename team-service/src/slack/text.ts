import { DateTime } from 'luxon';

/** One line without control characters. For places that read no markup. */
export function plainText(value: string, max = 150) {
  const line = value.replace(/[\s\p{Cc}\p{Cf}]+/gu, ' ').trim();
  const characters = [...line];
  return characters.length > max
    ? `${characters.slice(0, max).join('')}…`
    : line;
}

/**
 * Text from boards goes through here before it reaches Slack. Without `<` and
 * `>` nobody can write a mention (`<!channel>`), a hidden link or a user tag.
 */
export function escapeSlack(value: string, max = 150) {
  return plainText(value, max)
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;');
}

export interface CardRef {
  workspaceId: string;
  docId: string;
  cardId: string;
  title: string;
}

export function cardUrl(publicUrl: string, card: Omit<CardRef, 'title'>) {
  const path = [card.workspaceId, card.docId].map(encodeURIComponent).join('/');
  return `${publicUrl}/workspace/${path}?blockIds=${encodeURIComponent(card.cardId)}`;
}

export function cardLink(publicUrl: string, card: CardRef) {
  // `|` would end the address early, but encodeURIComponent has escaped it.
  return `<${cardUrl(publicUrl, card)}|${escapeSlack(card.title) || 'Untitled task'}>`;
}

export const dayOf = (at: number, zone: string) =>
  DateTime.fromMillis(at, { zone }).toISODate()!;

export const formatDay = (at: number, zone: string) =>
  DateTime.fromMillis(at, { zone, locale: 'en-GB' }).toFormat('ccc d LLL');

export const formatMoment = (at: number, zone: string) =>
  DateTime.fromMillis(at, { zone, locale: 'en-GB' }).toFormat(
    'ccc d LLL, HH:mm'
  );

/** Slack cuts long messages. Whole lines are left out and counted instead. */
export function joinLines(lines: string[], max = 3500) {
  let size = 0;
  for (const [index, line] of lines.entries()) {
    size += line.length + 1;
    if (size > max) {
      return [
        ...lines.slice(0, index),
        `…and ${lines.length - index} more lines`,
      ].join('\n');
    }
  }
  return lines.join('\n');
}
