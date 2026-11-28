//! N+1 query detection over one transaction's spans
//! (`services::n_plus_one`): what is an N+1, and the near misses that are not.

use rustrak::config::NPlusOneConfig;
use rustrak::services::n_plus_one::{detect, Problem, Trace};
use serde_json::{json, Value};

const ROOT: &str = "a000000000000000";
const VIEW: &str = "b000000000000000";

/// Builds a transaction's spans one after the other, from `t = 0`.
struct Spans {
    spans: Vec<Value>,
    clock: f64,
    next_id: u32,
}

impl Spans {
    fn new() -> Self {
        Self {
            spans: Vec::new(),
            clock: 1_700_000_000.0,
            next_id: 0,
        }
    }

    /// A span of `ms` milliseconds under `parent`, starting where the last
    /// one ended. Returns its id.
    fn add(&mut self, parent: &str, op: &str, description: &str, ms: f64) -> String {
        self.add_with(parent, op, description, ms, json!({}))
    }

    fn add_with(
        &mut self,
        parent: &str,
        op: &str,
        description: &str,
        ms: f64,
        data: Value,
    ) -> String {
        self.next_id += 1;
        let id = format!("{:016x}", 0xc000_0000_u64 + u64::from(self.next_id));
        let start = self.clock;
        self.clock += ms / 1000.0;
        self.spans.push(json!({
            "span_id": id,
            "parent_span_id": parent,
            "op": op,
            "description": description,
            "start_timestamp": start,
            "timestamp": self.clock,
            "data": data,
        }));
        id
    }

    /// A query under the view.
    fn query(&mut self, sql: &str, ms: f64) -> String {
        self.add(VIEW, "db.sql.active_record", sql, ms)
    }

    /// A cache read of `ms` with `keys` as `cache.key`, and the query that
    /// served it: a sibling under the view starting inside the read, as
    /// sentry-ruby reports a read from a database-backed cache store.
    fn cache_read(&mut self, keys: Value, ms: f64, query_ms: f64) {
        let start = self.clock;
        self.add_with(
            VIEW,
            "cache.get",
            "ActiveSupport::Cache::Store",
            ms,
            json!({ "cache.key": keys, "cache.hit": true }),
        );
        let end = self.clock;
        self.clock = start + (ms - query_ms) / 1000.0;
        self.query(
            r#"SELECT "cache_entries"."key", "cache_entries"."value" FROM "cache_entries" WHERE "cache_entries"."key_hash" IN (42)"#,
            query_ms,
        );
        self.clock = end;
    }

    /// The view span, which every query runs under, first.
    fn with_view() -> Self {
        let mut spans = Self::new();
        spans.spans.push(json!({
            "span_id": VIEW,
            "parent_span_id": ROOT,
            "op": "view.process_action.action_controller",
            "description": "PostsController#index",
            "start_timestamp": spans.clock,
            "timestamp": spans.clock + 10.0,
        }));
        spans
    }

    fn trace(&self) -> Option<Trace> {
        let transaction = json!({
            "transaction": "PostsController#index",
            "contexts": { "trace": { "span_id": ROOT, "op": "http.server" } },
        });
        Trace::from_transaction(&transaction, &self.spans)
    }

    fn detect(&self) -> Vec<Problem> {
        self.detect_with(&NPlusOneConfig::default())
    }

    fn detect_with(&self, config: &NPlusOneConfig) -> Vec<Problem> {
        self.trace().map_or_else(Vec::new, |t| detect(&t, config))
    }
}

