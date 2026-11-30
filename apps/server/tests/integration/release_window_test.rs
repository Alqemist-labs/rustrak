//! `period=release`: a window that starts when the latest release went out,
//! to the second, and the release starts the dashboard reads for its label
//! and its chart markers.

use crate::common::{create_test_project, create_test_token, TestDb};
use actix_web::test;
use chrono::{DateTime, Duration, DurationRound, Utc};
use rustrak::db::DbPool;
use rustrak::digest::processors::{ProcessorCtx, TransactionProcessor};
use serde_json::{json, Value};
use uuid::Uuid;

/// A transaction of 50 ms that ended at `end`, all of it in one query.
async fn transaction(
    pool: &DbPool,
    project_id: i32,
    end: DateTime<Utc>,
    release: &str,
    environment: &str,
) {
    let end = end.timestamp_micros() as f64 / 1e6;
    let payload = json!({
        "event_id": Uuid::new_v4().simple().to_string(),
        "type": "transaction",
        "transaction": "PostsController#index",
        "start_timestamp": end - 0.05,
        "timestamp": end,
        "platform": "ruby",
        "release": release,
        "environment": environment,
        "contexts": { "trace": {
            "trace_id": Uuid::new_v4().simple().to_string(),
            "span_id": "aaaaaaaaaaaaaaaa",
            "op": "http.server",
            "status": "ok"
        } },
        "spans": [{
            "span_id": "bbbbbbbbbbbbbbbb",
            "parent_span_id": "aaaaaaaaaaaaaaaa",
            "trace_id": Uuid::new_v4().simple().to_string(),
            "op": "db.sql.query",
            "description": "SELECT * FROM posts WHERE id = 1",
            "start_timestamp": end - 0.05,
            "timestamp": end,
        }],
    });
    let ctx = ProcessorCtx {
        pool: pool.clone(),
        project_id,
        event_id: Uuid::new_v4(),
        ingested_at: Utc::now(),
        remote_addr: None,
        keep_ai_spans: true,
    };
    TransactionProcessor
        .process(
            bytes::Bytes::from(serde_json::to_vec(&payload).unwrap()),
            &ctx,
        )
        .await
        .expect("transaction stored");
}

/// A release record, as a deploy pipeline creates it.
async fn release(pool: &DbPool, project_id: i32, version: &str, released: Option<DateTime<Utc>>) {
    sqlx::query(
        "INSERT INTO releases (project_id, version, date_created, date_released) \
         VALUES ($1, $2, $3, $4)",
    )
    .bind(project_id)
    .bind(version)
    .bind(released.unwrap_or_else(Utc::now))
    .bind(released)
    .execute(pool)
    .await
    .unwrap();
}

/// An error event of `release` ingested at `at`.
async fn event(pool: &DbPool, project_id: i32, release: &str, env: &str, at: DateTime<Utc>) {
    sqlx::query(
        "INSERT INTO events (event_id, project_id, data, timestamp, ingested_at, level, event_type, release, environment) \
         VALUES ($1, $2, '{}', $3, $3, 'error', 'error', $4, $5)",
    )
    .bind(Uuid::new_v4())
    .bind(project_id)
    .bind(at)
    .bind(release)
    .bind(env)
    .execute(pool)
    .await
    .unwrap();
}

async fn get(pool: &DbPool, uri: &str) -> Value {
    let token = create_test_token(pool).await;
    let app = crate::common::app(pool).await;
    let resp = test::call_service(
        &app,
        test::TestRequest::get()
            .uri(uri)
            .insert_header(("Authorization", format!("Bearer {token}")))
            .to_request(),
    )
    .await;
    let status = resp.status().as_u16();
    let body: Value = serde_json::from_slice(&test::read_body(resp).await).unwrap_or(Value::Null);
    assert_eq!(status, 200, "{uri}: {body}");
    body
}

/// Ten minutes ago, on a whole second.
fn deployed_at() -> DateTime<Utc> {
    (Utc::now() - Duration::minutes(10))
        .duration_trunc(Duration::seconds(1))
        .unwrap()
}

