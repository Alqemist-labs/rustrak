//! Shared parsing for the `?period=` query parameter.
//!
//! Several read-only endpoints (session health, project stats) accept the same
//! relative time window. Keeping one parser means they cannot drift on what
//! they accept or on the clamp that protects the query planner.
//!
//! A period is a number of hours back from now (`24h`, `7d`) or `release`:
//! since the project's latest release went out, to the second. Either way a
//! read gets a [`Window`], an exact start and the moment it was asked, so the
//! services never reason in rounded hours.

use chrono::{DateTime, Duration, Utc};

use crate::db::DbPool;
use crate::error::AppResult;
use crate::services::ReleaseService;

/// Parse a period string ("24h", "7d", or a bare integer of hours) into hours,
/// clamped to 1 hour – 90 days.
pub fn parse_period_hours(period: Option<&str>) -> Option<i64> {
    period
        .and_then(|p| {
            // Accept "24h", "48h", "7d", or bare integers (treated as hours).
            if let Some(stripped) = p.strip_suffix('h') {
                stripped.parse::<i64>().ok()
            } else if let Some(stripped) = p.strip_suffix('d') {
                stripped.parse::<i64>().ok().and_then(|d| d.checked_mul(24))
            } else {
                p.parse::<i64>().ok()
            }
        })
        // Clamp to 1 hour – 90 days to prevent negative intervals and table scans
        .map(|h| h.clamp(1, 90 * 24))
}

/// The longest window a read over `transactions` or `spans` covers, and the
/// one it gets when it names none. Sentry's `MAX_STATS_PERIOD`
/// (`sentry/api/utils.py`): those tables only grow, so a read with no
/// window costs more every day the instance runs.
pub const MAX_WINDOW_HOURS: i64 = 90 * 24;

/// A window in whole hours, [`MAX_WINDOW_HOURS`] when it names none, for the
/// reads that do not take `release` (trace metrics).
pub fn window_hours(period: Option<&str>) -> i64 {
    parse_period_hours(period).unwrap_or(MAX_WINDOW_HOURS)
}

/// What `?period=` asks for.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Period {
    /// The last this many hours, clamped as [`parse_period_hours`] does.
    Hours(i64),
    /// Since the latest release's start (see [`ReleaseService::starts`]).
    Release,
}

/// The value of `?period=` that starts the window at the latest release.
pub const RELEASE: &str = "release";

impl Period {
    /// `None` for an absent or unreadable period.
    pub fn parse(period: Option<&str>) -> Option<Self> {
        match period {
            Some(RELEASE) => Some(Self::Release),
            other => parse_period_hours(other).map(Self::Hours),
        }
    }
}

/// The time a read covers: from `start` to `end`, the moment it was asked.
/// The reads put no bound at `end`, so a row stamped a little ahead of the
/// server's clock still counts, in the newest bucket.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Window {
    pub start: DateTime<Utc>,
    pub end: DateTime<Utc>,
}

impl Window {
    /// The last `hours` before now.
    pub fn last_hours(hours: i64) -> Self {
        let end = Utc::now();
        Self {
            start: end - Duration::hours(hours),
            end,
        }
    }

    /// From `start` to `end`: no later than `end`, and no earlier than
    /// [`MAX_WINDOW_HOURS`] before it, the cap every window has.
    pub fn since(start: DateTime<Utc>, end: DateTime<Utc>) -> Self {
        let earliest = end - Duration::hours(MAX_WINDOW_HOURS);
        Self {
            start: start.clamp(earliest, end),
            end,
        }
    }

    /// Its length in seconds, at least one.
    pub fn seconds(&self) -> i64 {
        (self.end - self.start).num_seconds().max(1)
    }

    /// Its length in whole hours, rounded up.
    pub fn hours(&self) -> i64 {
        (self.seconds() + 3599) / 3600
    }

    /// The window of the same length that ends where this one starts: for
    /// `release`, the time before the deploy.
    pub fn previous(&self) -> Self {
        Self {
            start: self.start - (self.end - self.start),
            end: self.start,
        }
    }
}

