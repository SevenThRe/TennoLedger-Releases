use std::sync::{
    atomic::{AtomicBool, Ordering},
    Condvar, Mutex, OnceLock,
};
use std::time::{Duration, Instant};

const SLOT_SPACING: Duration = Duration::from_millis(370);
const INTERACTIVE_GRACE: Duration = Duration::from_millis(750);
const INTERACTIVE_BACKOFF_FAIL_FAST: Duration = Duration::from_secs(10);
const BULK_BACKOFF_FAIL_FAST: Duration = Duration::from_secs(30);
const BACKGROUND_SLEEP_STEP: Duration = Duration::from_millis(250);

struct RateState {
    next_slot: Instant,
    backoff_until: Option<Instant>,
    interactive_grace_until: Option<Instant>,
    bulk_grace_until: Option<Instant>,
}

struct Limiter {
    state: Mutex<RateState>,
    notify: Condvar,
    slot_spacing: Duration,
    interactive_grace: Duration,
    interactive_fail_fast: Duration,
    bulk_fail_fast: Duration,
    background_sleep_step: Duration,
}

impl Limiter {
    fn new() -> Self {
        Self::with_config(
            SLOT_SPACING,
            INTERACTIVE_GRACE,
            INTERACTIVE_BACKOFF_FAIL_FAST,
             BACKGROUND_SLEEP_STEP,
        )
    }

    fn with_config(
        slot_spacing: Duration,
        interactive_grace: Duration,
        interactive_fail_fast: Duration,
        background_sleep_step: Duration,
    ) -> Self {
        Self {
            state: Mutex::new(RateState {
                next_slot: Instant::now(),
                backoff_until: None,
                interactive_grace_until: None,
                bulk_grace_until: None,
            }),
            notify: Condvar::new(),
            slot_spacing,
            interactive_grace,
            interactive_fail_fast,
            bulk_fail_fast: BULK_BACKOFF_FAIL_FAST.max(interactive_fail_fast),
            background_sleep_step,
        }
    }

    fn wait_interactive(&self) -> Result<(), String> {
        let mut state = self.state.lock().unwrap_or_else(|e| e.into_inner());
        let now = Instant::now();
        let mut slot = if let Some(until) = state.backoff_until {
            if until > now {
                let candidate = state.next_slot.max(until);
                let wait = candidate.saturating_duration_since(now);
                if wait > self.interactive_fail_fast {
                    let secs = until.saturating_duration_since(now).as_secs().max(1);
                    return Err(crate::i18n_error::with_params(
                        "WM_RATE_LIMIT_COOLDOWN",
                        serde_json::json!({"seconds": secs}),
                    ));
                }
                candidate
            } else {
                state.backoff_until = None;
                state.next_slot.max(now)
            }
        } else {
            state.next_slot.max(now)
        };
        let initial_wait = slot.saturating_duration_since(now);
        if initial_wait > self.interactive_fail_fast {
            let secs = state
                .backoff_until
                .filter(|until| *until > now)
                .map_or(initial_wait, |until| until.saturating_duration_since(now))
                .as_secs()
                .max(1);
            return Err(crate::i18n_error::with_params(
                "WM_RATE_LIMIT_COOLDOWN",
                serde_json::json!({"seconds": secs}),
            ));
        }
        let prev_next_slot = state.next_slot;
        let prev_grace = state.interactive_grace_until;
        let mut reserved_end = slot + self.slot_spacing;
        let mut reserved_grace = Some(slot + self.interactive_grace);
        state.next_slot = reserved_end;
        state.interactive_grace_until =
            prev_grace.map_or(reserved_grace, |g| Some(g.max(slot + self.interactive_grace)));
        if state.interactive_grace_until != reserved_grace {
            reserved_grace = state.interactive_grace_until;
        }
        self.notify.notify_all();

        loop {
            let now = Instant::now();
            if let Some(until) = state.backoff_until {
                if until > now {
                    if until > slot {
                        let candidate = state.next_slot.max(until);
                        let wait = candidate.saturating_duration_since(now);
                        if wait > self.interactive_fail_fast {
                            if state.next_slot == reserved_end {
                                state.next_slot = prev_next_slot;
                            }
                            if state.interactive_grace_until == reserved_grace {
                                state.interactive_grace_until = prev_grace;
                            }
                            let secs = until.saturating_duration_since(now).as_secs().max(1);
                            return Err(crate::i18n_error::with_params(
                                "WM_RATE_LIMIT_COOLDOWN",
                                serde_json::json!({"seconds": secs}),
                            ));
                        }
                        slot = candidate;
                        reserved_end = candidate + self.slot_spacing;
                        state.next_slot = reserved_end;
                        let next_grace = state
                            .interactive_grace_until
                            .map_or(slot + self.interactive_grace, |g| {
                                g.max(slot + self.interactive_grace)
                            });
                        reserved_grace = Some(next_grace);
                        state.interactive_grace_until = reserved_grace;
                    } else {
                        let wait = slot.saturating_duration_since(now);
                        if wait > self.interactive_fail_fast {
                            if state.next_slot == reserved_end {
                                state.next_slot = prev_next_slot;
                            }
                            if state.interactive_grace_until == reserved_grace {
                                state.interactive_grace_until = prev_grace;
                            }
                            let secs = until.saturating_duration_since(now).as_secs().max(1);
                            return Err(crate::i18n_error::with_params(
                                "WM_RATE_LIMIT_COOLDOWN",
                                serde_json::json!({"seconds": secs}),
                            ));
                        }
                    }
                } else {
                    state.backoff_until = None;
                }
            }
            if now >= slot {
                return Ok(());
            }
            let remaining = slot.saturating_duration_since(now);
            let (next_state, _) = self
                .notify
                .wait_timeout(state, remaining)
                .unwrap_or_else(|e| e.into_inner());
            state = next_state;
        }
    }

