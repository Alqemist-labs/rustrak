import { describe, expect, it } from 'vitest';
import {
  formatIssueMarkdown,
  type IssueMarkdownInput,
} from './format-issue-markdown';

const ISSUE_URL = 'https://errors.example.com/projects/3/issues/abc';

function build(
  data: Record<string, unknown>,
  issue: Partial<IssueMarkdownInput['issue']> = {},
  event: Partial<IssueMarkdownInput['event']> = {},
): string {
  return formatIssueMarkdown({
    issueUrl: ISSUE_URL,
    issue: {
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
    },
    event: {
      data,
      event_id: '5f0c9a3e8d7b4c1a9e2f6b3d1a0c8e7f',
      timestamp: '2026-11-27T17:30:00Z',
      environment: 'production',
      release: 'v1.4.2',
      platform: 'ruby',
      level: 'error',
      server_name: '',
      ...event,
    },
  });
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
      lineno: 12,
      colno: 5,
      in_app: true,
      pre_context: ['  def show', '    @order = Order.find(1)'],
      context_line: '    @order.customer.name',
      post_context: ['  end'],
    },
  ),
  request: {
    method: 'GET',
    url: 'https://shop.example.com/orders/1?token=abc&page=2',
    query_string: 'token=abc&page=2',
    headers: {
      Host: 'shop.example.com',
      'X-Forwarded-For': '1.2.3.4',
      Cookie: '_session=SECRET',
      Authorization: 'Bearer SECRET',
      'X-Internal': 'drop-me',
    },
    data: { email: 'a@b.c', password: 'hunter2' },
  },
  user: { id: '77', ip_address: '1.2.3.4' },
  tags: { handled: 'no' },
  contexts: {
    runtime: { name: 'ruby', version: '3.3.0' },
    trace: { trace_id: '771a43a4192642f0b136d5159a501700' },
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
    expect(md).toContain(
      `**Issue:** SHOP-12 ([open in Rustrak](${ISSUE_URL}))`,
    );
    expect(md).toContain('**Events:** 42');
    expect(md).toContain('**Platform:** ruby (ruby 3.3.0)');
  });

  it('lists frames newest first, with the source of in-app ones only', () => {
    expect(md).toContain(
      [
        'app/controllers/orders_controller.rb:12:5 in show  [in app]',
        '  10 |   def show',
        '  11 |     @order = Order.find(1)',
        '> 12 |     @order.customer.name',
        '  13 |   end',
        '/gems/rack-3.0.0/lib/rack/runtime.rb:24 in call\n',
      ].join('\n'),
    );
  });

  it('keeps the request without secrets', () => {
    expect(md).toContain(
      '**URL:** https://shop.example.com/orders/1?token=[Filtered]&page=2',
    );
    expect(md).toContain('**Headers:** Host: shop.example.com');
    expect(md).toContain('**Query string:** token=[Filtered]&page=2');
    expect(md).toContain('"password":"[Filtered]"');
    expect(md).not.toMatch(/SECRET|hunter2|abc&|X-Internal|cookie/i);
  });

  it('filters secrets inside URLs wherever they appear', () => {
    const out = build({
      request: {
        url: 'https://admin:hunter2@shop.example.com/x?page=2#access_token=FRAG',
        headers: { Referer: 'https://shop.example.com/reset?token=REF' },
      },
      tags: { url: 'https://shop.example.com/cb?token=TAG' },
      breadcrumbs: {
        values: [
          {
            message: 'GET https://api.example.com/x?api_key=MSG',
            data: {
              url: 'https://api.example.com/x?api_key=DATA',
              to: '/reset?token=NAV',
              password: 'P',
            },
          },
        ],
      },
    });
    expect(out).toContain(
      '**URL:** https://shop.example.com/x?page=2#access_token=[Filtered]',
    );
    expect(out).toContain(
      'Referer: https://shop.example.com/reset?token=[Filtered]',
    );
    expect(out).toContain('GET https://api.example.com/x?api_key=[Filtered]');
    expect(out).toContain('"password":"[Filtered]"');
    expect(out).not.toMatch(/admin|hunter2|FRAG|REF\b|TAG|MSG|DATA|NAV|"P"/);
    expect(build({ request: { url: '/orders?token=T' } })).toContain(
      '**URL:** /orders?token=[Filtered]',
    );
  });

  it('reads a JSON or form body and query string pairs, and drops other text', () => {
    const copy = (data: unknown, type = 'application/json') =>
      build({
        request: {
          data,
          headers: [['Content-Type', type]],
          query_string: [
            ['token', 'QS'],
            ['page', '2'],
          ],
        },
      });
    const out = copy('{"password":"BODY","sku":"A1"}');
    expect(out).toContain('{"password":"[Filtered]","sku":"A1"}');
    expect(out).toContain(
      '**Query string:** {"token":"[Filtered]","page":"2"}',
    );
    expect(
      copy('password=FORM&sku=A1', 'application/x-www-form-urlencoded'),
    ).toContain('password=[Filtered]&sku=A1');
    expect(copy('password=TEXT', 'text/plain')).not.toContain('Body:');
    expect(out).not.toMatch(/BODY|QS/);
  });

  it('redacts a key by its words, not by any substring', () => {
    const out = build({
      request: {
        data: {
          className: 'Cart',
          passed: true,
          password: 'x',
          api_key: 'x',
          creditCard: 'x',
          csrftoken: 'x',
          passphrase: 'x',
        },
      },
      tags: { session_id: 'x', browser: 'Chrome' },
    });
    expect(out).toContain('"className":"Cart","passed":true');
    expect(out).toContain('"password":"[Filtered]"');
    expect(out).toContain('"api_key":"[Filtered]"');
    expect(out).toContain('"creditCard":"[Filtered]"');
    expect(out).toContain('"csrftoken":"[Filtered]"');
    expect(out).toContain('"passphrase":"[Filtered]"');
    expect(out).toContain('- **session_id:** [Filtered]');
    expect(out).toContain('- **browser:** Chrome');
  });

  it('filters the short and compound secret names, and only those', () => {
    const secrets = [
      'pass',
      'pwd',
      'card_number',
      'userSSN',
      'auth',
      'private_key',
      'credentials',
      'signature',
      'X-Amz-Signature',
      'jwt',
      'bearer',
      'cvv',
      'access_key',
      'accessKeyId',
      'refresh_token',
    ];
    const kept = ['sessionCount', 'tokenizer', 'author', 'passed', 'cardinal'];
    const out = build({
      request: {
        data: Object.fromEntries([...secrets, ...kept].map((k) => [k, 'v'])),
      },
    });
    for (const key of secrets) expect(out).toContain(`"${key}":"[Filtered]"`);
    for (const key of kept) expect(out).toContain(`"${key}":"v"`);
  });

  it('gives the user id, tags, runtime and trace id', () => {
    expect(md).toContain('## User\n\n- **ID:** 77');
    expect(md).not.toContain('1.2.3.4');
    expect(md).toContain('- **handled:** no');
    expect(md).toContain('**Runtime:** ruby 3.3.0');
    expect(md).toContain('**Trace ID:** `771a43a4192642f0b136d5159a501700`');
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
        tags: { k: inject('v') },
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
    expect(out).toMatch(/- 2026-\d\d-\d\dT[\d:.]+Z step 5\n/);
    expect(out).not.toContain('step 4\n');
    expect(
      build({
        breadcrumbs: { values: [{ message: 'µs', timestamp: 1.7e15 }] },
      }),
    ).toContain('- µs');
  });

  it('truncates a long request URL and body visibly', () => {
    const out = build({
      request: {
        url: `https://a.example/${'u'.repeat(5000)}`,
        data: { text: 'x'.repeat(5000) },
      },
    });
    expect(out).toContain('…(truncated)');
    expect(out.length).toBeLessThan(3000);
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
    expect(out).toContain('50 older frames omitted');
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

  it('filters secrets in frame variables', () => {
    const out = build(
      frames({
        filename: 'a.rb',
        in_app: true,
        vars: { password: 'VAR', id: 7 },
      }),
    );
    expect(out).toContain('vars: {"password":"[Filtered]","id":7}');
  });
});