fn author(id: u32) -> String {
    format!(r#"SELECT "authors".* FROM "authors" WHERE "authors"."id" = {id} LIMIT 1"#)
}

const POSTS: &str = r#"SELECT "posts".* FROM "posts" WHERE "posts"."status" = 'published'"#;
const AUTHOR_SHAPE: &str = r#"SELECT "authors".* FROM "authors" WHERE "authors"."id" = ? LIMIT ?"#;

#[test]
fn the_same_query_run_once_per_record_is_an_n_plus_one() {
    let mut spans = Spans::with_view();
    let source = spans.query(POSTS, 4.0);
    let repeats: Vec<String> = (1..=6).map(|i| spans.query(&author(i), 12.0)).collect();

    let problems = spans.detect();

    assert_eq!(problems.len(), 1, "{problems:?}");
    let problem = &problems[0];
    assert_eq!(problem.query, AUTHOR_SHAPE);
    assert_eq!(problem.pattern, vec![AUTHOR_SHAPE.to_string()]);
    assert_eq!(problem.op, "db.sql.active_record");
    assert_eq!(problem.repeats, 6);
    assert!(
        (problem.duration_ms - 72.0).abs() < 0.01,
        "{}",
        problem.duration_ms
    );
    assert_eq!(problem.offender_span_ids, repeats);
    assert_eq!(problem.cause_span_ids, vec![source]);
    assert_eq!(problem.parent_span_id, VIEW);
    assert_eq!(
        problem.parent_span,
        "view.process_action.action_controller - PostsController#index"
    );
}

#[test]
fn too_few_repeats_are_not_an_n_plus_one() {
    let mut spans = Spans::with_view();
    spans.query(POSTS, 4.0);
    (1..=4).for_each(|i| {
        spans.query(&author(i), 30.0);
    });
    assert_eq!(spans.detect(), vec![]);
}

#[test]
fn repeats_that_take_too_little_time_are_not_an_n_plus_one() {
    let mut spans = Spans::with_view();
    spans.query(POSTS, 4.0);
    (1..=20).for_each(|i| {
        spans.query(&author(i), 2.0);
    });
    assert_eq!(spans.detect(), vec![], "40 ms is under the 50 ms default");

    let lower = NPlusOneConfig {
        min_duration_ms: 20.0,
        ..NPlusOneConfig::default()
    };
    assert_eq!(spans.detect_with(&lower).len(), 1);
}

#[test]
fn repeats_under_different_parents_are_not_one_n_plus_one() {
    let mut spans = Spans::with_view();
    spans.query(POSTS, 4.0);
    for i in 1..=6 {
        // Every other one runs straight under the transaction.
        let parent = if i % 2 == 0 { VIEW } else { ROOT };
        spans.add(parent, "db.sql.active_record", &author(i), 20.0);
    }
    assert_eq!(spans.detect(), vec![]);
}

#[test]
fn repeats_broken_up_by_other_queries_are_not_an_n_plus_one() {
    let mut spans = Spans::with_view();
    spans.query(POSTS, 4.0);
    for i in 1..=6 {
        spans.query(&author(i), 20.0);
        // A different query each time, so no loop repeats either.
        spans.query(&format!("SELECT * FROM t{i} WHERE id = 1"), 1.0);
    }
    assert_eq!(spans.detect(), vec![]);
}

#[test]
fn different_queries_in_a_row_are_not_an_n_plus_one() {
    let mut spans = Spans::with_view();
    spans.query(POSTS, 4.0);
    for table in ["a", "b", "c", "d", "e", "f"] {
        spans.query(&format!("SELECT * FROM {table} WHERE id = 1"), 20.0);
    }
    assert_eq!(spans.detect(), vec![]);
}

#[test]
fn repeats_need_a_different_query_before_them() {
    // Sentry's N+1 is a source query and the repeats it led to: the same
    // query over and over with nothing before it is not one.
    let mut spans = Spans::with_view();
    (1..=8).for_each(|i| {
        spans.query(&author(i), 20.0);
    });
    assert_eq!(spans.detect(), vec![]);

    spans.spans.insert(1, spans.spans[1].clone());
    spans.spans[1]["span_id"] = json!("d000000000000000");
    spans.spans[1]["description"] = json!(POSTS);
    assert_eq!(spans.detect().len(), 1);
}

#[test]
fn cached_queries_neither_count_nor_break_a_run() {
    let mut spans = Spans::with_view();
    spans.query(POSTS, 4.0);
    for i in 1..=5 {
        spans.query(&author(i), 15.0);
        spans.add_with(
            VIEW,
            "db.sql.active_record",
            &author(i),
            0.0,
            json!({ "cached": true }),
        );
    }
    let problems = spans.detect();
    assert_eq!(problems.len(), 1, "{problems:?}");
    assert_eq!(problems[0].repeats, 5);

    let mut cached = Spans::with_view();
    cached.query(POSTS, 4.0);
    for i in 1..=8 {
        let data = json!({ "cached": i > 3 });
        cached.add_with(VIEW, "db.sql.active_record", &author(i), 20.0, data);
    }
    assert_eq!(cached.detect(), vec![], "three real queries, five cached");
}

#[test]
fn a_truncated_query_is_not_reported() {
    let mut spans = Spans::with_view();
    spans.query(POSTS, 4.0);
    (1..=6).for_each(|i| {
        spans.query(
            &format!("SELECT * FROM authors WHERE id = {i} AND ..."),
            20.0,
        );
    });
    assert_eq!(spans.detect(), vec![]);
}

#[test]
fn redis_commands_are_not_queries() {
    let mut spans = Spans::with_view();
    spans.query(POSTS, 4.0);
    (1..=6).for_each(|i| {
        spans.add(VIEW, "db.redis", &format!("GET author:{i}"), 20.0);
    });
    assert_eq!(spans.detect(), vec![]);
}

#[test]
fn reads_of_different_cache_entries_are_not_a_loop() {
    // A page reading three cache entries, one slow: the same op and the same
    // query three times, but three different reads.
    let mut spans = Spans::with_view();
    spans.query(POSTS, 4.0);
    spans.cache_read(json!(["production:author_directory"]), 106.0, 4.0);
    spans.cache_read(json!(["production:footer_articles"]), 5.0, 4.0);
    spans.cache_read(json!(["production:post_tag_counts"]), 5.0, 4.0);
    assert_eq!(spans.detect(), vec![]);

    // Nor many of them, by the plain N+1 pass.
    let mut many = Spans::with_view();
    many.query(POSTS, 4.0);
    for name in ["a", "b", "c", "d", "e", "f"] {
        many.cache_read(json!(format!("production:{name}_counts")), 12.0, 10.0);
    }
    assert_eq!(many.detect(), vec![]);
}

#[test]
fn a_cache_read_per_record_is_an_n_plus_one() {
    let mut spans = Spans::with_view();
    spans.query(POSTS, 4.0);
    for i in 1..=4 {
        let key =
            format!("production:views/posts/_post:5f1c0e2a9b/posts/{i}-2026112809300{i}000000");
        spans.cache_read(json!([key]), 20.0, 8.0);
    }
    let problems = spans.detect();
    assert_eq!(problems.len(), 1, "{problems:?}");
    assert_eq!(problems[0].repeats, 4);

    // Records keyed by UUID, the key given as a string.
    let mut uuids = Spans::with_view();
    uuids.query(POSTS, 4.0);
    for uuid in [
        "3f2a9c1e-ab12-4c3d-9e8f-0123456789ab",
        "deadbeef-cafe-face-bead-fedcbafedcba",
        "00000000-0000-4000-8000-000000000000",
    ] {
        uuids.cache_read(json!(format!("production:reports/{uuid}")), 20.0, 8.0);
    }
    assert_eq!(uuids.detect().len(), 1);
}

#[test]
fn a_multi_key_read_is_one_shape_whatever_the_record_count() {
    let mut spans = Spans::with_view();
    spans.query(POSTS, 4.0);
    for n in [2, 5, 3] {
        let keys: Vec<String> = (0..n)
            .map(|i| format!("production:author/{}", n * 10 + i))
            .collect();
        spans.cache_read(json!(keys), 20.0, 8.0);
    }
    assert_eq!(spans.detect().len(), 1);
}

#[test]
fn cache_reads_without_a_key_are_told_apart_by_their_op_alone() {
    // What Sentry does for every span that is not a query.
    let mut spans = Spans::with_view();
    spans.query(POSTS, 4.0);
    for _ in 0..3 {
        spans.cache_read(Value::Null, 20.0, 8.0);
    }
    assert_eq!(spans.detect().len(), 1);
}

const ATTACHMENTS: &str = r#"SELECT "active_storage_attachments".* FROM "active_storage_attachments" WHERE "active_storage_attachments"."record_id" = 1 AND "active_storage_attachments"."name" = 'image' LIMIT 1"#;

fn image_loop(spans: &mut Spans, records: u32, ms: f64) {
    for i in 0..records {
        spans.query(&ATTACHMENTS.replace("= 1", &format!("= {i}")), ms);
        spans.query(
            &format!(r#"SELECT "active_storage_blobs".* FROM "active_storage_blobs" WHERE "active_storage_blobs"."id" = {} LIMIT 1"#, 100 + i),
            ms,
        );
        spans.query(
            &format!(r#"SELECT "active_storage_variant_records".* FROM "active_storage_variant_records" WHERE "active_storage_variant_records"."blob_id" = {}"#, 100 + i),
            ms,
        );
    }
}

#[test]
fn a_loop_of_several_queries_is_an_n_plus_one() {
    let mut spans = Spans::with_view();
    spans.query(POSTS, 4.0);
    image_loop(&mut spans, 4, 6.0);

    let problems = spans.detect();

    assert_eq!(problems.len(), 1, "{problems:?}");
    let problem = &problems[0];
    assert_eq!(problem.repeats, 4);
    assert_eq!(problem.pattern.len(), 3);
    assert!(
        problem
            .query
            .starts_with(r#"SELECT "active_storage_attachments".*"#),
        "named after its smallest shape: {}",
        problem.query
    );
    assert_eq!(problem.offender_span_ids.len(), 12);
    assert_eq!(problem.parent_span_id, VIEW);
    assert!((problem.duration_ms - 72.0).abs() < 0.01);
}

#[test]
fn a_loop_is_named_the_same_whichever_record_it_is_caught_at() {
    let mut aligned = Spans::with_view();
    aligned.query(POSTS, 4.0);
    image_loop(&mut aligned, 4, 6.0);

    // The same loop, entered at its second query.
    let mut shifted = Spans::with_view();
    shifted.query(POSTS, 4.0);
    shifted.query(
        r#"SELECT "active_storage_blobs".* FROM "active_storage_blobs" WHERE "active_storage_blobs"."id" = 7 LIMIT 1"#,
        6.0,
    );
    shifted.query(
        r#"SELECT "active_storage_variant_records".* FROM "active_storage_variant_records" WHERE "active_storage_variant_records"."blob_id" = 7"#,
        6.0,
    );
    image_loop(&mut shifted, 4, 6.0);

    let (a, b) = (aligned.detect(), shifted.detect());
    assert_eq!(a.len(), 1);
    assert_eq!(b.len(), 1);
    assert_eq!(a[0].query, b[0].query);
}

#[test]
fn a_loop_run_too_few_times_is_not_an_n_plus_one() {
    let mut spans = Spans::with_view();
    spans.query(POSTS, 4.0);
    image_loop(&mut spans, 2, 20.0);
    assert_eq!(spans.detect(), vec![]);
}

#[test]
fn a_loop_straight_under_the_transaction_is_reported() {
    // A background job has no view span: its queries are the root's
    // children, which Sentry's cycle pass never reports.
    let mut spans = Spans::new();
    for author in 0..40 {
        spans.add(
            ROOT,
            "db.sql.active_record",
            &format!(
                r#"SELECT 1 AS one FROM "posts" WHERE "posts"."author_id" = {author} LIMIT 1"#
            ),
            2.5,
        );
        spans.add(
            ROOT,
            "db.sql.active_record",
            &format!(r#"SELECT COUNT(*) FROM "posts" WHERE "posts"."author_id" = {author}"#),
            2.5,
        );
    }
    let problems = spans.detect();
    assert_eq!(problems.len(), 1, "{problems:?}");
    assert_eq!(problems[0].parent_span_id, ROOT);
    assert_eq!(
        problems[0].parent_span,
        "http.server - PostsController#index"
    );
    assert_eq!(problems[0].repeats, 40);
}

#[test]
fn a_loop_that_skips_a_query_now_and_then_is_counted_in_records() {
    // A feed job: an `exists?` per author, and a `count` only for the
    // authors that have posts, so the two-query loop breaks now and then.
    let mut spans = Spans::new();
    for author in 0..60 {
        spans.add(
            ROOT,
            "db.sql.active_record",
            &format!(
                r#"SELECT 1 AS one FROM "posts" WHERE "posts"."author_id" = {author} LIMIT 1"#
            ),
            6.0,
        );
        if author % 9 != 4 {
            spans.add(
                ROOT,
                "db.sql.active_record",
                &format!(r#"SELECT COUNT(*) FROM "posts" WHERE "posts"."author_id" = {author}"#),
                6.0,
            );
        }
    }
    let problems = spans.detect();
    assert_eq!(problems.len(), 1, "{problems:?}");
    let problem = &problems[0];
    assert_eq!(problem.pattern.len(), 2, "{:?}", problem.pattern);
    assert_eq!(problem.repeats * 2, problem.offender_span_ids.len());
    assert!(problem.repeats >= 30, "{}", problem.repeats);
    let unique: std::collections::HashSet<&String> = problem.offender_span_ids.iter().collect();
    assert_eq!(unique.len(), problem.offender_span_ids.len());
}

#[test]
fn one_query_repeated_in_two_places_is_one_problem() {
    let mut spans = Spans::with_view();
    spans.query(POSTS, 4.0);
    (1..=6).for_each(|i| {
        spans.query(&author(i), 12.0);
    });
    spans.add(VIEW, "template.render", "posts/index.html.erb", 5.0);
    spans.query(POSTS, 4.0);
    (7..=12).for_each(|i| {
        spans.query(&author(i), 12.0);
    });

    let problems = spans.detect();

    assert_eq!(problems.len(), 1, "{problems:?}");
    assert_eq!(problems[0].repeats, 12);
    assert_eq!(problems[0].offender_span_ids.len(), 12);
    assert!((problems[0].duration_ms - 144.0).abs() < 0.01);
}

/// Three posts, each loading its author then the author's comments one
/// by one: `[R, Q x 5]` three times, a plain N+1 inside a loop.
fn loop_around_an_n_plus_one(record: &str, repeated: impl Fn(u32) -> String) -> Spans {
    let mut spans = Spans::with_view();
    spans.query(POSTS, 4.0);
    for post in 0..3 {
        spans.query(&record.replace("= 1", &format!("= {post}")), 4.0);
        (1..=5).for_each(|i| {
            spans.query(&repeated(post * 10 + i), 12.0);
        });
    }
    spans
}

fn assert_counted_once(problems: &[Problem]) {
    assert_eq!(problems.len(), 1, "{problems:?}");
    let problem = &problems[0];
    assert_eq!(problem.repeats, 15);
    assert!(
        (problem.duration_ms - 180.0).abs() < 0.01,
        "{}",
        problem.duration_ms
    );
    let unique: std::collections::HashSet<&String> = problem.offender_span_ids.iter().collect();
    assert_eq!(problem.offender_span_ids.len(), 15);
    assert_eq!(unique.len(), 15);
}

#[test]
fn an_n_plus_one_inside_a_loop_is_counted_once() {
    // The repeated query sorts before the record's: the loop the second
    // pass sees is named after it.
    let comments = |id: u32| {
        format!(r#"SELECT "comments".* FROM "comments" WHERE "comments"."id" = {id} LIMIT 1"#)
    };
    let posts = r#"SELECT "posts".* FROM "posts" WHERE "posts"."id" = 1 LIMIT 1"#;
    let problems = loop_around_an_n_plus_one(posts, comments).detect();
    assert_counted_once(&problems);
    assert!(problems[0].query.starts_with(r#"SELECT "comments""#));

    // The other way round, the loop would be named after the record.
    let users =
        |id: u32| format!(r#"SELECT "users".* FROM "users" WHERE "users"."id" = {id} LIMIT 1"#);
    let problems = loop_around_an_n_plus_one(posts, users).detect();
    assert_counted_once(&problems);
    assert!(problems[0].query.starts_with(r#"SELECT "users""#));
}

#[test]
fn spans_are_walked_by_start_time_whatever_order_they_arrive_in() {
    let mut spans = Spans::with_view();
    spans.query(POSTS, 4.0);
    (1..=6).for_each(|i| {
        spans.query(&author(i), 12.0);
    });
    // As an SDK that records spans when they finish might send them.
    spans.spans[1..].reverse();
    assert_eq!(spans.detect().len(), 1);
}

#[test]
fn a_transaction_with_fewer_than_two_queries_is_not_looked_at() {
    let mut spans = Spans::with_view();
    spans.query(POSTS, 4.0);
    assert!(spans.trace().is_none());
}

#[test]
fn timestamps_may_be_rfc_3339_strings() {
    let mut spans = Spans::with_view();
    spans.query(POSTS, 4.0);
    (1..=6).for_each(|i| {
        spans.query(&author(i), 12.0);
    });
    for span in &mut spans.spans {
        for key in ["start_timestamp", "timestamp"] {
            let epoch = span[key].as_f64().unwrap();
            let micros = (epoch * 1_000_000.0).round() as i64;
            span[key] = json!(chrono::DateTime::from_timestamp_micros(micros)
                .unwrap()
                .to_rfc3339());
        }
    }
    let problems = spans.detect();
    assert_eq!(problems.len(), 1);
    assert!((problems[0].duration_ms - 72.0).abs() < 0.01);
}

#[test]
fn a_thousand_span_job_is_detected_in_linear_time() {
    // A feed job: an `exists?` and a `count` per author, 500 authors.
    let mut spans = Spans::new();
    for author in 0..500 {
        spans.add(
            ROOT,
            "db.sql.active_record",
            &format!(r#"SELECT 1 AS one FROM "posts" WHERE "posts"."author_id" = {author} AND "posts"."status" = 'published' LIMIT 1"#),
            2.5,
        );
        spans.add(
            ROOT,
            "db.sql.active_record",
            &format!(r#"SELECT COUNT(*) FROM "posts" WHERE "posts"."author_id" = {author} AND "posts"."status" = 'published'"#),
            2.5,
        );
    }
    let trace = spans.trace().unwrap();
    assert_eq!(trace.spans.len(), 1000);

    let started = std::time::Instant::now();
    let problems = detect(&trace, &NPlusOneConfig::default());
    let elapsed = started.elapsed();

    assert_eq!(problems.len(), 1, "{problems:?}");
    assert_eq!(problems[0].repeats, 500);
    assert_eq!(problems[0].offender_span_ids.len(), 1000);
    // Generous for an unoptimised build on a busy runner; the release build
    // takes about a millisecond.
    assert!(elapsed.as_millis() < 500, "took {elapsed:?}");

    // Ten times the spans, about ten times the time: no quadratic step.
    let mut large = Spans::new();
    for author in 0..5000 {
        large.add(
            ROOT,
            "db.sql.active_record",
            &format!(r#"SELECT 1 AS one FROM "posts" WHERE "posts"."author_id" = {author}"#),
            2.5,
        );
        large.add(
            ROOT,
            "db.sql.active_record",
            &format!(r#"SELECT COUNT(*) FROM "posts" WHERE "posts"."author_id" = {author}"#),
            2.5,
        );
    }
    let large = large.trace().unwrap();
    let time = |trace: &Trace| {
        let started = std::time::Instant::now();
        for _ in 0..3 {
            detect(trace, &NPlusOneConfig::default());
        }
        started.elapsed().as_secs_f64()
    };
    let ratio = time(&large) / time(&trace);
    assert!(ratio < 40.0, "10x the spans took {ratio:.1}x the time");

    // Every query after a cache read: each read is a potential parent the
    // repeat pass keeps, and looking one up must not grow with them.
    let interleaved = |n: u32| {
        let mut spans = Spans::new();
        for i in 0..n {
            let id = spans.add(ROOT, "cache.get", &format!("key {i}"), 0.5);
            spans.add(
                &id,
                "db.sql.active_record",
                &format!("SELECT * FROM t WHERE id = {i}"),
                1.0,
            );
        }
        spans.trace().unwrap()
    };
    let ratio = time(&interleaved(5000)) / time(&interleaved(500));
    assert!(
        ratio < 40.0,
        "10x interleaved spans took {ratio:.1}x the time"
    );
}
