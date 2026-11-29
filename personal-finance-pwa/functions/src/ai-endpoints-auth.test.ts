import { EventEmitter } from 'node:events';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// Flaw S-05: the AI endpoints skipped auth whenever the caller sent their own
// provider key (open proxy) and accepted any browser origin (cors: true).
// Every path needs a Firebase ID token; Pro is needed only for hosted keys.
//
// The REAL handlers (including firebase-functions' cors wrapper) and the REAL
// ./auth module are used. Only firebase-admin and fetch are mocked.

const HOSTED_GROQ_KEY = 'HOSTED_GROQ_KEY_FOR_TESTS';
const HOSTED_GEMINI_KEY = 'HOSTED_GEMINI_KEY_FOR_TESTS';
const USER_GEMINI_KEY = 'USER_BYOK_GEMINI_KEY_FOR_TESTS';
const USER_GROQ_KEY = 'USER_BYOK_GROQ_KEY_FOR_TESTS';
const GROQ_ORIGIN = 'https://api.groq.com/';
const GEMINI_ORIGIN = 'https://generativelanguage.googleapis.com/';

const ALLOWED_ORIGINS = [
  'https://spenza.site',
  'https://www.spenza.site',
  'https://spenza-finance.web.app',
  'https://spenza-finance.firebaseapp.com',
  'http://localhost:4200',
  'http://localhost',
  'https://localhost',
  'capacitor://localhost',
];
const DISALLOWED_ORIGINS = ['https://evil.example', 'https://spenza.site.evil.example', 'http://spenza.site', 'https://spenza-finance.web.app.evil.example', 'null'];

const state = vi.hoisted(() => ({ verifyIdToken: vi.fn() }));

// No subscription documents exist, so every signed-in user here is non-Pro.
vi.mock('firebase-admin', () => {
  const doc = () => ({ get: async () => ({ exists: false, data: () => undefined }) });
  const auth = () => ({ verifyIdToken: (token: string) => state.verifyIdToken(token) });
  const firestore = () => ({ doc });
  return { auth, firestore, default: { auth, firestore } };
});

import { generateInsights } from './ai-insights';
import { extractReceipt } from './ai-receipt';
import { parseVoiceReminder } from './ai-reminder';
import { parseVoiceExpense } from './ai-voice';

type Invoke = (req: unknown, res: unknown) => unknown;

const ENDPOINTS: Array<{ name: string; handler: Invoke; body: unknown }> = [
  { name: 'parseVoiceReminder', handler: parseVoiceReminder as unknown as Invoke, body: { transcript: 'buy milk tomorrow' } },
  { name: 'parseVoiceExpense', handler: parseVoiceExpense as unknown as Invoke, body: { transcript: 'spent 40 on milk' } },
  { name: 'extractReceipt', handler: extractReceipt as unknown as Invoke, body: { dataBase64: 'aGVsbG8=', mimeType: 'image/png' } },
  { name: 'generateInsights', handler: generateInsights as unknown as Invoke, body: { locale: 'en-IN' } },
];
const insights = ENDPOINTS[3];

interface FakeResponse extends EventEmitter {
  statusCode: number;
  body: unknown;
  headers: Record<string, unknown>;
  done: Promise<void>;
  status(code: number): FakeResponse;
  json(body: unknown): FakeResponse;
  setHeader(name: string, value: unknown): FakeResponse;
  getHeader(name: string): unknown;
  end(): FakeResponse;
}

function fakeResponse(): FakeResponse {
  const emitter = new EventEmitter();
  let finished!: () => void;
  const res: FakeResponse = Object.assign(emitter, {
    statusCode: 200,
    body: undefined as unknown,
    headers: {} as Record<string, unknown>,
    done: new Promise<void>((resolve) => { finished = resolve; }),
    status(code: number) { res.statusCode = code; return res; },
    json(body: unknown) {
      res.body = body;
      emitter.emit('finish');
      finished();
      return res;
    },
    setHeader(name: string, value: unknown) { res.headers[name.toLowerCase()] = value; return res; },
    getHeader(name: string) { return res.headers[name.toLowerCase()]; },
    end() { emitter.emit('finish'); finished(); return res; },
  });
  return res;
}

async function call(
  endpoint: { handler: Invoke; body: unknown },
  headers: Record<string, string>,
  method = 'POST',
) {
  const res = fakeResponse();
  await endpoint.handler({ method, headers, body: endpoint.body, query: {} }, res);
  await res.done;
  return res;
}