    fn wait_bulk(&self) -> Result<(), String> {
        let mut state = self.state.lock().unwrap_or_else(|e| e.into_inner());
        loop {
            let now = Instant::now();
            if let Some(until) = state.backoff_until {
                if until > now {
                    let wait = until.saturating_duration_since(now);
                    if wait > self.bulk_fail_fast {
                        let secs = wait.as_secs().max(1);
                        return Err(crate::i18n_error::with_params(
                            "WM_RATE_LIMIT_COOLDOWN",
                            serde_json::json!({"seconds": secs}),
                        ));
                    }
                } else {
                    state.backoff_until = None;
                }
            }
            let target = state
                .backoff_until
                .filter(|until| *until > now)
                .or_else(|| {
                    if let Some(grace) = state.interactive_grace_until {
                        if grace > now {
                            Some(grace)
                        } else {
                            state.interactive_grace_until = None;
                            (state.next_slot > now).then_some(state.next_slot)
                        }
                    } else {
                        (state.next_slot > now).then_some(state.next_slot)
                    }
                });
            match target {
                None => {
                    state.next_slot = now + self.slot_spacing;
                    state.bulk_grace_until = Some(now + self.interactive_grace);
                    self.notify.notify_all();
                    return Ok(());
                }
                Some(deadline) => {
                    let delay = (deadline - now).min(self.background_sleep_step);
                    let (guard, _) = self
                        .notify
                        .wait_timeout(state, delay)
                        .unwrap_or_else(|e| e.into_inner());
                    state = guard;
                }
            }
        }
    }

    fn wait_background_cancellable(&self, stop: &AtomicBool) -> bool {
        let mut state = self.state.lock().unwrap_or_else(|e| e.into_inner());
        loop {
            if stop.load(Ordering::Relaxed) {
                return false;
            }
            let now = Instant::now();
            let target = if let Some(until) = state.backoff_until {
                if until > now {
                    Some(until)
                } else {
                    state.backoff_until = None;
                    None
                }
            } else {
                None
            }
            .or_else(|| {
                if let Some(grace) = state.interactive_grace_until {
                    if grace > now {
                        return Some(grace);
                    }
                    state.interactive_grace_until = None;
                }
                if let Some(bulk_grace) = state.bulk_grace_until {
                    if bulk_grace > now {
                        return Some(bulk_grace);
                    }
                    state.bulk_grace_until = None;
                }
                (state.next_slot > now).then_some(state.next_slot)
            });
            match target {
                None => {
                    state.next_slot = now + self.slot_spacing;
                    self.notify.notify_all();
                    return true;
                }
                Some(deadline) => {
                    let delay = (deadline - now).min(self.background_sleep_step);
                    let (guard, _) = self
                        .notify
                        .wait_timeout(state, delay)
                        .unwrap_or_else(|e| e.into_inner());
                    state = guard;
                }
            }
        }
    }

