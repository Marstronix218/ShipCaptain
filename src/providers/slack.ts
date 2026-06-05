import { definePlatform } from 'spectrum-ts';
import type { Content } from 'spectrum-ts';
import type { ProviderMessageRecord } from 'spectrum-ts/authoring';
import { App } from '@slack/bolt';
// spectrum-ts's `definePlatform` constrains config to a zod v4 schema. zod
// 3.25 ships the v4 implementation under the `zod/v4` subpath, which is the
// build spectrum-ts itself uses — importing from there keeps the schema types
// structurally compatible.
import { z } from 'zod/v4';

/**
 * AsyncQueue<T> — a single-consumer FIFO queue that bridges a push-based
 * producer (Bolt event callbacks) and a pull-based consumer (Spectrum's
 * `messages` async generator).
 *
 * - `push(item)` either hands the item to a waiting `pop()` immediately or
 *   buffers it for the next `pop()`.
 * - `pop()` resolves immediately if an item is buffered, otherwise returns a
 *   promise that resolves on the next `push`.
 *
 * Ordering is FIFO across both buffered items and pending waiters.
 */
export class AsyncQueue<T> {
  private readonly items: T[] = [];
  private readonly waiters: Array<(value: T) => void> = [];

  push(item: T): void {
    const waiter = this.waiters.shift();
    if (waiter) {
      waiter(item);
    } else {
      this.items.push(item);
    }
  }

  pop(): Promise<T> {
    const item = this.items.shift();
    if (item !== undefined) {
      return Promise.resolve(item);
    }
    return new Promise<T>((resolve) => {
      this.waiters.push(resolve);
    });
  }
}

/**
 * The native message record this provider pushes onto the queue and yields
 * from `messages`. Carries Slack-specific routing data (`channel`, `ts`,
 * `threadTs`) as extras so that outbound `send` (e.g. a threaded reply) can
 * recover the thread root from a reply target.
 */
export interface SlackProviderMessage extends ProviderMessageRecord {
  sender: { id: string } & Record<string, unknown>;
  channel: string;
  ts?: string;
  threadTs?: string;
}

/**
 * The client object created in `lifecycle.createClient`. It owns the live Bolt
 * `App` (Socket Mode) and the bridge queue. Bolt callbacks push normalized
 * messages onto `queue`; the `messages` generator pulls from it.
 */
export interface SlackClient {
  app: InstanceType<typeof App>;
  queue: AsyncQueue<SlackProviderMessage>;
}

interface SlackConfig {
  botToken: string;
  signingSecret: string;
  appToken: string;
}

interface SlackSpace {
  id: string;
}

/**
 * Note on zod versions: spectrum-ts is built against zod 4.4.3 (its own nested
 * copy), while this project resolves zod 3.25.76's `zod/v4` build. The two are
 * runtime-compatible but their `ZodType` interfaces differ slightly (4.4.x
 * added `toJSONSchema`/`encode`/`decode`/`with`), so a v4-from-3.25.76
 * `ZodObject` is not *structurally* assignable to spectrum's `ZodType<object>`.
 *
 * We therefore build the schemas with our local zod (so `.parse` works at
 * runtime) and cast them to the schema type spectrum's `definePlatform`
 * expects. Because that cast erases the inferred config shape, the lifecycle /
 * send hooks cast their context's `config` and `client` to our local
 * `SlackConfig` / `SlackClient` types so our own code stays fully typed.
 */
type SpectrumConfigSchema = Parameters<typeof definePlatform>[1]['config'];

function asConfigSchema(schema: unknown): SpectrumConfigSchema {
  return schema as SpectrumConfigSchema;
}

const configSchema = asConfigSchema(
  z.object({
    botToken: z.string(),
    signingSecret: z.string(),
    appToken: z.string(),
  }),
);

const spaceSchema = asConfigSchema(z.object({ id: z.string() }));

const slashCommands = ['/drift', '/connect-repo', '/seed-demo'] as const;

function textContent(text: string): Content {
  return { type: 'text', text } as Content;
}

/** Extract the slack thread timestamp from a (possibly reply) outbound Content. */
function extractThreadTs(content: Content): string | undefined {
  if (content.type === 'reply') {
    const target = content.target as unknown as {
      threadTs?: string;
      ts?: string;
    };
    return target?.threadTs ?? target?.ts;
  }
  return undefined;
}

/** Reduce an outbound Content to its plain-text body for chat.postMessage. */
function contentToText(content: Content): string {
  if (content.type === 'text') return content.text;
  if (content.type === 'reply' && content.content.type === 'text') {
    return content.content.text;
  }
  return '';
}

export const slackProvider = definePlatform('slack', {
  config: configSchema,

  lifecycle: {
    async createClient(ctx): Promise<SlackClient> {
      const config = ctx.config as unknown as SlackConfig;
      const app = new App({
        token: config.botToken,
        signingSecret: config.signingSecret,
        appToken: config.appToken,
        socketMode: true,
      });
      const queue = new AsyncQueue<SlackProviderMessage>();
      return { app, queue };
    },
    async destroyClient(ctx) {
      const client = ctx.client as SlackClient;
      await client.app.stop();
    },
  },

  user: {
    async resolve({ input }) {
      return { id: input.userID };
    },
  },

  space: {
    schema: spaceSchema,
    async resolve({ input }): Promise<SlackSpace> {
      // A space is identified by its slack channel id (carried as the resolved
      // user id, which this bot seeds with the channel). Fall back to empty.
      const channel = input.users[0]?.id ?? '';
      return { id: channel };
    },
  },

  messages: async function* messages(ctx) {
    const client = ctx.client as SlackClient;
    const { app, queue } = client;

    // Inbound chat messages — skip anything with a subtype (edits, joins,
    // bot echoes, etc.) and push a normalized record onto the bridge queue.
    app.message(async ({ message }) => {
      const m = message as {
        subtype?: string;
        text?: string;
        user?: string;
        channel: string;
        ts: string;
        thread_ts?: string;
      };
      if (m.subtype) return;
      queue.push({
        id: m.ts,
        content: textContent(m.text ?? ''),
        sender: { id: m.user ?? '' },
        space: { id: m.channel },
        channel: m.channel,
        ts: m.ts,
        threadTs: m.thread_ts,
        timestamp: new Date(Number(m.ts) * 1000),
      });
    });

    // Slash commands — ack immediately, then push a normalized message whose
    // text is "<command> <text>".
    for (const command of slashCommands) {
      app.command(command, async ({ command: cmd, ack }) => {
        await ack();
        const ts = String(Date.now() / 1000);
        queue.push({
          id: ts,
          content: textContent(`${cmd.command} ${cmd.text}`.trim()),
          sender: { id: cmd.user_id },
          space: { id: cmd.channel_id },
          channel: cmd.channel_id,
          ts,
          timestamp: new Date(),
        });
      });
    }

    await app.start();

    while (true) {
      yield await queue.pop();
    }
  },

  async send({ space, content, client }): Promise<ProviderMessageRecord | undefined> {
    const slackClient = client as SlackClient;
    const text = contentToText(content);
    const threadTs = extractThreadTs(content);

    const result = await slackClient.app.client.chat.postMessage({
      channel: space.id,
      text,
      ...(threadTs ? { thread_ts: threadTs } : {}),
    });

    const ts = result.ts;
    if (!ts) return undefined;

    return {
      id: ts,
      content,
      space: { id: space.id },
      timestamp: new Date(Number(ts) * 1000),
    };
  },
});
