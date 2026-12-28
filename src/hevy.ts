import type { ExerciseTemplate, HistorySet, Routine } from './types.ts';

const BASE = 'https://api.hevyapp.com/v1';

/** An API key (local use) or a signed-in person's access token, renewed when Hevy rejects it. */
export type Auth = { apiKey: string } | { token: (rejected?: string) => Promise<string> };

export interface Hevy {
  routines(): Promise<Routine[]>;
  routine(id: string): Promise<Routine>;
  template(id: string): Promise<ExerciseTemplate>;
  history(templateId: string): Promise<HistorySet[]>;
  updateRoutine(id: string, body: unknown): Promise<void>;
  createRoutine(body: unknown): Promise<void>;
}

export function hevyClient(auth: Auth, fetcher: typeof fetch = fetch): Hevy {
  async function call(path: string, init: RequestInit = {}): Promise<any> {
    const send = (token: string | null) =>
      fetcher(BASE + path, {
        ...init,
        headers: {
          ...('apiKey' in auth ? { 'api-key': auth.apiKey } : { authorization: `Bearer ${token}` }),
          ...(init.body ? { 'content-type': 'application/json' } : {}),
        },
        signal: AbortSignal.timeout(15_000),
      });
    const token = 'token' in auth ? await auth.token() : null;
    let response = await send(token);
    // A rejected request was not carried out, so repeating it once is safe.
    if (response.status === 401 && 'token' in auth) response = await send(await auth.token(token!));
    if (!response.ok) {
      const detail = (await response.text()).slice(0, 300);
      throw new Error(`Hevy answered ${response.status} for ${init.method ?? 'GET'} ${path.split('?')[0]}: ${detail}`);
    }
    return response.json();
  }

  const id = encodeURIComponent;
  return {
    async routines() {
      const all: Routine[] = [];
      for (let page = 1; page <= 10; page++) {
        const data = await call(`/routines?page=${page}&pageSize=10`);
        all.push(...data.routines);
        if (page >= data.page_count) break;
      }
      return all;
    },
    routine: async (routineId) => (await call(`/routines/${id(routineId)}`)).routine,
    template: (templateId) => call(`/exercise_templates/${id(templateId)}`),
    history: async (templateId) => (await call(`/exercise_history/${id(templateId)}`)).exercise_history,
    updateRoutine: async (routineId, body) => {
      await call(`/routines/${id(routineId)}`, { method: 'PUT', body: JSON.stringify(body) });
    },
    createRoutine: async (body) => {
      await call('/routines', { method: 'POST', body: JSON.stringify(body) });
    },
  };
}
