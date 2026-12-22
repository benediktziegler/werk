import assert from 'node:assert/strict';
import {describe, it} from 'node:test';

import type {TodoSourceConfig} from '@n8n-werk/protocol/host-api/todos';

import {SOURCE_META} from '../src/todos/capabilities';
import {
  adfToText,
  JIRA_DEFAULT_JQL,
  JIRA_TOKEN_SECRET,
  jiraConnectionState,
  jiraSecretName,
  jiraStatusType,
  syncJira,
} from '../src/todos/jira';

const base: TodoSourceConfig = {
  ...SOURCE_META.jira.defaultConfig,
  apiUrl: 'https://acme.atlassian.net/rest/api/3/',
};

function deps(
  respond: () => Response | Promise<Response>,
  secrets: Record<string, string> = {},
) {
  const calls: Array<{
    url: string;
    body: unknown;
    headers: Record<string, string>;
  }> = [];

  return {
    calls,
    deps: {
      fetch: (async (url: string, init: RequestInit) => {
        calls.push({
          url,
          body: JSON.parse(String(init.body)),
          headers: init.headers as Record<string, string>,
        });

        return respond();
      }) as unknown as typeof fetch,
      secret: (name: string) => secrets[name],
    },
  };
}

const ok = (body: unknown) => () =>
  new Response(JSON.stringify(body), {status: 200});