#[actix_web::test]
async fn the_window_starts_at_the_release_to_the_second() {
    let db = TestDb::new().await;
    let p = create_test_project(&db.pool, "Since release").await.id;
    let at = deployed_at();
    release(&db.pool, p, "app@old", Some(at - Duration::days(2))).await;
    release(&db.pool, p, "app@new", Some(at)).await;
    for (offset, version) in [
        (-60, "app@old"),
        (-1, "app@old"),
        (1, "app@new"),
        (60, "app@new"),
    ] {
        transaction(
            &db.pool,
            p,
            at + Duration::seconds(offset),
            version,
            "production",
        )
        .await;
    }
    // Long before: in neither the window nor the one before it.
    transaction(
        &db.pool,
        p,
        at - Duration::hours(3),
        "app@old",
        "production",
    )
    .await;

    let overview = get(
        &db.pool,
        &format!("/api/projects/{p}/transactions/overview?period=release"),
    )
    .await;
    assert_eq!(overview["current"]["count"], 2, "{overview}");
    // The ten minutes before the deploy.
    assert_eq!(overview["previous"]["count"], 2, "{overview}");
    // Ten one-minute buckets, and the one now is in.
    let points = overview["series"].as_array().unwrap();
    assert!((10..=12).contains(&points.len()), "{}", points.len());

    let endpoint = "name=PostsController%23index&op=http.server&period=release";
    let trend = get(
        &db.pool,
        &format!("/api/projects/{p}/transactions/stats/group/timeseries?{endpoint}"),
    )
    .await;
    let calls: i64 = trend
        .as_array()
        .unwrap()
        .iter()
        .map(|point| point["count"].as_i64().unwrap())
        .sum();
    assert_eq!(calls, 2, "{trend}");
    let breakdown = get(
        &db.pool,
        &format!("/api/projects/{p}/transactions/stats/group/breakdown?{endpoint}"),
    )
    .await;
    assert_eq!(breakdown["sampled"], 2, "{breakdown}");

    let queries = get(
        &db.pool,
        &format!("/api/projects/{p}/transactions/queries?period=release"),
    )
    .await;
    assert_eq!(queries["items"][0]["count"], 2, "{queries}");
    let group = queries["items"][0]["group"].as_str().unwrap();
    let query = get(
        &db.pool,
        &format!("/api/projects/{p}/transactions/queries/{group}?period=release"),
    )
    .await;
    assert_eq!(query["count"], 2, "{query}");
    assert!((10..=12).contains(&query["series"].as_array().unwrap().len()));

    let stats = get(
        &db.pool,
        &format!("/api/projects/{p}/transactions/stats?period=release"),
    )
    .await;
    assert_eq!(stats["items"][0]["count"], 2, "{stats}");

    // A fixed window still reads hours back from now.
    let day = get(
        &db.pool,
        &format!("/api/projects/{p}/transactions/overview?period=24h"),
    )
    .await;
    assert_eq!(day["current"]["count"], 5);

    let starts = get(
        &db.pool,
        &format!("/api/projects/{p}/release-starts?period=7d"),
    )
    .await;
    assert_eq!(starts["latest"]["version"], "app@new");
    let started: DateTime<Utc> =
        serde_json::from_value(starts["latest"]["started_at"].clone()).unwrap();
    assert_eq!(started, at);
    let versions: Vec<&str> = starts["releases"]
        .as_array()
        .unwrap()
        .iter()
        .map(|r| r["version"].as_str().unwrap())
        .collect();
    assert_eq!(versions, ["app@new", "app@old"]);

    // Since the release, only the release itself started in the window.
    let since = get(
        &db.pool,
        &format!("/api/projects/{p}/release-starts?period=release"),
    )
    .await;
    assert_eq!(since["releases"].as_array().unwrap().len(), 1);
}

#[actix_web::test]
async fn in_an_environment_the_latest_release_is_the_one_that_reached_it() {
    let db = TestDb::new().await;
    let p = create_test_project(&db.pool, "Per environment").await.id;
    let at = deployed_at();
    // Registered by the pipeline, and so far only seen through transactions.
    release(&db.pool, p, "app@prod", Some(at)).await;
    transaction(
        &db.pool,
        p,
        at + Duration::seconds(5),
        "app@prod",
        "production",
    )
    .await;
    // Out on staging since, and nowhere else.
    release(&db.pool, p, "app@staging", Some(at + Duration::minutes(5))).await;
    event(
        &db.pool,
        p,
        "app@staging",
        "staging",
        at + Duration::minutes(6),
    )
    .await;

    let all = get(&db.pool, &format!("/api/projects/{p}/release-starts")).await;
    assert_eq!(all["latest"]["version"], "app@staging");
    let production = get(
        &db.pool,
        &format!("/api/projects/{p}/release-starts?environment=production"),
    )
    .await;
    assert_eq!(production["latest"]["version"], "app@prod", "{production}");

    let overview = get(
        &db.pool,
        &format!("/api/projects/{p}/transactions/overview?period=release&environment=production"),
    )
    .await;
    assert_eq!(overview["current"]["count"], 1, "{overview}");

    // Several environments: the latest release to reach any of them.
    let both = get(
        &db.pool,
        &format!("/api/projects/{p}/release-starts?environment=production,staging"),
    )
    .await;
    assert_eq!(both["latest"]["version"], "app@staging", "{both}");
    assert_eq!(both["releases"].as_array().unwrap().len(), 2, "{both}");
}

