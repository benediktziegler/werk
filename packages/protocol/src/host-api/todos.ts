import {z} from 'zod';

import {Id} from './inputs.ts';
import {WorkflowStatusType} from './workflow-status.ts';

export const TodoSourceId = z.enum([
  'local',
  'todoist',
  'reminders',
  'linear',
  'github',
  'notion',
  'gmail',
  'jira',
]);
export type TodoSourceId = z.infer<typeof TodoSourceId>;

export const TodoArchetype = z.enum(['personal', 'tracker', 'triage']);
export type TodoArchetype = z.infer<typeof TodoArchetype>;

export const TodoCompletionMode = z.enum(['checkbox', 'workflow', 'dismiss']);
export type TodoCompletionMode = z.infer<typeof TodoCompletionMode>;

export const TodoStatusType = WorkflowStatusType;
export type TodoStatusType = WorkflowStatusType;

export interface TodoStatusOption {
  id: string;
  label: string;
  type: TodoStatusType;
}

export interface TodoCapabilities {
  archetype: TodoArchetype;
  completionMode: TodoCompletionMode;
  syncsWhen: boolean;
  editableFields: {
    title: boolean;
    notes: boolean;
  };
  canCreate: boolean;
  canDelete: boolean;
  commentPolicy: 'none' | 'draft-then-post' | 'auto-optional';
  checklistMode: 'synced' | 'local-only';
  statusOptions?: TodoStatusOption[];
}

export const TodoChecklistItem = z.object({
  id: z.string().min(1).max(120),
  text: z.string().max(1000),
  done: z.boolean(),
});
export type TodoChecklistItem = z.infer<typeof TodoChecklistItem>;

export type TodoThreadState =
  | 'none'
  | 'running'
  | 'needs-input'
  | 'review'
  | 'done'
  | 'failed';

export interface TodoLinkedThread {
  id: string;
  projectId: string;
  title: string;
  status: 'idle' | 'running' | 'waiting';
  state: TodoThreadState;
  hasWorktree: boolean;
  summary?: string;
  updatedAt: number;
}

export interface TodoItem {
  id: string;
  source: TodoSourceId;
  externalId?: string;
  key?: string;
  url?: string;
  title: string;
  notes?: string;
  remoteStatus?: TodoStatusOption;
  completed: boolean;
  dismissed?: boolean;
  /** 'today' | 'tomorrow' | YYYY-MM-DD | null */
  plannedFor: string | null;
  remoteDue?: string | null;
  assignee?: string | null;
  priority?: string | null;
  team?: string | null;
  labels?: string[];
  projectId?: string | null;
  checklist: TodoChecklistItem[];
  linkedThreadId?: string | null;
  thread?: TodoLinkedThread | null;
  capabilities: TodoCapabilities;
  createdAt: number;
  updatedAt: number;
}

/** An HTTP header a REST source (Jira) sends. A secret one keeps only its name here; its value is in the secret store. */
export interface TodoSourceHeader {
  name: string;
  value?: string;
  secret?: boolean;
}

export interface TodoSourceConfig {
  id: TodoSourceId;
  enabled: boolean;
  mcpServer?: string;
  scope?: string;
  commentMode?: 'manual' | 'auto';
  autoRunSection?: string | null;
  defaultList?: string | null;
  /** Jira: REST API base, e.g. `https://acme.atlassian.net/rest/api/3` or a gateway in front of it. */
  apiUrl?: string;
  /** Jira: where `/browse/<KEY>` links point; defaults to the API URL without `/rest/api/...`. */
  siteUrl?: string;
  /** Jira: with a saved token, sent as Basic `username:token` (Jira Cloud); without a username, as a Bearer token. */
  username?: string;
  /** Jira: a token is saved in the secret store. The token itself never leaves the host. */
  hasToken?: boolean;
  headers?: TodoSourceHeader[];
}

export type TodoConnectionState =
  | 'built-in'
  | 'connected'
  | 'disconnected'
  | 'needs-auth'
  | 'error'
  | 'unavailable';

export interface TodoSourceStatus {
  id: TodoSourceId;
  label: string;
  archetype: TodoArchetype;
  connected: boolean;
  connectionState: TodoConnectionState;
  mcpServer?: string;
  lastSyncedAt?: number;
  error?: string;
  /** How many items the last successful sync brought in. */
  itemCount?: number;
  config: TodoSourceConfig;
  capabilities: TodoCapabilities;
}

export interface TodosSnapshot {
  tasks: TodoItem[];
  sources: TodoSourceStatus[];
  syncing: boolean;
  lastSyncedAt?: number;
}

export const TodoCreateInput = z.object({
  title: z.string().trim().min(1).max(1000),
  notes: z.string().max(20_000).optional(),
  source: TodoSourceId.optional(),
  plannedFor: z.string().max(40).nullable().optional(),
  projectId: Id.nullable().optional(),
  runInLoop: z.boolean().optional(),
});
export type TodoCreateInput = z.infer<typeof TodoCreateInput>;

export const TodoUpdateInput = z.object({
  id: z.string().min(1).max(300),
  title: z.string().trim().min(1).max(1000).optional(),
  notes: z.string().max(20_000).optional(),
  plannedFor: z.string().max(40).nullable().optional(),
  projectId: Id.nullable().optional(),
  completed: z.boolean().optional(),
  statusId: z.string().min(1).max(200).optional(),
  dismissed: z.boolean().optional(),
  checklist: z.array(TodoChecklistItem).max(200).optional(),
});
export type TodoUpdateInput = z.infer<typeof TodoUpdateInput>;

const HttpUrl = z
  .string()
  .max(500)
  .regex(/^https?:\/\/[^\s]+$/, 'Use an http(s) URL.');

/** An HTTP header name (RFC 9110 token), short enough to key a saved secret. */
export const TodoHeaderName = z
  .string()
  .regex(/^[!#$%&'*+.^_`|~0-9A-Za-z-]{1,64}$/, 'Not a valid header name.');

export const TodoSourceUpdateInput = z.object({
  id: TodoSourceId,
  enabled: z.boolean().optional(),
  scope: z.string().max(200).optional(),
  commentMode: z.enum(['manual', 'auto']).optional(),
  autoRunSection: z.string().max(200).nullable().optional(),
  defaultList: z.string().max(200).nullable().optional(),
  /** Null clears it. */
  apiUrl: HttpUrl.nullable().optional(),
  siteUrl: HttpUrl.nullable().optional(),
  /** Null clears it. */
  username: z.string().max(200).nullable().optional(),
  /** Saves the API token; null deletes it, absent keeps the saved one. */
  token: z.string().max(10_000).nullable().optional(),
  /**
   * Replaces the whole list. A secret header with a value saves that value; one without keeps the saved value.
   */
  headers: z
    .array(
      z.object({
        name: TodoHeaderName,
        value: z.string().max(10_000).optional(),
        secret: z.boolean().optional(),
      }),
    )
    .max(20)
    .optional(),
});
export type TodoSourceUpdateInput = z.infer<typeof TodoSourceUpdateInput>;

export interface TodoPostCommentResult {
  ok: boolean;
  error?: string;
}
