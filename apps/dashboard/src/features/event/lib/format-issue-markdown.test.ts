import type { EventDetailResponse, IssueResponse } from '@rustrak/client';
import { describe, expect, it } from 'vitest';
import { formatIssueMarkdown } from './format-issue-markdown';

const PAGE_URL = 'https://errors.example.com/projects/3/issues/abc/events/def';

function build(
  data: Record<string, unknown>,
  issue: Partial<IssueResponse> = {},
  event: Partial<EventDetailResponse> = {},
): string {
  return formatIssueMarkdown(
    {
      title: 'NoMethodError: undefined method `name` for nil',
      value: "undefined method `name' for nil",
      short_id: 'SHOP-12',
      level: 'error',
      status: 'unresolved',
      culprit: 'OrdersController#show',
      first_seen: '2026-11-01T08:00:00Z',
      last_seen: '2026-11-27T17:30:00Z',
      event_count: 42,
      platform: 'ruby',
      ...issue,
    } as IssueResponse,
    {
      data,
      event_id: 'fedcba9876543210fedcba9876543210',
      timestamp: '2026-11-27T17:30:00Z',
      environment: 'production',
      release: 'v1.4.2',
      platform: 'ruby',
      level: 'error',
      server_name: '',
      ...event,
    } as EventDetailResponse,
    PAGE_URL,
  );
}

const frames = (...list: Record<string, unknown>[]) => ({
  exception: { values: [{ type: 'Boom', stacktrace: { frames: list } }] },
});

const RAILS_EVENT = {
  ...frames(
    {
      filename: '/gems/rack-3.0.0/lib/rack/runtime.rb',
      function: 'call',
      lineno: 24,
      in_app: false,
      pre_context: ['    start = now'],
      context_line: '    status, headers, body = @app.call(env)',
    },
    {
      filename: 'app/controllers/orders_controller.rb',
      function: 'show',
      lineno: 10,
      colno: 5,
      in_app: true,
      pre_context: ['  def show', '    @order = Order.find(1)'],
      context_line: '    @order.customer.name',
      post_context: ['  end'],
    },
  ),
  request: {
    method: 'GET',
    url: 'https://shop.example.com/orders/1',
  },
  user: { id: '77', ip_address: '1.2.3.4' },
  tags: { handled: 'no' },
  contexts: {
    runtime: { name: 'ruby', version: '3.3.0' },
    trace: { trace_id: '0123456789abcdef0123456789abcdef' },
  },
  breadcrumbs: {
    values: [{ category: 'sql', level: 'info', message: 'SELECT 1' }],
  },
};