describe('jira task source', () => {
  it('is a read-only tracker that needs no MCP server', () => {
    const meta = SOURCE_META.jira;
    assert.equal(meta.label, 'Jira');
    assert.equal(meta.mcpServer, undefined);
    assert.equal(meta.capabilities.canCreate, false);
    assert.equal(meta.capabilities.canDelete, false);
    assert.equal(meta.capabilities.commentPolicy, 'none');
    assert.equal(meta.defaultConfig.enabled, false);
  });

  it('names secrets after the header', () => {
    assert.equal(jiraSecretName('user-key'), 'JIRA_TASKS_HEADER_USER_KEY');
    assert.equal(
      jiraSecretName('Authorization'),
      'JIRA_TASKS_HEADER_AUTHORIZATION',
    );
  });

  it('is connected once it has a URL and every secret header has a value', () => {
    const headers = [{name: 'Authorization', secret: true}];
    const none = {secret: () => undefined};
    const saved = {secret: () => 'Basic x'};

    assert.equal(
      jiraConnectionState(SOURCE_META.jira.defaultConfig, saved),
      'disconnected',
    );

    assert.equal(jiraConnectionState({...base, headers}, none), 'needs-auth');
    assert.equal(jiraConnectionState({...base, headers}, saved), 'connected');
    assert.equal(jiraConnectionState(base, none), 'connected');
  });

  it('searches my open issues with the headers and maps them', async () => {
    const {deps: d, calls} = deps(
      ok({
        issues: [
          {
            id: '10001',
            key: 'ARTCONXSFE-1',
            fields: {
              summary: 'Do the thing',
              description: {
                type: 'doc',
                content: [
                  {
                    type: 'paragraph',
                    content: [{type: 'text', text: 'Because'}],
                  },
                ],
              },
              status: {
                id: '3',
                name: 'In Progress',
                statusCategory: {key: 'indeterminate'},
              },
              assignee: {displayName: 'Ben'},
              priority: {name: 'High'},
              labels: ['ci'],
              duedate: '2026-12-31',
              updated: '2026-12-22T10:00:00.000+0100',
              project: {key: 'ARTCONXSFE'},
            },
          },
          {
            id: '10002',
            key: 'ARTCONXSFE-2',
            fields: {
              summary: 'Shipped',
              status: {name: 'Done', statusCategory: {key: 'done'}},
            },
          },
          {id: '10003', key: 'ARTCONXSFE-3', fields: {}},
        ],
      }),
      {JIRA_TASKS_HEADER_AUTHORIZATION: 'Basic c2VjcmV0'},
    );

    const res = await syncJira(
      {
        ...base,
        headers: [
          {name: 'Authorization', secret: true},
          {name: 'X-Team', value: 'ci'},
        ],
      },
      d,
    );

    assert.equal(
      calls[0]?.url,
      'https://acme.atlassian.net/rest/api/3/search/jql',
    );

    assert.deepEqual(calls[0]?.body, {
      jql: JIRA_DEFAULT_JQL,
      maxResults: 100,
      fields: [
        'summary',
        'description',
        'status',
        'assignee',
        'priority',
        'labels',
        'duedate',
        'updated',
        'project',
      ],
    });

    assert.equal(calls[0]?.headers.Authorization, 'Basic c2VjcmV0');
    assert.equal(calls[0]?.headers['X-Team'], 'ci');

    assert.equal(res.connectionState, 'connected');
    assert.equal(res.items.length, 2);
    assert.deepEqual(res.items[0], {
      externalId: '10001',
      key: 'ARTCONXSFE-1',
      url: 'https://acme.atlassian.net/browse/ARTCONXSFE-1',
      title: 'Do the thing',
      notes: 'Because',
      remoteStatus: {id: '3', label: 'In Progress', type: 'started'},
      completed: false,
      remoteDue: '2026-12-31',
      assignee: 'Ben',
      priority: 'High',
      team: 'ARTCONXSFE',
      labels: ['ci'],
      updatedAt: Date.parse('2026-12-22T10:00:00.000+0100'),
    });

    assert.equal(res.items[1]?.completed, true);
  });

  it('sends a custom scope as JQL and links to the site URL', async () => {
    const {deps: d, calls} = deps(
      ok({issues: [{id: '1', key: 'A-1', fields: {summary: 'x'}}]}),
    );

    const res = await syncJira(
      {
        ...base,
        apiUrl: 'https://gw.example.com/vira-cloud/rest/api/3',
        siteUrl: 'https://acme.atlassian.net/',
        scope: 'project = A',
      },
      d,
    );

    const body = calls[0]?.body as {jql?: string} | undefined;
    assert.equal(body?.jql, 'project = A');

    assert.equal(res.items[0]?.url, 'https://acme.atlassian.net/browse/A-1');
  });

  it('asks for the URL or a missing secret before calling Jira', async () => {
    const {deps: d, calls} = deps(ok({issues: []}));

    assert.equal(
      (await syncJira(SOURCE_META.jira.defaultConfig, d)).connectionState,
      'disconnected',
    );

    const missing = await syncJira(
      {...base, headers: [{name: 'user-key', secret: true}]},
      d,
    );

    assert.equal(missing.connectionState, 'needs-auth');
    assert.match(missing.error ?? '', /user-key/);
    assert.equal(calls.length, 0);
  });

  it('reports rejected credentials, server errors and network failures', async () => {
    const denied = await syncJira(
      base,
      deps(() => new Response('nope', {status: 401})).deps,
    );

    assert.equal(denied.connectionState, 'needs-auth');
    assert.match(denied.error ?? '', /401/);

    const broken = await syncJira(
      base,
      deps(() => new Response('', {status: 500})).deps,
    );

    assert.equal(broken.connectionState, 'error');

    const offline = await syncJira(
      base,
      deps(() => Promise.reject(new Error('ENOTFOUND'))).deps,
    );

    assert.equal(offline.connectionState, 'error');
    assert.match(offline.error ?? '', /ENOTFOUND/);

    const odd = await syncJira(base, deps(ok({nothing: true})).deps);
    assert.equal(odd.connectionState, 'error');
  });

  it('builds Basic auth from the email and token', async () => {
    const {deps: d, calls} = deps(ok({issues: []}), {
      [JIRA_TOKEN_SECRET]: 'tok123',
    });

    const res = await syncJira(
      {...base, username: 'me@acme.com', hasToken: true},
      d,
    );

    assert.equal(res.connectionState, 'connected');
    assert.equal(
      calls[0]?.headers.Authorization,
      `Basic ${Buffer.from('me@acme.com:tok123').toString('base64')}`,
    );
  });

  it('sends the token as Bearer without a username', async () => {
    const {deps: d, calls} = deps(ok({issues: []}), {
      [JIRA_TOKEN_SECRET]: 'pat-1',
    });

    await syncJira({...base, hasToken: true}, d);
    assert.equal(calls[0]?.headers.Authorization, 'Bearer pat-1');
  });

  it('needs sign-in when the saved token is gone', async () => {
    const {deps: d, calls} = deps(ok({issues: []}));
    const config = {...base, username: 'me@acme.com', hasToken: true};

    assert.equal(jiraConnectionState(config, d), 'needs-auth');

    const res = await syncJira(config, d);
    assert.equal(res.connectionState, 'needs-auth');
    assert.match(res.error ?? '', /API token/);
    assert.equal(calls.length, 0);
  });

  it('lets an Authorization header replace the token, in any case', async () => {
    const {deps: d, calls} = deps(ok({issues: []}), {
      [JIRA_TOKEN_SECRET]: 'tok123',
    });

    await syncJira(
      {
        ...base,
        username: 'me@acme.com',
        hasToken: true,
        headers: [{name: 'authorization', value: 'Bearer explicit'}],
      },
      d,
    );

    const headers = calls[0]?.headers ?? {};
    assert.equal(headers.authorization, 'Bearer explicit');
    assert.equal(headers.Authorization, undefined);
  });

  it('maps status categories', () => {
    const s = (name: string, key: string) =>
      jiraStatusType({name, statusCategory: {key}});

    assert.equal(s('To Do', 'new'), 'unstarted');
    assert.equal(s('Backlog', 'new'), 'backlog');
    assert.equal(s('In Review', 'indeterminate'), 'started');
    assert.equal(s('Done', 'done'), 'completed');
    assert.equal(s("Won't Do", 'done'), 'canceled');
  });

  it('flattens rich text', () => {
    assert.equal(
      adfToText({
        type: 'doc',
        content: [
          {type: 'paragraph', content: [{type: 'text', text: 'Hi'}]},
          {
            type: 'bulletList',
            content: [
              {
                type: 'listItem',
                content: [
                  {type: 'paragraph', content: [{type: 'text', text: 'a'}]},
                ],
              },
            ],
          },
        ],
      }).trim(),
      'Hi\n\n- a',
    );

    assert.equal(adfToText(null), '');
  });
});
