//! A [`SessionStore`] that keeps nothing.
//!
//! Amethyst conversations live in memory only. `EdSessions` needs a store, and
//! this one makes sure none of what the user asks reaches the disk.

use {
    async_trait::async_trait,
    ed_agent::{ChatMessage, SessionError, SessionMeta, SessionStore},
};

pub(crate) struct NoStore;

#[async_trait]
impl SessionStore for NoStore {
    async fn list(&self) -> Result<Vec<SessionMeta>, SessionError> {
        Ok(Vec::new())
    }

    async fn load(&self, _id: &str) -> Result<Option<Vec<ChatMessage>>, SessionError> {
        Ok(None)
    }

    async fn save(&self, _id: &str, _messages: &[ChatMessage]) -> Result<(), SessionError> {
        Ok(())
    }

    async fn delete(&self, _id: &str) -> Result<(), SessionError> {
        Ok(())
    }
}
