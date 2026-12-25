use {
    super::{error, fetch, wallet_url},
    serde::Deserialize,
    smbcloud_wallet_core_model::models::{
        asset_solana::SolanaAsset, balance_v1::BalanceV1, environment::Environment,
        xlp::wallet_assets::WalletAssetsBalanceResponse,
    },
    smbcloud_wallet_core_network::model::{ErrorCode, ErrorResponse},
};

/// Stops a wallet full of spam tokens from being paged through without end.
const MAX_PAGES: usize = 20;

#[derive(Deserialize)]
struct Page {
    data: Vec<Holding>,
    next_cursor: Option<String>,
}

#[derive(Deserialize)]
struct Holding {
    mint: String,
    program: Option<String>,
    amount: String,
    decimals: u8,
}

impl Holding {
    /// `None` for what the screens don't list: mints NotWallet doesn't know,
    /// and Token-2022, which the send screen can't transfer yet.
    fn into_balance(self) -> Result<Option<BalanceV1>, ErrorResponse> {
        if self.program.as_deref() == Some("token-2022") {
            return Ok(None);
        }
        let Some(asset) = SolanaAsset::from_address(self.mint) else {
            return Ok(None);
        };
        let balance: u64 = self
            .amount
            .parse()
            .map_err(|_| error(ErrorCode::ParseError, "Unreadable amount."))?;
        Ok(Some(BalanceV1 {
            meta: asset.metadata(),
            balance,
            ui_amount: balance as f64 / 10f64.powi(i32::from(self.decimals)),
        }))
    }
}

pub async fn wallet_token_list(
    base_url: &str,
    environment: Environment,
    wallet_address: &str,
    api_key: &str,
    user_agent: &str,
) -> Result<WalletAssetsBalanceResponse, ErrorResponse> {
    let url = wallet_url(base_url, &environment, wallet_address, "tokens")?;
    let mut data = Vec::new();
    let mut cursor: Option<String> = None;

    for _ in 0..MAX_PAGES {
        let after = cursor.map_or_else(String::new, |mint| format!("&cursor={mint}"));
        let page: Page = fetch(&format!("{url}?limit=100{after}"), api_key, user_agent).await?;
        for holding in page.data {
            data.extend(holding.into_balance()?);
        }
        match page.next_cursor {
            Some(next) => cursor = Some(next),
            None => return Ok(WalletAssetsBalanceResponse { data }),
        }
    }
    // A cut-off list would look like missing money.
    Err(error(
        ErrorCode::BalanceError,
        "This wallet holds too many tokens to list.",
    ))
}
