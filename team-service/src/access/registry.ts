import { WORKSPACE_ROLES, type WorkspaceRole } from '../affine/api.js';

export interface ActionDeclaration {
  /** Unique, `module.action`. Stored in policies, so never rename it. */
  key: string;
  label: string;
  description?: string;
  /** Roles that may do this until an admin decides otherwise. */
  defaultRoles: WorkspaceRole[];
}

export interface ModuleDeclaration {
  module: string;
  label: string;
  actions: ActionDeclaration[];
}

/** The actions of all modules. A module adds its own when the app is built. */
export class AccessRegistry {
  private readonly entries = new Map<string, ModuleDeclaration>();
  private readonly byKey = new Map<string, ActionDeclaration>();

  register(declaration: ModuleDeclaration) {
    const { module, actions } = declaration;
    if (this.entries.has(module))
      throw new Error(`Module ${module} is registered twice`);
    for (const { key, defaultRoles } of actions) {
      if (!key.startsWith(`${module}.`)) {
        throw new Error(`Action ${key} must start with "${module}."`);
      }
      if (this.byKey.has(key))
        throw new Error(`Action ${key} is registered twice`);
      if (defaultRoles.some(role => !WORKSPACE_ROLES.includes(role))) {
        throw new Error(`Action ${key} names an unknown role`);
      }
    }
    this.entries.set(module, declaration);
    for (const action of actions) this.byKey.set(action.key, action);
    return this;
  }

  modules() {
    return [...this.entries.values()];
  }

  action(key: string) {
    return this.byKey.get(key);
  }
}

const EVERYBODY: WorkspaceRole[] = ['Owner', 'Admin', 'Collaborator'];

export const createRegistry = () =>
  new AccessRegistry()
    .register({
      module: 'slack',
      label: 'Slack',
      actions: [
        {
          key: 'slack.configure',
          label: 'Change Slack settings',
          description:
            'Bot token, channels, times, test message and links between people.',
          defaultRoles: ['Owner'],
        },
        {
          key: 'slack.viewPeople',
          label: 'See people from Slack',
          description:
            'Names, titles and email addresses of the channel members.',
          defaultRoles: ['Owner'],
        },
        {
          key: 'slack.personal',
          label: 'Receive personal Slack messages',
          description:
            'Own notification choices, personal summary and task updates.',
          defaultRoles: EVERYBODY,
        },
      ],
    })
    .register({
      module: 'dashboard',
      label: 'Dashboards',
      actions: [
        {
          key: 'dashboard.viewOwn',
          label: 'See own figures',
          defaultRoles: EVERYBODY,
        },
        {
          key: 'dashboard.viewTeam',
          label: "See everybody's figures",
          defaultRoles: ['Owner', 'Admin'],
        },
        {
          key: 'dashboard.export',
          label: 'Export reports',
          description:
            'Shows the export button. The figures are the ones the person can see.',
          defaultRoles: ['Owner', 'Admin'],
        },
        {
          key: 'dashboard.configure',
          label: 'Change dashboard settings',
          description: 'Done statuses and time zone. Slack uses the same.',
          defaultRoles: ['Owner'],
        },
      ],
    })
    .register({
      module: 'cards',
      label: 'Cards',
      actions: [
        {
          key: 'cards.comment',
          label: 'Comment on cards',
          description:
            'Only on boards where AFFiNE lets the person comment. Everybody who can open a board reads the comments.',
          defaultRoles: ['Owner', 'Admin', 'Collaborator', 'External'],
        },
      ],
    })
    .register({
      module: 'mcp',
      label: 'AI assistants (MCP)',
      actions: [
        {
          key: 'mcp.read',
          label: 'Read tasks with an assistant',
          defaultRoles: EVERYBODY,
        },
        {
          key: 'mcp.write',
          label: 'Change tasks with an assistant',
          description: 'Always as the person, with their own rights in AFFiNE.',
          defaultRoles: EVERYBODY,
        },
      ],
    });
