import { z } from 'zod';

/** AFFiNE's own workspace roles, the only ones the service accepts. */
export const TEAM_ROLES = [
  'Owner',
  'Admin',
  'Collaborator',
  'External',
] as const;

const nullableNumber = z.number().nullable();
const nullableString = z.string().nullable();

export const TeamMeSchema = z.object({
  userId: z.string(),
  name: z.string(),
  isOwner: z.boolean(),
  isServiceAdmin: z.boolean(),
  tasksOnly: z.boolean(),
  access: z.array(z.string()),
  /** Missing while the service is older than this app. */
  protectedFields: z
    .object({ dueDate: z.boolean(), names: z.array(z.string()) })
    .optional(),
  requestsToDecide: z.number().optional(),
});
export type TeamMe = z.infer<typeof TeamMeSchema>;

export const SlackSettingsSchema = z.object({
  enabled: z.boolean(),
  hasBotToken: z.boolean(),
  summaryChannelId: nullableString,
  updatesChannelId: nullableString,
  timezone: z.string(),
  morningTime: z.string(),
  eveningTime: z.string(),
  morningEnabled: z.boolean(),
  eveningEnabled: z.boolean(),
  dmSummaryEnabled: z.boolean(),
  dmTaskUpdatesEnabled: z.boolean(),
  /** Which open tasks the channel names. */
  channelShows: z.enum(['high', 'all']),
  /** No summaries on these days, 1 = Monday to 7 = Sunday. */
  daysOff: z.array(z.number()),
});
export type SlackSettings = z.infer<typeof SlackSettingsSchema>;
export type SlackSettingsInput = Partial<Omit<SlackSettings, 'hasBotToken'>> & {
  /** `null` removes the stored token. */
  botToken?: string | null;
};

export const SlackPreferenceSchema = z.object({
  slackUserId: nullableString,
  taskUpdates: z.boolean(),
  morningSummary: z.boolean(),
  eveningSummary: z.boolean(),
});
export type SlackPreference = z.infer<typeof SlackPreferenceSchema>;

export const SlackMemberSchema = z.object({
  slackUserId: z.string(),
  name: z.string(),
  displayName: nullableString,
  email: nullableString,
  title: nullableString,
  avatarUrl: nullableString,
  timezone: nullableString,
  affineUserId: nullableString,
  affineName: nullableString,
  /** Matched by a link, not by email. */
  linked: z.boolean(),
});
export type SlackMember = z.infer<typeof SlackMemberSchema>;

export const TaskReportSettingsSchema = z.object({
  doneStatuses: z.array(z.string()),
  timezone: z.string(),
});
export type TaskReportSettings = z.infer<typeof TaskReportSettingsSchema>;

export const TaskReportSchema = z.object({
  scope: z.enum(['team', 'own']),
  trackedSince: nullableString,
  totals: z.object({
    open: z.number(),
    overdue: z.number(),
    unassigned: z.number(),
    closed: z.number(),
    created: z.number(),
    avgCloseHours: nullableNumber,
    onTimeRate: nullableNumber,
  }),
  people: z.array(
    z.object({
      /** `name:<text>` for a name on a board that no member is matched with. */
      userId: z.string(),
      matched: z.boolean(),
      name: z.string(),
      avatarUrl: nullableString,
      open: z.number(),
      closed: z.number(),
      overdue: z.number(),
      avgCloseHours: nullableNumber,
      onTimeRate: nullableNumber,
    })
  ),
  days: z.array(
    z.object({ date: z.string(), created: z.number(), closed: z.number() })
  ),
  statuses: z.array(z.object({ status: z.string(), count: z.number() })),
  closedCards: z.array(
    z.object({
      docId: z.string(),
      cardId: z.string(),
      title: z.string(),
      assigneeIds: z.array(z.string()),
      /** The same people, to show. */
      assigneeNames: z.array(z.string()),
      priority: nullableString,
      previousStatus: nullableString,
      deleted: z.boolean(),
      closedAt: z.string(),
      closeHours: nullableNumber,
      onTime: z.boolean().nullable(),
    })
  ),
});
export type TaskReport = z.infer<typeof TaskReportSchema>;
export interface TaskReportInput {
  /** ISO dates, `to` is exclusive. */
  from: string;
  to: string;
  /** A member id, or `name:<text>`. */
  assigneeId?: string | null;
  docId?: string | null;
}

export const ModuleActionSchema = z.object({
  key: z.string(),
  label: z.string(),
  description: nullableString,
  allowedRoles: z.array(z.string()),
  allowedUserIds: z.array(z.string()),
  deniedUserIds: z.array(z.string()),
  isDefault: z.boolean(),
});
export type ModuleAction = z.infer<typeof ModuleActionSchema>;
export type ModulePolicy = Pick<
  ModuleAction,
  'allowedRoles' | 'allowedUserIds' | 'deniedUserIds'
>;

export const ModuleAccessSchema = z.object({
  module: z.string(),
  label: z.string(),
  actions: z.array(ModuleActionSchema),
});
export type ModuleAccess = z.infer<typeof ModuleAccessSchema>;

/** A name in a board's list of names, and the member it means. */
export const AssigneeNameSchema = z.object({
  name: z.string(),
  userId: nullableString,
  userName: nullableString,
  /** `manual` without a member: somebody chose that it is nobody here. */
  source: z.enum(['auto', 'manual', 'none']),
  /** With `none`: two or more members fit, or nobody. */
  candidates: z.array(z.object({ userId: z.string(), name: z.string() })),
});
export type AssigneeName = z.infer<typeof AssigneeNameSchema>;

