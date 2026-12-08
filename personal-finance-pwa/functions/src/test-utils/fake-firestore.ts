/**
 * In-memory Firestore + Messaging fakes for the reminder tests (S-08).
 *
 * Only what the reminder code uses is implemented: collection / collectionGroup
 * queries with `==` and `<=` filters, orderBy, limit, startAfter, doc update with a
 * `lastUpdateTime` precondition, delete, and batches.
 *
 * Reads are COUNTED the way Firestore bills them: each returned doc is 1 read and a
 * query that returns nothing is 1 read. Nothing is calculated from a formula.
 *
 * Not part of the deployed build (excluded in functions/tsconfig.json).
 */
import { FieldPath, FieldValue, Timestamp } from 'firebase-admin/firestore';
import type { Firestore } from 'firebase-admin/firestore';
import type { BatchResponse, Message, MulticastMessage } from 'firebase-admin/messaging';
import type { ReminderMessaging } from '../reminder-types';

type Data = Record<string, any>;

interface Stored {
  data: Data;
  version: number;
}

const DELETE = FieldValue.delete();
const SERVER_TS = FieldValue.serverTimestamp();

function isSentinel(value: unknown, sentinel: { isEqual(o: unknown): boolean }): boolean {
  return (
    value !== null &&
    typeof value === 'object' &&
    typeof (value as { isEqual?: unknown }).isEqual === 'function' &&
    sentinel.isEqual(value)
  );
}

function failedPrecondition(): Error {
  return Object.assign(new Error('FAILED_PRECONDITION: document changed'), { code: 9 });
}

function clone(data: Data): Data {
  const out: Data = {};
  for (const [key, value] of Object.entries(data)) {
    out[key] = value;
  }
  return out;
}

function orderValue(value: unknown): number | string {
  const toMillis = (value as { toMillis?: () => number } | null)?.toMillis;
  if (typeof toMillis === 'function') return (value as { toMillis: () => number }).toMillis();
  return value as number | string;
}

interface Filter {
  field: string;
  op: '==' | '<=';
  value: unknown;
}

export interface QueryInfo {
  scope: string;
  filters: Filter[];
  orderField: string | null;
}

export class FakeFirestore {
  readonly docs = new Map<string, Stored>();
  nowMs: number;
  reads = 0;
  writes = 0;
  deletes = 0;
  /** Reads per doc path, so a test can prove a doc is read at most N times. */
  readonly docReads = new Map<string, number>();
  /** Called before every query runs; throw to simulate an outage. */
  queryHook: ((info: QueryInfo) => void) | null = null;
  private version = 1;

  constructor(nowMs: number) {
    this.nowMs = nowMs;
  }

  /** Seed or overwrite a doc without counting a write. */
  seed(path: string, data: Data): void {
    this.docs.set(path, { data: clone(data), version: this.version++ });
  }

  dataAt(path: string): Data | undefined {
    return this.docs.get(path)?.data;
  }

  resetCounters(): void {
    this.reads = 0;
    this.writes = 0;
    this.deletes = 0;
    this.docReads.clear();
  }

  asFirestore(): Firestore {
    return this as unknown as Firestore;
  }

  collection(name: string): FakeQuery {
    return new FakeQuery(this, `col:${name}`, [], null, null, null);
  }

  collectionGroup(name: string): FakeQuery {
    return new FakeQuery(this, `group:${name}`, [], null, null, null);
  }

  batch(): FakeBatch {
    return new FakeBatch(this);
  }

  ref(path: string): FakeDocRef {
    return new FakeDocRef(this, path);
  }

  // --- internals used by refs, queries and batches ---

  applyUpdate(path: string, update: Data, lastUpdateTime?: Timestamp): Timestamp {
    this.checkUpdate(path, lastUpdateTime);
    const stored = this.docs.get(path) as Stored;
    for (const [key, value] of Object.entries(update)) {
      if (isSentinel(value, DELETE)) delete stored.data[key];
      else if (isSentinel(value, SERVER_TS)) stored.data[key] = Timestamp.fromMillis(this.nowMs);
      else stored.data[key] = value;
    }
    stored.version = this.version++;
    this.writes++;
    return Timestamp.fromMillis(stored.version);
  }

