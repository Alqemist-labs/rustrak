//! The N+1 queries of one transaction, for its waterfall.
//!
//! Found again from the stored spans with the detector ingest's hand-off
//! uses ([`n_plus_one::detect`]), so the spans a waterfall marks are the
//! ones an issue was raised for, whether its occurrence was stored or the
//! hourly cap left it out.

use actix_web::{web, HttpResponse};
use serde::Serialize;
use uuid::Uuid;

use crate::auth::ApiActor;
use crate::config::Config;
use crate::db::DbPool;
use crate::digest::performance::{grouping_key, ISSUE_TYPE, TITLE};
use crate::error::AppResult;
use crate::models::rbac::{Action, Resource};
use crate::services::n_plus_one::{self, Trace};
use crate::services::{hash_grouping_key, TransactionService};

/// An N+1 query found in a transaction.
#[derive(Debug, Serialize)]
#[cfg_attr(feature = "openapi", derive(utoipa::ToSchema))]
pub struct TransactionPerformanceIssue {
    /// The performance issue it is grouped in, once the digest has created
    /// it.
    #[cfg_attr(feature = "openapi", schema(required))]
    pub issue_id: Option<Uuid>,
    /// `n_plus_one_db`.
    pub issue_type: String,
    /// `N+1 Query`.
    pub title: String,
    /// The repeated query, its values replaced with `?`.
    pub query: String,
    /// The op of the repeated query, `db.sql.active_record` say.
    pub op: String,
    /// Every query shape of the loop, in order: one for a plain N+1.
    pub pattern: Vec<String>,
    /// The span the queries ran under.
    pub parent_span_id: String,
    /// That span, `op - description`.
    pub parent_span: String,
    /// The query before the repeats, or the loop's queries.
    pub cause_span_ids: Vec<String>,
    /// The repeated spans.
    pub offender_span_ids: Vec<String>,
    /// How many times the query, or the loop, ran.
    pub repeats: u32,
    /// Time the repeated spans took, overlaps counted once.
    pub duration_ms: f64,
}

#[cfg_attr(feature = "openapi", utoipa::path(
    get,
    path = "/api/projects/{project_id}/transactions/{transaction_id}/performance-issues",
    operation_id = "transactions.getPerformanceIssues",
    tag = "Transactions",
    params(
        ("project_id" = i32, Path, description = "Project ID"),
        ("transaction_id" = uuid::Uuid, Path, description = "Transaction ID"),
    ),
    responses(
        (status = 200, description = "The transaction's N+1 queries, the slowest first", body = inline(Vec<TransactionPerformanceIssue>)),
        (status = 401, description = "Unauthorized", body = crate::error::ErrorResponse),
        (status = 404, description = "Not found", body = crate::error::ErrorResponse),
    ),
    security(("bearer_auth" = [])),
))]
/// Lists the N+1 queries of a transaction, with the spans they repeat and
/// the performance issue each one is grouped in. Empty when N+1 detection is
/// turned off.
pub async fn get_transaction_performance_issues(
    pool: web::Data<DbPool>,
    config: web::Data<Config>,
    path: web::Path<(i32, Uuid)>,
    actor: ApiActor,
) -> AppResult<HttpResponse> {
    let (project_id, transaction_id) = path.into_inner();
    actor.require(Resource::Performance, Action::Read, Some(project_id))?;

    let transaction =
        TransactionService::get_by_id(pool.get_ref(), project_id, transaction_id).await?;
    let spans = transaction
        .data
        .get("spans")
        .and_then(|s| s.as_array())
        .map_or(&[][..], Vec::as_slice);
    let problems = match Trace::from_transaction(&transaction.data, spans) {
        Some(trace) if config.n_plus_one.enabled => n_plus_one::detect(&trace, &config.n_plus_one),
        _ => Vec::new(),
    };

    let mut found = Vec::with_capacity(problems.len());
    for problem in problems {
        let key = grouping_key(&transaction.transaction_name, &problem.query);
        let issue_id: Option<Uuid> = sqlx::query_scalar(
            "SELECT issue_id FROM groupings WHERE project_id = $1 AND grouping_key_hash = $2",
        )
        .bind(project_id)
        .bind(hash_grouping_key(&key))
        .fetch_optional(pool.get_ref())
        .await?;
        found.push(TransactionPerformanceIssue {
            issue_id,
            issue_type: ISSUE_TYPE.to_string(),
            title: TITLE.to_string(),
            query: problem.query,
            op: problem.op,
            pattern: problem.pattern,
            parent_span_id: problem.parent_span_id,
            parent_span: problem.parent,
            cause_span_ids: problem.cause_span_ids,
            offender_span_ids: problem.offender_span_ids,
            repeats: u32::try_from(problem.repeats).unwrap_or(u32::MAX),
            duration_ms: (problem.duration_ms * 10.0).round() / 10.0,
        });
    }
    Ok(HttpResponse::Ok().json(found))
}

pub fn configure_project(cfg: &mut web::ServiceConfig) {
    cfg.route(
        "/transactions/{transaction_id}/performance-issues",
        web::get().to(get_transaction_performance_issues),
    );
}
