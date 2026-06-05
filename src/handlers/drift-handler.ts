import { Octokit } from '@octokit/rest';
import {
  getRepo,
  getDecisions,
  insertDriftReport,
  markDecisionConflict,
  type DriftReportJson,
} from '../db/butterbase.js';
import { getAllBeliefs } from '../memory/xtrace.js';
import { runDriftDetection, type DriftContext } from '../pipelines/drift-detection.js';

/**
 * Handle the `/drift` slash command: gather the team's recorded decisions and
 * (when a repo is connected) a snapshot of the GitHub repo, run the drift
 * pipeline, persist the report, flag conflicting decisions, and reply with a
 * formatted Slack message.
 */
export async function handleDrift(
  channelId: string,
  reply: (text: string) => Promise<void>,
): Promise<void> {
  await reply('🔍 Running drift detection...');

  const [repo, decisions] = await Promise.all([
    getRepo(channelId),
    getDecisions(channelId),
    getAllBeliefs(channelId),
  ]);

  const beliefs = decisions
    .filter((d) => d.status === 'active' || d.status === 'done')
    .map((d) => ({ topic: d.topic, value: d.value }));

  const ctx: DriftContext = { beliefs };

  if (repo) {
    try {
      const octokit = new Octokit({ auth: process.env.GITHUB_TOKEN });
      const [owner, repoName] = repo.repo_url
        .replace('https://github.com/', '')
        .split('/');

      const readmeRes = await octokit.repos.getReadme({ owner, repo: repoName });
      const readme = Buffer.from(readmeRes.data.content, 'base64')
        .toString('utf-8')
        .slice(0, 3000);

      const commitsRes = await octokit.repos.listCommits({
        owner,
        repo: repoName,
        per_page: 10,
      });
      const commitsJoined = commitsRes.data
        .map((c) => c.commit.message)
        .join('\n');

      let packageJson = '';
      try {
        const pkgRes = await octokit.repos.getContent({
          owner,
          repo: repoName,
          path: 'package.json',
        });
        if (!Array.isArray(pkgRes.data) && 'content' in pkgRes.data && pkgRes.data.content) {
          packageJson = Buffer.from(pkgRes.data.content, 'base64')
            .toString('utf-8')
            .slice(0, 2000);
        }
      } catch {
        packageJson = '';
      }

      ctx.github = { readme, packageJson, recentCommits: [commitsJoined] };
    } catch (err) {
      await reply(
        `⚠️ Couldn't scan the GitHub repo (${(err as Error).message}). Running memory-only drift detection.`,
      );
    }
  }

  const report = await runDriftDetection(ctx);

  await insertDriftReport(channelId, report);

  for (const conflict of report.conflicts) {
    const matching = decisions.find(
      (d) => d.topic === conflict.topic && d.status === 'active',
    );
    if (matching) {
      await markDecisionConflict(matching.id);
    }
  }

  await reply(formatDriftReport(report, channelId));
}

/** Render a drift report as an mrkdwn Slack message. */
function formatDriftReport(report: DriftReportJson, channelId: string): string {
  const lines: string[] = ['*🔍 Drift Report*'];

  for (const c of report.conflicts) {
    lines.push('');
    lines.push(`⚠️ *CONFLICT — ${c.topic}*`);
    lines.push(`• Team believes: ${c.team_belief}`);
    lines.push(`• Code shows: ${c.code_evidence}`);
    lines.push(`• Confidence: ${Math.round(c.confidence * 100)}%`);
  }

  for (const a of report.aligned) {
    lines.push('');
    lines.push(`✅ *ALIGNED — ${a.topic}*`);
    lines.push(`• Team believes: ${a.team_belief}`);
    lines.push(`• Code confirms: ${a.code_evidence}`);
  }

  lines.push('');
  lines.push(`_${report.summary}_`);

  const base = process.env.BUTTERBASE_FRONTEND_URL ?? 'https://shipcaptain.butterbase.dev';
  lines.push('');
  lines.push(
    `📊 Full decision tree → ${base}/?channel=${encodeURIComponent(channelId)}`,
  );

  return lines.join('\n');
}