    fn backoff(&self, seconds: u64) {
        let mut state = self.state.lock().unwrap_or_else(|e| e.into_inner());
        let until = Instant::now() + Duration::from_secs(seconds.clamp(1, 3600));
        state.backoff_until = Some(
            state
                .backoff_until
                .map_or(until, |existing| existing.max(until)),
        );
        state.next_slot = state.next_slot.max(until);
        self.notify.notify_all();
    }
}

static GLOBAL: OnceLock<Limiter> = OnceLock::new();
fn global() -> &'static Limiter {
    GLOBAL.get_or_init(Limiter::new)
}

/// Interactive user requests (market.rs): prioritized ahead of bulk & background warming,
/// never sleeps while holding the global mutex, and fails fast if 429 backoff > 10s.
pub fn wait_interactive() -> Result<(), String> {
    global().wait_interactive()
}

/// Bulk automated UI scans (passive row comparisons, background auto-reprice):
/// never pre-allocates deep slot queues ahead of user clicks, yields during interactive grace,
/// and preempts background price_engine crawling.
pub fn wait_bulk() -> Result<(), String> {
    global().wait_bulk()
}

/// Background price/catalog warming (price_engine.rs): yields to interactive traffic
/// and waits cleanly through 429 backoff windows without holding the mutex.
#[allow(dead_code)]
pub fn wait_background() {
    let never_stop = AtomicBool::new(false);
    let _ = global().wait_background_cancellable(&never_stop);
}

/// Cancellable background wait that stops promptly when `stop` becomes true.
pub fn wait_background_cancellable(stop: &AtomicBool) -> bool {
    global().wait_background_cancellable(stop)
}

/// Backward-compatible limiter entry point.
#[allow(dead_code)]
pub fn wait() {
    wait_background();
}

