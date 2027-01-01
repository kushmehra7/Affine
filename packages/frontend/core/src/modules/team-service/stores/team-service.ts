import { Store } from '@toeverything/infra';
import { distinctUntilChanged, EMPTY, map, of, switchMap } from 'rxjs';
import { z } from 'zod';

import type { Server, WorkspaceServerService } from '../../cloud';
import type { WorkspaceLocalState, WorkspaceService } from '../../workspace';
import { requestTeamService, type TeamRequest } from '../request';
import {
  AssigneeNameSchema,
  CardActivitySchema,
  CardCommentSchema,
  CreatedMcpTokenSchema,
  FieldRequestSchema,
  FieldRequestsSchema,
  type McpTokenInput,
  McpTokenSchema,
  ModuleAccessSchema,
  ModuleActionSchema,
  type ModulePolicy,
  PeopleSchema,
  type ProtectedFields,
  ProtectedFieldsSchema,
  RevokedMcpTokenSchema,
  ScreenListSchema,
  SlackMemberSchema,
  type SlackPreference,
  SlackPreferenceSchema,
  type SlackSettingsInput,
  SlackSettingsSchema,
  type TaskReportInput,
  TaskReportSchema,
  type TaskReportSettings,
  TaskReportSettingsSchema,
  TeamMeSchema,
  ViewOnlyPersonSchema,
  ViewOnlyResultSchema,
} from '../types';

/** Longer, because one request may change 200 docs. */
const VIEW_ONLY_TIMEOUT = 180_000;
const REMEMBERED = 'team-service:tasks-only';
/** A limit that nobody confirmed for this long is not applied any more. */
const REMEMBER_LIMIT_FOR = 7 * 24 * 60 * 60 * 1000;

const isSameOrigin = (server: Server | null): server is Server => {
  if (!server || typeof location === 'undefined') return false;
  try {
    return new URL(server.baseUrl).origin === location.origin;
  } catch {
    return false;
  }
};

/** The HTTP API of `team-service/`, see its README. */
export class TeamServiceStore extends Store {
  constructor(
    private readonly workspaceService: WorkspaceService,
    private readonly workspaceServerService: WorkspaceServerService,
    private readonly localState: WorkspaceLocalState
  ) {
    super();
  }

  private get isCloud() {
    const { flavour, openOptions } = this.workspaceService.workspace;
    return flavour !== 'local' && !openOptions.isSharedMode;
  }

  /**
   * The signed-in account, or null when the service must not be asked: local
   * and shared workspaces, and servers other than the one this page is from.
   */
  watchAccountId() {
    if (!this.isCloud) return of(null);
    return this.workspaceServerService.server$.pipe(
      switchMap(server =>
        isSameOrigin(server)
          ? server.account$.pipe(map(account => account?.id ?? null))
          : of(null)
      ),
      distinctUntilChanged()
    );
  }

  watchAccessChanged() {
    if (!this.isCloud) return EMPTY;
    return this.workspaceServerService.server$.pipe(
      switchMap(server =>
        isSameOrigin(server)
          ? server.realtime.subscribe('workspace.access.changed', {
              workspaceId: this.workspaceService.workspace.id,
            })
          : EMPTY
      )
    );
  }

  /** The last answer for this account, or null when there is none to rely on. */
  getRemembered(accountId: string): boolean | null {
    const saved = this.localState.get<{
      accountId: string;
      tasksOnly: boolean;
      at: number;
    }>(REMEMBERED);
    if (saved?.accountId !== accountId) return null;
    if (saved.tasksOnly && Date.now() - saved.at > REMEMBER_LIMIT_FOR) {
      return null;
    }
    return saved.tasksOnly;
  }

  remember(accountId: string, tasksOnly: boolean) {
    this.localState.set(REMEMBERED, { accountId, tasksOnly, at: Date.now() });
  }

  private send<T>(path: string, request: TeamRequest<T>) {
    if (!this.isCloud || !isSameOrigin(this.workspaceServerService.server)) {
      return Promise.reject(
        new Error('The team service is not used for this workspace')
      );
    }
    return requestTeamService(
      this.workspaceService.workspace.id,
      path,
      request
    );
  }

  getMe(signal?: AbortSignal) {
    return this.send('/me', { schema: TeamMeSchema, signal, timeout: 10_000 });
  }