  checkUpdate(path: string, lastUpdateTime?: Timestamp): void {
    const stored = this.docs.get(path);
    if (!stored) throw Object.assign(new Error('NOT_FOUND'), { code: 5 });
    if (lastUpdateTime && lastUpdateTime.toMillis() !== stored.version) throw failedPrecondition();
  }
}

export class FakeDocRef {
  readonly id: string;
  constructor(
    private readonly fs: FakeFirestore,
    readonly path: string,
  ) {
    this.id = path.split('/').pop() as string;
  }

  /** `ref.parent.parent` is the owning doc for a subcollection doc, else null. */
  get parent(): { parent: FakeDocRef | null; id: string } {
    const parts = this.path.split('/');
    const parentDoc = parts.length > 2 ? new FakeDocRef(this.fs, parts.slice(0, -2).join('/')) : null;
    return { parent: parentDoc, id: parts[parts.length - 2] };
  }

  async update(data: Data, precondition?: { lastUpdateTime?: Timestamp }): Promise<{ writeTime: Timestamp }> {
    return { writeTime: this.fs.applyUpdate(this.path, data, precondition?.lastUpdateTime) };
  }

  async delete(): Promise<void> {
    if (this.fs.docs.delete(this.path)) this.fs.deletes++;
  }
}

export class FakeSnapshot {
  readonly exists = true;
  readonly id: string;
  readonly ref: FakeDocRef;
  readonly updateTime: Timestamp;
  private readonly frozen: Data;
  /** For startAfter: the order value and path as read. */
  readonly cursorValue: number | string | undefined;

  constructor(fs: FakeFirestore, path: string, stored: Stored, orderField: string | null) {
    this.id = path.split('/').pop() as string;
    this.ref = new FakeDocRef(fs, path);
    this.updateTime = Timestamp.fromMillis(stored.version);
    this.frozen = clone(stored.data);
    this.cursorValue = orderField ? orderValue(this.frozen[orderField]) : undefined;
  }

  data(): Data {
    return clone(this.frozen);
  }
}

export class FakeQuery {
  constructor(
    private readonly fs: FakeFirestore,
    private readonly scope: string,
    private readonly filters: Filter[],
    private readonly orderField: string | null | 'id',
    private readonly limitCount: number | null,
    private readonly cursor: FakeSnapshot | null,
  ) {}

  where(field: string, op: '==' | '<=', value: unknown): FakeQuery {
    return new FakeQuery(this.fs, this.scope, [...this.filters, { field, op, value }], this.orderField, this.limitCount, this.cursor);
  }

  orderBy(field: string | FieldPath): FakeQuery {
    const name = typeof field === 'string' ? field : 'id';
    return new FakeQuery(this.fs, this.scope, this.filters, name, this.limitCount, this.cursor);
  }

  limit(count: number): FakeQuery {
    return new FakeQuery(this.fs, this.scope, this.filters, this.orderField, count, this.cursor);
  }

  startAfter(snapshot: FakeSnapshot): FakeQuery {
    return new FakeQuery(this.fs, this.scope, this.filters, this.orderField, this.limitCount, snapshot);
  }