/** One model answer that every endpoint's parser accepts. */
const MODEL_ANSWER = JSON.stringify({
  type: 'datetime', title: 'Buy milk', remindAt: null, locationName: null, ambiguous: false, clarification: null,
  amount: 40, date: '2026-11-29', comment: 'Milk', confidence: 1, readable: true,
  amountConfidence: 1, amountCandidates: [40], lineItems: [],
  sections: [{ label: 'Anomaly', title: 'T', detail: 'D', tone: 'info', icon: 'lightbulb' }],
});

type ProviderOutcome = 'ok' | 'error' | 'malformed';

function providerResponse(url: string, outcome: ProviderOutcome): Response {
  if (outcome === 'error') return new Response(JSON.stringify({ error: { message: 'boom' } }), { status: 500 });
  const text = outcome === 'ok' ? MODEL_ANSWER : 'not json';
  const body = url.startsWith(GEMINI_ORIGIN)
    ? { candidates: [{ content: { parts: [{ text }] } }] }
    : { choices: [{ message: { content: text } }] };
  return new Response(JSON.stringify(body), { status: 200, headers: { 'Content-Type': 'application/json' } });
}

const ENV_KEYS = ['GROQ_API_KEY', 'GEMINI_API_KEY', 'GEMINI_MODEL'] as const;
const savedEnv: Record<string, string | undefined> = {};

let fetchMock: ReturnType<typeof vi.fn>;
let providerOutcome: ProviderOutcome;

beforeEach(() => {
  for (const key of ENV_KEYS) {
    savedEnv[key] = process.env[key];
    delete process.env[key];
  }
  process.env.GROQ_API_KEY = HOSTED_GROQ_KEY;
  process.env.GEMINI_API_KEY = HOSTED_GEMINI_KEY;

  state.verifyIdToken.mockReset();
  state.verifyIdToken.mockImplementation(async (token: string) => {
    if (token !== 'good-token') throw new Error('Firebase ID token has invalid signature');
    return { uid: 'uid-free' };
  });

  providerOutcome = 'ok';
  fetchMock = vi.fn(async (url: string) => providerResponse(url, providerOutcome));
  vi.stubGlobal('fetch', fetchMock);
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  vi.spyOn(console, 'error').mockImplementation(() => {});
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  for (const key of ENV_KEYS) {
    if (savedEnv[key] === undefined) delete process.env[key];
    else process.env[key] = savedEnv[key];
  }
});

function expectNoHostedKeySent() {
  const sent = JSON.stringify(fetchMock.mock.calls);
  expect(sent).not.toContain(HOSTED_GROQ_KEY);
  expect(sent).not.toContain(HOSTED_GEMINI_KEY);
}

