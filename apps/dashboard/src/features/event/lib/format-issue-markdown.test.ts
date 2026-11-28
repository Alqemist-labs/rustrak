import { describe, expect, it } from 'vitest';
import {
  formatIssueMarkdown,
  type IssueMarkdownInput,
} from './format-issue-markdown';

const ISSUE_URL = 'https://errors.example.com/projects/3/issues/abc';

function build(
  data: Record<string, unknown>,
  overrides: {
    issue?: Partial<IssueMarkdownInput['issue']>;
    event?: Partial<IssueMarkdownInput['event']>;
  } = {},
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
      ...overrides.issue,
    },
    event: {
      data,
      event_id: '5f0c9a3e8d7b4c1a9e2f6b3d1a0c8e7f',
      timestamp: '2026-11-27T17:30:00Z',
      environment: 'production',
      release: 'v1.4.2',
      platform: 'ruby',
      level: 'error',
      ...overrides.event,
    },
  });
}

/** A Rails event as sentry-ruby sends it: `null` holes in the context arrays. */
const RAILS_EVENT = {
  exception: {
    values: [
      {
        type: 'NoMethodError',
        value: "undefined method `name' for nil",
        stacktrace: {
          frames: [
            {
              filename: '/gems/rack-3.0.0/lib/rack/runtime.rb',
              function: 'call',
              lineno: 24,
              in_app: false,
              pre_context: [null, null, null],
              context_line: null,
              post_context: [null, null, null],
            },
            {
              filename: 'app/controllers/orders_controller.rb',
              function: 'show',
              lineno: 12,
              in_app: true,
              pre_context: [null, '  def show', '    @order = Order.find(1)'],
              context_line: '    @order.customer.name',
              post_context: ['  end', null, '  private'],
            },
          ],
        },
      },
    ],
  },
  request: {
    method: 'GET',
    url: 'https://shop.example.com/orders/1?token=abc&page=2',
    query_string: 'token=abc&page=2',
    headers: {
      Host: 'shop.example.com',
      'User-Agent': 'Mozilla/5.0',
      Cookie: '_session=SECRET',
      Authorization: 'Bearer SECRET',
      'Set-Cookie': 'a=SECRET',
      'X-Internal': 'drop-me',
    },
    data: { email: 'a@b.c', password: 'hunter2' },
  },
  user: { id: '77', email: 'a@b.c', ip_address: '1.2.3.4' },
  tags: { handled: 'no', runtime: 'ruby 3.3.0' },
  contexts: {
    runtime: { name: 'ruby', version: '3.3.0' },
    os: { name: 'Linux', version: '6.1' },
    trace: { trace_id: '771a43a4192642f0b136d5159a501700' },
  },
  breadcrumbs: {
    values: [
      {
        category: 'sql.active_record',
        level: 'info',
        message: 'SELECT 1',
        timestamp: 1_795_800_000,
      },
    ],
  },
};

