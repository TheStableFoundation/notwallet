use {
    super::{get_wallet_assets_balance::wallet_token_list, get_wallet_balance::wallet_balance},
    smbcloud_wallet_core_model::models::environment::Environment,
    tokio::{
        io::{AsyncReadExt, AsyncWriteExt},
        net::TcpListener,
        task::JoinHandle,
    },
};

const WALLET: &str = "11111111111111111111111111111111";
const USDC: &str = "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v";

/// Answers one connection per response, and returns the requests it got.
async fn serve(responses: Vec<(u16, String)>) -> (String, JoinHandle<Vec<String>>) {
    let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let base = format!("http://{}", listener.local_addr().unwrap());
    let handle = tokio::spawn(async move {
        let mut seen = Vec::new();
        for (status, body) in responses {
            let (mut socket, _) = listener.accept().await.unwrap();
            let mut buffer = [0; 4096];
            let read = socket.read(&mut buffer).await.unwrap();
            seen.push(String::from_utf8_lossy(&buffer[..read]).into_owned());
            let reply = format!(
                "HTTP/1.1 {status} X\r\ncontent-length: {}\r\nconnection: close\r\n\r\n{body}",
                body.len()
            );
            socket.write_all(reply.as_bytes()).await.unwrap();
        }
        seen
    });
    (base, handle)
}

#[tokio::test]
async fn balance_keeps_the_shape_the_screens_read() {
    let (base, server) = serve(vec![(200, r#"{"total_usd":"7.00"}"#.into())]).await;
    let balance = wallet_balance(&base, Environment::Mainnet, WALLET, "ndx_pub_live_x", "t")
        .await
        .unwrap();
    assert_eq!(balance.value, "$7.00");
    let request = &server.await.unwrap()[0];
    assert!(request.starts_with(&format!("GET /data/v1/solana/wallets/{WALLET}/balance ")));
    assert!(request.contains("authorization: Bearer ndx_pub_live_x"));
}

#[tokio::test]
async fn token_list_follows_pages_and_keeps_only_listed_spl_tokens() {
    let first = format!(
        r#"{{"data":[{{"mint":"{WALLET}","program":"spl-token","amount":"1","decimals":0}}],"next_cursor":"{WALLET}"}}"#
    );
    let second = format!(
        r#"{{"data":[{{"mint":"{USDC}","program":"spl-token","amount":"2500000","decimals":6}},
        {{"mint":"{USDC}","program":"token-2022","amount":"1","decimals":6}}],"next_cursor":null}}"#
    );
    let (base, server) = serve(vec![(200, first), (200, second)]).await;
    let list = wallet_token_list(&base, Environment::Devnet, WALLET, "ndx_pub_test_x", "t")
        .await
        .unwrap();
    assert_eq!(list.data.len(), 1);
    assert_eq!(list.data[0].meta.symbol, "USDC");
    assert_eq!(list.data[0].balance, 2_500_000);
    assert_eq!(list.data[0].ui_amount, 2.5);
    assert!(server.await.unwrap()[1].contains(&format!("&cursor={WALLET} ")));
}

#[tokio::test]
async fn a_failure_is_an_error_not_an_empty_wallet() {
    let body =
        r#"{"error":{"code":"upstream_unavailable","message":"Try again.","request_id":"1"}}"#;
    let (base, _server) = serve(vec![(502, body.into())]).await;
    let error = wallet_token_list(&base, Environment::Mainnet, WALLET, "k", "t")
        .await
        .unwrap_err();
    assert!(error.to_string().contains("upstream_unavailable"));
}

#[tokio::test]
async fn refuses_networks_no_key_can_read() {
    let result = wallet_balance("http://127.0.0.1:1", Environment::Testnet, WALLET, "k", "t").await;
    assert!(result.unwrap_err().to_string().contains("not available"));
}
