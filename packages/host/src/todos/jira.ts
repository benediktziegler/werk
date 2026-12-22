import type {
  TodoConnectionState,
  TodoSourceConfig,
  TodoStatusType,
} from '@n8n-werk/protocol/host-api/todos';

import type {RemoteTodoRecord, TodoAdapter} from './adapters';

/** Issues assigned to me that aren't done: the `assigned-to-me` scope. */
export const JIRA_DEFAULT_JQL =
  'assignee = currentUser() AND statusCategory != Done ORDER BY updated DESC';

const FIELDS = [
  'summary',
  'description',
  'status',
  'assignee',
  'priority',
  'labels',
  'duedate',
  'updated',
  'project',
];

const MAX_ISSUES = 100;

/** Where a secret header's value is saved, e.g. `user-key` → `JIRA_TASKS_HEADER_USER_KEY`. */
export function jiraSecretName(header: string): string {
  return `JIRA_TASKS_HEADER_${header.toUpperCase().replace(/[^A-Z0-9]/g, '_')}`;
}

/** Where the API token is saved. */
export const JIRA_TOKEN_SECRET = 'JIRA_TASKS_TOKEN';

export interface JiraDeps {
  fetch: typeof globalThis.fetch;
  /** A saved secret's value. */
  secret(name: string): string | undefined;
}

type Headers =
  | {ok: true; headers: Record<string, string>}
  | {ok: false; missing: string[]};

/** Basic `username:token` for Jira Cloud and gateways in front of it; Bearer for a Data Center personal access token. */
function authorization(username: string | undefined, token: string): string {
  return username
    ? `Basic ${Buffer.from(`${username}:${token}`).toString('base64')}`
    : `Bearer ${token}`;
}

/** The request headers: the token's Authorization first, so an explicit Authorization header wins. */
function resolveHeaders(
  config: TodoSourceConfig,
  secret: JiraDeps['secret'],
): Headers {
  const out: Record<string, string> = {};
  const missing: string[] = [];

  if (config.hasToken) {
    const token = secret(JIRA_TOKEN_SECRET);
    if (token) out.Authorization = authorization(config.username, token);
    else missing.push('API token');
  }

  for (const h of config.headers ?? []) {
    const value = h.secret ? secret(jiraSecretName(h.name)) : h.value;

    if (value) {
      // Header names are case-insensitive; fetch would join two spellings into one value.
      for (const key of Object.keys(out))
        if (key.toLowerCase() === h.name.toLowerCase()) delete out[key];
      out[h.name] = value;
    } else if (h.secret) missing.push(h.name);
  }

  return missing.length ? {ok: false, missing} : {ok: true, headers: out};
}

export function jiraConnectionState(
  config: TodoSourceConfig,
  deps: Pick<JiraDeps, 'secret'>,
): TodoConnectionState {
  if (!config.apiUrl) return 'disconnected';

  return resolveHeaders(config, deps.secret).ok ? 'connected' : 'needs-auth';
}

const ADF_BLOCKS = new Set(['paragraph', 'heading', 'blockquote', 'panel']);
const ADF_INLINE_ATTRS = new Set([
  'mention',
  'emoji',
  'inlineCard',
  'blockCard',
]);

interface AdfNode {
  type?: string;
  text?: string;
  content?: unknown[];
  attrs?: {text?: unknown; shortName?: unknown; url?: unknown};
}

/** Flattens Atlassian Document Format (Jira's rich text) to plain text. */
export function adfToText(node: unknown): string {
  if (typeof node === 'string') return node;
  if (Array.isArray(node)) return node.map(adfToText).join('');
  if (!node || typeof node !== 'object') return '';

  const n = node as AdfNode;
  const type = n.type ?? '';
  const inner = adfToText(n.content ?? []);

  if (type === 'text') return n.text ?? '';
  if (type === 'hardBreak') return '\n';
  if (ADF_INLINE_ATTRS.has(type))
    return String(n.attrs?.text ?? n.attrs?.shortName ?? n.attrs?.url ?? '');
  if (type === 'listItem') return `- ${inner.trim()}\n`;
  if (type === 'codeBlock') return `\`\`\`\n${inner}\n\`\`\`\n\n`;
  if (type === 'bulletList' || type === 'orderedList') return `${inner}\n`;
  if (ADF_BLOCKS.has(type)) return `${inner.replace(/\n+$/, '')}\n\n`;

  return inner;
}

/** Jira's status category decides the type; the name tells apart backlog and canceled. */
export function jiraStatusType(status: {
  name?: string;
  statusCategory?: {key?: string};
}): TodoStatusType {
  const name = (status.name ?? '').toLowerCase();
  const category = (status.statusCategory?.key ?? '').toLowerCase();

  if (category === 'done') {
    return /cancel|reject|won'?t|duplicate|obsolete/.test(name)
      ? 'canceled'
      : 'completed';
  }

  if (category === 'indeterminate') return 'started';
  if (name.includes('backlog') || name.includes('triage')) return 'backlog';

  return 'unstarted';
}