describe.each(ENDPOINTS)('$name requires a Firebase ID token on every path (S-05)', (endpoint) => {
  const keyCases: Array<{ name: string; headers: Record<string, string> }> = [
    { name: 'no user key', headers: {} },
    { name: 'user Gemini key', headers: { 'x-gemini-api-key': USER_GEMINI_KEY } },
    ...(endpoint.name === 'generateInsights'
      ? [
          { name: 'user Groq key', headers: { 'x-groq-api-key': USER_GROQ_KEY } },
          {
            name: 'both user keys',
            headers: { 'x-gemini-api-key': USER_GEMINI_KEY, 'x-groq-api-key': USER_GROQ_KEY, 'x-ai-preference': 'both' },
          },
        ]
      : []),
  ];

  describe.each(keyCases)('with $name', ({ headers }) => {
    it('no Authorization header -> 401, no provider fetch', async () => {
      const res = await call(endpoint, headers);

      expect(res.statusCode).toBe(401);
      expect(fetchMock).not.toHaveBeenCalled();
    });

    it('invalid ID token -> 401, no provider fetch', async () => {
      const res = await call(endpoint, { ...headers, authorization: 'Bearer forged-token' });

      expect(res.statusCode).toBe(401);
      expect(fetchMock).not.toHaveBeenCalled();
    });
  });

  it('auth runs before the 503 no-key check', async () => {
    delete process.env.GROQ_API_KEY;
    delete process.env.GEMINI_API_KEY;

    const res = await call(endpoint, {});

    expect(res.statusCode).toBe(401);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('signed-in caller still gets 503 when no key is configured', async () => {
    delete process.env.GROQ_API_KEY;
    delete process.env.GEMINI_API_KEY;

    const res = await call(endpoint, { authorization: 'Bearer good-token' });

    expect(res.statusCode).toBe(503);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('non-POST still gets 405 without a token', async () => {
    const res = await call(endpoint, {}, 'GET');

    expect(res.statusCode).toBe(405);
  });

  it('signed-in non-Pro on the hosted path -> 403, no provider fetch', async () => {
    const res = await call(endpoint, { authorization: 'Bearer good-token' });

    expect(res.statusCode).toBe(403);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('signed-in non-Pro with a blank user key is treated as hosted -> 403', async () => {
    const res = await call(endpoint, {
      authorization: 'Bearer good-token', 'x-gemini-api-key': '   ', 'x-groq-api-key': '   ',
    });

    expect(res.statusCode).toBe(403);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('signed-in non-Pro BYOK -> 200 using only the user key', async () => {
    const res = await call(endpoint, { authorization: 'Bearer good-token', 'x-gemini-api-key': USER_GEMINI_KEY });

    expect(res.statusCode).toBe(200);
    expect(res.body).toMatchObject({ provider: 'gemini' });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url.startsWith(GEMINI_ORIGIN)).toBe(true);
    expect(url).toContain(`key=${USER_GEMINI_KEY}`);
    expectNoHostedKeySent();
  });

  it.each(['error', 'malformed'] as const)(
    'signed-in non-Pro BYOK never falls back to hosted keys when the provider answer is %s',
    async (outcome) => {
      providerOutcome = outcome;

      await call(endpoint, { authorization: 'Bearer good-token', 'x-gemini-api-key': USER_GEMINI_KEY });

      expect(fetchMock).toHaveBeenCalled();
      expectNoHostedKeySent();
    },
  );

  describe('CORS allow-list', () => {
    const preflight = (origin: string) =>
      call(endpoint, {
        origin,
        'access-control-request-method': 'POST',
        'access-control-request-headers': 'authorization,content-type,x-gemini-api-key',
      }, 'OPTIONS');

    it.each(ALLOWED_ORIGINS)('preflight from %s is allowed', async (origin) => {
      const res = await preflight(origin);

      expect(res.headers['access-control-allow-origin']).toBe(origin);
      expect(res.headers['access-control-allow-headers']).toBe('authorization,content-type,x-gemini-api-key');
    });

    it.each(DISALLOWED_ORIGINS)('preflight from %s gets no Access-Control-Allow-Origin', async (origin) => {
      const res = await preflight(origin);

      expect(res.headers['access-control-allow-origin']).toBeUndefined();
    });

    it('POST from the Android WebView origin carries Access-Control-Allow-Origin', async () => {
      const res = await call(endpoint, {
        origin: 'https://localhost', authorization: 'Bearer good-token', 'x-gemini-api-key': USER_GEMINI_KEY,
      });

      expect(res.statusCode).toBe(200);
      expect(res.headers['access-control-allow-origin']).toBe('https://localhost');
    });

    it('POST from a disallowed origin gets no Access-Control-Allow-Origin', async () => {
      const res = await call(endpoint, { origin: 'https://evil.example' });

      expect(res.headers['access-control-allow-origin']).toBeUndefined();
    });
  });
});

// generateInsights picks a provider from x-ai-preference. No combination of user
// keys, preference value and provider failure may reach the hosted keys.
describe('generateInsights BYOK never reaches hosted keys without Pro (S-05)', () => {
  const keySets: Array<{ keys: string; headers: Record<string, string> }> = [
    { keys: 'Gemini only', headers: { 'x-gemini-api-key': USER_GEMINI_KEY } },
    { keys: 'Groq only', headers: { 'x-groq-api-key': USER_GROQ_KEY } },
    { keys: 'Gemini and Groq', headers: { 'x-gemini-api-key': USER_GEMINI_KEY, 'x-groq-api-key': USER_GROQ_KEY } },
  ];
  const preferences = [undefined, '', 'gemini', 'groq', 'both', 'BOTH', 'hosted'];
  const outcomes: ProviderOutcome[] = ['ok', 'error', 'malformed'];
  const matrix = keySets.flatMap((k) =>
    preferences.flatMap((preference) => outcomes.map((outcome) => ({ ...k, preference, outcome }))),
  );

  it.each(matrix)('$keys, preference $preference, provider $outcome', async ({ headers, preference, outcome }) => {
    providerOutcome = outcome;

    await call(insights, {
      ...headers,
      ...(preference === undefined ? {} : { 'x-ai-preference': preference }),
      authorization: 'Bearer good-token',
    });

    expect(fetchMock).toHaveBeenCalled();
    expectNoHostedKeySent();
    for (const [url, init] of fetchMock.mock.calls as Array<[string, RequestInit]>) {
      if (url.startsWith(GROQ_ORIGIN)) {
        expect((init.headers as Record<string, string>).Authorization).toBe(`Bearer ${USER_GROQ_KEY}`);
      } else {
        expect(url).toContain(`key=${USER_GEMINI_KEY}`);
      }
    }
  });
});