  // Slack

  getSlackSettings(signal?: AbortSignal) {
    return this.send('/slack/settings', {
      schema: SlackSettingsSchema,
      signal,
    });
  }

  updateSlackSettings(body: SlackSettingsInput) {
    return this.send('/slack/settings', {
      method: 'PATCH',
      body,
      schema: SlackSettingsSchema,
    });
  }

  sendSlackTest() {
    return this.send('/slack/test-message', {
      method: 'POST',
      schema: z.object({ sent: z.literal(true) }),
    });
  }

  getSlackMembers(signal?: AbortSignal) {
    return this.send('/slack/members', {
      schema: z.array(SlackMemberSchema),
      signal,
    });
  }

  syncSlackMembers(channel: string | null) {
    return this.send('/slack/members/sync', {
      method: 'POST',
      body: { channel },
      schema: z.array(SlackMemberSchema),
    });
  }

  linkSlackMember(userId: string, slackUserId: string | null) {
    return this.send(`/slack/links/${encodeURIComponent(userId)}`, {
      method: 'PUT',
      body: { slackUserId },
      schema: z.object({
        userId: z.string(),
        slackUserId: z.string().nullable(),
      }),
    });
  }

  getSlackPreference(signal?: AbortSignal) {
    return this.send('/slack/preference', {
      schema: SlackPreferenceSchema,
      signal,
    });
  }

  updateSlackPreference(body: Partial<SlackPreference>) {
    return this.send('/slack/preference', {
      method: 'PATCH',
      body,
      schema: SlackPreferenceSchema,
    });
  }

  // Dashboards

  getTaskReport(input: TaskReportInput, signal?: AbortSignal) {
    return this.send('/reports/tasks', {
      query: { ...input },
      schema: TaskReportSchema,
      signal,
    });
  }

  getReportSettings(signal?: AbortSignal) {
    return this.send('/reports/settings', {
      schema: TaskReportSettingsSchema,
      signal,
    });
  }

  updateReportSettings(body: Partial<TaskReportSettings>) {
    return this.send('/reports/settings', {
      method: 'PATCH',
      body,
      schema: TaskReportSettingsSchema,
    });
  }

  // Access

  getAccess(signal?: AbortSignal) {
    return this.send('/access', {
      schema: z.array(ModuleAccessSchema),
      signal,
    });
  }

  updateAccess(key: string, body: ModulePolicy) {
    return this.send(`/access/${encodeURIComponent(key)}`, {
      method: 'PUT',
      body,
      schema: ModuleActionSchema,
    });
  }

  resetAccess(key: string) {
    return this.send(`/access/${encodeURIComponent(key)}`, {
      method: 'DELETE',
      schema: ModuleActionSchema,
    });
  }

  async getPeople(list: 'admins' | 'tasks-only', signal?: AbortSignal) {
    const answer = await this.send(`/${list}`, {
      schema: PeopleSchema,
      signal,
    });
    return answer.userIds;
  }

  async setPeople(list: 'admins' | 'tasks-only', userIds: string[]) {
    const answer = await this.send(`/${list}`, {
      method: 'PUT',
      body: { userIds },
      schema: PeopleSchema,
    });
    return answer.userIds;
  }

  // Every answer is the whole list, as it is after the change.

  getAssigneeNames(signal?: AbortSignal) {
    return this.send('/assignee-names', {
      schema: z.array(AssigneeNameSchema),
      signal,
    });
  }

  /** `null`: this name is nobody here. */
  matchAssigneeName(name: string, userId: string | null) {
    return this.send('/assignee-names', {
      method: 'PUT',
      body: { name, userId },
      schema: z.array(AssigneeNameSchema),
    });
  }

  /** Forgets the choice, so the name is matched automatically again. */
  resetAssigneeName(name: string) {
    return this.send('/assignee-names', {
      method: 'DELETE',
      query: { name },
      schema: z.array(AssigneeNameSchema),
    });
  }

  getViewOnlyPeople(signal?: AbortSignal) {
    return this.send('/view-only', {
      schema: z.array(ViewOnlyPersonSchema),
      signal,
    });
  }

