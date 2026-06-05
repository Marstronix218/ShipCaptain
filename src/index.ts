import 'dotenv/config';
import { Spectrum, reply as replyContent } from 'spectrum-ts';
import type { Content } from 'spectrum-ts';

import {
  initDecisionPipeline,
  shutdownDecisionPipeline,
} from './pipelines/decision-extraction.js';
import {
  initDriftPipeline,
  shutdownDriftPipeline,
} from './pipelines/drift-detection.js';
import { handleMessage } from './handlers/message-handler.js';
import { handleDrift } from './handlers/drift-handler.js';
import { handleConnectRepo } from './handlers/connect-repo-handler.js';
import { handleSeedDemo } from './handlers/seed-demo-handler.js';
import { slackProvider } from './providers/slack.js';

/** Read a required env var, throwing a clear error when it is missing. */
function requireEnv(name: string): string {
  const value = process.env[name];
  if (!value) {
    throw new Error(`Missing required environment variable: ${name}`);
  }
  return value;
}

/** Reduce an inbound `Content` union to its plain-text body. */
function contentToText(content: Content): string {
  if (content.type === 'text') return content.text;
  if (content.type === 'reply' && content.content.type === 'text') {
    return content.content.text;
  }
  return '';
}

/**
 * Boot both RocketRide pipelines, retrying transient engine connection drops
 * ("Connection closed unexpectedly") that can occur right after a prior process
 * released its socket. Throws only after all attempts fail.
 */
async function bootPipelinesWithRetry(attempts = 5): Promise<void> {
  for (let attempt = 1; attempt <= attempts; attempt++) {
    try {
      await Promise.all([initDecisionPipeline(), initDriftPipeline()]);
      return;
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (attempt === attempts) throw err;
      console.warn(`  pipeline boot attempt ${attempt}/${attempts} failed (${msg}); retrying in 2s...`);
      await new Promise((resolve) => setTimeout(resolve, 2000));
    }
  }
}

async function main(): Promise<void> {
  // 1. Boot both RocketRide pipelines before accepting any traffic. These
  //    throw if ROCKETRIDE_APIKEY (or other server creds) are missing.
  console.log('Booting RocketRide pipelines...');
  await bootPipelinesWithRetry();
  console.log('RocketRide pipelines ready.');

  // 2. Start the Spectrum app with our custom Slack provider. `Spectrum()`
  //    returns an instance exposing `messages: AsyncIterable<[Space, Message]>`.
  //    The provider is attached via `slackProvider.config({...})`, which yields
  //    the PlatformProviderConfig that `Spectrum({ providers })` expects.
  const app = await Spectrum({
    projectId: requireEnv('SPECTRUM_PROJECT_ID'),
    projectSecret: requireEnv('SPECTRUM_PROJECT_SECRET'),
    providers: [
      slackProvider.config({
        botToken: requireEnv('SLACK_BOT_TOKEN'),
        signingSecret: requireEnv('SLACK_SIGNING_SECRET'),
        appToken: requireEnv('SLACK_APP_TOKEN'),
      }),
    ],
  });

  console.log('ShipCaptain is live in Slack ⚓');

  // 3. Consume inbound messages. Each iteration yields the [space, message]
  //    pair; one failing message must not tear down the whole loop.
  for await (const [space, message] of app.messages) {
    try {
      const text = contentToText(message.content);
      const channelId = space.id;
      const userId = message.sender?.id ?? '';
      // The Slack provider seeds `message.id` with the slack `ts`.
      const ts = message.id || String(Date.now() / 1000);

      // Post a plain text reply to the channel.
      const reply = async (replyText: string): Promise<void> => {
        await space.send(replyText);
      };

      // Post a threaded reply. With no explicit threadTs, thread under the
      // triggering message. With an explicit threadTs, resolve that message as
      // the thread root and reply to it.
      const replyInThread = async (
        replyText: string,
        threadTs?: string,
      ): Promise<void> => {
        if (threadTs && threadTs !== ts) {
          const root = await space.getMessage(threadTs);
          if (root) {
            await space.send(replyContent(replyText, root));
            return;
          }
        }
        await message.reply(replyText);
      };

      if (text.startsWith('/drift')) {
        await handleDrift(channelId, reply);
      } else if (text.startsWith('/connect-repo')) {
        const url = text.replace('/connect-repo', '').trim();
        await handleConnectRepo(channelId, url, reply);
      } else if (text.startsWith('/seed-demo')) {
        await handleSeedDemo(channelId, reply);
      } else if (text.trim()) {
        await handleMessage({
          text,
          userId,
          channelId,
          ts,
          reply,
          replyInThread,
        });
      }
    } catch (err) {
      console.error('Error handling message:', err);
      // Continue consuming — a single bad message must not kill the loop.
    }
  }
}

process.on('SIGINT', () => {
  void (async () => {
    console.log('\nShutting down ShipCaptain...');
    try {
      await Promise.all([shutdownDecisionPipeline(), shutdownDriftPipeline()]);
    } catch (err) {
      console.error('Error during shutdown:', err);
    }
    process.exit(0);
  })();
});

main().catch((err) => {
  console.error('Fatal:', err);
  process.exit(1);
});
