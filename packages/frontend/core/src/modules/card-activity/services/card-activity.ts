import { LiveData, Service } from '@toeverything/infra';

import type { FieldRequest, TeamService } from '../../team-service';
import { type BoardColumn, isProtected, mayChange } from '../rules';

export interface Card {
  docId: string;
  cardId: string;
}

export interface CardField extends Card {
  creatorId: string | undefined;
  column: BoardColumn;
  columns: BoardColumn[];
}

/** The service looks at a board some seconds after it was changed. */
const SEEN_AFTER = 8_000;

/** Comments, history and approvals of cards, kept by `team-service/`. */
export class CardActivityService extends Service {
  readonly available$: LiveData<boolean>;
  /** Goes up when lists of comments, history or requests are out of date. */
  readonly revision$ = new LiveData(0);
  /** Unsent comments by card, so that closing a card does not lose them. */
  readonly drafts = new Map<string, string>();

  /** Creators the service said have left: admins decide for them. */
  private readonly left = new Set<string>();
  private readonly timers = new Set<ReturnType<typeof setTimeout>>();

  constructor(readonly team: TeamService) {
    super();
    this.available$ = team.status$.map(status => status === 'ready');
  }

  changed() {
    this.revision$.setValue(this.revision$.value + 1);
  }

  /** A card was edited here. The history knows about it a little later. */
  edited() {
    const timer = setTimeout(() => {
      this.timers.delete(timer);
      this.changed();
    }, SEEN_AFTER);
    this.timers.add(timer);
  }

  isLocked({ column, columns, creatorId }: CardField) {
    const me = this.team.me$.value;
    if (!me || !isProtected(me.protectedFields, column, columns)) return false;
    if (mayChange(me, creatorId)) return false;
    return !(
      creatorId !== undefined &&
      this.left.has(creatorId) &&
      mayChange(me, undefined)
    );
  }

  /**
   * Asks for a change of a protected field. Whoever turns out to be allowed to
   * decide on it needs no second step.
   */
  async request(
    { docId, cardId, column, creatorId }: CardField,
    value: unknown
  ): Promise<FieldRequest> {
    const { api } = this.team;
    try {
      const request = await api.requestFieldChange(
        { docId, cardId },
        { columnId: column.id, value: value ?? null }
      );
      if (request.state !== 'pending' || !request.canDecide) return request;
      if (creatorId !== undefined && creatorId !== this.team.me$.value?.userId)
        this.left.add(creatorId);
      return await api.decideFieldRequest(request.id, { approve: true });
    } finally {
      this.decided();
    }
  }

  async decide(id: string, approve: boolean, reason: string) {
    try {
      await this.team.api.decideFieldRequest(id, {
        approve,
        ...(reason.trim() ? { reason: reason.trim() } : {}),
      });
    } finally {
      this.decided();
    }
  }

  async cancel(id: string) {
    try {
      await this.team.api.cancelFieldRequest(id);
    } finally {
      this.decided();
    }
  }

  /** Also after an error: somebody else may have decided first. */
  private decided() {
    this.changed();
    this.team.refresh();
    this.edited();
  }

  /** Names to show, or an empty list when they cannot be loaded. */
  async namesOf(card: Card, userIds: string[]) {
    try {
      const { people } = await this.team.api.getCardActivity(card);
      return userIds.flatMap(
        id => people.find(person => person.id === id)?.name || []
      );
    } catch {
      return [];
    }
  }

  override dispose() {
    this.timers.forEach(clearTimeout);
    super.dispose();
  }
}
