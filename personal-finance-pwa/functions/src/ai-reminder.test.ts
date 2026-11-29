import { EventEmitter } from 'node:events';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// Flaw S-01: parseVoiceReminder spends Spenza's hosted Groq key for any signed-in
// user. Hosted path (no x-gemini-api-key header) must require an active Pro tier,
// the same way ai-voice.ts does (ai-voice.ts lines 74-88).
//
// The REAL ./auth module is used. Only firebase-admin is mocked. The Firestore
// mock is path-aware: only users/<uid>/subscription/status can return a document.

const DUMMY_GROQ_KEY = 'DUMMY_GROQ_KEY_FOR_TESTS';
const GROQ_URL = 'https://api.groq.com/openai/v1/chat/completions';
const GEMINI_ORIGIN = 'https://generativelanguage.googleapis.com/';
const USER_GEMINI_KEY = 'USER_BYOK_GEMINI_KEY_FOR_TESTS';

const state = vi.hoisted(() => ({
  verifyIdToken: vi.fn(),
  // uid -> subscription doc data, or absent when the doc does not exist
  subscriptions: new Map<string, Record<string, unknown>>(),
}));

vi.mock('firebase-admin', () => {
  const doc = (path: string) => ({
    get: async () => {
      const match = /^users\/([^/]+)\/subscription\/status$/.exec(path);
      const data = match ? state.subscriptions.get(match[1]) : undefined;
      return {
        exists: data !== undefined,
        data: () => data,
      };
    },
  });
  const auth = () => ({ verifyIdToken: (token: string) => state.verifyIdToken(token) });
  const firestore = () => ({ doc });
  return { auth, firestore, default: { auth, firestore } };
});

// Imported after vi.mock is hoisted, so the real handler sees the mocked firebase-admin.
import { parseVoiceReminder } from './ai-reminder';

type Invoke = (req: unknown, res: unknown) => unknown;
const invoke = parseVoiceReminder as unknown as Invoke;

// firebase-functions wraps cors:true handlers and waits for res.on('finish'),
// and the cors middleware calls setHeader/getHeader. Emit 'finish' like a real response.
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

function fakeRequest(headers: Record<string, string>, body: unknown = { transcript: 'remind me to buy milk tomorrow at 6pm' }) {
  return { method: 'POST', headers, body, query: {} };
}

/** Calls the real handler and waits until it has written a response. */
async function callHandler(req: unknown) {
  const res = fakeResponse();
  await invoke(req, res);
  await res.done;
  return res;
}

function subscriptionDoc(tier: string, expiresAt: Date | null) {
  return {
    tier,
    expiresAt: expiresAt ? { toDate: () => expiresAt } : null,
  };
}

const FUTURE = () => new Date(Date.now() + 30 * 24 * 60 * 60 * 1000);
const PAST = () => new Date(Date.now() - 24 * 60 * 60 * 1000);

const validReminder = {
  type: 'datetime',
  title: 'Buy milk',
  remindAt: '2026-11-29T18:00:00+05:30',
  locationName: null,
  ambiguous: false,
  clarification: null,
};

function groqOkResponse(): Response {
  return new Response(
    JSON.stringify({ choices: [{ message: { content: JSON.stringify(validReminder) } }] }),
    { status: 200, headers: { 'Content-Type': 'application/json' } },
  );
}

function geminiOkResponse(): Response {
  return new Response(
    JSON.stringify({ candidates: [{ content: { parts: [{ text: JSON.stringify(validReminder) }] } }] }),
    { status: 200, headers: { 'Content-Type': 'application/json' } },
  );
}

const ENV_KEYS = ['GROQ_API_KEY', 'GEMINI_API_KEY', 'GEMINI_MODEL'] as const;
const savedEnv: Record<string, string | undefined> = {};

let fetchMock: ReturnType<typeof vi.fn>;

beforeEach(() => {
  for (const key of ENV_KEYS) {
    savedEnv[key] = process.env[key];
    delete process.env[key];
  }
  process.env.GROQ_API_KEY = DUMMY_GROQ_KEY;

  state.verifyIdToken.mockReset();
  state.subscriptions.clear();

  fetchMock = vi.fn(async (url: string) =>
    url.startsWith(GEMINI_ORIGIN) ? geminiOkResponse() : groqOkResponse(),
  );
  vi.stubGlobal('fetch', fetchMock);
});

afterEach(() => {
  vi.unstubAllGlobals();
  for (const key of ENV_KEYS) {
    if (savedEnv[key] === undefined) delete process.env[key];
    else process.env[key] = savedEnv[key];
  }
});

