//! Timing of driver calls for benchmarks. Off unless CUA_DRIVER_PROFILE names a file: then every top-level tool
//! call appends one JSON line there with its total time and the time spent in each recorded site (sleeps, spans).
use std::collections::BTreeMap;
use std::io::Write;
use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::{Mutex, OnceLock};
use std::time::{Duration, Instant};

static FILE: OnceLock<Option<String>> = OnceLock::new();
static SITES: Mutex<Vec<(&'static str, f64)>> = Mutex::new(Vec::new());
static DEPTH: AtomicUsize = AtomicUsize::new(0);

pub fn enabled() -> bool {
    FILE.get_or_init(|| std::env::var("CUA_DRIVER_PROFILE").ok().filter(|f| !f.is_empty()))
        .is_some()
}

pub fn record(site: &'static str, took: Duration) {
    if enabled() {
        if let Ok(mut sites) = SITES.lock() {
            sites.push((site, took.as_secs_f64() * 1000.0));
        }
    }
}

pub fn sleep(d: Duration, site: &'static str) {
    let t = Instant::now();
    std::thread::sleep(d);
    record(site, t.elapsed());
}

pub async fn tsleep(d: Duration, site: &'static str) {
    let t = Instant::now();
    tokio::time::sleep(d).await;
    record(site, t.elapsed());
}

pub struct Span(&'static str, Instant);

impl Span {
    pub fn new(site: &'static str) -> Self {
        Span(site, Instant::now())
    }
}

impl Drop for Span {
    fn drop(&mut self) {
        record(self.0, self.1.elapsed());
    }
}

/// A top-level call starts: forget what earlier calls recorded. Nested registry calls keep the outer call's record.
pub fn begin() -> bool {
    if DEPTH.fetch_add(1, Ordering::SeqCst) != 0 || !enabled() {
        return false;
    }
    if let Ok(mut sites) = SITES.lock() {
        sites.clear();
    }
    true
}

pub fn end(outer: bool, tool: &str, took: Duration) {
    DEPTH.fetch_sub(1, Ordering::SeqCst);
    if !outer {
        return;
    }
    let Some(Some(path)) = FILE.get() else { return };
    let mut sum: BTreeMap<&'static str, (usize, f64)> = BTreeMap::new();
    if let Ok(mut sites) = SITES.lock() {
        for (site, ms) in sites.drain(..) {
            let e = sum.entry(site).or_insert((0, 0.0));
            e.0 += 1;
            e.1 += ms;
        }
    }
    let sites: serde_json::Map<String, serde_json::Value> = sum
        .into_iter()
        .map(|(site, (n, ms))| (site.to_string(), serde_json::json!({ "n": n, "ms": (ms * 10.0).round() / 10.0 })))
        .collect();
    let line = serde_json::json!({ "tool": tool, "ms": (took.as_secs_f64() * 10000.0).round() / 10.0, "sites": sites });
    if let Ok(mut f) = std::fs::OpenOptions::new().create(true).append(true).open(path) {
        let _ = writeln!(f, "{line}");
    }
}

#[macro_export]
macro_rules! prof_span {
    ($name:expr) => {
        let _prof_span = $crate::profile::Span::new($name);
    };
}
