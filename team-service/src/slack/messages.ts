import type { ScreenNames } from '../board/read.js';
import type { NoteKind, OutboxNote } from '../cards/store.js';
import type { ChangeKind, OutboxCard } from '../tracker/store.js';
import type { SummaryKind } from './schedule.js';
import {
  type ChannelShows,
  perPerson,
  selectSummary,
  type Summary,
  type SummaryCard,
} from './summary.js';
import {
  cardLink,
  type CardRef,
  escapeSlack,
  formatDay,
  formatMoment,
  joinLines,
} from './text.js';

export interface QueuedChange {
  docId: string;
  cardId: string;
  kind: ChangeKind;
  before: OutboxCard | null;
  after: OutboxCard | null;
}

/** A comment, or a step of a change request. */
export interface QueuedNote {
  docId: string;
  cardId: string;
  kind: NoteKind;
  note: OutboxNote;
}

export interface MessageContext {
  workspaceId: string;
  publicUrl: string;
  zone: string;
  nameOf: (userId: string) => string;
}

/** What happened to one card over the whole group of edits. */
export interface NetChange {
  docId: string;
  cardId: string;
  before: OutboxCard | null;
  after: OutboxCard | null;
  restored: boolean;
}

/** Edits that were undone within the group disappear. */
export function netChanges(changes: QueuedChange[]): NetChange[] {
  const byCard = new Map<string, NetChange>();
  for (const change of changes) {
    const key = JSON.stringify([change.docId, change.cardId]);
    const known = byCard.get(key);
    if (!known) {
      byCard.set(key, { ...change, restored: change.kind === 'restored' });
    } else {
      known.after = change.after;
      // Deleted and brought back within the group: compare with the start.
      if (known.before) known.restored = false;
    }
  }
  return [...byCard.values()].filter(({ before, after }) => before || after);
}

const names = (ids: string[], context: MessageContext) =>
  ids.map(id => escapeSlack(context.nameOf(id), 60)).join(', ') || 'nobody';

const MAX_SCREENS = 3;

/** Names only: the pictures need an AFFiNE account. */
function screensPart({ field, names }: ScreenNames) {
  const more = names.length - MAX_SCREENS;
  const shown = names.slice(0, MAX_SCREENS).map(name => escapeSlack(name, 60));
  return `${escapeSlack(field, 40)}: ${shown.join(', ')}${more > 0 ? ` and ${more} more` : ''}`;
}

function differences(
  before: OutboxCard,
  after: OutboxCard,
  context: MessageContext,
  reader?: string
): string[] {
  const parts: string[] = [];
  const was = new Set(before.assigneeIds);
  const is = new Set(after.assigneeIds);
  if (reader && !was.has(reader) && is.has(reader))
    parts.push('assigned to you');
  if (reader && was.has(reader) && !is.has(reader))
    parts.push('no longer assigned to you');
  const others = (ids: Set<string>) => [...ids].filter(id => id !== reader);
  const added = others(is).filter(id => !was.has(id));
  const removed = others(was).filter(id => !is.has(id));
  if (added.length) parts.push(`added ${names(added, context)}`);
  if (removed.length) parts.push(`removed ${names(removed, context)}`);
  if (before.status !== after.status) {
    const [from, to] = [before.status, after.status].map(status =>
      escapeSlack(status ?? 'No status', 60)
    );
    parts.push(`${from} → ${to}`);
  }
  if (before.due !== after.due) {
    const [from, to] = [before.due, after.due].map(due =>
      due === null ? 'none' : formatDay(due, context.zone)
    );
    parts.push(`due ${from} → ${to}`);
  }
  if (before.title !== after.title) {
    parts.push(`renamed from “${escapeSlack(before.title, 80)}”`);
  }
  for (const name of new Set([
    ...Object.keys(before.fields),
    ...Object.keys(after.fields),
  ])) {
    const [from, to] = [before.fields[name], after.fields[name]];
    if (from === to) continue;
    const label = escapeSlack(name, 40);
    if (to && name === after.screens?.field) {
      parts.push(screensPart(after.screens));
      continue;
    }
    const short = (from ?? '').length <= 40 && (to ?? '').length <= 40;
    parts.push(
      short
        ? `${label}: ${escapeSlack(from ?? 'none')} → ${escapeSlack(to ?? 'none')}`
        : `${label} updated`
    );
  }
  return parts;
}