  /** One step of at most 200 docs. `after` is the `next` of the step before. */
  applyViewOnly(userId: string, after: string | null, signal?: AbortSignal) {
    return this.send(`/view-only/${encodeURIComponent(userId)}`, {
      method: 'POST',
      body: { after },
      schema: ViewOnlyResultSchema,
      signal,
      timeout: VIEW_ONLY_TIMEOUT,
    });
  }

  /** One step of at most 200 docs. `after` is the `next` of the step before. */
  undoViewOnly(userId: string, after: string | null, signal?: AbortSignal) {
    return this.send(`/view-only/${encodeURIComponent(userId)}`, {
      method: 'DELETE',
      query: { after },
      schema: ViewOnlyResultSchema,
      signal,
      timeout: VIEW_ONLY_TIMEOUT,
    });
  }

  // Comments, history and approvals of cards

  private card({ docId, cardId }: { docId: string; cardId: string }) {
    return `/cards/${encodeURIComponent(docId)}/${encodeURIComponent(cardId)}`;
  }

  getCardActivity(
    card: { docId: string; cardId: string },
    before?: string | null,
    signal?: AbortSignal
  ) {
    return this.send(`${this.card(card)}/activity`, {
      query: { before },
      schema: CardActivitySchema,
      signal,
    });
  }

  addCardComment(
    card: { docId: string; cardId: string },
    body: { body: string; mentions: string[] }
  ) {
    return this.send(`${this.card(card)}/comments`, {
      method: 'POST',
      body,
      schema: CardCommentSchema,
    });
  }

  editCardComment(id: string, body: { body: string; mentions: string[] }) {
    return this.send(`/comments/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      body,
      schema: CardCommentSchema,
    });
  }

  deleteCardComment(id: string) {
    return this.send(`/comments/${encodeURIComponent(id)}`, {
      method: 'DELETE',
      schema: CardCommentSchema,
    });
  }

  /** `value` is the raw cell value, null clears the field. */
  requestFieldChange(
    card: { docId: string; cardId: string },
    body: { columnId: string; value: unknown; reason?: string }
  ) {
    return this.send(`${this.card(card)}/requests`, {
      method: 'POST',
      body,
      schema: FieldRequestSchema,
    });
  }

  getFieldRequests(signal?: AbortSignal) {
    return this.send('/requests', { schema: FieldRequestsSchema, signal });
  }

  decideFieldRequest(id: string, body: { approve: boolean; reason?: string }) {
    return this.send(`/requests/${encodeURIComponent(id)}/decision`, {
      method: 'POST',
      body,
      schema: FieldRequestSchema,
    });
  }

  cancelFieldRequest(id: string) {
    return this.send(`/requests/${encodeURIComponent(id)}`, {
      method: 'DELETE',
      schema: FieldRequestSchema,
    });
  }

  getProtectedFields(signal?: AbortSignal) {
    return this.send('/protected-fields', {
      schema: ProtectedFieldsSchema,
      signal,
    });
  }

  setProtectedFields(body: Omit<ProtectedFields, 'available'>) {
    return this.send('/protected-fields', {
      method: 'PUT',
      body,
      schema: ProtectedFieldsSchema,
    });
  }

  // Pictures of screens

  getScreens(signal?: AbortSignal) {
    return this.send('/screens', { schema: ScreenListSchema, signal });
  }

  keepScreens(images: string[]) {
    return this.send('/screens/keep', {
      method: 'POST',
      body: { images },
      schema: z.object({ kept: z.literal(true) }),
    });
  }

  renameScreen(body: { product: string; key: string; title: string | null }) {
    return this.send('/screens', {
      method: 'PATCH',
      body,
      schema: z.object({ renamed: z.literal(true) }),
    });
  }

  // Tokens for AI assistants

  getMcpTokens(signal?: AbortSignal) {
    return this.send('/mcp/tokens', {
      schema: z.array(McpTokenSchema),
      signal,
    });
  }

  createMcpToken(body: McpTokenInput) {
    return this.send('/mcp/tokens', {
      method: 'POST',
      body,
      schema: CreatedMcpTokenSchema,
    });
  }

  revokeMcpToken(id: string) {
    return this.send(`/mcp/tokens/${encodeURIComponent(id)}`, {
      method: 'DELETE',
      schema: RevokedMcpTokenSchema,
    });
  }
}