function siteBase(config: TodoSourceConfig): string {
  const base =
    config.siteUrl ?? config.apiUrl?.replace(/\/rest\/api\/.*$/, '') ?? '';

  return base.replace(/\/+$/, '');
}

interface JiraIssue {
  id?: string;
  key?: string;
  fields?: {
    summary?: string;
    description?: unknown;
    status?: {id?: string; name?: string; statusCategory?: {key?: string}};
    assignee?: {displayName?: string} | null;
    priority?: {name?: string} | null;
    labels?: string[];
    duedate?: string | null;
    updated?: string;
    project?: {key?: string};
  };
}

function jiraRecord(
  issue: JiraIssue,
  site: string,
  now: number,
): RemoteTodoRecord | undefined {
  const f = issue.fields ?? {};
  const externalId = issue.id ?? issue.key;
  if (!externalId || !f.summary) return undefined;

  const statusName = f.status?.name ?? 'To Do';
  const type = jiraStatusType(f.status ?? {});
  const notes = adfToText(f.description).trim();

  return {
    externalId,
    key: issue.key,
    url: issue.key && site ? `${site}/browse/${issue.key}` : undefined,
    title: f.summary,
    ...(notes ? {notes} : {}),
    remoteStatus: {
      id: f.status?.id ?? statusName.toLowerCase().replace(/\s+/g, '-'),
      label: statusName,
      type,
    },
    completed: type === 'completed' || type === 'canceled',
    remoteDue: f.duedate ?? null,
    assignee: f.assignee?.displayName ?? null,
    priority: f.priority?.name ?? null,
    team: f.project?.key ?? null,
    ...(f.labels?.length ? {labels: f.labels} : {}),
    updatedAt: (f.updated && Date.parse(f.updated)) || now,
  };
}

export interface JiraSyncResult {
  items: RemoteTodoRecord[];
  connectionState: TodoConnectionState;
  error?: string;
}

/** Reads the issues for the source's JQL scope through the Jira REST API (`POST /search/jql`). */
export async function syncJira(
  config: TodoSourceConfig,
  deps: JiraDeps,
): Promise<JiraSyncResult> {
  if (!config.apiUrl) {
    return {
      items: [],
      connectionState: 'disconnected',
      error: 'Set the Jira API URL.',
    };
  }

  const resolved = resolveHeaders(config, deps.secret);

  if (!resolved.ok) {
    return {
      items: [],
      connectionState: 'needs-auth',
      error: `Enter the value of ${resolved.missing.join(', ')}.`,
    };
  }

  const jql =
    config.scope && config.scope !== 'assigned-to-me'
      ? config.scope
      : JIRA_DEFAULT_JQL;

  let res: Response;

  try {
    res = await deps.fetch(`${config.apiUrl.replace(/\/+$/, '')}/search/jql`, {
      method: 'POST',
      headers: {
        Accept: 'application/json',
        'Content-Type': 'application/json',
        ...resolved.headers,
      },
      body: JSON.stringify({jql, maxResults: MAX_ISSUES, fields: FIELDS}),
      signal: AbortSignal.timeout(30_000),
    });
  } catch (err) {
    return {
      items: [],
      connectionState: 'error',
      error: `Couldn't reach Jira: ${err instanceof Error ? err.message : String(err)}`,
    };
  }

  if (!res.ok) {
    const detail = (await res.text().catch(() => '')).slice(0, 300);

    return {
      items: [],
      connectionState:
        res.status === 401 || res.status === 403 ? 'needs-auth' : 'error',
      error: `Jira answered ${res.status}${detail ? `: ${detail}` : ''}`,
    };
  }

  const body = (await res.json().catch(() => null)) as {
    issues?: JiraIssue[];
  } | null;

  if (!body || !Array.isArray(body.issues)) {
    return {
      items: [],
      connectionState: 'error',
      error: 'Jira sent no issue list.',
    };
  }

  const site = siteBase(config);
  const now = Date.now();
  const items = body.issues
    .map(issue => jiraRecord(issue, site, now))
    .filter((r): r is RemoteTodoRecord => r !== undefined);

  return {items, connectionState: 'connected'};
}

/** The Tasks adapter for Jira. Read-only: issues are dismissed in n8n Werk, never changed in Jira. */
export function jiraTodoAdapter(deps: JiraDeps): TodoAdapter {
  return {
    id: 'jira',
    connectionState: (_mcp, config) => jiraConnectionState(config, deps),
    sync: (_mcp, config) => syncJira(config, deps),
  };
}
