use std::sync::{
    atomic::{AtomicBool, Ordering},
    Mutex, OnceLock,
};
use std::time::{Duration, Instant};

const SLOT_SPACING: Duration = Duration::from_millis(370);
const INTERACTIVE_GRACE: Duration = Duration::from_millis(750);
const INTERACTIVE_BACKOFF_FAIL_FAST: Duration = Duration::from_secs(10);
const BACKGROUND_SLEEP_STEP: Duration = Duration::from_millis(200);

struct RateState {
    next_slot: Instant,
    backoff_until: Option<Instant>,
    interactive_grace_until: Option<Instant>,
}

struct Limiter {
    state: Mutex<RateState>,
    slot_spacing: Duration,
    interactive_grace: Duration,
    interactive_fail_fast: Duration,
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
            }),
            slot_spacing,
            interactive_grace,
            interactive_fail_fast,
            background_sleep_step,
        }
    }

    fn wait_interactive(&self) -> Result<(), String> {
        let sleep_for = {
            let mut state = self.state.lock().unwrap_or_else(|e| e.into_inner());
            let now = Instant::now();
            if let Some(until) = state.backoff_until {
                if until > now {
                    let remaining = until - now;
                    if remaining > self.interactive_fail_fast {
                        let secs = remaining.as_secs().max(1);
                        return Err(format!(
                            "Warframe Market 请求限流冷却中，请在 {secs} 秒后重试"
                        ));
                    }
                    let slot = state.next_slot.max(until);
                    state.next_slot = slot + self.slot_spacing;
                    state.interactive_grace_until = Some(slot + self.interactive_grace);
                    slot.saturating_duration_since(now)
                } else {
                    state.backoff_until = None;
                    let slot = state.next_slot.max(now);
                    state.next_slot = slot + self.slot_spacing;
                    state.interactive_grace_until = Some(slot + self.interactive_grace);
                    slot.saturating_duration_since(now)
                }
            } else {
                let slot = state.next_slot.max(now);
                state.next_slot = slot + self.slot_spacing;
                state.interactive_grace_until = Some(slot + self.interactive_grace);
                slot.saturating_duration_since(now)
            }
        };
        if !sleep_for.is_zero() {
            std::thread::sleep(sleep_for);
        }
        Ok(())
    }

    fn wait_background_cancellable(&self, stop: &AtomicBool) -> bool {
        loop {
            if stop.load(Ordering::Relaxed) {
                return false;
            }
            let wait_for = {
                let mut state = self.state.lock().unwrap_or_else(|e| e.into_inner());
                let now = Instant::now();
                let backoff_wait = match state.backoff_until {
                    Some(until) if until > now => {
                        Some((until - now).min(self.background_sleep_step))
                    }
                    Some(_) => {
                        state.backoff_until = None;
                        None
                    }
                    None => None,
                };
                if backoff_wait.is_some() {
                    backoff_wait
                } else {
                    if let Some(grace) = state.interactive_grace_until {
                        if grace > now {
                            Some((grace - now).min(self.background_sleep_step))
                        } else {
                            state.interactive_grace_until = None;
                            if state.next_slot > now {
                                Some((state.next_slot - now).min(self.background_sleep_step))
                            } else {
                                state.next_slot = now + self.slot_spacing;
                                None
                            }
                        }
                    } else if state.next_slot > now {
                        // Do not pile up background slot reservations ahead of interactive calls.
                        Some((state.next_slot - now).min(self.background_sleep_step))
                    } else {
                        state.next_slot = now + self.slot_spacing;
                        None
                    }
                }
            };
            match wait_for {
                None => return true,
                Some(delay) => std::thread::sleep(delay),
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
    }
}

static GLOBAL: OnceLock<Limiter> = OnceLock::new();
fn global() -> &'static Limiter {
    GLOBAL.get_or_init(Limiter::new)
}

/// Interactive user requests (market.rs): prioritized ahead of background warming,
/// never sleeps while holding the global mutex, and fails fast if 429 backoff > 10s.
pub fn wait_interactive() -> Result<(), String> {
    global().wait_interactive()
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
        assert!(err.contains("限流冷却中"));
        assert!(err.contains("秒后重试"));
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
}