export const PeopleSchema = z.object({ userIds: z.array(z.string()) });

export const ViewOnlyPersonSchema = z.object({
  userId: z.string(),
  /** How many docs were set to view-only. */
  docs: z.number(),
});

/** One step of at most 200 docs. */
export const ViewOnlyResultSchema = z.object({
  changed: z.number(),
  alreadyDone: z.number(),
  ownDocs: z.array(z.string()),
  failed: z.array(z.object({ docId: z.string(), reason: z.string() })),
  remaining: z.number(),
  /** Send it as `after` for the next step. Null when every doc had its turn. */
  next: nullableString,
});
export type ViewOnlyResult = z.infer<typeof ViewOnlyResultSchema>;

// Comments, history and approvals of cards

export const CardCommentSchema = z.object({
  type: z.literal('comment'),
  id: z.string(),
  at: z.string(),
  authorId: z.string(),
  /** Null when it was deleted. */
  body: nullableString,
  mentions: z.array(z.string()),
  editedAt: nullableString,
  deletedAt: nullableString,
  canEdit: z.boolean(),
  canDelete: z.boolean(),
});
export type CardComment = z.infer<typeof CardCommentSchema>;

export const CardItemSchema = z.discriminatedUnion('type', [
  CardCommentSchema,
  z.object({
    type: z.literal('change'),
    id: z.string(),
    at: z.string(),
    /** Empty: unknown. Two or more: one of them. */
    actorIds: z.array(z.string()),
    kind: z.enum(['baseline', 'created', 'changed', 'deleted', 'restored']),
    changes: z.array(
      z.object({ field: z.string(), from: nullableString, to: nullableString })
    ),
  }),
  z.object({
    type: z.literal('request'),
    id: z.string(),
    at: z.string(),
    actorId: z.string(),
    event: z.enum(['requested', 'approved', 'rejected', 'cancelled']),
    field: z.string(),
    from: nullableString,
    to: nullableString,
    reason: nullableString,
  }),
]);
export type CardItem = z.infer<typeof CardItemSchema>;

export const FieldRequestSchema = z.object({
  id: z.string(),
  docId: z.string(),
  cardId: z.string(),
  boardId: z.string(),
  cardTitle: z.string(),
  columnId: z.string(),
  field: z.string(),
  from: nullableString,
  to: nullableString,
  requestedBy: z.string(),
  requestedAt: z.string(),
  reason: nullableString,
  state: z.enum(['pending', 'approved', 'rejected', 'cancelled']),
  deciderIds: z.array(z.string()),
  canDecide: z.boolean(),
  canCancel: z.boolean(),
});
export type FieldRequest = z.infer<typeof FieldRequestSchema>;

export const CardActivitySchema = z.object({
  creatorId: nullableString,
  canComment: z.boolean(),
  people: z.array(z.object({ id: z.string(), name: z.string() })),
  requests: z.array(FieldRequestSchema),
  /** Newest first. */
  items: z.array(CardItemSchema),
  next: nullableString,
});
export type CardActivity = z.infer<typeof CardActivitySchema>;

export const FieldRequestsSchema = z.object({
  toDecide: z.array(FieldRequestSchema),
  own: z.array(FieldRequestSchema),
  /** Everybody named in the requests. */
  people: z.array(z.object({ id: z.string(), name: z.string() })).default([]),
});
export type FieldRequests = z.infer<typeof FieldRequestsSchema>;

export const ProtectedFieldsSchema = z.object({
  dueDate: z.boolean(),
  names: z.array(z.string()),
  /** Names of columns on boards, to choose from. */
  available: z.array(z.string()),
});
export type ProtectedFields = z.infer<typeof ProtectedFieldsSchema>;

export const ScreenInfoSchema = z.object({
  product: z.string(),
  key: z.string(),
  area: z.string(),
  title: z.string(),
  image: z.string(),
  width: z.number(),
  height: z.number(),
  changedAt: z.string(),
});
export type ScreenInfo = z.infer<typeof ScreenInfoSchema>;
export const ScreenListSchema = z.object({
  /** One per product: when its pictures were taken. */
  sets: z.array(
    z.object({
      product: z.string(),
      commit: nullableString,
      takenAt: z.string(),
    })
  ),
  screens: z.array(ScreenInfoSchema),
  canRename: z.boolean(),
});
export type ScreenList = z.infer<typeof ScreenListSchema>;

export const McpTokenSchema = z.object({
  id: z.string(),
  name: z.string(),
  scope: z.enum(['read', 'read_write']),
  hint: z.string(),
  createdAt: z.string(),
  expiresAt: z.string(),
  lastUsedAt: nullableString,
  revokedAt: nullableString,
  revokedReason: nullableString,
  status: z.enum(['active', 'expired', 'revoked']),
});
export type McpToken = z.infer<typeof McpTokenSchema>;
export const CreatedMcpTokenSchema = McpTokenSchema.extend({
  token: z.string(),
  url: z.string(),
});
export type CreatedMcpToken = z.infer<typeof CreatedMcpTokenSchema>;
export const RevokedMcpTokenSchema = McpTokenSchema.extend({
  affineSessionEnded: z.boolean(),
});
export interface McpTokenInput {
  name: string;
  scope: McpToken['scope'];
  expiresInDays: number;
}