pub fn backoff(seconds: u64) {
    global().backoff(seconds);
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::Arc;

    #[test]
    fn interactive_fails_fast_when_backoff_exceeds_ten_seconds() {
        let limiter = Limiter::new();
        limiter.backoff(60);
        let started = Instant::now();
        let err = limiter.wait_interactive().unwrap_err();
        assert!(started.elapsed() < Duration::from_millis(200));
        assert!(err.starts_with("ERR::WM_RATE_LIMIT_COOLDOWN::"));
    }

    #[test]
    fn interactive_waits_short_backoff_and_succeeds() {
        let limiter = Limiter::with_config(
            Duration::from_millis(20),
            Duration::from_millis(40),
            Duration::from_secs(10),
            Duration::from_millis(10),
        );
        {
            let mut state = limiter.state.lock().unwrap();
            let until = Instant::now() + Duration::from_millis(50);
            state.backoff_until = Some(until);
            state.next_slot = until;
        }
        let started = Instant::now();
        limiter.wait_interactive().unwrap();
        assert!(started.elapsed() >= Duration::from_millis(40));
    }

    #[test]
    fn mutex_is_not_held_while_sleeping_for_reserved_slot() {
        let limiter = Arc::new(Limiter::with_config(
            Duration::from_millis(120),
            Duration::from_millis(20),
            Duration::from_secs(10),
            Duration::from_millis(15),
        ));
        limiter.wait_interactive().unwrap();
        let l2 = Arc::clone(&limiter);
        let handle = std::thread::spawn(move || {
            l2.wait_interactive().unwrap();
        });
        std::thread::sleep(Duration::from_millis(20));
        // While the worker thread is sleeping for its ~120ms slot, locking must succeed immediately.
        let lock_start = Instant::now();
        let _guard = limiter.state.lock().unwrap();
        assert!(lock_start.elapsed() < Duration::from_millis(30));
        drop(_guard);
        handle.join().unwrap();
    }

    #[test]
    fn background_yields_during_interactive_grace_and_stops_on_cancel() {
        let limiter = Arc::new(Limiter::with_config(
            Duration::from_millis(30),
            Duration::from_millis(150),
            Duration::from_secs(10),
            Duration::from_millis(15),
        ));
        limiter.wait_interactive().unwrap();
        let started = Instant::now();
        let stop = AtomicBool::new(false);
        assert!(limiter.wait_background_cancellable(&stop));
        assert!(started.elapsed() >= Duration::from_millis(120));

        // During a long 429 backoff, setting stop exits background wait promptly.
        limiter.backoff(600);
        let stop_flag = Arc::new(AtomicBool::new(false));
        let stop_trigger = Arc::clone(&stop_flag);
        let l2 = Arc::clone(&limiter);
        let waiter = std::thread::spawn(move || l2.wait_background_cancellable(&stop_flag));
        std::thread::sleep(Duration::from_millis(30));
        stop_trigger.store(true, Ordering::Relaxed);
        let cancel_start = Instant::now();
        assert!(!waiter.join().unwrap());
        assert!(cancel_start.elapsed() < Duration::from_millis(150));
    }

    #[test]
    fn short_backoff_restaggers_queued_interactive_waiters() {
        let limiter = Arc::new(Limiter::with_config(
            Duration::from_millis(80),
            Duration::from_millis(20),
            Duration::from_secs(10),
            Duration::from_millis(10),
        ));
        limiter.wait_interactive().unwrap();

        let completion_times = Arc::new(Mutex::new(Vec::<Instant>::new()));
        let mut handles = Vec::new();
        for _ in 0..4 {
            let l = Arc::clone(&limiter);
            let times = Arc::clone(&completion_times);
            handles.push(std::thread::spawn(move || {
                l.wait_interactive().unwrap();
                times.lock().unwrap().push(Instant::now());
            }));
        }
        std::thread::sleep(Duration::from_millis(25));
        {
            let mut state = limiter.state.lock().unwrap();
            let until = Instant::now() + Duration::from_millis(220);
            state.backoff_until = Some(until);
            state.next_slot = state.next_slot.max(until);
            limiter.notify.notify_all();
        }
        for h in handles {
            h.join().unwrap();
        }
        let mut times = completion_times.lock().unwrap().clone();
        times.sort();
        assert_eq!(times.len(), 4);
        let spread = times[3].saturating_duration_since(times[0]);
        assert!(
            spread >= Duration::from_millis(180),
            "queued waiters collapsed into a burst: spread={spread:?}"
        );
    }

    #[test]
    fn bulk_waiters_do_not_head_of_line_block_interactive_clicks_and_preempt_background() {
        let limiter = Arc::new(Limiter::with_config(
            Duration::from_millis(60),
            Duration::from_millis(120),
            Duration::from_secs(10),
            Duration::from_millis(15),
        ));
        let mut bulk_handles = Vec::new();
        for _ in 0..8 {
            let l = Arc::clone(&limiter);
            bulk_handles.push(std::thread::spawn(move || {
                l.wait_bulk().unwrap();
            }));
        }
        std::thread::sleep(Duration::from_millis(20));
        // Even with 8 bulk scans waiting, an interactive user click completes within ~1 slot, not 8 * 60ms = 480ms.
        let click_started = Instant::now();
        limiter.wait_interactive().unwrap();
        assert!(
            click_started.elapsed() < Duration::from_millis(140),
            "interactive click blocked behind bulk queue: {:?}",
            click_started.elapsed()
        );
        for h in bulk_handles {
            h.join().unwrap();
        }
        // Background yields during bulk grace window right after bulk traffic finishes.
        let bg_started = Instant::now();
        let stop = AtomicBool::new(false);
        assert!(limiter.wait_background_cancellable(&stop));
        assert!(bg_started.elapsed() >= Duration::from_millis(80));
    }
}