function changeLine(
  change: NetChange,
  context: MessageContext,
  reader?: string
) {
  const { before, after, docId, cardId } = change;
  const card = (after ?? before)!;
  const ref: CardRef = {
    workspaceId: context.workspaceId,
    docId,
    cardId,
    title: card.title,
  };
  if (!after) return `• ${escapeSlack(card.title) || 'Untitled task'}: deleted`;
  const link = cardLink(context.publicUrl, ref);
  if (before) {
    const parts = differences(before, after, context, reader);
    return parts.length ? `• ${link}: ${parts.join(', ')}` : undefined;
  }
  const facts = [
    change.restored ? 'back on the board' : 'new task',
    escapeSlack(after.status ?? 'No status', 60),
    reader ? 'assigned to you' : `for ${names(after.assigneeIds, context)}`,
    after.due !== null && `due ${formatDay(after.due, context.zone)}`,
    after.screens && screensPart(after.screens),
  ];
  return `• ${link}: ${facts.filter(Boolean).join(', ')}`;
}

function noteLine(
  { docId, cardId, kind, note }: QueuedNote,
  context: MessageContext
) {
  const link = cardLink(context.publicUrl, {
    workspaceId: context.workspaceId,
    docId,
    cardId,
    title: note.title,
  });
  const who = escapeSlack(context.nameOf(note.actorId), 60);
  const said = note.text ? `“${escapeSlack(note.text, 300)}”` : '';
  if (kind === 'comment') return `• ${link}: ${who} commented: ${said}`;
  const field = escapeSlack(note.field ?? '', 40);
  const [from, to] = [note.from, note.to].map(value =>
    escapeSlack(value ?? 'none', 60)
  );
  const reason = said && `. Reason: ${said}`;
  return kind === 'request'
    ? `• ${link}: ${who} asks to change ${field}: ${from} → ${to}${reason}`
    : `• ${link}: ${who} ${note.approved ? 'approved' : 'rejected'} your change of ${field}: ${from} → ${to}${reason}`;
}

/** One line of a message, and what its reader can do about it in Slack. */
export interface ActionLine {
  text: string;
  /** A card the change left open, or a request to decide. */
  card?: { docId: string; cardId: string; status: string | null };
  requestId?: string;
  /** What to do when there are no buttons. */
  hint?: string;
}

/** `reader` is set for a direct message. Nothing to say gives `null`. */
export const changesMessage = (
  changes: NetChange[],
  context: MessageContext,
  reader?: string,
  notes: QueuedNote[] = []
): string | null =>
  asText(changeLines(changes, context, reader, notes), reader);

export const changesTitle = (reader?: string) =>
  reader ? '*Updates on your tasks*' : '*Task updates*';

export const asText = (lines: ActionLine[], reader?: string) =>
  lines.length
    ? joinLines([
        changesTitle(reader),
        ...lines.map(({ text, hint = '' }) => text + hint),
      ])
    : null;

export function changeLines(
  changes: NetChange[],
  context: MessageContext,
  reader?: string,
  notes: QueuedNote[] = []
): ActionLine[] {
  const lines = changes
    .filter(
      ({ before, after }) =>
        !reader ||
        before?.assigneeIds.includes(reader) ||
        after?.assigneeIds.includes(reader)
    )
    .flatMap((change): ActionLine[] => {
      const text = changeLine(change, context, reader);
      if (text === undefined) return [];
      const { after, docId, cardId } = change;
      const isMine = !!reader && !!after?.assigneeIds.includes(reader);
      return [
        {
          text,
          ...(after &&
            isMine && { card: { docId, cardId, status: after.status } }),
        },
      ];
    });
  for (const note of notes) {
    lines.push({
      text: noteLine(note, context),
      ...(note.kind === 'request' && {
        requestId: note.note.id,
        hint: '. Open the card to approve or reject',
      }),
    });
  }
  return lines;
}

export type { SummaryCard };

export interface SummaryContext extends MessageContext {
  kind: SummaryKind;
  now: number;
  /** When the boards were last read. */
  dataAt: number;
  channelShows: ChannelShows;
}

