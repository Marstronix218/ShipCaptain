import 'dotenv/config';
import { createClient } from '@butterbase/sdk';
import type { ButterbaseResponse } from '@butterbase/sdk';

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export interface Decision {
  id: string;
  channel_id: string;
  topic: string;
  value: string;
  status: 'active' | 'done' | 'superseded' | 'conflict';
  superseded_by: string | null;
  source_user: string | null;
  source_ts: string | null;
  confidence: number | null;
  created_at: string;
}

export interface GithubRepo {
  id: string;
  channel_id: string;
  repo_url: string;
  created_at: string;
}

export interface DriftReportJson {
  conflicts: Array<{
    topic: string;
    team_belief: string;
    code_evidence: string;
    confidence: number;
  }>;
  aligned: Array<{
    topic: string;
    team_belief: string;
    code_evidence: string;
    confidence: number;
  }>;
  summary: string;
}

export interface DriftReport {
  id: string;
  channel_id: string;
  report_json: DriftReportJson;
  created_at: string;
}

export interface InsertDecisionFields {
  channel_id: string;
  topic: string;
  value: string;
  status: Decision['status'];
  confidence: number | null;
  superseded_by?: string | null;
  source_user?: string | null;
  source_ts?: string | null;
}

// ---------------------------------------------------------------------------
// Client
// ---------------------------------------------------------------------------

const appId = process.env.BUTTERBASE_APP_ID;
const apiUrl = process.env.BUTTERBASE_API_URL;
const anonKey = process.env.BUTTERBASE_ANON_KEY;

if (!appId || !apiUrl) {
  throw new Error(
    'Butterbase is not configured: BUTTERBASE_APP_ID and BUTTERBASE_API_URL must be set.',
  );
}

// The SDK builds every request path itself as `${apiUrl}/v1/${appId}/${table}`.
// Our env value points at the full per-app base (`https://host/v1/<appId>`),
// which would double up the `/v1/<appId>` segment and 404. Normalize down to the
// bare host so the SDK's path construction is correct regardless of env style.
function normalizeApiUrl(raw: string, id: string): string {
  let base = raw.replace(/\/+$/, '');
  base = base.replace(new RegExp(`/v1/${id}$`), '');
  base = base.replace(/\/v1$/, '');
  return base;
}

export const bb = createClient({
  appId,
  apiUrl: normalizeApiUrl(apiUrl, appId),
  // App access_mode is "public", so anonKey may be empty. Pass undefined rather
  // than an empty string so the SDK doesn't send a bogus Authorization header.
  anonKey: anonKey && anonKey.length > 0 ? anonKey : undefined,
});

/**
 * Unwrap a `{ data, error }` ButterbaseResponse, throwing a descriptive error
 * when the SDK reports a failure.
 */
function unwrap<T>(res: ButterbaseResponse<T>, context: string): T {
  if (res.error) {
    throw new Error(`Butterbase ${context} failed: ${res.error.message}`);
  }
  return res.data as T;
}

// ---------------------------------------------------------------------------
// Decisions
// ---------------------------------------------------------------------------

export async function insertDecision(fields: InsertDecisionFields): Promise<Decision> {
  const res = await bb
    .from<Decision>('decisions')
    .insert({
      channel_id: fields.channel_id,
      topic: fields.topic,
      value: fields.value,
      status: fields.status,
      confidence: fields.confidence,
      superseded_by: fields.superseded_by ?? null,
      source_user: fields.source_user ?? null,
      source_ts: fields.source_ts ?? null,
    })
    .select()
    .execute();

  const data = unwrap(res, 'insertDecision');
  const row = Array.isArray(data) ? data[0] : data;
  if (!row) {
    throw new Error('Butterbase insertDecision returned no row');
  }
  return row;
}

export async function getDecisions(channelId: string): Promise<Decision[]> {
  const res = await bb
    .from<Decision>('decisions')
    .select()
    .eq('channel_id', channelId)
    .order('created_at', { ascending: true })
    .execute();

  return (unwrap(res, 'getDecisions') as Decision[]) ?? [];
}

export async function markDecisionSuperseded(oldId: string, newId: string): Promise<void> {
  const res = await bb
    .from<Decision>('decisions')
    .update({ status: 'superseded', superseded_by: newId })
    .eq('id', oldId)
    .execute();

  unwrap(res, 'markDecisionSuperseded');
}

export async function markDecisionDone(channelId: string, topic: string): Promise<void> {
  // The server only supports UPDATE by single `id` path param (PATCH /table/:id);
  // filtered bulk updates 404. So find the matching active rows and update each.
  const decisions = await getDecisions(channelId);
  const targets = decisions.filter((d) => d.topic === topic && d.status === 'active');

  for (const target of targets) {
    const res = await bb
      .from<Decision>('decisions')
      .update({ status: 'done' })
      .eq('id', target.id)
      .execute();
    unwrap(res, 'markDecisionDone');
  }
}

export async function markDecisionConflict(decisionId: string): Promise<void> {
  const res = await bb
    .from<Decision>('decisions')
    .update({ status: 'conflict' })
    .eq('id', decisionId)
    .execute();

  unwrap(res, 'markDecisionConflict');
}

// ---------------------------------------------------------------------------
// GitHub repos
// ---------------------------------------------------------------------------

export async function upsertRepo(channelId: string, repoUrl: string): Promise<void> {
  // The SDK has no native upsert, and channel_id is unique, so emulate it:
  // update if a row exists, otherwise insert.
  const existing = await getRepo(channelId);

  if (existing) {
    // Update by `id` path param — the server 404s on filtered bulk updates.
    const res = await bb
      .from<GithubRepo>('github_repos')
      .update({ repo_url: repoUrl })
      .eq('id', existing.id)
      .execute();
    unwrap(res, 'upsertRepo (update)');
    return;
  }

  const res = await bb
    .from<GithubRepo>('github_repos')
    .insert({ channel_id: channelId, repo_url: repoUrl })
    .execute();
  unwrap(res, 'upsertRepo (insert)');
}

export async function getRepo(channelId: string): Promise<GithubRepo | null> {
  const res = await bb
    .from<GithubRepo>('github_repos')
    .select()
    .eq('channel_id', channelId)
    .limit(1)
    .execute();

  const rows = (unwrap(res, 'getRepo') as GithubRepo[]) ?? [];
  return rows[0] ?? null;
}

// ---------------------------------------------------------------------------
// Drift reports
// ---------------------------------------------------------------------------

export async function insertDriftReport(
  channelId: string,
  reportJson: DriftReportJson,
): Promise<DriftReport> {
  const res = await bb
    .from<DriftReport>('drift_reports')
    .insert({ channel_id: channelId, report_json: reportJson })
    .select()
    .execute();

  const data = unwrap(res, 'insertDriftReport');
  const row = Array.isArray(data) ? data[0] : data;
  if (!row) {
    throw new Error('Butterbase insertDriftReport returned no row');
  }
  return row;
}

export async function getLatestDriftReport(channelId: string): Promise<DriftReport | null> {
  const res = await bb
    .from<DriftReport>('drift_reports')
    .select()
    .eq('channel_id', channelId)
    .order('created_at', { ascending: false })
    .limit(1)
    .execute();

  const rows = (unwrap(res, 'getLatestDriftReport') as DriftReport[]) ?? [];
  return rows[0] ?? null;
}
