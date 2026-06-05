import { upsertRepo } from '../db/butterbase.js';

/**
 * Handle the `/connect-repo` slash command: validate the supplied GitHub URL and
 * persist it for the channel so `/drift` can scan it later.
 */
export async function handleConnectRepo(
  channelId: string,
  repoUrl: string,
  reply: (text: string) => Promise<void>,
): Promise<void> {
  const url = repoUrl.trim();
  if (!url.startsWith('https://github.com/')) {
    await reply('❌ Please provide a full GitHub URL, e.g. `https://github.com/org/repo`');
    return;
  }
  await upsertRepo(channelId, url);
  await reply(`✅ Connected: ${url}\nRun \`/drift\` to scan it.`);
}