describe('parseVoiceReminder hosted path requires Pro (S-01)', () => {
  describe('signed-in free user on the hosted path gets 403 and no provider call', () => {
    const freeCases: Array<{ name: string; setup: () => void }> = [
      {
        name: 'no subscription doc',
        setup: () => { /* no doc for uid-free */ },
      },
      {
        name: 'tier "free" with a future expiresAt (tier alone must block)',
        setup: () => { state.subscriptions.set('uid-free', subscriptionDoc('free', FUTURE())); },
      },
      {
        name: 'tier "pro" with a past expiresAt',
        setup: () => { state.subscriptions.set('uid-free', subscriptionDoc('pro', PAST())); },
      },
    ];

    it.each(freeCases)('$name', async ({ setup }) => {
      setup();
      state.verifyIdToken.mockResolvedValue({ uid: 'uid-free' });

      const res = await callHandler(fakeRequest({ authorization: 'Bearer token-free' }));

      expect(res.statusCode).toBe(403);
      expect(fetchMock).not.toHaveBeenCalled();
    });
  });

  it('active Pro user on the hosted path gets 200 from Groq with the hosted key', async () => {
    state.subscriptions.set('uid-pro', subscriptionDoc('pro', FUTURE()));
    state.verifyIdToken.mockResolvedValue({ uid: 'uid-pro' });

    const res = await callHandler(fakeRequest({ authorization: 'Bearer token-pro' }));

    expect(res.statusCode).toBe(200);
    expect(res.body).toMatchObject({ provider: 'groq', reminder: { title: 'Buy milk' } });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe(GROQ_URL);
    expect((init.headers as Record<string, string>).Authorization).toBe(`Bearer ${DUMMY_GROQ_KEY}`);
  });

  describe('harness self-check: the Firestore mock is path-aware', () => {
    it('returns the Pro doc only at users/<uid>/subscription/status', async () => {
      state.subscriptions.set('uid-pro', subscriptionDoc('pro', FUTURE()));
      const admin = await import('firebase-admin');
      const firestore = (admin as unknown as { firestore: () => { doc: (p: string) => { get: () => Promise<{ exists: boolean }> } } }).firestore;

      expect((await firestore().doc('users/uid-pro/subscription/status').get()).exists).toBe(true);
      expect((await firestore().doc('users/uid-pro/subscription').get()).exists).toBe(false);
      expect((await firestore().doc('users/uid-pro/other/status').get()).exists).toBe(false);
      expect((await firestore().doc('users/uid-other/subscription/status').get()).exists).toBe(false);
    });

    it('the real requireProTier rejects the three free-user states under this mock (the 403 precondition)', async () => {
      const { requireProTier } = await import('./auth');
      const states: Array<Record<string, unknown> | undefined> = [
        undefined,
        subscriptionDoc('free', FUTURE()),
        subscriptionDoc('pro', PAST()),
      ];
      for (const data of states) {
        state.subscriptions.clear();
        if (data) state.subscriptions.set('uid-free', data);
        await expect(requireProTier('uid-free')).rejects.toThrow('Pro subscription required');
      }
      state.subscriptions.set('uid-pro', subscriptionDoc('pro', FUTURE()));
      await expect(requireProTier('uid-pro')).resolves.toBeUndefined();
    });
  });

  describe('hosted unauthenticated requests get 401 and no provider call', () => {
    it('missing Authorization header', async () => {
      const res = await callHandler(fakeRequest({}));

      expect(res.statusCode).toBe(401);
      expect(fetchMock).not.toHaveBeenCalled();
    });

    it('invalid ID token (verifyIdToken rejects)', async () => {
      state.verifyIdToken.mockRejectedValue(new Error('Firebase ID token has invalid signature'));

      const res = await callHandler(fakeRequest({ authorization: 'Bearer forged-token' }));

      expect(res.statusCode).toBe(401);
      expect(fetchMock).not.toHaveBeenCalled();
    });
  });

  it('BYOK with x-gemini-api-key and no Pro calls only Gemini and never sends the hosted Groq key', async () => {
    // No subscription doc: BYOK needs sign-in (S-05) but not Pro.
    state.verifyIdToken.mockResolvedValue({ uid: 'uid-free' });

    const res = await callHandler(
      fakeRequest({ authorization: 'Bearer token-free', 'x-gemini-api-key': USER_GEMINI_KEY }),
    );

    expect(res.statusCode).toBe(200);
    expect(res.body).toMatchObject({ provider: 'gemini', reminder: { title: 'Buy milk' } });

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url.startsWith(GEMINI_ORIGIN)).toBe(true);
    expect(url).toContain(`key=${USER_GEMINI_KEY}`);

    for (const call of fetchMock.mock.calls) {
      expect(String(call[0])).not.toContain(GROQ_URL);
    }
    // Dummy Groq key must not appear in any fetch URL, headers or body.
    const everythingSent = JSON.stringify(fetchMock.mock.calls);
    expect(everythingSent).not.toContain(DUMMY_GROQ_KEY);
    expect(everythingSent).not.toContain('api.groq.com');
  });
});
