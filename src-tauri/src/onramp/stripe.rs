use {
    crate::model::onramp::{OnrampSession, StripeError},
    reqwest::Client,
    serde_json::json,
};

/// The Stripe secret key lives on this server, never in the app.
const ONRAMP_SESSION_URL: &str = "https://app.notwallet.eu/api/create-onramp-session";

/// Creates a Stripe crypto onramp session for a Solana wallet address.
pub async fn create_solana_onramp_session(
    solana_address: &str,
) -> Result<OnrampSession, StripeError> {
    let response = Client::new()
        .post(ONRAMP_SESSION_URL)
        .json(&json!({ "wallet_address": solana_address }))
        .send()
        .await?;

    if !response.status().is_success() {
        return Err(StripeError::ApiError(response.text().await?));
    }

    Ok(response.json().await?)
}
