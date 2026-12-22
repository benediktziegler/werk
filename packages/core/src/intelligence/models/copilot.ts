import {baseURLProblem, type Catalog, type CatalogModel} from './catalog.ts';

export const COPILOT_PROVIDER_ID = 'github-copilot';

/**
 * The Copilot models this account can call through the OpenAI-compatible adapter: the catalog lists every model
 * Copilot has, but a given account or token only gets some, and many are `/responses` or `/v1/messages` only.
 * Asks Copilot's own `/models` list which are picker-enabled chat models, and returns their catalog entries.
 */
export async function discoverCopilotModels(
  baseURL: string,
  apiKey: string,
  catalog: Catalog,
  opts: {fetch?: typeof fetch; timeoutMs?: number} = {},
): Promise<CatalogModel[]> {
  const problem = baseURLProblem(baseURL);
  if (problem) throw new Error(problem);

  const doFetch = opts.fetch ?? fetch;
  let res: Response;

  try {
    res = await doFetch(`${baseURL.replace(/\/+$/, '')}/models`, {
      method: 'GET',
      headers: {Authorization: `Bearer ${apiKey}`, Accept: 'application/json'},
      signal: AbortSignal.timeout(opts.timeoutMs ?? 10_000),
    });
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Network error';
    throw new Error(`Could not reach GitHub Copilot: ${msg}`);
  }

  if (res.status === 401 || res.status === 403) {
    throw new Error(
      "GitHub Copilot didn't accept this token. Use a GitHub OAuth token from an account with Copilot (e.g. `gh auth token`); personal access tokens aren't supported.",
    );
  }

  if (!res.ok) throw new Error(`GitHub Copilot returned HTTP ${res.status}.`);

  let payload: unknown;

  try {
    payload = await res.json();
  } catch {
    throw new Error('GitHub Copilot returned an invalid model list.');
  }

  const list =
    payload &&
    typeof payload === 'object' &&
    Array.isArray((payload as {data?: unknown}).data)
      ? (payload as {data: unknown[]}).data
      : [];

  const usable = new Set<string>();

  for (const item of list) {
    if (!item || typeof item !== 'object') continue;
    const {id, model_picker_enabled, supported_endpoints} = item as {
      id?: unknown;
      model_picker_enabled?: unknown;
      supported_endpoints?: unknown;
    };

    if (typeof id !== 'string' || model_picker_enabled === false) continue;

    if (
      Array.isArray(supported_endpoints) &&
      supported_endpoints.includes('/chat/completions')
    )
      usable.add(id);
  }

  return (catalog[COPILOT_PROVIDER_ID]?.models ?? []).filter(m =>
    usable.has(m.id),
  );
}
