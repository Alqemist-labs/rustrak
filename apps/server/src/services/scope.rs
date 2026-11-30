//! What a page's filters narrow a read to: the project overview's
//! environment and release, applied the same way to events, issues and
//! sessions so every panel answers for the same slice.

use crate::db::dialect::{in_list, json_list};

/// Both unset is the whole project.
#[derive(Debug, Default, Clone, Copy)]
pub struct Scope<'a> {
    /// Only what happened in these environments, comma-separated (`a,b`, as
    /// the query bar writes several picks).
    pub environment: Option<&'a str>,
    /// Only what happened in these releases, comma-separated.
    pub release: Option<&'a str>,
}

impl<'a> Scope<'a> {
    pub fn environment(environment: Option<&'a str>) -> Self {
        Self {
            environment,
            release: None,
        }
    }

    /// The environments as the JSON list [`in_list`] binds; `None` for all.
    pub(crate) fn environments(&self) -> Option<String> {
        json_list(self.environment)
    }

    /// The releases as the JSON list [`in_list`] binds; `None` for all.
    pub(crate) fn releases(&self) -> Option<String> {
        json_list(self.release)
    }
}

/// `($2 IS NULL OR environment IN $2) AND ($3 ... release ...)`: the scope as
/// most reads bind it, environments as `$2` and releases as `$3`.
pub(crate) fn scope_clause(env_param: usize, release_param: usize) -> String {
    format!(
        "(${env_param} IS NULL OR {}) AND (${release_param} IS NULL OR {})",
        in_list("environment", env_param),
        in_list("release", release_param)
    )
}

/// Bucket width for a window of `window_secs`, in seconds.
///
/// About 24 to 60 buckets for each of the dashboard's fixed windows (an hour
/// for `24h`, three for `7d`, six for `14d`, twelve for `30d`, a day past
/// that), and for a shorter one, as a window since a release can be, the
/// first of one minute to one hour that keeps it to 24 buckets or fewer: ten
/// one-minute bars for a release ten minutes old.
pub(crate) fn bucket_secs(window_secs: i64) -> i64 {
    const HOUR: i64 = 3600;
    if window_secs <= 24 * HOUR {
        return [60, 120, 300, 600, 900, 1800, HOUR]
            .into_iter()
            .find(|secs| window_secs <= 24 * secs)
            .unwrap_or(HOUR);
    }
    HOUR * match (window_secs + HOUR - 1) / HOUR {
        ..=168 => 3,
        169..=336 => 6,
        337..=720 => 12,
        _ => 24,
    }
}

#[cfg(test)]
mod tests {
    use super::bucket_secs;

    #[test]
    fn the_fixed_windows_keep_their_buckets() {
        let hours = |h: i64| bucket_secs(h * 3600) / 3600;
        assert_eq!(hours(24), 1);
        assert_eq!(hours(7 * 24), 3);
        assert_eq!(hours(14 * 24), 6);
        assert_eq!(hours(30 * 24), 12);
        assert_eq!(hours(90 * 24), 24);
    }

    #[test]
    fn a_short_window_gets_minutes() {
        assert_eq!(bucket_secs(10 * 60), 60);
        assert_eq!(bucket_secs(3600), 300);
        assert_eq!(bucket_secs(3 * 3600), 600);
        assert_eq!(bucket_secs(24 * 3600 + 1), 3 * 3600);
        assert_eq!(bucket_secs(1), 60);
    }
}
