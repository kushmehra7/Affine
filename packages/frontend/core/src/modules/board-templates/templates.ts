/**
 * Ready-made boards for the "New board from template" picker.
 *
 * To add one, add an entry to BOARD_TEMPLATES. The core fields (Status,
 * Assignee, Due date) and Priority are added by `board()`, so Slack updates and
 * dashboards can rely on them in every template. Option ids are derived from
 * the field id and option name. Cards refer to options by name.
 */
export type BoardColor =
  | 'red'
  | 'magenta'
  | 'orange'
  | 'yellow'
  | 'green'
  | 'teal'
  | 'blue'
  | 'purple'
  | 'grey';

export interface BoardOption {
  id: string;
  value: string;
  color: BoardColor;
}

export type BoardField = { id: string; name: string } & (
  | { type: 'select' | 'multi-select'; options: BoardOption[] }
  | {
      type:
        | 'member'
        | 'date'
        | 'number'
        | 'checkbox'
        | 'link'
        | 'rich-text'
        | 'screens';
    }
);

export interface BoardCard {
  title: string;
  /** Field id to option name(s), number or checkbox value. */
  values: Record<string, string | string[] | number | boolean>;
}

export interface BoardTemplate {
  id: string;
  name: string;
  description: string;
  fields: BoardField[];
  /** Ids of the fields that start hidden on the cards. */
  hiddenFields: string[];
  cards: BoardCard[];
}

export const FINAL_STATUSES = ['Done', 'Completed', 'Closed'];

type OptionInput = [value: string, color: BoardColor];

const slug = (value: string) =>
  value
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '');

const options = (fieldId: string, input: OptionInput[]): BoardOption[] =>
  input.map(([value, color]) => ({
    id: `${fieldId}-${slug(value)}`,
    value,
    color,
  }));

const select = (
  id: string,
  name: string,
  input: OptionInput[],
  type: 'select' | 'multi-select' = 'select'
): BoardField => ({ id, name, type, options: options(id, input) });

/** Pictures of the app's screens. Empty ones take no room on a card. */
const SCREENS: BoardField = { id: 'screens', name: 'Screens', type: 'screens' };

const board = ({
  statuses,
  fields,
  ...rest
}: Omit<BoardTemplate, 'fields'> & {
  /** In board order. The last one must be Done, Completed or Closed. */
  statuses: OptionInput[];
  fields: BoardField[];
}): BoardTemplate => ({
  ...rest,
  fields: [
    select('status', 'Status', statuses),
    { id: 'assignee', name: 'Assignee', type: 'member' },
    { id: 'due-date', name: 'Due date', type: 'date' },
    select('priority', 'Priority', [
      ['Urgent', 'red'],
      ['High', 'orange'],
      ['Medium', 'yellow'],
      ['Low', 'grey'],
    ]),
    ...fields,
  ],
});

