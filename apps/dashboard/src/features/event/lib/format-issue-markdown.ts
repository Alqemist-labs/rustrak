import type { EventDetailResponse, IssueResponse } from '@rustrak/client';
import {
  normalizeBreadcrumbs,
  parseEventData,
} from '@/features/event/lib/event-schema';
import {
  type ExceptionChain,
  findBestThread,
  matchExceptionForThread,
  type StackFrame,
} from '@/features/event/lib/format-stack-trace';

/**
 * One readable Markdown document for an issue and the event on screen, made
 * to be pasted into a coding agent (Claude Code, Cursor...).
 *
 * Modelled on Sentry's "Copy as Markdown" (`issueAndEventToMarkdown` in
 * getsentry/sentry), with the same spine: title, identity, tags, then each
 * exception with its frames, newest call first, and the source line marked.
 * It goes further where an agent needs it: the full stack trace, the request,
 * the last breadcrumbs and the runtime. Every section is left out when the
 * event has nothing for it.
 *
 * The document is in English whatever the reader's language: it is read by a
 * model, not by the reader.
 *
 * This reads the raw payload for the exception, the request and the
 * contexts instead of the strict parse of `event-schema.ts`: one `null` in a
 * `pre_context` (the Ruby SDK sends them) must cost that line, not the whole
 * stack trace.
 */

const TRUNCATED = '…(truncated)';
const MAX_FRAMES = 100;
const MAX_BREADCRUMBS = 20;
const MAX_VALUE = 500;
const MAX_BODY = 1000;
const MAX_CONTEXT_LINE = 300;

/** Headers worth an agent's attention; anything else is noise or a secret. */
const KEPT_HEADERS = new Set([
  'accept',
  'accept-language',
  'content-length',
  'content-type',
  'host',
  'origin',
  'referer',
  'user-agent',
  'x-forwarded-for',
  'x-request-id',
  'x-requested-with',
]);

/** Keys whose value is replaced, in the request and in frame variables. */
const SENSITIVE_KEY =
  /pass(word|wd)?|secret|token|api[-_]?key|authorization|cookie|credit|card|ssn|session/i;

type Json = Record<string, unknown>;

export interface IssueMarkdownInput {
  issue: Pick<
    IssueResponse,
    | 'title'
    | 'value'
    | 'short_id'
    | 'level'
    | 'status'
    | 'culprit'
    | 'first_seen'
    | 'last_seen'
    | 'event_count'
    | 'platform'
  >;
  event: Pick<
    EventDetailResponse,
    | 'data'
    | 'event_id'
    | 'timestamp'
    | 'environment'
    | 'release'
    | 'platform'
    | 'level'
  >;
  /** Absolute address of the issue page. */
  issueUrl: string;
}

function isRecord(value: unknown): value is Json {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function str(value: unknown): string | undefined {
  return typeof value === 'string' && value !== '' ? value : undefined;
}

function num(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value)
    ? value
    : undefined;
}

function truncate(text: string, max: number): string {
  return text.length > max ? `${text.slice(0, max)}${TRUNCATED}` : text;
}

/** A value on one line: line breaks would end a Markdown list item. */
function oneLine(text: string, max = MAX_VALUE): string {
  return truncate(text.replace(/\s*\n\s*/g, ' ').trim(), max);
}

/** A copy of `value` with the sensitive keys' values replaced. */
function redact(value: unknown, depth = 0): unknown {
  if (depth > 6) return '[Filtered]';
  if (Array.isArray(value)) return value.map((v) => redact(v, depth + 1));
  if (isRecord(value)) {
    return Object.fromEntries(
      Object.entries(value).map(([key, v]) => [
        key,
        SENSITIVE_KEY.test(key) ? '[Filtered]' : redact(v, depth + 1),
      ]),
    );
  }
  return value;
}

function compactJson(value: unknown, max: number): string {
  try {
    return truncate(JSON.stringify(redact(value)) ?? '', max);
  } catch {
    return '';
  }
}

