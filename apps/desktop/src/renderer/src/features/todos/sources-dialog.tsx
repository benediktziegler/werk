import type {
  TodoSourceId,
  TodoSourceStatus,
  TodoSourceUpdateInput,
} from '@n8n-werk/protocol/host-api/todos';
import {useState} from 'react';

import {SourceIcon} from '@/components/source-icons';
import {Button} from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import {useMcpView} from '@/features/mcp';

function SettingRow({
  label,
  hint,
  children,
}: {
  label: string;
  hint?: string;
  children: React.ReactNode;
}) {
  return (
    <div className="flex items-center justify-between gap-4 py-1.5">
      <div className="min-w-0">
        <div className="text-[12px] font-medium text-ink">{label}</div>
        {hint && <div className="text-[11px] text-muted-soft">{hint}</div>}
      </div>
      <div className="shrink-0">{children}</div>
    </div>
  );
}

/** What the last check against Jira said: issues found, or Jira's own error. */
function JiraCheck({src}: {src: TodoSourceStatus}) {
  if (!src.config.apiUrl) return null;

  if (src.error) {
    return <output className="text-[11px] text-rose-400">{src.error}</output>;
  }

  if (src.itemCount === undefined) return null;

  const found =
    src.itemCount === 1 ? 'Found 1 issue' : `Found ${src.itemCount} issues`;

  return (
    <output className="text-[11px] text-emerald-400">
      Jira accepted the sign-in. {found}.{' '}
      <span className="text-muted-soft">
        {src.config.enabled
          ? 'Issues without a due date are under All and Jira, not Today or This week.'
          : 'Turn the source on to show them in Tasks.'}
      </span>
    </output>
  );
}

const fieldClass =
  'rounded-md border border-hairline bg-surface px-2 py-1 text-[11px] text-ink outline-none focus:border-cta';

interface HeaderRow {
  name: string;
  value: string;
  secret: boolean;
  /** A secret whose value is already saved; an empty value keeps it. */
  saved: boolean;
}

/**
 * Jira is read through its REST API: the API URL (Jira Cloud or a gateway in front of it), where issue links point,
 * the JQL, and extra headers. A secret header's value goes to the encrypted secret store and is never shown again.
 */
