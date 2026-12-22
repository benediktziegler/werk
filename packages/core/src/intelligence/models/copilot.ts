import {baseURLProblem, type Catalog, type CatalogModel} from './catalog.ts';

export const COPILOT_PROVIDER_ID = 'github-copilot';

/**
 * Copilot decides which models a request may use by the client it says it comes from. Without this header it takes
 * werk for its CLI integration, which isn't offered some models the user's plan has, e.g. every Gemini model.
 */
export const COPILOT_HEADERS: Readonly<Record<string, string>> = {
  'Copilot-Integration-Id': 'vscode-chat',
};

/** A Copilot model this account can call, and whether only Copilot's Responses API serves it. */
export interface CopilotModel extends CatalogModel {
  /** True when Copilot serves it on `/responses` only, so it needs the Responses adapter rather than chat completions. */
  responsesOnly: boolean;
}

/**
 * The Copilot models this account can call: the catalog lists every model Copilot has, but a given account or token
 * only gets some, and Copilot serves each on `/chat/completions`, `/responses` or both. Asks Copilot's own `/models`
 * list which are picker-enabled chat models served on either, and returns their catalog entries with which API to use.
 * Chat completions is preferred when a model has both, so it keeps the OpenAI-compatible adapter.
 */
export async function discoverCopilotModels(
  baseURL: string,
  apiKey: string,
  catalog: Catalog,
  opts: {fetch?: typeof fetch; timeoutMs?: number} = {},
): Promise<CopilotModel[]> {
  const problem = baseURLProblem(baseURL);
  if (problem) throw new Error(problem);

  const doFetch = opts.fetch ?? fetch;
  let res: Response;

  try {
    res = await doFetch(`${baseURL.replace(/\/+$/, '')}/models`, {
      method: 'GET',
      headers: {
        ...COPILOT_HEADERS,
        Authorization: `Bearer ${apiKey}`,
        Accept: 'application/json',
      },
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

  /** Model id to whether it's served on `/responses` only. */
  const usable = new Map<string, boolean>();

  for (const item of list) {
    if (!item || typeof item !== 'object') continue;
    const {id, model_picker_enabled, supported_endpoints} = item as {
      id?: unknown;
      model_picker_enabled?: unknown;
      supported_endpoints?: unknown;
    };

    if (typeof id !== 'string' || model_picker_enabled === false) continue;
    if (!Array.isArray(supported_endpoints)) continue;
    const chat = supported_endpoints.includes('/chat/completions');
    const responses = supported_endpoints.includes('/responses');
    if (chat || responses) usable.set(id, !chat);
  }

  return (catalog[COPILOT_PROVIDER_ID]?.models ?? []).flatMap(m => {
    const responsesOnly = usable.get(m.id);

    return responsesOnly === undefined ? [] : [{...m, responsesOnly}];
  });
}
