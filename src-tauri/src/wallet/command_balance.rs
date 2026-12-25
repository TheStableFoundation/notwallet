use {
    crate::{
        constants::network::USER_AGENT,
        model::settings_debug::{xlp_api_key, XlpEnvironment},
    },
    log::info,
    smbcloud_wallet_core_http::xlp::get_wallet_balance::wallet_balance,
    smbcloud_wallet_core_model::models::environment::Environment,
    smbcloud_wallet_core_network::model::ErrorResponse,
    tauri::command,
};

#[command]
pub async fn get_wallet_balance(
    environment: XlpEnvironment,
    network: Environment,
    pubkey: String,
) -> Result<String, ErrorResponse> {
    info!("Getting wallet balance for {}", pubkey);
    let api_key = xlp_api_key(&network);
    match wallet_balance(
        environment.base_url(),
        network,
        &pubkey,
        api_key,
        USER_AGENT,
    )
    .await
    {
        Ok(balance) => Ok(balance.value),
        Err(err) => return Err(err),
    }
}