function JiraSettings({
  src,
  onUpdateSource,
}: {
  src: TodoSourceStatus;
  onUpdateSource: (input: TodoSourceUpdateInput) => Promise<TodoSourceStatus>;
}) {
  const [apiUrl, setApiUrl] = useState(src.config.apiUrl ?? '');
  const [siteUrl, setSiteUrl] = useState(src.config.siteUrl ?? '');
  const [username, setUsername] = useState(src.config.username ?? '');
  const [token, setToken] = useState('');
  const [hasToken, setHasToken] = useState(Boolean(src.config.hasToken));
  /** The saved token is removed on the next save. */
  const [dropToken, setDropToken] = useState(false);
  const [jql, setJql] = useState(
    src.config.scope === 'assigned-to-me' ? '' : (src.config.scope ?? ''),
  );

  const [rows, setRows] = useState<HeaderRow[]>(() =>
    (src.config.headers ?? []).map(h => ({
      name: h.name,
      value: h.secret ? '' : (h.value ?? ''),
      secret: Boolean(h.secret),
      saved: Boolean(h.secret),
    })),
  );

  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const setRow = (i: number, patch: Partial<HeaderRow>) =>
    setRows(rs => rs.map((r, j) => (j === i ? {...r, ...patch} : r)));

  /** A typed token replaces the saved one, Remove deletes it, and an empty field keeps it. */
  const tokenUpdate = (): Pick<TodoSourceUpdateInput, 'token'> => {
    if (token) return {token};
    if (dropToken) return {token: null};

    return {};
  };

  const save = async () => {
    setSaving(true);
    setError(null);

    try {
      const next = await onUpdateSource({
        id: 'jira',
        apiUrl: apiUrl.trim() || null,
        siteUrl: siteUrl.trim() || null,
        username: username.trim() || null,
        ...tokenUpdate(),
        scope: jql.trim() || 'assigned-to-me',
        headers: rows
          .filter(r => r.name.trim())
          .map(r => ({
            name: r.name.trim(),
            secret: r.secret,
            ...(r.value ? {value: r.value} : {}),
          })),
      });

      setToken('');
      setDropToken(false);
      setHasToken(Boolean(next.config.hasToken));
      setRows(
        (next.config.headers ?? []).map(h => ({
          name: h.name,
          value: h.secret ? '' : (h.value ?? ''),
          secret: Boolean(h.secret),
          saved: Boolean(h.secret),
        })),
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-1">
      <SettingRow
        label="API URL"
        hint="Jira REST API, or a gateway in front of it"
      >
        <input
          type="url"
          aria-label="Jira API URL"
          value={apiUrl}
          onChange={e => setApiUrl(e.target.value)}
          placeholder="https://acme.atlassian.net/rest/api/3"
          className={`w-72 ${fieldClass}`}
        />
      </SettingRow>
      <SettingRow label="Site URL" hint="Where issue links open; optional">
        <input
          type="url"
          aria-label="Jira site URL"
          value={siteUrl}
          onChange={e => setSiteUrl(e.target.value)}
          placeholder="https://acme.atlassian.net"
          className={`w-72 ${fieldClass}`}
        />
      </SettingRow>
      <SettingRow
        label="Issues to include"
        hint="A JQL query; blank for my open issues"
      >
        <input
          type="text"
          aria-label="Jira JQL"
          value={jql}
          onChange={e => setJql(e.target.value)}
          placeholder="assignee = currentUser()"
          className={`w-72 ${fieldClass}`}
        />
      </SettingRow>

      <SettingRow
        label="Email or username"
        hint="With a token: Basic auth (Jira Cloud). Blank: Bearer token"
      >
        <input
          type="text"
          aria-label="Jira email or username"
          value={username}
          onChange={e => setUsername(e.target.value)}
          placeholder="you@company.com"
          autoComplete="off"
          className={`w-72 ${fieldClass}`}
        />
      </SettingRow>
      <SettingRow
        label="API token"
        hint="Stored encrypted and never shown again"
      >
        <div className="flex w-72 items-center gap-1.5">
          <input
            type="password"
            aria-label="Jira API token"
            value={token}
            onChange={e => {
              setToken(e.target.value);
              setDropToken(false);
            }}
            placeholder={
              hasToken && !dropToken ? 'Saved, type to replace' : 'API token'
            }
            autoComplete="off"
            className={`min-w-0 flex-1 ${fieldClass}`}
          />
          {hasToken && !dropToken && (
            <Button
              size="xs"
              variant="ghost"
              aria-label="Remove Jira API token"
              onClick={() => {
                setToken('');
                setDropToken(true);
              }}
            >
              Remove
            </Button>
          )}
        </div>
      </SettingRow>

      <div className="py-1.5">
        <div className="text-[12px] font-medium text-ink">Headers</div>
        <div className="mb-1.5 text-[11px] text-muted-soft">
          Extra headers sent with every request, e.g. a gateway key. One named
          Authorization replaces the token's. Secret values are stored encrypted
          and never shown again.
        </div>
        <div className="space-y-1.5">
          {rows.map((row, i) => (
            <div key={i} className="flex items-center gap-1.5">
              <input
                type="text"
                aria-label={`Header ${i + 1} name`}
                value={row.name}
                onChange={e => setRow(i, {name: e.target.value})}
                placeholder="Authorization"
                className={`w-36 ${fieldClass}`}
              />
              <input
                type={row.secret ? 'password' : 'text'}
                aria-label={`Header ${i + 1} value`}
                value={row.value}
                onChange={e => setRow(i, {value: e.target.value})}
                placeholder={row.saved ? 'Saved, type to replace' : 'Value'}
                autoComplete="off"
                className={`min-w-0 flex-1 ${fieldClass}`}
              />
              <label className="flex shrink-0 items-center gap-1 text-[11px] text-muted-ink">
                <input
                  type="checkbox"
                  checked={row.secret}
                  onChange={e =>
                    setRow(i, {secret: e.target.checked, saved: false})
                  }
                />
                Secret
              </label>
              <Button
                size="xs"
                variant="ghost"
                aria-label={`Remove header ${i + 1}`}
                onClick={() => setRows(rs => rs.filter((_, j) => j !== i))}
              >
                Remove
              </Button>
            </div>
          ))}
          <Button
            size="xs"
            variant="outline"
            onClick={() =>
              setRows(rs => [
                ...rs,
                {name: '', value: '', secret: false, saved: false},
              ])
            }
          >
            Add header
          </Button>
        </div>
      </div>

      {error && <div className="text-[11px] text-rose-400">{error}</div>}
      {!error && <JiraCheck src={src} />}

      <div className="flex justify-end pt-1">
        <Button size="xs" onClick={() => void save()} disabled={saving}>
          {saving ? 'Saving…' : 'Save Jira settings'}
        </Button>
      </div>
    </div>
  );
}

function Segmented({
  options,
  value,
  onChange,
}: {
  options: Array<{value: string; label: string}>;
  value: string;
  onChange: (value: string) => void;
}) {
  return (
    <div className="inline-flex rounded-md border border-hairline bg-surface p-0.5">
      {options.map(opt => {
        const active = opt.value === value;

        return (
          <button
            key={opt.value}
            type="button"
            onClick={() => onChange(opt.value)}
            className={`rounded px-2 py-0.5 text-[11px] font-medium transition-colors ${
              active
                ? 'bg-surface-card text-ink shadow-xs'
                : 'text-muted-ink hover:text-ink'
            }`}
          >
            {opt.label}
          </button>
        );
      })}
    </div>
  );
}

function TogglePill({
  checked,
  disabled,
  onChange,
}: {
  checked: boolean;
  disabled?: boolean;
  onChange: (next: boolean) => void;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      disabled={disabled}
      onClick={() => onChange(!checked)}
      className={`relative inline-flex h-5 w-9 shrink-0 items-center rounded-full transition-colors disabled:opacity-40 ${
        checked ? 'bg-cta' : 'bg-surface-strong ring-1 ring-hairline-strong'
      }`}
    >
      <span
        className={`inline-block h-3.5 w-3.5 rounded-full transition-transform ${
          checked ? 'translate-x-4.5 bg-on-cta' : 'translate-x-0.5 bg-muted-ink'
        }`}
      />
    </button>
  );
}

function sourceSubtitle(src: TodoSourceStatus): string {
  switch (src.id) {
    case 'local':
      return 'Stored locally in n8n Werk. Always available.';
    case 'todoist':
      return 'Two-way sync for tasks, due dates, and completion.';
    case 'reminders':
      return 'Syncs lists from Apple Reminders on this Mac.';
    case 'linear':
      return 'Brings your assigned issues into Tasks with workflow status.';
    case 'github':
      return 'Pulls open issues and PR reviews into your list.';
    case 'notion':
      return 'Shows pages from your Notion workspace and updates status.';
    case 'gmail':
      return 'Triage starred threads and save reply drafts from n8n Werk.';
    case 'jira':
      return src.config.apiUrl
        ? 'Brings your Jira issues into Tasks. Read-only.'
        : 'Open Options to set the Jira API URL and headers.';
  }
}

function statusPill(src: TodoSourceStatus): {
  label: string;
  tone: string;
} {
  switch (src.connectionState) {
    case 'built-in':
      return {label: 'Built-in', tone: 'text-muted-ink bg-surface'};
    case 'connected':
      return {label: 'Connected', tone: 'text-emerald-400 bg-emerald-500/10'};
    case 'needs-auth':
      return {label: 'Needs sign-in', tone: 'text-warning-ink bg-warning-soft'};
    case 'error':
      return {label: 'Sync error', tone: 'text-rose-400 bg-rose-500/10'};
    case 'unavailable':
      return {label: 'Mac only', tone: 'text-muted-soft bg-surface'};
    default:
      return {label: 'Not connected', tone: 'text-muted-soft bg-surface'};
  }
}

export function SourcesDialog({
  open,
  onOpenChange,
  sources,
  onUpdateSource,
  onSync,
  onOpenMcpSettings,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  sources: TodoSourceStatus[];
  onUpdateSource: (input: TodoSourceUpdateInput) => Promise<TodoSourceStatus>;
  onSync: (source?: TodoSourceId) => Promise<void>;
  onOpenMcpSettings: () => void;
}) {
  const [expanded, setExpanded] = useState<TodoSourceId | null>(null);
  const {run: runMcp} = useMcpView();

  const handleSignIn = (serverName: string) => {
    void runMcp({type: 'mcp.signIn', name: serverName});
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-[580px]">
        <DialogHeader>
          <DialogTitle>Task sources</DialogTitle>
          <DialogDescription>
            Choose which apps appear in Tasks and how n8n Werk syncs with them.
          </DialogDescription>
        </DialogHeader>

        <div className="flex max-h-[60vh] flex-col divide-y divide-hairline overflow-y-auto rounded-lg border border-hairline bg-surface-card">
          {sources.map(src => {
            const pill = statusPill(src);
            const isOpen = expanded === src.id;
            const isLocal = src.id === 'local';
            const canToggle = !isLocal && src.connectionState !== 'unavailable';

            return (
              <div key={src.id} className="px-3.5 py-3">
                <div className="flex items-center justify-between gap-3">
                  <div className="flex min-w-0 items-center gap-2.5">
                    <div className="flex h-7 w-7 shrink-0 items-center justify-center rounded-md border border-hairline bg-surface text-ink">
                      <SourceIcon source={src.id} size={15} />
                    </div>
                    <div className="min-w-0">
                      <div className="flex items-center gap-2">
                        <span className="text-[13px] font-medium text-ink">
                          {src.label}
                        </span>
                        <span
                          className={`rounded-full px-1.5 py-0.5 text-[10px] font-medium ${pill.tone}`}
                        >
                          {pill.label}
                        </span>
                      </div>
                      <div className="truncate text-[11px] text-muted-ink">
                        {src.error ? src.error : sourceSubtitle(src)}
                      </div>
                    </div>
                  </div>

                  <div className="flex shrink-0 items-center gap-2">
                    {src.connectionState === 'needs-auth' && src.mcpServer && (
                      <Button
                        size="xs"
                        variant="outline"
                        onClick={() => handleSignIn(src.mcpServer!)}
                      >
                        Sign in
                      </Button>
                    )}

                    {src.connectionState === 'disconnected' &&
                      src.mcpServer && (
                        <Button
                          size="xs"
                          variant="outline"
                          onClick={() => {
                            onOpenChange(false);
                            onOpenMcpSettings();
                          }}
                        >
                          Connect
                        </Button>
                      )}

                    {!isLocal && (src.connected || src.id === 'jira') && (
                      <Button
                        size="xs"
                        variant="ghost"
                        onClick={() => setExpanded(isOpen ? null : src.id)}
                      >
                        {isOpen ? 'Hide' : 'Options'}
                      </Button>
                    )}

                    {canToggle && (src.connected || src.id === 'reminders') && (
                      <TogglePill
                        checked={src.config.enabled}
                        onChange={next =>
                          void onUpdateSource({id: src.id, enabled: next})
                        }
                      />
                    )}
                  </div>
                </div>

                {isOpen && !isLocal && (
                  <div className="mt-3 space-y-1 border-t border-hairline/70 pt-2.5">
                    {src.id === 'linear' && (
                      <>
                        <SettingRow
                          label="Issues to include"
                          hint="Which issues n8n Werk pulls into Tasks"
                        >
                          <Segmented
                            value={src.config.scope ?? 'assigned-to-me'}
                            options={[
                              {
                                value: 'assigned-to-me',
                                label: 'Assigned to me',
                              },
                              {value: 'all', label: 'All team issues'},
                            ]}
                            onChange={scope =>
                              void onUpdateSource({id: 'linear', scope})
                            }
                          />
                        </SettingRow>
                        <SettingRow
                          label="Comments"
                          hint="Team updates always preview before posting"
                        >
                          <span className="text-[11px] text-muted-ink">
                            Draft before posting
                          </span>
                        </SettingRow>
                      </>
                    )}

                    {src.id === 'todoist' && (
                      <>
                        <SettingRow
                          label="Tasks to include"
                          hint="Sync all tasks or a specific filter"
                        >
                          <Segmented
                            value={src.config.scope ?? 'all'}
                            options={[
                              {value: 'all', label: 'All tasks'},
                              {value: 'today', label: 'Today'},
                            ]}
                            onChange={scope =>
                              void onUpdateSource({id: 'todoist', scope})
                            }
                          />
                        </SettingRow>
                        <SettingRow
                          label="Thread summaries"
                          hint="How n8n Werk posts progress back to Todoist"
                        >
                          <Segmented
                            value={src.config.commentMode ?? 'manual'}
                            options={[
                              {value: 'manual', label: 'Ask first'},
                              {value: 'auto', label: 'Post automatically'},
                            ]}
                            onChange={commentMode =>
                              void onUpdateSource({
                                id: 'todoist',
                                commentMode: commentMode as 'manual' | 'auto',
                              })
                            }
                          />
                        </SettingRow>
                      </>
                    )}

                    {src.id === 'github' && (
                      <SettingRow
                        label="Items to include"
                        hint="Pull requests and issues shown in Tasks"
                      >
                        <Segmented
                          value={src.config.scope ?? 'review-and-assigned'}
                          options={[
                            {
                              value: 'review-and-assigned',
                              label: 'Reviews & assigned',
                            },
                            {value: 'assigned-to-me', label: 'Assigned only'},
                          ]}
                          onChange={scope =>
                            void onUpdateSource({id: 'github', scope})
                          }
                        />
                      </SettingRow>
                    )}

                    {src.id === 'notion' && (
                      <SettingRow
                        label="Search filter"
                        hint="Pages matching this query appear in Tasks"
                      >
                        <input
                          type="text"
                          defaultValue={src.config.scope ?? 'assigned-to-me'}
                          onBlur={e =>
                            void onUpdateSource({
                              id: 'notion',
                              scope: e.target.value.trim() || 'assigned-to-me',
                            })
                          }
                          className="w-44 rounded-md border border-hairline bg-surface px-2 py-1 text-[11px] text-ink outline-none focus:border-cta"
                        />
                      </SettingRow>
                    )}

                    {src.id === 'gmail' && (
                      <SettingRow
                        label="Threads to include"
                        hint="Gmail search query used for triage"
                      >
                        <Segmented
                          value={src.config.scope ?? 'is:starred'}
                          options={[
                            {value: 'is:starred', label: 'Starred'},
                            {value: 'label:todo', label: 'Label: todo'},
                          ]}
                          onChange={scope =>
                            void onUpdateSource({id: 'gmail', scope})
                          }
                        />
                      </SettingRow>
                    )}

                    {src.id === 'jira' && (
                      <JiraSettings src={src} onUpdateSource={onUpdateSource} />
                    )}

                    {src.id === 'reminders' && (
                      <SettingRow
                        label="List name"
                        hint="Leave blank to include all lists"
                      >
                        <input
                          type="text"
                          defaultValue={src.config.defaultList ?? ''}
                          placeholder="All lists"
                          onBlur={e =>
                            void onUpdateSource({
                              id: 'reminders',
                              defaultList: e.target.value.trim() || null,
                            })
                          }
                          className="w-40 rounded-md border border-hairline bg-surface px-2 py-1 text-[11px] text-ink outline-none focus:border-cta"
                        />
                      </SettingRow>
                    )}

                    <div className="flex justify-end pt-1">
                      <Button
                        size="xs"
                        variant="outline"
                        onClick={() => void onSync(src.id)}
                      >
                        Sync now
                      </Button>
                    </div>
                  </div>
                )}
              </div>
            );
          })}
        </div>

        <DialogFooter>
          <Button
            size="sm"
            variant="outline"
            onClick={() => {
              onOpenChange(false);
              onOpenMcpSettings();
            }}
          >
            MCP settings
          </Button>
          <Button size="sm" onClick={() => onOpenChange(false)}>
            Done
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
