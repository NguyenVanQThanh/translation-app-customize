// createdAt: 2026-12-14 | createdBy: Mistral Vibe | updatedAt: 2026-12-14 | updatedBy: Mistral Vibe
//! Event bus abstraction. v1.0 local uses an in-process tokio broadcast bus;
//! the cloud version can swap in Redis Streams / RabbitMQ / Kafka behind the same trait
//! without touching business code (plan §4).

use async_trait::async_trait;
use serde_json::Value;
use tokio::sync::broadcast;

#[derive(Debug, Clone)]
pub struct AppEvent {
    pub kind: String,
    pub payload: Value,
}

#[async_trait]
pub trait EventBus: Send + Sync {
    async fn publish(&self, kind: &str, payload: Value) -> anyhow::Result<()>;
    fn subscribe(&self) -> broadcast::Receiver<AppEvent>;
}

/// In-process event bus (v1.0). Also mirrors events into the Postgres `events`
/// outbox table for durability when a pool is attached.
pub struct LocalEventBus {
    tx: broadcast::Sender<AppEvent>,
    pool: Option<sqlx::PgPool>,
}

impl LocalEventBus {
    pub fn new(pool: Option<sqlx::PgPool>) -> Self {
        let (tx, _) = broadcast::channel(256);
        Self { tx, pool }
    }
}

#[async_trait]
impl EventBus for LocalEventBus {
    async fn publish(&self, kind: &str, payload: Value) -> anyhow::Result<()> {
        if let Some(pool) = &self.pool {
            sqlx::query("INSERT INTO events (kind, payload) VALUES ($1,$2)")
                .bind(kind)
                .bind(&payload)
                .execute(pool)
                .await?;
        }
        let _ = self.tx.send(AppEvent { kind: kind.to_string(), payload });
        Ok(())
    }

    fn subscribe(&self) -> broadcast::Receiver<AppEvent> {
        self.tx.subscribe()
    }
}