/// The window `period` names for a project, in `environment` when it is
/// set (one, or several comma-separated: the latest release to reach any of
/// them); `None` (all time) when it names none.
///
/// `release` with no release to start from reads the widest window,
/// [`MAX_WINDOW_HOURS`]: an address with it survives in links and saved
/// views, and a filter that lands on an environment with no release yet
/// must still answer. The dashboard says what it shows in that case.
pub async fn resolve(
    pool: &DbPool,
    project_id: i32,
    environment: Option<&str>,
    period: Option<&str>,
) -> AppResult<Option<Window>> {
    Ok(match Period::parse(period) {
        None => None,
        Some(Period::Hours(hours)) => Some(Window::last_hours(hours)),
        Some(Period::Release) => {
            let end = Utc::now();
            let latest = ReleaseService::starts(pool, project_id, environment, None, 1).await?;
            Some(match latest.first() {
                Some(release) => Window::since(release.started_at, end),
                None => Window::since(end - Duration::hours(MAX_WINDOW_HOURS), end),
            })
        }
    })
}

/// [`resolve`] for a read that always has a window: [`MAX_WINDOW_HOURS`]
/// when `period` is absent or unreadable.
pub async fn resolve_window(
    pool: &DbPool,
    project_id: i32,
    environment: Option<&str>,
    period: Option<&str>,
) -> AppResult<Window> {
    Ok(resolve(pool, project_id, environment, period)
        .await?
        .unwrap_or_else(|| Window::last_hours(MAX_WINDOW_HOURS)))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_window_defaults_to_the_longest_one() {
        assert_eq!(window_hours(None), 90 * 24);
        assert_eq!(window_hours(Some("last tuesday")), 90 * 24);
        assert_eq!(window_hours(Some("7d")), 168);
        assert_eq!(window_hours(Some("365d")), 90 * 24);
    }

    #[test]
    fn parses_hour_suffix() {
        assert_eq!(parse_period_hours(Some("24h")), Some(24));
    }

    #[test]
    fn parses_day_suffix() {
        assert_eq!(parse_period_hours(Some("7d")), Some(168));
    }

    #[test]
    fn parses_bare_integer_as_hours() {
        assert_eq!(parse_period_hours(Some("12")), Some(12));
    }

    #[test]
    fn absent_period_means_all_time() {
        assert_eq!(parse_period_hours(None), None);
    }

    #[test]
    fn unparseable_period_means_all_time() {
        assert_eq!(parse_period_hours(Some("last tuesday")), None);
    }

    #[test]
    fn clamps_below_one_hour() {
        // A zero or negative window would produce an empty or inverted range.
        assert_eq!(parse_period_hours(Some("0h")), Some(1));
        assert_eq!(parse_period_hours(Some("-5d")), Some(1));
    }

    #[test]
    fn clamps_above_ninety_days() {
        assert_eq!(parse_period_hours(Some("365d")), Some(90 * 24));
    }

    #[test]
    fn day_overflow_does_not_panic() {
        assert_eq!(parse_period_hours(Some("9223372036854775807d")), None);
    }

    #[test]
    fn release_is_a_period_of_its_own() {
        assert_eq!(Period::parse(Some("release")), Some(Period::Release));
        assert_eq!(Period::parse(Some("7d")), Some(Period::Hours(168)));
        assert_eq!(Period::parse(Some("Release")), None);
        assert_eq!(Period::parse(None), None);
    }

    #[test]
    fn a_window_since_an_instant_keeps_it_to_the_second() {
        let end = Utc::now();
        let start = end - Duration::minutes(10) - Duration::seconds(7);
        let window = Window::since(start, end);
        assert_eq!(window.start, start);
        assert_eq!(window.seconds(), 607);
        assert_eq!(window.hours(), 1);
        assert_eq!(window.previous().end, start);
        assert_eq!(window.previous().seconds(), 607);
    }

    #[test]
    fn a_window_since_an_instant_is_capped() {
        let end = Utc::now();
        let old = Window::since(end - Duration::days(200), end);
        assert_eq!(old.hours(), MAX_WINDOW_HOURS);
        let ahead = Window::since(end + Duration::hours(1), end);
        assert_eq!(ahead.start, end);
        assert_eq!(ahead.seconds(), 1);
    }
}