export const BOARD_TEMPLATES: BoardTemplate[] = [
  board({
    id: 'team-tasks',
    name: 'Team tasks',
    description: 'Everyday work for any team, from to do to done.',
    statuses: [
      ['To do', 'grey'],
      ['In progress', 'blue'],
      ['Blocked', 'red'],
      ['In review', 'purple'],
      ['Done', 'green'],
    ],
    fields: [
      select('team', 'Team', [
        ['Engineering', 'blue'],
        ['Design', 'magenta'],
        ['Compliance', 'purple'],
        ['Client service', 'teal'],
        ['Marketing', 'orange'],
        ['Operations', 'yellow'],
      ]),
      SCREENS,
      select('effort', 'Effort', [
        ['Small', 'green'],
        ['Medium', 'yellow'],
        ['Large', 'orange'],
      ]),
      { id: 'notes', name: 'Notes', type: 'rich-text' },
    ],
    hiddenFields: ['status', 'effort', 'notes'],
    cards: [
      {
        title: 'Example: Prepare the weekly team update',
        values: {
          status: 'To do',
          priority: 'Medium',
          team: 'Operations',
          effort: 'Small',
        },
      },
      {
        title: 'Example: Refresh the shared presentation',
        values: {
          status: 'In progress',
          priority: 'High',
          team: 'Design',
          effort: 'Medium',
        },
      },
      {
        title: 'Example: Tidy up the shared folder',
        values: {
          status: 'Done',
          priority: 'Low',
          team: 'Operations',
          effort: 'Small',
        },
      },
    ],
  }),
  board({
    id: 'product-sprint',
    name: 'Product sprint',
    description: 'Plan and ship one sprint across design and engineering.',
    statuses: [
      ['Backlog', 'grey'],
      ['Ready', 'yellow'],
      ['In progress', 'blue'],
      ['Code review', 'purple'],
      ['Testing', 'orange'],
      ['Done', 'green'],
    ],
    fields: [
      select('type', 'Type', [
        ['Feature', 'blue'],
        ['Improvement', 'teal'],
        ['UI', 'magenta'],
        ['Bug', 'red'],
        ['Tech debt', 'grey'],
        ['Research', 'purple'],
      ]),
      select(
        'area',
        'Area',
        [
          ['Mobile app', 'blue'],
          ['Web', 'teal'],
          ['Backend', 'purple'],
          ['Design', 'magenta'],
        ],
        'multi-select'
      ),
      SCREENS,
      { id: 'points', name: 'Points', type: 'number' },
      { id: 'link', name: 'Pull request', type: 'link' },
    ],
    hiddenFields: ['status', 'area', 'points', 'link'],
    cards: [
      {
        title: 'Example: Add a filter to the list screen',
        values: {
          status: 'Ready',
          priority: 'High',
          type: 'Feature',
          area: ['Mobile app', 'Backend'],
          points: 5,
        },
      },
      {
        title: 'Example: Make the settings page load faster',
        values: {
          status: 'In progress',
          priority: 'Medium',
          type: 'Improvement',
          area: ['Web'],
          points: 3,
        },
      },
      {
        title: 'Example: Remove an unused helper',
        values: {
          status: 'Backlog',
          priority: 'Low',
          type: 'Tech debt',
          area: ['Backend'],
          points: 1,
        },
      },
    ],
  }),
  board({
    id: 'bug-tracker',
    name: 'Bug tracker',
    description: 'Report, sort, fix and verify bugs.',
    statuses: [
      ['Reported', 'grey'],
      ['Confirmed', 'yellow'],
      ['Fixing', 'blue'],
      ['Ready to test', 'purple'],
      ['Closed', 'green'],
    ],
    fields: [
      select('severity', 'Severity', [
        ['Critical', 'red'],
        ['Major', 'orange'],
        ['Minor', 'yellow'],
        ['Cosmetic', 'grey'],
      ]),
      select('platform', 'Platform', [
        ['Android', 'green'],
        ['iOS', 'blue'],
        ['Web', 'teal'],
        ['Backend', 'purple'],
      ]),
      select('resolution', 'Resolution', [
        ['Fixed', 'green'],
        ['Duplicate', 'grey'],
        ['Cannot reproduce', 'yellow'],
        ['Will not fix', 'red'],
      ]),
      SCREENS,
      { id: 'steps', name: 'Steps to reproduce', type: 'rich-text' },
    ],
    hiddenFields: ['status', 'platform', 'resolution', 'steps'],
    cards: [
      {
        title: 'Example: Button does not respond on second tap',
        values: {
          status: 'Confirmed',
          priority: 'High',
          severity: 'Major',
          platform: 'Android',
        },
      },
      {
        title: 'Example: Text overlaps on a small screen',
        values: {
          status: 'Reported',
          priority: 'Low',
          severity: 'Cosmetic',
          platform: 'Web',
        },
      },
    ],
  }),
  board({
    id: 'client-onboarding',
    name: 'Client onboarding',
    description: 'Follow each new client from first contact to fully set up.',
    statuses: [
      ['New enquiry', 'grey'],
      ['Documents requested', 'yellow'],
      ['Verification', 'purple'],
      ['Agreement', 'orange'],
      ['Account setup', 'blue'],
      ['Completed', 'green'],
    ],
    fields: [
      select('source', 'Source', [
        ['Referral', 'teal'],
        ['Website', 'blue'],
        ['Mobile app', 'purple'],
        ['Event', 'orange'],
      ]),
      select(
        'waiting-on',
        'Waiting on',
        [
          ['Client', 'yellow'],
          ['Our team', 'blue'],
          ['Third party', 'purple'],
        ],
        'select'
      ),
      { id: 'welcome-call', name: 'Welcome call done', type: 'checkbox' },
      { id: 'notes', name: 'Notes', type: 'rich-text' },
    ],
    hiddenFields: ['status', 'source', 'welcome-call', 'notes'],
    cards: [
      {
        title: 'Example client A',
        values: {
          status: 'Documents requested',
          priority: 'High',
          source: 'Referral',
          'waiting-on': 'Client',
          'welcome-call': true,
        },
      },
      {
        title: 'Example client B',
        values: {
          status: 'New enquiry',
          priority: 'Medium',
          source: 'Website',
          'waiting-on': 'Our team',
          'welcome-call': false,
        },
      },
    ],
  }),
  board({
    id: 'compliance-audit',
    name: 'Compliance and audit tracker',
    description: 'Track reviews, evidence and audit findings to completion.',
    statuses: [
      ['Not started', 'grey'],
      ['Collecting evidence', 'yellow'],
      ['Under review', 'purple'],
      ['Action needed', 'red'],
      ['Completed', 'green'],
    ],
    fields: [
      select('category', 'Category', [
        ['Internal audit', 'blue'],
        ['External audit', 'purple'],
        ['Policy review', 'teal'],
        ['Filing', 'orange'],
        ['Training', 'yellow'],
      ]),
      select('risk', 'Risk', [
        ['High', 'red'],
        ['Medium', 'orange'],
        ['Low', 'green'],
      ]),
      select('frequency', 'Frequency', [
        ['One time', 'grey'],
        ['Monthly', 'blue'],
        ['Quarterly', 'teal'],
        ['Yearly', 'purple'],
      ]),
      { id: 'evidence', name: 'Evidence link', type: 'link' },
    ],
    hiddenFields: ['status', 'risk', 'frequency', 'evidence'],
    cards: [
      {
        title: 'Example: Review an internal policy document',
        values: {
          status: 'Not started',
          priority: 'Medium',
          category: 'Policy review',
          risk: 'Medium',
          frequency: 'Yearly',
        },
      },
      {
        title: 'Example: Collect access records for an internal audit',
        values: {
          status: 'Collecting evidence',
          priority: 'High',
          category: 'Internal audit',
          risk: 'High',
          frequency: 'Quarterly',
        },
      },
    ],
  }),
  board({
    id: 'content-calendar',
    name: 'Content calendar',
    description: 'Plan, review and publish posts, articles and emails.',
    statuses: [
      ['Idea', 'grey'],
      ['Drafting', 'yellow'],
      ['Design', 'magenta'],
      ['Compliance check', 'purple'],
      ['Scheduled', 'blue'],
      ['Done', 'green'],
    ],
    fields: [
      select('format', 'Format', [
        ['Post', 'blue'],
        ['Carousel', 'magenta'],
        ['Video', 'red'],
        ['Article', 'teal'],
        ['Email', 'orange'],
      ]),
      select(
        'channel',
        'Channel',
        [
          ['Website', 'teal'],
          ['Social media', 'magenta'],
          ['Newsletter', 'orange'],
          ['In app', 'blue'],
        ],
        'multi-select'
      ),
      { id: 'publish-date', name: 'Publish date', type: 'date' },
      { id: 'asset', name: 'Asset link', type: 'link' },
    ],
    hiddenFields: ['status', 'channel', 'publish-date', 'asset'],
    cards: [
      {
        title: 'Example: Article explaining a basic money term',
        values: {
          status: 'Drafting',
          priority: 'Medium',
          format: 'Article',
          channel: ['Website', 'Newsletter'],
        },
      },
      {
        title: 'Example: Short video about a product feature',
        values: {
          status: 'Idea',
          priority: 'Low',
          format: 'Video',
          channel: ['Social media'],
        },
      },
    ],
  }),
  board({
    id: 'hiring-pipeline',
    name: 'Hiring pipeline',
    description: 'Move candidates from application to a final outcome.',
    statuses: [
      ['Applied', 'grey'],
      ['Screening', 'yellow'],
      ['Interview', 'blue'],
      ['Assignment', 'purple'],
      ['Offer', 'orange'],
      ['Closed', 'green'],
    ],
    fields: [
      select('role', 'Role', [
        ['Engineering', 'blue'],
        ['Design', 'magenta'],
        ['Compliance', 'purple'],
        ['Client service', 'teal'],
        ['Marketing', 'orange'],
        ['Operations', 'yellow'],
      ]),
      select('source', 'Source', [
        ['Referral', 'teal'],
        ['Job board', 'blue'],
        ['Careers page', 'purple'],
        ['Agency', 'orange'],
      ]),
      select('outcome', 'Outcome', [
        ['Hired', 'green'],
        ['Not selected', 'grey'],
        ['Withdrew', 'yellow'],
      ]),
      { id: 'resume', name: 'Resume link', type: 'link' },
    ],
    hiddenFields: ['status', 'source', 'outcome', 'resume'],
    cards: [
      {
        title: 'Example candidate A',
        values: {
          status: 'Screening',
          priority: 'High',
          role: 'Engineering',
          source: 'Referral',
        },
      },
      {
        title: 'Example candidate B',
        values: {
          status: 'Applied',
          priority: 'Medium',
          role: 'Client service',
          source: 'Job board',
        },
      },
    ],
  }),
  board({
    id: 'operations-requests',
    name: 'Operations requests',
    description: 'One place for internal requests, approvals and follow-up.',
    statuses: [
      ['New request', 'grey'],
      ['Needs approval', 'orange'],
      ['In progress', 'blue'],
      ['Waiting on others', 'yellow'],
      ['Completed', 'green'],
    ],
    fields: [
      select('category', 'Category', [
        ['IT and access', 'blue'],
        ['Finance', 'teal'],
        ['Office', 'yellow'],
        ['Vendor', 'purple'],
        ['Client request', 'orange'],
      ]),
      select('team', 'Requesting team', [
        ['Engineering', 'blue'],
        ['Design', 'magenta'],
        ['Compliance', 'purple'],
        ['Client service', 'teal'],
        ['Marketing', 'orange'],
        ['Operations', 'yellow'],
      ]),
      { id: 'approved', name: 'Approved', type: 'checkbox' },
      { id: 'notes', name: 'Notes', type: 'rich-text' },
    ],
    hiddenFields: ['status', 'team', 'approved', 'notes'],
    cards: [
      {
        title: 'Example: Set up a laptop for a new joiner',
        values: {
          status: 'New request',
          priority: 'High',
          category: 'IT and access',
          team: 'Engineering',
          approved: false,
        },
      },
      {
        title: 'Example: Renew a software subscription',
        values: {
          status: 'Needs approval',
          priority: 'Medium',
          category: 'Vendor',
          team: 'Design',
          approved: false,
        },
      },
    ],
  }),
];