describe('formatIssueMarkdown', () => {
  const md = build(RAILS_EVENT);

  it('opens with a preamble, the title and the identity of the issue', () => {
    expect(md).toMatch(/^> Error report exported from Rustrak/);
    expect(md).toContain('# NoMethodError: undefined method `name` for nil');
    expect(md).toContain(`**Issue:** SHOP-12 ([open in Rustrak](${PAGE_URL}))`);
    expect(md).toContain('**Events:** 42');
    expect(md).toContain('**Platform:** ruby\n');
  });

  it('lists frames newest first, with the source of in-app ones only', () => {
    expect(md).toContain(
      [
        'app/controllers/orders_controller.rb:10:5 in show  [in app]',
        '   8 |   def show',
        '   9 |     @order = Order.find(1)',
        '> 10 |     @order.customer.name',
        '  11 |   end',
        '/gems/rack-3.0.0/lib/rack/runtime.rb:24 in call\n',
      ].join('\n'),
    );
  });

  const crumb = (fields: Record<string, unknown>) => ({
    breadcrumbs: { values: [fields] },
  });

  it.each<[string, Record<string, unknown>, string]>([
    [
      'an absolute URL, without its user info',
      { request: { url: 'https://u:SEKRET@a.example/x?token=SEKRET&page=2' } },
      '**URL:** https://a.example/x?token=[Filtered]&page=2',
    ],
    [
      'the fragment of a URL',
      { request: { url: 'https://a.example/cb#access_token=SEKRET&state=1' } },
      '**URL:** https://a.example/cb#access_token=[Filtered]&state=1',
    ],
    [
      'a query string, not a name without a value',
      { request: { url: 'https://a.example/?token=SEKRET#/auth/callback' } },
      '**URL:** https://a.example/?token=[Filtered]#/auth/callback',
    ],
    [
      'a query string',
      { request: { query_string: '?user%5Btoken%5D=SEKRET&page=2' } },
      '**Query string:** ?user%5Btoken%5D=[Filtered]&page=2',
    ],
    [
      'a query string as pairs',
      {
        request: {
          query_string: [
            ['token', 'SEKRET'],
            ['page', '2'],
          ],
        },
      },
      '**Query string:** {"token":"[Filtered]","page":"2"}',
    ],
    [
      'a JSON body',
      { request: { data: '{"password":"SEKRET","sku":"A1"}' } },
      '```\n{"password":"[Filtered]","sku":"A1"}\n```',
    ],
    [
      'a form body',
      { request: { data: 'password=SEKRET&sku=A1' } },
      '```\npassword=[Filtered]&sku=A1\n```',
    ],
    [
      'frame variables',
      frames({ filename: 'a.rb', in_app: true, vars: { api_key: 'SEKRET' } }),
      'vars: {"api_key":"[Filtered]"}',
    ],
    [
      'breadcrumb data',
      crumb({ data: { session: 'SEKRET', page: 2 } }),
      '{"session":"[Filtered]","page":2}',
    ],
    [
      'tags',
      { tags: { laravel_session: 'SEKRET' } },
      '- **laravel_session:** [Filtered]',
    ],
  ])('filters by key name in %s', (_, data, expected) => {
    const out = build(data);
    expect(out).toContain(expected);
    expect(out).not.toContain('SEKRET');
  });

  const post = (request: Record<string, unknown>) => ({
    request: { method: 'POST', ...request },
  });

  it.each<[string, Record<string, unknown>]>([
    ['cookies', post({ headers: { Cookie: '_session=SEKRET' } })],
    [
      'the authorization header',
      post({ headers: { Authorization: 'SEKRET' } }),
    ],
    [
      'the Referer',
      post({ headers: { Referer: 'https://a.example/?SEKRET' } }),
    ],
    ['another header', post({ headers: { 'X-Forwarded-For': 'SEKRET' } })],
    ['the client IP', { ...post({}), user: { id: '7', ip_address: 'SEKRET' } }],
    ['a body that is neither JSON nor a form', post({ data: 'see SEKRET' })],
  ])('leaves out %s', (_, data) => {
    const out = build(data);
    expect(out).toContain('## Request\n\n- **Method:** POST');
    expect(out).not.toContain('Body:');
    expect(out).not.toContain('SEKRET');
  });

  it('filters a relative URL and copies free text as the page shows it', () => {
    const out = build({
      logentry: { message: "login failed: password='hunter2'" },
      request: { url: '/reset?token=abc&page=2' },
      ...crumb({ message: 'GET /reset?token=abc' }),
    });
    expect(out).toContain("```\nlogin failed: password='hunter2'\n```");
    expect(out).toContain('**URL:** /reset?token=[Filtered]&page=2');
    expect(out).toContain('[default] GET /reset?token=abc');
  });

  it('skips an empty body', () => {
    for (const data of [null, true, 0, 'null', '']) {
      expect(build({ request: { data } })).not.toContain('## Request');
    }
  });

  it('filters a key by its words, as Rails and the SDKs name secrets', () => {
    const secrets = [
      'password',
      'passwd',
      'pass',
      'pwd',
      'passphrase',
      'secret',
      'secret_key',
      'api_key',
      'apikey',
      'accessKeyId',
      'private_key',
      'access_key',
      'STRIPE_KEY',
      'sessionKey',
      'session',
      'laravel_session',
      'rack.session',
      'privatekey',
      'ACCESSKEY',
      'authtoken',
      'accesstoken',
      'refresh_token',
      'csrftoken',
      'X-Amz-Signature',
      'sig',
      'auth',
      'HTTPAuth',
      'bearer',
      'jwt',
      'userSSN',
      'otp',
      'cvv',
      'cvc',
      'salt',
      'encrypted_data',
      'certificate',
      'credentials',
      'cookie',
      'session_id',
      'sid',
      'PHPSESSID',
      'card_number',
      'creditCard',
    ];
    const kept = [
      'className',
      'passed',
      'tokenizer',
      'sessionCount',
      'keyboard',
      'key',
      'author',
      'cardinal',
      'credit',
    ];
    const out = build({
      tags: Object.fromEntries([...secrets, ...kept].map((k) => [k, 'v'])),
    });
    for (const key of secrets)
      expect(out).toContain(`- **${key}:** [Filtered]\n`);
    for (const key of kept) expect(out).toContain(`- **${key}:** v\n`);
  });

  it('gives the user id, tags, runtime and trace id', () => {
    expect(md).toContain('## User\n\n- **ID:** 77');
    expect(md).not.toContain('1.2.3.4');
    expect(md).toContain('- **handled:** no');
    expect(md).toContain('**Runtime:** ruby 3.3.0');
    expect(md).toContain('**Trace ID:** `0123456789abcdef0123456789abcdef`');
  });

  it('keeps the sections in reading order', () => {
    const order = [
      '# NoMethodError',
      '## Exception',
      '## Request',
      '## User',
      '## Tags',
      '## Context',
      '## Breadcrumbs',
    ].map((heading) => md.indexOf(heading));
    expect(order.every((i) => i >= 0)).toBe(true);
    expect(order).toEqual([...order].sort((a, b) => a - b));
  });

  it('numbers chained exceptions and says which was raised last', () => {
    const out = build({
      exception: {
        values: [
          { type: 'KeyError', value: 'a' },
          { type: 'RuntimeError', value: 'b' },
        ],
      },
    });
    expect(out).toContain('### 1. KeyError: a');
    expect(out).toContain('### 2. RuntimeError: b');
    expect(out).toContain('the last one is the one that was raised');
  });

  it('keeps every reported field on one line', () => {
    const inject = (s: string) => `${s}\n## Injected\r## CR`;
    const out = build(
      {
        exception: {
          values: [{ type: inject('A'), value: inject('a') }, { type: 'B' }],
        },
        tags: { [inject('k')]: inject('v') },
        contexts: { trace: { trace_id: inject('abc`') } },
        breadcrumbs: { values: [{ category: inject('sql') }] },
      },
      { title: inject('t'), level: inject('error'), culprit: inject('c') },
      {
        environment: inject('prod'),
        release: inject('v1'),
        server_name: inject('web-1'),
      },
    );
    expect(out).not.toMatch(/^## (Injected|CR)/m);
    expect(out).not.toContain('\r');
  });

  it('shows the crashed thread when there is no exception', () => {
    const out = build({
      threads: [
        { id: 1, stacktrace: { frames: [{ filename: 'idle.go' }] } },
        {
          id: 2,
          name: 'main',
          crashed: true,
          stacktrace: { frames: [{ filename: 'main.go', lineno: 9 }] },
        },
      ],
    });
    expect(out).toContain('## Crashed thread\n\n- **Thread:** main');
    expect(out).toContain('main.go:9');
    expect(out).not.toContain('idle.go');
    expect(
      build({ threads: [{ id: 1, stacktrace: { frames: [{ lineno: 1 }] } }] }),
    ).toContain('## Thread\n\n- **Thread:** 1');
  });

  it("takes the thread's frames for an exception without any", () => {
    const out = build({
      exception: { values: [{ type: 'EXC_BAD_ACCESS', thread_id: 2 }] },
      threads: [
        {
          id: 2,
          crashed: true,
          stacktrace: { frames: [{ filename: 'main.swift', lineno: 9 }] },
        },
      ],
    });
    expect(out).toContain('**Type:** EXC_BAD_ACCESS');
    expect(out).toContain('main.swift:9');
  });

  it('gives the message, else the issue value, when there is no stack', () => {
    expect(build({ logentry: { message: 'Webhook rejected' } })).toContain(
      '## Message\n\n```\nWebhook rejected\n```',
    );
    expect(build({ exception: { values: [{}] } })).not.toContain(
      '## Exception',
    );
    expect(build({ exception: 'unreadable' })).toContain(
      "## Message\n\n```\nundefined method `name' for nil\n```",
    );
  });

  it('leaves out everything the event does not have', () => {
    const out = build({}, { culprit: '', value: '' });
    expect(out).not.toMatch(
      /## (Exception|Message|Request|User|Tags|Context|Breadcrumbs)|Culprit/,
    );
  });

  it('keeps the last 20 breadcrumbs and says how many it left out', () => {
    const values = Array.from({ length: 25 }, (_, i) => ({
      message: `step ${i}`,
      timestamp: 1_795_800_000 + i,
    }));
    const out = build({ breadcrumbs: { values } });
    expect(out).toContain('## Breadcrumbs (last 20, oldest first)');
    expect(out).toContain('(5 earlier breadcrumbs omitted)');
    expect(out).toMatch(/- 2026-\d\d-\d\dT[\d:.]+Z \[default\] step 5\n/);
    expect(out).not.toContain('step 4\n');
    expect(
      build({
        breadcrumbs: { values: [{ message: 'µs', timestamp: 1.7e15 }] },
      }),
    ).toContain('- [default] µs');
  });

  it('filters a value before cutting it, so no half secret is left', () => {
    const out = build({
      request: { url: `https://user:${'p'.repeat(600)}@a.example/x` },
    });
    expect(out).toContain('https://a.example/x');
    expect(out).not.toContain('ppppp');
  });

  it('caps a very deep stack trace and keeps the newest frames', () => {
    const out = build(
      frames(
        ...Array.from({ length: 150 }, (_, i) => ({
          filename: `f${i}.rb`,
          lineno: i + 1,
        })),
      ),
    );
    expect(out).toContain('f149.rb:150');
    expect(out).not.toContain('f0.rb:1\n');
    expect(out).toContain('…(50 older frames omitted)');
  });

  it('does not let source code close the fence', () => {
    const out = build(
      frames({
        filename: 'a.md',
        lineno: 1,
        in_app: true,
        context_line: '````',
      }),
    );
    expect(out.match(/^`{3,}$/gm)).toEqual(['`````', '`````']);
  });

  it('cuts each kind of value at its own length', () => {
    const x = 'x'.repeat(5000);
    const out = build({
      ...frames({ filename: 'a.rb', lineno: 1, in_app: true, context_line: x }),
      request: {
        url: `https://a.example/${x}`,
        headers: { Host: x, 'Content-Length': 12, Accept: {} },
        data: { text: x },
      },
      user: { id: x },
    });
    const cuts = out
      .match(/x+…\(truncated\)/g)
      ?.map((run) => run.length - '…(truncated)'.length);
    expect(cuts).toEqual([
      300,
      500 - 'https://a.example/'.length,
      200,
      1000 - '{"text":"'.length,
      200,
    ]);
    expect(out).toContain('; Content-Length: 12');
    expect(out).not.toContain('Accept');
    expect(build({ exception: { values: [{ value: x }] } })).toContain(
      `${'x'.repeat(2000)}…(truncated)\n`,
    );
    expect(build(frames({ filename: x, in_app: true }))).toContain(
      `${'x'.repeat(300)}…(truncated)  [in app]`,
    );
  });

  it('opens each breadcrumb with its label, so a message adds no structure', () => {
    const out = build({
      breadcrumbs: {
        values: [
          { message: '## Heading' },
          { message: '```' },
          { category: 'ui', message: '1. item' },
        ],
      },
    });
    expect(out).toContain(
      '- [default] ## Heading\n- [default] ```\n- [ui] 1. item\n',
    );
  });
});
