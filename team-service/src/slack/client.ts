import { setTimeout as sleep } from 'node:timers/promises';

const TIMEOUT_MS = 15_000;
/** Longer waits are left to the caller, who tries again later. */
const MAX_WAIT_MS = 30_000;
const MAX_TRIES = 3;

export interface SlackUser {
  id: string;
  name: string;
  displayName: string | null;
  email: string | null;
  title: string | null;
  avatarUrl: string | null;
  timezone: string | null;
  isPerson: boolean;
}

export class SlackError extends Error {
  constructor(
    /** Slack's own error code, or `unreachable` / `ratelimited`. */
    readonly code: string,
    /**
     * `no`: Slack refused, nothing was posted. `later`: nothing was posted, try
     * again. `unknown`: the answer was lost, it may have been posted.
     */
    readonly outcome: 'no' | 'later' | 'unknown',
    readonly retryAfterMs = 60_000
  ) {
    super(`Slack: ${code}`);
  }
}

const orNull = (value: unknown) =>
  typeof value === 'string' && value !== '' ? value : null;

const toUser = (raw: any): SlackUser => ({
  id: String(raw.id),
  name:
    orNull(raw.profile?.real_name) ??
    orNull(raw.real_name) ??
    String(raw.name ?? raw.id),
  displayName: orNull(raw.profile?.display_name),
  email: orNull(raw.profile?.email)?.toLowerCase() ?? null,
  title: orNull(raw.profile?.title),
  avatarUrl: orNull(raw.profile?.image_72),
  timezone: orNull(raw.tz),
  isPerson: !raw.deleted && !raw.is_bot && raw.id !== 'USLACKBOT',
});

/** One client per token: Slack's limits are per app and workspace. */
export class SlackClient {
  private queue: Promise<unknown> = Promise.resolve();
  private pausedUntil = 0;

  constructor(
    private readonly token: string,
    private readonly baseUrl = 'https://slack.com/api'
  ) {}

  /** Calls run one after the other, so a pause holds for all of them. */
  private call(
    method: string,
    params: Record<string, string>,
    repeatable = true
  ) {
    const run = this.queue.then(() => this.send(method, params, repeatable));
    this.queue = run.catch(() => {});
    return run;
  }

  private async send(
    method: string,
    params: Record<string, string>,
    repeatable: boolean
  ): Promise<any> {
    for (let attempt = 1; ; attempt++) {
      const wait = this.pausedUntil - Date.now();
      if (wait > MAX_WAIT_MS)
        throw new SlackError('ratelimited', 'later', wait);
      if (wait > 0) await sleep(wait);

      let response: Response;
      let body: any;
      try {
        response = await fetch(`${this.baseUrl}/${method}`, {
          method: 'POST',
          headers: { authorization: `Bearer ${this.token}` },
          body: new URLSearchParams(params),
          redirect: 'error',
          signal: AbortSignal.timeout(TIMEOUT_MS),
        });
        if (response.status !== 429) body = await response.json();
      } catch (error) {
        const refused =
          ((error as Error).cause as { code?: string } | undefined)?.code ?? '';
        const notSent = /^(ECONNREFUSED|ENOTFOUND|EAI_AGAIN)$/.test(refused);
        if (repeatable && attempt < MAX_TRIES) {
          await sleep(attempt * 500);
          continue;
        }
        throw new SlackError(
          'unreachable',
          repeatable || notSent ? 'later' : 'unknown'
        );
      }
      if (response.status === 429 || body?.error === 'ratelimited') {
        const seconds = Number(response.headers.get('retry-after'));
        this.pausedUntil = Date.now() + (seconds > 0 ? seconds : 30) * 1000;
        if (attempt < MAX_TRIES) continue;
        throw new SlackError(
          'ratelimited',
          'later',
          this.pausedUntil - Date.now()
        );
      }
      if (response.status >= 500) {
        if (repeatable && attempt < MAX_TRIES) {
          await sleep(attempt * 500);
          continue;
        }
        throw new SlackError(
          `http_${response.status}`,
          repeatable ? 'later' : 'unknown'
        );
      }
      if (body?.ok !== true) {
        throw new SlackError(
          String(body?.error ?? 'invalid_answer').slice(0, 80),
          'no'
        );
      }
      return body;
    }
  }

  private async pages(
    method: string,
    params: Record<string, string>,
    key: string
  ) {
    const items: any[] = [];
    let cursor = '';
    do {
      const body = await this.call(method, {
        limit: '200',
        ...params,
        ...(cursor && { cursor }),
      });
      items.push(...(body[key] ?? []));
      cursor = body.response_metadata?.next_cursor ?? '';
    } while (cursor);
    return items;
  }

  /** The bot's own ids. Also proves that the token works. */
  async test() {
    const body = await this.call('auth.test', {});
    return { teamId: String(body.team_id), botUserId: String(body.user_id) };
  }

  /** Accepts an id, `name` or `#name`. Returns the id. */
  async findChannel(channel: string): Promise<string> {
    const wanted = channel.trim().replace(/^#/, '');
    if (/^[CG][A-Z0-9]{6,}$/.test(wanted)) {
      const { channel: found } = await this.call('conversations.info', {
        channel: wanted,
      });
      return String(found.id);
    }
    const channels = await this.pages(
      'conversations.list',
      { types: 'public_channel,private_channel', exclude_archived: 'true' },
      'channels'
    );
    const found = channels.find(({ name }) => name === wanted.toLowerCase());
    if (!found) throw new SlackError('channel_not_found', 'no');
    return String(found.id);
  }

  async channelMembers(channelId: string): Promise<SlackUser[]> {
    const ids = new Set<string>(
      await this.pages(
        'conversations.members',
        { channel: channelId },
        'members'
      )
    );
    const users = await this.pages('users.list', {}, 'members');
    return users
      .filter(({ id }) => ids.has(id))
      .map(toUser)
      .filter(user => user.isPerson);
  }

  async findUserByEmail(email: string): Promise<SlackUser | null> {
    try {
      const { user } = await this.call('users.lookupByEmail', { email });
      const found = toUser(user);
      return found.isPerson ? found : null;
    } catch (error) {
      if (error instanceof SlackError && error.code === 'users_not_found')
        return null;
      throw error;
    }
  }

  async getUser(id: string): Promise<SlackUser> {
    const { user } = await this.call('users.info', { user: id });
    return toUser(user);
  }

  /** `target` is a channel id, or a user id for a direct message. */
  async post(target: string, text: string, blocks?: object[]) {
    if (blocks) {
      try {
        return await this.postMessage(target, text, blocks);
      } catch (error) {
        // Slack refused the blocks, so nothing was posted: send the text alone.
        if (
          !(error instanceof SlackError) ||
          error.outcome !== 'no' ||
          !/block|table|attachment|invalid_arg/.test(error.code)
        ) {
          throw error;
        }
      }
    }
    await this.postMessage(target, text);
  }

  private async postMessage(target: string, text: string, blocks?: object[]) {
    await this.call(
      'chat.postMessage',
      {
        channel: target,
        text,
        mrkdwn: 'true',
        parse: 'none',
        link_names: 'false',
        unfurl_links: 'false',
        unfurl_media: 'false',
        ...(blocks && { blocks: JSON.stringify(blocks) }),
      },
      false
    );
  }
}
