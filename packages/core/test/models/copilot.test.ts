import assert from 'node:assert/strict';
import {test} from 'node:test';

import {discoverCopilotModels} from '../../src/index.ts';
import {parseCatalog} from '../../src/intelligence/models/catalog.ts';

const model = (name: string, release: string) => ({
  name,
  tool_call: true,
  release_date: release,
  limit: {context: 200_000, output: 32_000},
  modalities: {input: ['text'], output: ['text']},
});

const catalog = parseCatalog({
  'github-copilot': {
    id: 'github-copilot',
    name: 'GitHub Copilot',
    npm: '@ai-sdk/openai-compatible',
    api: 'https://api.githubcopilot.com',
    env: ['COPILOT_GITHUB_TOKEN'],
    models: {
      'claude-opus-5.6': model('Claude Opus 5.6', '2026-12-21'),
      'claude-sonnet-5.5': model('Claude Sonnet 5.5', '2026-10-01'),
      'gpt-6-sol': model('GPT 6 Sol', '2026-09-01'),
      'claude-opus-5': model('Claude Opus 5', '2026-08-01'),
    },
  },
});

const listing = (data: unknown, status = 200) =>
  (async () => Response.json({data}, {status})) as unknown as typeof fetch;

test('Copilot discovery keeps picker-enabled chat models the account can call, with the API each needs', async () => {
  let seen:
    | {url: string; auth: string | null; integration: string | null}
    | undefined;

  const models = await discoverCopilotModels(
    'https://api.githubcopilot.com/',
    'gho_test',
    catalog,
    {
      fetch: (async (url: string, init: RequestInit) => {
        const headers = new Headers(init.headers);
        seen = {
          url,
          auth: headers.get('authorization'),
          integration: headers.get('copilot-integration-id'),
        };

        return Response.json({
          data: [
            {
              id: 'claude-sonnet-5.5',
              model_picker_enabled: true,
              supported_endpoints: ['/v1/messages', '/chat/completions'],
            },
            // `/responses`-only: kept, and marked for the Responses adapter.
            {
              id: 'gpt-6-sol',
              model_picker_enabled: true,
              supported_endpoints: ['/responses', 'ws:/responses'],
            },
            // Neither chat completions nor responses: no adapter here can call it.
            {
              id: 'claude-opus-5.6',
              model_picker_enabled: true,
              supported_endpoints: ['/v1/messages'],
            },
            // Hidden from the picker.
            {
              id: 'claude-opus-5',
              model_picker_enabled: false,
              supported_endpoints: ['/chat/completions'],
            },
            // Not offered to this account at all.
            {id: 'text-embedding-3-small'},
          ],
        });
      }) as unknown as typeof fetch,
    },
  );

  assert.deepEqual(
    models.map(m => [m.id, m.responsesOnly]),
    [
      ['claude-sonnet-5.5', false],
      ['gpt-6-sol', true],
    ],
  );

  assert.deepEqual(seen, {
    url: 'https://api.githubcopilot.com/models',
    auth: 'Bearer gho_test',
    // Without it Copilot lists the models of its CLI integration, which leaves out e.g. Gemini.
    integration: 'vscode-chat',
  });
});

test('Copilot discovery explains a rejected token', async () => {
  await assert.rejects(
    discoverCopilotModels('https://api.githubcopilot.com', 'ghp_x', catalog, {
      fetch: listing([], 401),
    }),
    /personal access tokens aren't supported/i,
  );

  await assert.rejects(
    discoverCopilotModels('https://api.githubcopilot.com', 'gho_x', catalog, {
      fetch: listing([], 500),
    }),
    /HTTP 500/,
  );
});

test('Copilot discovery never sends the token over plain HTTP', async () => {
  await assert.rejects(
    discoverCopilotModels('http://api.githubcopilot.com', 'gho_x', catalog, {
      fetch: listing([]),
    }),
    /https/,
  );
});