/** A fenced block whose fence cannot be closed early by its own content. */
function fence(body: string, info = ''): string {
  const longest = Math.max(
    2,
    ...(body.match(/`+/g) ?? []).map((run) => run.length),
  );
  const ticks = '`'.repeat(longest + 1);
  return `${ticks}${info}\n${body}\n${ticks}`;
}

function listItem(label: string, value: string | undefined): string | null {
  return value ? `- **${label}:** ${value}` : null;
}

/** Reads an untrusted frame into a `StackFrame`, dropping what has the wrong type. */
function readFrame(raw: unknown): StackFrame | null {
  if (!isRecord(raw)) return null;
  const lines = (value: unknown): (string | null)[] | undefined =>
    Array.isArray(value)
      ? value.map((line) => (typeof line === 'string' ? line : null))
      : undefined;
  return {
    filename: str(raw.filename) ?? str(raw.abs_path),
    function: str(raw.function),
    module: str(raw.module),
    lineno: num(raw.lineno),
    colno: num(raw.colno),
    in_app: raw.in_app === true,
    context_line: str(raw.context_line),
    // A `null` is a line the SDK could not read; it stays a hole so the line
    // numbers around it still count from the right place.
    pre_context: lines(raw.pre_context) as StackFrame['pre_context'],
    post_context: lines(raw.post_context) as StackFrame['post_context'],
    vars: isRecord(raw.vars) ? raw.vars : undefined,
  };
}

function readFrames(stacktrace: unknown): StackFrame[] {
  if (!isRecord(stacktrace) || !Array.isArray(stacktrace.frames)) return [];
  return stacktrace.frames
    .map(readFrame)
    .filter((frame): frame is StackFrame => frame !== null);
}

function readExceptions(raw: unknown): ExceptionChain {
  const values = isRecord(raw) && Array.isArray(raw.values) ? raw.values : [];
  return {
    values: values.filter(isRecord).map((value) => ({
      type: str(value.type),
      value: str(value.value),
      thread_id:
        typeof value.thread_id === 'string' ||
        typeof value.thread_id === 'number'
          ? value.thread_id
          : undefined,
      stacktrace: { frames: readFrames(value.stacktrace) },
    })),
  };
}

/** The source lines around a frame's line, `>` on the one that ran. */
function frameSource(frame: StackFrame): string[] {
  const { lineno } = frame;
  if (lineno === undefined) return [];
  const pre = frame.pre_context ?? [];
  const post = frame.post_context ?? [];
  const numbered: { n: number; code: string; at: boolean }[] = [];
  pre.forEach((code, i) => {
    if (code !== null && code !== undefined) {
      numbered.push({ n: lineno - pre.length + i, code, at: false });
    }
  });
  if (frame.context_line !== undefined) {
    numbered.push({ n: lineno, code: frame.context_line, at: true });
  }
  post.forEach((code, i) => {
    if (code !== null && code !== undefined) {
      numbered.push({ n: lineno + 1 + i, code, at: false });
    }
  });
  const visible = numbered.filter((line) => line.n > 0);
  const width = String(Math.max(0, ...visible.map((line) => line.n))).length;
  return visible.map(
    ({ n, code, at }) =>
      `${at ? '>' : ' '} ${String(n).padStart(width)} | ${truncate(code.trimEnd(), MAX_CONTEXT_LINE)}`,
  );
}

/** `file:line:col in function`, flagged when it is the app's own code. */
function frameHeader(frame: StackFrame): string {
  const where = [frame.filename ?? frame.module ?? '<unknown>', frame.lineno]
    .filter((part) => part !== undefined)
    .join(':');
  const place = frame.colno === undefined ? where : `${where}:${frame.colno}`;
  const fn = frame.function ? ` in ${frame.function}` : '';
  return `${place}${fn}${frame.in_app ? '  [in app]' : ''}`;
}

function framesBlock(frames: StackFrame[]): string | null {
  if (frames.length === 0) return null;
  // Protocol order is oldest first; an agent reads the crash site first.
  const newestFirst = [...frames].reverse();
  const shown = newestFirst.slice(0, MAX_FRAMES);
  const entries = shown.map((frame) => {
    const lines = [frameHeader(frame)];
    if (frame.in_app) {
      lines.push(...frameSource(frame));
      if (frame.vars && Object.keys(frame.vars).length > 0) {
        lines.push(`  vars: ${compactJson(frame.vars, MAX_VALUE)}`);
      }
    }
    return lines.join('\n');
  });
  if (newestFirst.length > shown.length) {
    entries.push(
      `…(${newestFirst.length - shown.length} older frames omitted)`,
    );
  }
  return fence(entries.join('\n'));
}

function exceptionSections(chain: ExceptionChain, heading: string): string[] {
  const values = chain.values ?? [];
  if (values.length === 0) return [];
  const out = [`## ${heading}`];
  if (values.length > 1) {
    out.push(
      'Chained exceptions, oldest first: the last one is the one that was raised.',
    );
  }
  values.forEach((exc, i) => {
    if (values.length > 1) {
      const title = [exc.type, exc.value].filter(Boolean).join(': ');
      out.push(`### ${i + 1}. ${title}`);
    }
    const type = listItem('Type', exc.type);
    const value = listItem('Value', exc.value && oneLine(exc.value, 2000));
    out.push([type, value].filter(Boolean).join('\n'));
    const frames = framesBlock(exc.stacktrace?.frames ?? []);
    if (frames) {
      out.push('Stack trace, most recent call first:', frames);
    }
  });
  return out.filter(Boolean);
}

function messageOf(data: Json): string | undefined {
  const entry = data.logentry;
  if (isRecord(entry)) {
    return str(entry.formatted) ?? str(entry.message);
  }
  return str(data.message);
}

/** A query string with the value of every sensitive key replaced. */
function redactQuery(query: string): string {
  return query
    .split('&')
    .map((pair) => {
      const key = pair.split('=')[0] ?? '';
      let decoded = key;
      try {
        decoded = decodeURIComponent(key);
      } catch {
        // Keep the raw key.
      }
      return SENSITIVE_KEY.test(decoded) ? `${key}=[Filtered]` : pair;
    })
    .join('&');
}

/** An address with its query string redacted. */
function redactUrl(url: string): string {
  const at = url.indexOf('?');
  if (at < 0) return url;
  const hash = url.indexOf('#', at);
  const end = hash < 0 ? url.length : hash;
  return `${url.slice(0, at + 1)}${redactQuery(url.slice(at + 1, end))}${url.slice(end)}`;
}

function headersLine(raw: unknown): string | null {
  const pairs: [unknown, unknown][] = Array.isArray(raw)
    ? raw.filter(Array.isArray).map((p) => [p[0], p[1]])
    : isRecord(raw)
      ? Object.entries(raw)
      : [];
  const kept = pairs.flatMap(([name, value]) =>
    typeof name === 'string' &&
    KEPT_HEADERS.has(name.toLowerCase()) &&
    (typeof value === 'string' || typeof value === 'number')
      ? [`${name}: ${oneLine(String(value), 200)}`]
      : [],
  );
  return kept.length > 0 ? `- **Headers:** ${kept.join('; ')}` : null;
}

function queryLine(query: unknown): string | null {
  if (typeof query === 'string' && query !== '') {
    return `- **Query string:** ${oneLine(redactQuery(query))}`;
  }
  if (isRecord(query) || Array.isArray(query)) {
    return `- **Query string:** ${compactJson(query, MAX_VALUE)}`;
  }
  return null;
}

function bodyBlock(body: unknown): string[] {
  if (body === undefined || body === null || body === '') return [];
  const text =
    typeof body === 'string'
      ? truncate(body, MAX_BODY)
      : compactJson(body, MAX_BODY);
  return text ? ['Body:', fence(text)] : [];
}

function requestSection(request: unknown): string[] {
  if (!isRecord(request)) return [];
  const url = str(request.url);
  const head = [
    listItem('Method', str(request.method)),
    listItem('URL', url && oneLine(redactUrl(url))),
    headersLine(request.headers),
    queryLine(request.query_string),
  ]
    .filter(Boolean)
    .join('\n');
  const out = [...(head ? [head] : []), ...bodyBlock(request.data)];
  return out.length > 0 ? ['## Request', ...out] : [];
}

function contextSection(contexts: unknown, data: Json): string[] {
  const ctx = isRecord(contexts) ? contexts : {};
  const named = (value: unknown) =>
    isRecord(value)
      ? [str(value.name), str(value.version)].filter(Boolean).join(' ')
      : '';
  const trace = isRecord(ctx.trace) ? str(ctx.trace.trace_id) : undefined;
  const lines = [
    listItem('Runtime', named(ctx.runtime)),
    listItem('OS', named(ctx.os)),
    listItem('Browser', named(ctx.browser)),
    listItem('Server', str(data.server_name)),
    listItem('Trace ID', trace && `\`${trace}\``),
  ].filter(Boolean);
  return lines.length > 0 ? ['## Context', lines.join('\n')] : [];
}

function breadcrumbSection(data: Json): string[] {
  const crumbs = normalizeBreadcrumbs(
    parseEventData({ breadcrumbs: data.breadcrumbs }).breadcrumbs,
  );
  if (crumbs.length === 0) return [];
  const shown = crumbs.slice(-MAX_BREADCRUMBS);
  const lines = shown.map((crumb) => {
    const time =
      crumb.timestamp === undefined
        ? ''
        : `${new Date(crumb.timestamp * 1000).toISOString()} `;
    const label = [crumb.category ?? crumb.type, crumb.level]
      .filter(Boolean)
      .join('/');
    const message = crumb.message ? ` ${oneLine(crumb.message, 300)}` : '';
    const extra =
      crumb.data && Object.keys(crumb.data).length > 0
        ? ` ${compactJson(crumb.data, 300)}`
        : '';
    return `- ${time}${label ? `[${label}]` : ''}${message}${extra}`.trimEnd();
  });
  const omitted = crumbs.length - shown.length;
  return [
    `## Breadcrumbs (last ${shown.length}, oldest first)`,
    ...(omitted > 0 ? [`…(${omitted} earlier breadcrumbs omitted)`] : []),
    lines.join('\n'),
  ];
}

function runtimeLabel(contexts: unknown): string {
  const runtime = isRecord(contexts) ? contexts.runtime : undefined;
  return isRecord(runtime)
    ? [str(runtime.name), str(runtime.version)].filter(Boolean).join(' ')
    : '';
}

function identitySection({
  issue,
  event,
  issueUrl,
}: IssueMarkdownInput): string {
  const runtime = runtimeLabel(event.data?.contexts);
  const platform = [issue.platform ?? event.platform, runtime && `(${runtime})`]
    .filter(Boolean)
    .join(' ');
  return [
    listItem('Issue', `${issue.short_id} ([open in Rustrak](${issueUrl}))`),
    listItem('Level', issue.level ?? event.level),
    listItem('Status', issue.status),
    listItem('Culprit', issue.culprit && oneLine(issue.culprit)),
    listItem('First seen', issue.first_seen),
    listItem('Last seen', issue.last_seen),
    listItem('Events', String(issue.event_count)),
    listItem('Environment', event.environment),
    listItem('Release', event.release),
    listItem('Platform', platform),
    listItem('Event', `${event.event_id} at ${event.timestamp}`),
  ]
    .filter(Boolean)
    .join('\n');
}

/** A crash reported through `threads` (native, Go, JVM): the crashed thread. */
function threadSection(
  threads: ReturnType<typeof parseEventData>['threads'],
  exception: ExceptionChain,
): string[] {
  const list = Array.isArray(threads) ? threads : (threads?.values ?? []);
  const thread = findBestThread(list);
  const frames = readFrames(thread?.stacktrace);
  if (!thread || frames.length === 0) return [];
  const matched = matchExceptionForThread(exception, thread);
  return [
    '## Crashed thread',
    [
      listItem('Thread', thread.name ?? String(thread.id ?? '')),
      listItem('Type', matched?.type),
      listItem('Value', matched?.value),
    ]
      .filter(Boolean)
      .join('\n'),
    'Stack trace, most recent call first:',
    framesBlock(frames) ?? '',
  ];
}

/** What went wrong: the exception chain, else the crashed thread, else the message. */
function failureSections(
  data: Json,
  parsed: ReturnType<typeof parseEventData>,
  fallback: string | undefined,
): string[] {
  const exception = readExceptions(data.exception);
  const values = exception.values ?? [];
  if (values.length > 0) {
    return exceptionSections(
      exception,
      values.length > 1 ? 'Exceptions' : 'Exception',
    );
  }
  const thread = threadSection(parsed.threads, exception);
  if (thread.length > 0) return thread;
  const message = messageOf(data) ?? fallback;
  return message ? ['## Message', fence(truncate(message, 2000))] : [];
}

export function formatIssueMarkdown(input: IssueMarkdownInput): string {
  const { issue, event } = input;
  const data: Json = isRecord(event.data) ? event.data : {};
  const parsed = parseEventData(data);
  const userId = isRecord(data.user) ? str(data.user.id) : undefined;
  const tags = Object.entries(parsed.tags ?? {});

  const out: string[] = [
    '> Error report exported from Rustrak, a self-hosted error tracker. ' +
      'It describes one issue and one of its events. Use it to find and fix the cause in the codebase.',
    `# ${oneLine(issue.title, 300)}`,
    identitySection(input),
    ...failureSections(data, parsed, str(issue.value)),
    ...requestSection(data.request),
    ...(userId ? ['## User', listItem('ID', oneLine(userId, 200)) ?? ''] : []),
    ...(tags.length > 0
      ? [
          '## Tags',
          tags
            .map(([k, v]) => `- **${oneLine(k, 100)}:** ${oneLine(v, 200)}`)
            .join('\n'),
        ]
      : []),
    ...contextSection(data.contexts, data),
    ...breadcrumbSection(data),
  ];

  return `${out.filter((part) => part !== '').join('\n\n')}\n`;
}
