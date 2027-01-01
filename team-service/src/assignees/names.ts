import type { Member } from '../affine/api.js';

/**
 * Boards may hold assignees as names in a list of options instead of members.
 * Such a name is stored as `name:<text>` where a member id would be. Who it
 * means is worked out when the card is used, never when it is stored: a
 * corrected match then also counts for the past.
 */
const PREFIX = 'name:';

export const nameId = (name: string) => PREFIX + name;
export const isNameId = (id: string) => id.startsWith(PREFIX);
export const textOfNameId = (id: string) => id.slice(PREFIX.length);

/** Forms of address. They are left out, unless nothing else is there. */
const HONORIFICS = new Set([
  'sir',
  'maam',
  'mam',
  'madam',
  'ji',
  'jee',
  'mr',
  'mrs',
  'ms',
  'miss',
  'dr',
  'shri',
  'smt',
]);

const words = (name: string) =>
  name
    .normalize('NFKC')
    .toLowerCase()
    .replace(/['’`]/g, '')
    .split(/[^\p{L}\p{M}\p{N}]+/u)
    .filter(Boolean);

/** The same text apart from case, spacing and punctuation. */
export const nameKey = (name: string) => words(name).join(' ');

function withoutHonorifics(name: string) {
  const rest = words(name);
  while (rest.length && HONORIFICS.has(rest[0]!)) rest.shift();
  while (rest.length && HONORIFICS.has(rest.at(-1)!)) rest.pop();
  return rest;
}

export interface NameMatch {
  userId: string | null;
  source: 'auto' | 'manual' | 'none';
  /** Members the name could mean. More than one: nobody is chosen. */
  candidates: string[];
}

/** Finds the members behind the names on boards, for one workspace. */
export class NameResolver {
  private readonly manual: Map<string, string | null>;
  private readonly known: Map<string, Member>;
  private readonly people_: { id: string; words: string[] }[];
  /** One spelling for names that differ only in case or spacing. */
  private readonly spelling = new Map<string, string>();

  /** `manual`: name on the board and the member an admin chose, or nobody. */
  constructor(members: Member[], manual: Iterable<[string, string | null]>) {
    this.manual = new Map(
      [...manual].map(([name, userId]) => [nameKey(name), userId])
    );
    this.known = new Map(members.map(member => [member.id, member]));
    this.people_ = members
      .filter(({ role }) => role !== 'External')
      .map(({ id, name }) => ({ id, words: withoutHonorifics(name) }));
  }

  /**
   * An admin's choice, else the only member with this full name or, for a
   * single word, this first name. As soon as two members fit, nobody does.
   */
  match(name: string): NameMatch {
    const chosen = this.manual.get(nameKey(name));
    if (chosen !== undefined) {
      return { userId: chosen, source: 'manual', candidates: [] };
    }
    const wanted = withoutHonorifics(name);
    if (!wanted.length) return { userId: null, source: 'none', candidates: [] };
    const candidates = this.people_
      .filter(
        person =>
          person.words.join('') === wanted.join('') ||
          (wanted.length === 1 && person.words[0] === wanted[0])
      )
      .map(({ id }) => id);
    return candidates.length === 1
      ? { userId: candidates[0]!, source: 'auto', candidates }
      : { userId: null, source: 'none', candidates };
  }

  /** Member ids stay, names become members, unknown names stay names. */
  person(id: string): string {
    if (!isNameId(id)) return id;
    const name = textOfNameId(id);
    const { userId } = this.match(name);
    if (userId !== null) return userId;
    const key = nameKey(name);
    if (!this.spelling.has(key)) this.spelling.set(key, name);
    return nameId(this.spelling.get(key)!);
  }

  people(ids: string[]): string[] {
    return [...new Set(ids.map(id => this.person(id)))];
  }

  /** `undefined` for somebody who is not a member any more. */
  label(id: string): string | undefined {
    return isNameId(id) ? textOfNameId(id) : this.known.get(id)?.name;
  }

  /** Puts people into cards loaded from the database. */
  cards<T extends { assigneeIds: string[]; closedAssigneeIds: string[] }>(
    cards: T[]
  ): T[] {
    return cards.map(card => ({
      ...card,
      assigneeIds: this.people(card.assigneeIds),
      closedAssigneeIds: this.people(card.closedAssigneeIds),
    }));
  }
}
