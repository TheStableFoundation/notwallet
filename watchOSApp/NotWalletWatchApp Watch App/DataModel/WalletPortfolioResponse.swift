//
//  WalletPortfolioResponse.swift
//  NotWalletWatchApp
//
//  Created by Seto Elkahfi on 2025-10-05.
//

import Foundation

struct WalletPortfolioResponse: Decodable {
    public let data: [Holding]
    public let next_cursor: String?
}

struct Holding: Decodable {
    let mint: String
    let symbol: String?
    let name: String?
    let logo_uri: String?
    let program: String?
    let amount: String
    let decimals: UInt8

    /// Nil for what the app doesn't list: tokens without a symbol, and Token-2022.
    var balance: BalanceV1? {
        guard program != "token-2022", let symbol, let units = UInt64(amount) else { return nil }
        return BalanceV1(
            meta: Metadata(
                address: mint,
                name: name ?? symbol,
                symbol: symbol,
                decimal: decimals,
                logo_uri: logo_uri ?? ""
            ),
            balance: units,
            ui_amount: Double(units) / pow(10, Double(decimals))
        )
    }
}
