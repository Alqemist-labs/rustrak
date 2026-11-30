use actix_web::{web, HttpResponse};

use crate::auth::ApiActor;
use crate::db::DbPool;
use crate::error::AppResult;
use crate::models::rbac::{Action, Resource};
use crate::routes::period::{resolve, Period};
use crate::services::scope::bucket_secs;
use crate::services::scope::Scope;
use crate::services::stats::StatsService;

#[cfg(feature = "openapi")]
use crate::models::stats::{EventTimeseriesPoint, MetricDelta, ProjectStatsSummary};
#[cfg(feature = "openapi")]
use utoipa::OpenApi;

/// Query params for the event timeseries endpoint.
#[derive(serde::Deserialize, schemars::JsonSchema)]
pub struct EventTimeseriesQuery {
    /// Time window, e.g. "24h" or "7d", or "release" for since the latest
    /// release went out. Omit for all time.
    pub period: Option<String>,
    /// Bucket width in hours (clamped to 1-24). Default: 1, or fitted to the
    /// window for `release`, down to a minute.
    pub interval: Option<i64>,
    /// Only events from one of these environments, comma-separated.
    pub environment: Option<String>,
    /// Only events from one of these releases, comma-separated.
    pub release: Option<String>,
    /// The window of the same length just before this one instead (before
    /// the deploy, for `release`), in the same buckets. Empty for all time.
    pub previous: Option<bool>,
}

impl EventTimeseriesQuery {
    /// A window since a release can be ten minutes or twenty days long, and
    /// the caller cannot know which when it asks: its buckets fit it.
    fn interval_secs(&self, window: Option<&crate::routes::period::Window>) -> i64 {
        match (self.interval, window) {
            (Some(hours), _) => hours.clamp(1, 24) * 3600,
            (None, Some(window))
                if Period::parse(self.period.as_deref()) == Some(Period::Release) =>
            {
                bucket_secs(window.seconds())
            }
            (None, _) => 3600,
        }
    }
}

/// Counts a project's events over time, bucketed for a chart.
#[cfg_attr(feature = "openapi", utoipa::path(
    get,
    path = "/api/projects/{project_id}/events/stats",
    operation_id = "stats.getEventTimeseries",
    tag = "Stats",
    params(
        ("project_id" = i32, Path, description = "Project ID"),
        ("period" = Option<String>, Query, description = "Time window, e.g. '24h', '7d', or 'release' for since the latest release went out. Omit for all time."),
        ("interval" = Option<i64>, Query, description = "Bucket width in hours (max: 24). Default: 1, or fitted to the window for 'release', down to a minute."),
        ("environment" = Option<String>, Query, description = "Only events from one of these environments, comma-separated. Omit for every environment."),
        ("release" = Option<String>, Query, description = "Only events from one of these releases, comma-separated. Omit for every release."),
        ("previous" = Option<bool>, Query, description = "Read the window of the same length just before this one (before the deploy, for 'release'), in the same buckets, to compare with. Empty for all time."),
    ),
    responses(
        (status = 200, description = "Time-bucketed error-event volume by severity", body = Vec<EventTimeseriesPoint>),
        (status = 401, description = "Unauthorized"),
        (status = 403, description = "Forbidden"),
    ),
    security(("bearer_auth" = [])),
))]
pub async fn get_event_timeseries(
    pool: web::Data<DbPool>,
    path: web::Path<i32>,
    query: web::Query<EventTimeseriesQuery>,
    actor: ApiActor,
) -> AppResult<HttpResponse> {
    let project_id = path.into_inner();

    actor.require(Resource::Issues, Action::Read, Some(project_id))?;

    let window = resolve(
        pool.get_ref(),
        project_id,
        query.environment.as_deref(),
        query.period.as_deref(),
    )
    .await?;
    let interval_secs = query.interval_secs(window.as_ref());
    let scope = Scope {
        environment: query.environment.as_deref(),
        release: query.release.as_deref(),
    };
    let points = match (query.previous.unwrap_or(false), window) {
        // Nothing comes before all time.
        (true, None) => Vec::new(),
        (true, Some(window)) => {
            StatsService::previous_event_timeseries(
                pool.get_ref(),
                project_id,
                window,
                interval_secs,
                scope,
            )
            .await?
        }
        (false, window) => {
            StatsService::event_timeseries(pool.get_ref(), project_id, window, interval_secs, scope)
                .await?
        }
    };

    Ok(HttpResponse::Ok().json(points))
}

/// Query params for the project stats summary endpoint.
#[derive(serde::Deserialize, schemars::JsonSchema)]
pub struct StatsSummaryQuery {
    /// Time window, e.g. "24h" or "7d", or "release" for since the latest
    /// release went out (compared with as long before it). Omit for all time
    /// (no comparison).
    pub period: Option<String>,
    /// Only events, and issues seen, in one of these environments, comma-separated.
    pub environment: Option<String>,
    /// Only events, and issues seen, in one of these releases, comma-separated.
    pub release: Option<String>,
}

/// Headline figures for a project's overview: events, new and open issues.
#[cfg_attr(feature = "openapi", utoipa::path(
    get,
    path = "/api/projects/{project_id}/stats/summary",
    operation_id = "stats.getSummary",
    tag = "Stats",
    params(
        ("project_id" = i32, Path, description = "Project ID"),
        ("period" = Option<String>, Query, description = "Time window, e.g. '24h', '7d', or 'release' for since the latest release went out, compared with as long before it. Omit for all time."),
        ("environment" = Option<String>, Query, description = "Only events, and issues seen, in one of these environments, comma-separated. Omit for every environment."),
        ("release" = Option<String>, Query, description = "Only events, and issues seen, in one of these releases, comma-separated. Omit for every release."),
    ),
    responses(
        (status = 200, description = "Project counters with previous-period comparison", body = ProjectStatsSummary),
        (status = 401, description = "Unauthorized"),
        (status = 403, description = "Forbidden"),
    ),
    security(("bearer_auth" = [])),
))]
pub async fn get_stats_summary(
    pool: web::Data<DbPool>,
    path: web::Path<i32>,
    query: web::Query<StatsSummaryQuery>,
    actor: ApiActor,
) -> AppResult<HttpResponse> {
    let project_id = path.into_inner();

    actor.require(Resource::Issues, Action::Read, Some(project_id))?;

    let window = resolve(
        pool.get_ref(),
        project_id,
        query.environment.as_deref(),
        query.period.as_deref(),
    )
    .await?;
    let summary = StatsService::project_summary(
        pool.get_ref(),
        project_id,
        window,
        Scope {
            environment: query.environment.as_deref(),
            release: query.release.as_deref(),
        },
    )
    .await?;

    Ok(HttpResponse::Ok().json(summary))
}

#[cfg(feature = "openapi")]
#[derive(OpenApi)]
#[openapi(
    paths(get_event_timeseries, get_stats_summary),
    components(schemas(EventTimeseriesPoint, MetricDelta, ProjectStatsSummary))
)]
pub struct StatsApi;

///
/// `/events/stats` sits under its own `/events` scope rather than the existing
/// one in `routes::events`, which is nested under an issue
/// (`/issues/{issue_id}/events`) and so cannot host a project-level path.
pub fn configure_project(cfg: &mut web::ServiceConfig) {
    cfg.route("/events/stats", web::get().to(get_event_timeseries))
        .route("/stats/summary", web::get().to(get_stats_summary));
}
