use {
    super::{fetch, wallet_url},
    serde::Deserialize,
    smbcloud_wallet_core_model::models::{environment::Environment, xlp::WalletBalanceResponse},
    smbcloud_wallet_core_network::model::ErrorResponse,
};

#[derive(Deserialize)]
struct Balance {
    total_usd: String,
}

/// The USD total, as the screens show it: `$7.00`.
pub async fn wallet_balance(
    base_url: &str,
    environment: Environment,
    wallet_address: &str,
    api_key: &str,
    user_agent: &str,
) -> Result<WalletBalanceResponse, ErrorResponse> {
    let url = wallet_url(base_url, &environment, wallet_address, "balance")?;
    let balance: Balance = fetch(&url, api_key, user_agent).await?;
    Ok(WalletBalanceResponse {
        value: format!("${}", balance.total_usd),
    })
}