  async get(): Promise<{ docs: FakeSnapshot[]; size: number; empty: boolean }> {
    this.fs.queryHook?.({
      scope: this.scope,
      filters: this.filters,
      orderField: this.orderField === 'id' ? null : this.orderField,
    });

    const [kind, name] = this.scope.split(':');
    // Cheap path tests (this runs for every doc on every simulated minute).
    const prefix = `${name}/`;
    const pathMatches =
      kind === 'col'
        ? (path: string): boolean => path.startsWith(prefix) && path.indexOf('/', prefix.length) === -1
        : (path: string): boolean => {
            const last = path.lastIndexOf('/');
            const before = path.lastIndexOf('/', last - 1);
            return before !== -1 && path.slice(before + 1, last) === name;
          };

    const matches: [string, Stored][] = [];
    for (const entry of this.fs.docs) {
      if (!pathMatches(entry[0])) continue;
      if (!this.filters.every((f) => this.passes(entry[1].data, f))) continue;
      matches.push(entry);
    }

    const field = this.orderField && this.orderField !== 'id' ? this.orderField : null;
    const key = (e: [string, Stored]) => (field ? orderValue(e[1].data[field]) : e[0]);
    matches.sort((a, b) => {
      const av = key(a);
      const bv = key(b);
      if (av < bv) return -1;
      if (av > bv) return 1;
      return a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0;
    });

    let ordered = matches;
    if (this.cursor) {
      const cursor = this.cursor;
      const cursorKey = field ? (cursor.cursorValue as number | string) : cursor.ref.path;
      ordered = matches.filter((e) => {
        const k = key(e);
        return k > cursorKey || (k === cursorKey && e[0] > cursor.ref.path);
      });
    }
    if (this.limitCount !== null) ordered = ordered.slice(0, this.limitCount);

    const docs = ordered.map(([path, stored]) => new FakeSnapshot(this.fs, path, stored, field));
    this.fs.reads += Math.max(docs.length, 1);
    for (const doc of docs) {
      this.fs.docReads.set(doc.ref.path, (this.fs.docReads.get(doc.ref.path) ?? 0) + 1);
    }
    return { docs, size: docs.length, empty: docs.length === 0 };
  }

  private passes(data: Data, filter: Filter): boolean {
    if (!(filter.field in data)) return false;
    const actual = data[filter.field];
    if (filter.op === '==') {
      return filter.value === null ? actual === null : orderValue(actual) === orderValue(filter.value);
    }
    if (actual === null || actual === undefined) return false;
    return orderValue(actual) <= orderValue(filter.value);
  }
}

export class FakeBatch {
  private readonly ops: { path: string; data: Data; lastUpdateTime?: Timestamp }[] = [];
  constructor(private readonly fs: FakeFirestore) {}

  update(ref: FakeDocRef, data: Data, precondition?: { lastUpdateTime?: Timestamp }): this {
    this.ops.push({ path: ref.path, data, lastUpdateTime: precondition?.lastUpdateTime });
    return this;
  }

  /** Atomic: every precondition is checked before anything is applied. */
  async commit(): Promise<void> {
    for (const op of this.ops) this.fs.checkUpdate(op.path, op.lastUpdateTime);
    for (const op of this.ops) this.fs.applyUpdate(op.path, op.data);
  }
}

export interface SentMessage {
  token: string;
  kind: 'daily' | 'datetime';
}

export class FakeMessaging implements ReminderMessaging {
  /** token -> FCM error code to fail with. */
  readonly failures = new Map<string, string>();
  readonly sent: SentMessage[] = [];

  private respond(token: string, kind: SentMessage['kind']) {
    const code = this.failures.get(token);
    this.sent.push({ token, kind });
    return code
      ? { success: false, error: { code, message: code } }
      : { success: true, messageId: `m${this.sent.length}` };
  }

  async sendEach(messages: Message[]): Promise<BatchResponse> {
    const responses = messages.map((m) => this.respond((m as { token: string }).token, 'daily'));
    const successCount = responses.filter((r) => r.success).length;
    return { responses, successCount, failureCount: responses.length - successCount } as unknown as BatchResponse;
  }

  async sendEachForMulticast(message: MulticastMessage): Promise<BatchResponse> {
    const responses = message.tokens.map((t) => this.respond(t, 'datetime'));
    const successCount = responses.filter((r) => r.success).length;
    return { responses, successCount, failureCount: responses.length - successCount } as unknown as BatchResponse;
  }

  count(kind: SentMessage['kind']): number {
    return this.sent.filter((s) => s.kind === kind).length;
  }
}