describe('formatIssueMarkdown', () => {
  describe('a Ruby on Rails event', () => {
    const md = build(RAILS_EVENT);

    it('opens with a preamble, the title and the identity of the issue', () => {
      expect(md).toMatch(/^> Error report exported from Rustrak/);
      expect(md).toContain('# NoMethodError: undefined method `name` for nil');
      expect(md).toContain(
        `**Issue:** SHOP-12 ([open in Rustrak](${ISSUE_URL}))`,
      );
      expect(md).toContain('**Level:** error');
      expect(md).toContain('**Status:** unresolved');
      expect(md).toContain('**Culprit:** OrdersController#show');
      expect(md).toContain('**First seen:** 2026-11-01T08:00:00Z');
      expect(md).toContain('**Last seen:** 2026-11-27T17:30:00Z');
      expect(md).toContain('**Events:** 42');
      expect(md).toContain('**Environment:** production');
      expect(md).toContain('**Release:** v1.4.2');
      expect(md).toContain('**Platform:** ruby (ruby 3.3.0)');
    });

    it('lists the newest frame first and flags the in-app one', () => {
      const app = md.indexOf('app/controllers/orders_controller.rb:12 in show');
      const gem = md.indexOf('rack/runtime.rb:24 in call');
      expect(app).toBeGreaterThan(-1);
      expect(gem).toBeGreaterThan(app);
      expect(md).toContain('in show  [in app]');
      expect(md).not.toContain('in call  [in app]');
    });

    it('prints the source around an in-app frame with real line numbers', () => {
      expect(md).toContain('  10 |   def show');
      expect(md).toContain('> 12 |     @order.customer.name');
      expect(md).toContain('  13 |   end');
      expect(md).toContain('  15 |   private');
    });

    it('treats null context entries as missing lines, not as text', () => {
      expect(md).not.toContain('null');
      expect(md).not.toContain('  9 |');
      expect(md).not.toContain('  14 |');
    });

    it('shows no source for a frame that is not the app', () => {
      const gemFrame = md
        .split('\n')
        .findIndex((line) => line.startsWith('/gems/rack-3.0.0'));
      expect(md.split('\n')[gemFrame + 1]).not.toMatch(/\|/);
    });

    it('keeps the request without secrets', () => {
      expect(md).toContain('**Method:** GET');
      expect(md).toContain(
        '**URL:** https://shop.example.com/orders/1?token=[Filtered]&page=2',
      );
      expect(md).not.toContain('token=abc');
      expect(md).toContain('Host: shop.example.com');
      expect(md).toContain('User-Agent: Mozilla/5.0');
      expect(md).toContain('**Query string:** token=[Filtered]&page=2');
      expect(md).toContain('"password":"[Filtered]"');
      expect(md).not.toContain('SECRET');
      expect(md).not.toContain('hunter2');
      expect(md).not.toContain('X-Internal');
      expect(md).not.toMatch(/cookie|authorization/i);
    });

    it('gives the user id and nothing else about them', () => {
      expect(md).toContain('## User\n\n- **ID:** 77');
      expect(md).not.toContain('1.2.3.4');
    });

    it('lists tags, the runtime and the trace id', () => {
      expect(md).toContain('- **handled:** no');
      expect(md).toContain('**Runtime:** ruby 3.3.0');
      expect(md).toContain('**OS:** Linux 6.1');
      expect(md).toContain('**Trace ID:** `771a43a4192642f0b136d5159a501700`');
    });

    it('lists breadcrumbs with their time', () => {
      expect(md).toContain('## Breadcrumbs (last 1, oldest first)');
      expect(md).toMatch(
        /- 20\d\d-\d\d-\d\dT[\d:.]+Z \[sql\.active_record\/info\] SELECT 1/,
      );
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
  });

  describe('a JavaScript event', () => {
    const md = build(
      {
        exception: {
          values: [
            {
              type: 'TypeError',
              value: "Cannot read properties of undefined (reading 'id')",
              stacktrace: {
                frames: [
                  {
                    filename: 'app:///main.js',
                    function: 'boot',
                    lineno: 1,
                    colno: 40,
                  },
                  {
                    filename: 'app:///cart.js',
                    function: 'total',
                    lineno: 3,
                    colno: 9,
                    in_app: true,
                    pre_context: ['const a = 1;', 'const b = 2;'],
                    context_line: 'return item.id;',
                    post_context: ['}'],
                  },
                ],
              },
            },
          ],
        },
        contexts: { browser: { name: 'Chrome', version: '131' } },
      },
      { issue: { platform: 'javascript' }, event: { platform: 'javascript' } },
    );

    it('prints line and column, newest first, even for oldest-first platforms', () => {
      expect(md).toContain('app:///cart.js:3:9 in total  [in app]');
      expect(md.indexOf('cart.js')).toBeLessThan(md.indexOf('main.js'));
      expect(md).toContain('> 3 | return item.id;');
      expect(md).toContain('  1 | const a = 1;');
    });

    it('names the browser', () => {
      expect(md).toContain('**Browser:** Chrome 131');
    });
  });

  describe('a chain of exceptions', () => {
    it('numbers them and says which was raised last', () => {
      const md = build({
        exception: {
          values: [
            { type: 'KeyError', value: 'a' },
            { type: 'RuntimeError', value: 'b' },
          ],
        },
      });
      expect(md).toContain('## Exceptions');
      expect(md).toContain('### 1. KeyError: a');
      expect(md).toContain('### 2. RuntimeError: b');
      expect(md).toContain('the last one is the one that was raised');
    });
  });

  describe('an event with no exception', () => {
    it('gives the log message', () => {
      const md = build({ logentry: { message: 'Payment webhook rejected' } });
      expect(md).toContain('## Message');
      expect(md).toContain('Payment webhook rejected');
      expect(md).not.toContain('## Exception');
    });

    it('falls back to the issue value when the payload has no message', () => {
      const md = build({}, { issue: { value: 'Something odd' } });
      expect(md).toContain('## Message\n\n```\nSomething odd\n```');
    });
  });

  describe('a crash reported through threads', () => {
    it('shows the crashed thread', () => {
      const md = build({
        threads: {
          values: [
            {
              id: 1,
              name: 'worker',
              stacktrace: { frames: [{ filename: 'idle.go', lineno: 1 }] },
            },
            {
              id: 2,
              name: 'main',
              crashed: true,
              stacktrace: {
                frames: [
                  {
                    filename: 'main.go',
                    function: 'run',
                    lineno: 9,
                    in_app: true,
                  },
                ],
              },
            },
          ],
        },
      });
      expect(md).toContain('## Crashed thread');
      expect(md).toContain('**Thread:** main');
      expect(md).toContain('main.go:9 in run  [in app]');
      expect(md).not.toContain('idle.go');
    });
  });

  describe('missing sections', () => {
    it('leaves out everything the event does not have', () => {
      const md = build(
        {},
        {
          issue: { culprit: '', value: '' },
          event: { release: '', environment: '' },
        },
      );
      for (const heading of [
        '## Exception',
        '## Message',
        '## Request',
        '## User',
        '## Tags',
        '## Context',
        '## Breadcrumbs',
      ]) {
        expect(md).not.toContain(heading);
      }
      expect(md).not.toContain('Culprit');
      expect(md).not.toContain('Release');
      expect(md).toContain('# NoMethodError');
    });

    it('survives fields the SDK sent as null or with the wrong type', () => {
      const md = build({
        exception: { values: [{ type: 'Boom', stacktrace: null }, null, 3] },
        request: null,
        user: null,
        tags: null,
        contexts: null,
        breadcrumbs: null,
      });
      expect(md).toContain('**Type:** Boom');
      expect(md).not.toContain('## Request');
    });

    it('skips a frame that is not an object and keeps the rest', () => {
      const md = build({
        exception: {
          values: [
            {
              type: 'Boom',
              stacktrace: { frames: [null, { filename: 'a.rb', lineno: 1 }] },
            },
          ],
        },
      });
      expect(md).toContain('a.rb:1');
    });
  });

  describe('size limits', () => {
    it('keeps the last 20 breadcrumbs and says how many it left out', () => {
      const values = Array.from({ length: 25 }, (_, i) => ({
        category: 'log',
        message: `step ${i}`,
        timestamp: 1_795_800_000 + i,
      }));
      const md = build({ breadcrumbs: { values } });
      expect(md).toContain('## Breadcrumbs (last 20, oldest first)');
      expect(md).toContain('(5 earlier breadcrumbs omitted)');
      expect(md).not.toContain('step 4\n');
      expect(md.indexOf('step 5')).toBeLessThan(md.indexOf('step 24'));
    });

    it('truncates a long request body visibly', () => {
      const md = build({
        request: { method: 'POST', data: 'x'.repeat(5000) },
      });
      expect(md).toContain('…(truncated)');
      expect(md.length).toBeLessThan(2500);
    });

    it('caps a very deep stack trace and keeps the newest frames', () => {
      const frames = Array.from({ length: 150 }, (_, i) => ({
        filename: `f${i}.rb`,
        lineno: i + 1,
      }));
      const md = build({
        exception: { values: [{ type: 'Deep', stacktrace: { frames } }] },
      });
      expect(md).toContain('f149.rb:150');
      expect(md).not.toContain('f0.rb:1\n');
      expect(md).toContain('50 older frames omitted');
    });

    it('does not let source code close the fence', () => {
      const md = build({
        exception: {
          values: [
            {
              type: 'Boom',
              stacktrace: {
                frames: [
                  {
                    filename: 'a.md',
                    lineno: 1,
                    in_app: true,
                    context_line: '```',
                  },
                ],
              },
            },
          ],
        },
      });
      expect(md).toContain('````');
    });
  });
});