#[actix_web::test]
async fn a_release_without_a_date_starts_when_it_was_first_seen() {
    let db = TestDb::new().await;
    let p = create_test_project(&db.pool, "Undated").await.id;
    let at = deployed_at();
    release(&db.pool, p, "app@1", Some(at - Duration::days(1))).await;
    // Never registered: known from its events alone.
    event(&db.pool, p, "app@2", "production", at).await;
    event(
        &db.pool,
        p,
        "app@2",
        "production",
        at + Duration::minutes(2),
    )
    .await;

    let starts = get(&db.pool, &format!("/api/projects/{p}/release-starts")).await;
    assert_eq!(starts["latest"]["version"], "app@2");
    let started: DateTime<Utc> =
        serde_json::from_value(starts["latest"]["started_at"].clone()).unwrap();
    assert_eq!(started, at);
}

#[actix_web::test]
async fn with_no_release_the_window_is_the_widest() {
    let db = TestDb::new().await;
    let p = create_test_project(&db.pool, "No release").await.id;
    transaction(
        &db.pool,
        p,
        Utc::now() - Duration::days(30),
        "",
        "production",
    )
    .await;

    let starts = get(&db.pool, &format!("/api/projects/{p}/release-starts")).await;
    assert!(starts["latest"].is_null());
    assert_eq!(starts["releases"], json!([]));

    let overview = get(
        &db.pool,
        &format!("/api/projects/{p}/transactions/overview?period=release"),
    )
    .await;
    assert_eq!(overview["current"]["count"], 1);
    assert_eq!(overview["previous"]["count"], 0);
}

#[actix_web::test]
async fn the_overview_numbers_compare_with_before_the_deploy() {
    let db = TestDb::new().await;
    let p = create_test_project(&db.pool, "Summary").await.id;
    let at = deployed_at();
    release(&db.pool, p, "app@new", Some(at)).await;
    event(
        &db.pool,
        p,
        "app@old",
        "production",
        at - Duration::minutes(5),
    )
    .await;
    event(
        &db.pool,
        p,
        "app@new",
        "production",
        at + Duration::minutes(1),
    )
    .await;
    event(
        &db.pool,
        p,
        "app@new",
        "production",
        at + Duration::minutes(2),
    )
    .await;

    let summary = get(
        &db.pool,
        &format!("/api/projects/{p}/stats/summary?period=release"),
    )
    .await;
    assert_eq!(summary["events"]["current"], 2, "{summary}");
    assert_eq!(summary["events"]["previous"], 1, "{summary}");

    // Buckets fitted to ten minutes: a minute each.
    let series = get(
        &db.pool,
        &format!("/api/projects/{p}/events/stats?period=release"),
    )
    .await;
    let series = series.as_array().unwrap();
    assert!((10..=12).contains(&series.len()), "{}", series.len());
    assert_eq!(
        series
            .iter()
            .map(|p| p["total"].as_i64().unwrap())
            .sum::<i64>(),
        2
    );

    // The chart's comparison: as long before the deploy, in the same
    // buckets, ending at the deploy.
    let before = get(
        &db.pool,
        &format!("/api/projects/{p}/events/stats?period=release&previous=true"),
    )
    .await;
    let before = before.as_array().unwrap();
    assert!((10..=12).contains(&before.len()), "{}", before.len());
    assert_eq!(
        before
            .iter()
            .map(|p| p["total"].as_i64().unwrap())
            .sum::<i64>(),
        1
    );
    let last: DateTime<Utc> = before.last().unwrap()["bucket"]
        .as_str()
        .unwrap()
        .parse()
        .unwrap();
    assert!(last <= at, "{last} is after the deploy at {at}");
}