const STALE_MS = 15 * 60_000;
const MAX_LISTED = 10;

export const heading = ({ kind, now, zone }: SummaryContext, reader?: string) =>
  `${reader ? 'Your' : 'Team'} ${kind} summary, ${formatDay(now, zone)}`;

export const staleNote = ({ now, dataAt, zone }: SummaryContext) =>
  now - dataAt > STALE_MS
    ? `_Boards were last read ${formatMoment(dataAt, zone)}. Newer changes are missing._`
    : undefined;

export const summaryCounts = (
  summary: Summary,
  { kind }: SummaryContext,
  reader?: string
) =>
  [
    `${summary.open.length} open`,
    `${summary.overdue.length} overdue`,
    `${summary.dueToday.length} due today`,
    ...(reader ? [] : [`${summary.unassigned} unassigned`]),
    ...(kind === 'evening'
      ? [
          `${summary.closed.length} closed today`,
          `${summary.created} created today`,
        ]
      : []),
  ].join(' · ');

/**
 * The summary as text: for notifications, screen readers and Slack workspaces
 * that do not take tables. `reader` is set for a personal one, and no tasks at
 * all give `null`.
 */
export function summaryMessage(
  cards: SummaryCard[],
  context: SummaryContext,
  reader?: string
): string | null {
  const summary = selectSummary(cards, context, reader);
  if (!summary) return null;
  const { zone, kind, workspaceId, publicUrl } = context;
  const { open, shown, highOnly, closed } = summary;

  const link = (card: SummaryCard) =>
    card.deleted
      ? `${escapeSlack(card.title)} (deleted)`
      : cardLink(publicUrl, { workspaceId, ...card });
  const line = (card: SummaryCard, facts: (string | false | null)[]) =>
    `• ${link(card)}: ${facts.filter(Boolean).join(', ')}`;
  const priority = (card: SummaryCard) =>
    card.priority !== null && escapeSlack(card.priority, 40);
  const openLine = (card: SummaryCard) =>
    line(card, [
      priority(card),
      escapeSlack(card.status ?? 'No status', 60),
      card.progress !== null && `${card.progress}%`,
      !reader &&
        (card.assigneeIds.length
          ? names(card.assigneeIds, context)
          : 'unassigned'),
      card.due !== null && `due ${formatDay(card.due, zone)}`,
    ]);
  const closedLine = (card: SummaryCard) =>
    line(card, [
      `by ${names(card.closedAssigneeIds, context)}`,
      priority(card),
      card.closedFrom !== null && `before: ${escapeSlack(card.closedFrom, 60)}`,
    ]);
  const section = (
    title: string,
    list: SummaryCard[],
    format: (card: SummaryCard) => string = openLine
  ) =>
    list.length
      ? [
          '',
          `*${title} (${list.length})*`,
          ...list.slice(0, MAX_LISTED).map(format),
          ...(list.length > MAX_LISTED
            ? [`…and ${list.length - MAX_LISTED} more`]
            : []),
        ]
      : [];

  const lines = [
    `*${heading(context, reader)}*`,
    summaryCounts(summary, context, reader),
  ];
  const stale = staleNote(context);
  if (stale) lines.push(stale);
  if (kind === 'evening') {
    lines.push(...section('Closed today', closed, closedLine));
  }
  if (highOnly) lines.push(...section('High priority', shown));
  // With "High only" the others are counted above and not named.
  const named = (list: SummaryCard[]) => (highOnly ? [] : list);
  const overdue = named(summary.overdue);
  const dueToday = named(summary.dueToday);
  lines.push(...section('Overdue', overdue), ...section('Due today', dueToday));
  if (kind === 'morning' && !highOnly) {
    const rest = open.filter(
      card => !overdue.includes(card) && !dueToday.includes(card)
    );
    lines.push(...section('Also open', rest));
  }
  if (!reader) {
    const people = perPerson(open)
      .filter(([id]) => id !== null)
      .map(
        ([id, list]) => `${escapeSlack(context.nameOf(id!), 60)} ${list.length}`
      );
    if (people.length) {
      lines.push('', `*Open per person*`, people.join(' · '));
    }
  }
  return joinLines(lines);
}
