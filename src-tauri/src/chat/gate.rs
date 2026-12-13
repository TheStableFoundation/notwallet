//! Keeps one conversation's turns out of the next one.
//!
//! `EdSessions::reset` drops the reply of a turn that is still generating, but
//! the engine adds that turn to its history when it finishes, which can be
//! after the reset cleared it. The gate runs turns one at a time and remembers
//! which generation the engine's history belongs to, so the next turn knows to
//! clear it first.

use {
    super::PendingTurn,
    std::sync::{
        atomic::{AtomicU64, Ordering},
        Mutex as StdMutex,
    },
    tokio::sync::{Mutex, MutexGuard},
};

#[derive(Default)]
pub(crate) struct TurnGate {
    turn: Mutex<()>,
    /// The generation whose messages are in the engine.
    history: AtomicU64,
    /// Bumped by [`TurnGate::stop`]; a turn that saw it change was stopped.
    stops: AtomicU64,
    /// The turn being answered and its generation, so a chat view that mounts
    /// in the middle of it can pick it up.
    pending: StdMutex<Option<(u64, PendingTurn)>>,
}

impl TurnGate {
    /// Wait for the previous turn to leave the engine.
    pub(crate) async fn enter(&self) -> MutexGuard<'_, ()> {
        self.turn.lock().await
    }

    /// Claim the engine's history for `generation`. Returns whether what is in
    /// it belongs to another generation and has to be cleared.
    pub(crate) fn claim(&self, generation: u64) -> bool {
        self.history.swap(generation, Ordering::SeqCst) != generation
    }

    /// Whether the engine's history may be shown to `generation`.
    pub(crate) fn owns_history(&self, generation: u64) -> bool {
        self.history.load(Ordering::SeqCst) == generation
    }

    pub(crate) fn stop(&self) {
        self.stops.fetch_add(1, Ordering::SeqCst);
        *self.pending.lock().unwrap() = None;
    }

    pub(crate) fn stops(&self) -> u64 {
        self.stops.load(Ordering::SeqCst)
    }

    pub(crate) fn begin(&self, generation: u64, turn: PendingTurn) {
        *self.pending.lock().unwrap() = Some((generation, turn));
    }

    /// The turn `id` is over. A later turn's entry is left alone.
    pub(crate) fn end(&self, id: &str) {
        let mut pending = self.pending.lock().unwrap();
        if pending.as_ref().is_some_and(|(_, turn)| turn.id == id) {
            *pending = None;
        }
    }

    pub(crate) fn pending(&self, generation: u64) -> Option<PendingTurn> {
        self.pending
            .lock()
            .unwrap()
            .as_ref()
            .filter(|(of, _)| *of == generation)
            .map(|(_, turn)| turn.clone())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn history_of_an_older_generation_is_not_shown_and_is_cleared_once() {
        let gate = TurnGate::default();
        assert!(gate.owns_history(0));
        assert!(!gate.claim(0));

        // A reset moves to generation 1.
        assert!(!gate.owns_history(1));
        assert!(gate.claim(1));
        assert!(gate.owns_history(1));
        assert!(!gate.claim(1));
    }

    fn turn(id: &str) -> PendingTurn {
        PendingTurn {
            id: id.into(),
            message: "hi".into(),
        }
    }

    #[test]
    fn a_pending_turn_is_seen_only_by_its_generation() {
        let gate = TurnGate::default();
        gate.begin(0, turn("a"));
        assert_eq!(gate.pending(0).unwrap().id, "a");
        assert!(gate.pending(1).is_none());
        gate.stop();
        assert!(gate.pending(0).is_none());
    }

    #[test]
    fn a_finished_turn_does_not_end_the_next_one() {
        let gate = TurnGate::default();
        gate.begin(0, turn("a"));
        gate.begin(0, turn("b"));
        gate.end("a");
        assert_eq!(gate.pending(0).unwrap().id, "b");
        gate.end("b");
        assert!(gate.pending(0).is_none());
    }

    #[tokio::test]
    async fn turns_do_not_overlap() {
        let gate = TurnGate::default();
        let first = gate.enter().await;
        assert!(gate.turn.try_lock().is_err());
        drop(first);
        assert!(gate.turn.try_lock().is_ok());
    }
}
