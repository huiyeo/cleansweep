use thiserror::Error;

#[derive(Debug, Error)]
pub enum CleanSweepError {
    #[error("Safety check blocked operation: {0}")]
    SafetyBlocked(String),

    #[error("Item not found: {0}")]
    NotFound(String),

    #[error("Invalid input: {0}")]
    InvalidInput(String),

    #[error("Session conflict: {0}")]
    SessionConflict(String),

    #[error("Command execution failed: {0}")]
    CommandFailed(String),

    #[error("Platform operation error: {0}")]
    PlatformError(String),

    #[error("IO error: {0}")]
    Io(#[from] std::io::Error),

    #[error("Serialization error: {0}")]
    Serde(#[from] serde_json::Error),
}

pub type Result<T> = std::result::Result<T, CleanSweepError>;
