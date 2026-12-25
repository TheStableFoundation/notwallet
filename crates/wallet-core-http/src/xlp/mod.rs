//! Client for the XLP data API, `/data/v1`.

pub mod get_wallet_assets_balance;
pub mod get_wallet_balance;

use {
    reqwest::Client,
    serde::{de::DeserializeOwned, Deserialize},
    smbcloud_wallet_constants::constants::XLP_SOLANA_WALLETS_PATH,
    smbcloud_wallet_core_model::models::environment::Environment,
    smbcloud_wallet_core_network::model::{ErrorCode, ErrorResponse},
    std::time::Duration,
};

/// Pricing a wallet asks the price provider one mint at a time, so it is slow.
const TIMEOUT: Duration = Duration::from_secs(45);

#[derive(Deserialize)]
struct Refusal {
    error: RefusalBody,
}

#[derive(Deserialize)]
struct RefusalBody {
    code: String,
    message: String,
}

fn error(code: ErrorCode, message: impl Into<String>) -> ErrorResponse {
    ErrorResponse::Error {
        code,
        message: message.into(),
    }
}

/// `route` is the part after the address, such as `balance`.
///
/// The key decides which network is read: live keys read mainnet, test keys
/// devnet. Other networks are refused here rather than answered with the wrong
/// one.
fn wallet_url(
    base_url: &str,
    environment: &Environment,
    wallet_address: &str,
    route: &str,
) -> Result<String, ErrorResponse> {
    if !matches!(environment, Environment::Mainnet | Environment::Devnet) {
        return Err(error(
            ErrorCode::BalanceError,
            format!("Balances are not available on {environment}."),
        ));
    }
    // A valid address is base58, so it cannot change the path.
    if wallet_address.is_empty() || !wallet_address.chars().all(|c| c.is_ascii_alphanumeric()) {
        return Err(error(ErrorCode::InvalidPubkey, "Not a Solana address."));
    }
    Ok(format!(
        "{}{XLP_SOLANA_WALLETS_PATH}/{wallet_address}/{route}",
        base_url.trim_end_matches('/')
    ))
}

/// Errors carry the API's code and message. Addresses are never logged.
async fn fetch<T: DeserializeOwned>(
    url: &str,
    api_key: &str,
    user_agent: &str,
) -> Result<T, ErrorResponse> {
    let network = |e: reqwest::Error| error(ErrorCode::NetworkError, e.without_url().to_string());
    let response = Client::builder()
        .timeout(TIMEOUT)
        .build()
        .map_err(network)?
        .get(url)
        .bearer_auth(api_key)
        .header("User-Agent", user_agent)
        .send()
        .await
        .map_err(network)?;
    let status = response.status();
    let body = response.bytes().await.map_err(network)?;

    if !status.is_success() {
        let message = serde_json::from_slice::<Refusal>(&body)
            .map(|r| format!("{}: {}", r.error.code, r.error.message))
            .unwrap_or_else(|_| format!("The data API answered {status}."));
        return Err(error(ErrorCode::BalanceError, message));
    }
    serde_json::from_slice(&body).map_err(|e| error(ErrorCode::ParseError, e.to_string()))
}

#[cfg(test)]
mod tests;
