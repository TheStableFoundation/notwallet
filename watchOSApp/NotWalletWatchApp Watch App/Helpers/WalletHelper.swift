//
//  WalletHelper.swift
//  NotWalletWatchApp
//
//  Created by Seto Elkahfi on 2025-09-16.
//

import WalletKitV3
import UIKit

// Set XLP_BASE_URL (the host, such as https://api.notdax.com) and XLP_API_KEY
// (a publishable live key) as build settings. Info.plist passes them to the app.
private func xlpSetting(_ name: String) -> String {
    Bundle.main.object(forInfoDictionaryKey: name) as? String ?? ""
}

func saveCreateWalletResponse(userDefault: UserDefaults, wallet: CreateWalletResponse) async throws {
    
    // Append wallet
    var keyPairs: [Wallet]
        
    if let data = userDefault.object(forKey: storage(key: .keyPairs)) as? Data,
            let _keyPairs = try? JSONDecoder().decode([Wallet].self, from: data)
        {
            print("Found existing keyPairs: \(_keyPairs.count)")
            keyPairs = _keyPairs
        } else {
            print("No existing keyPairs found, creating empty array")
            keyPairs = []
        }
    keyPairs.append(wallet.wallet)
    print("Total keyPairs after append: \(keyPairs.count)")

    do {
        let encoded = try JSONEncoder().encode(keyPairs)
        print("Successfully encoded keyPairs: \(encoded.count) bytes")
        userDefault.set(encoded, forKey: storage(key: .keyPairs))
        userDefault.synchronize()
        print("Saved keyPairs to UserDefaults with key: \(storage(key: .keyPairs))")
    } catch {
        print("Failed to encode keyPairs: \(error)")
    }

    // Append seed to stored seeds
    var seeds: [Seed] = []
    
    if let data = userDefault.object(forKey: storage(key: .seeds)) as? Data,
        let _seeds = try? JSONDecoder().decode([Seed].self, from: data)
    {
        seeds = _seeds
    } else {
        print("No existing seeds found, creating empty array")
        seeds = []
    }
    seeds.append(wallet.seed)
    print("Total seeds after append: \(seeds.count)")

    do {
        let encoded = try JSONEncoder().encode(seeds)
        print("Successfully encoded seeds: \(encoded.count) bytes")
        userDefault.set(encoded, forKey: storage(key: .seeds))
        userDefault.synchronize()
        print("Saved seeds to UserDefaults with key: \(storage(key: .seeds))")
    } catch {
        print("Failed to encode seeds: \(error)")
    }

    try await Task.sleep(nanoseconds: 2_000_000_000)
    
}

struct XLPError: LocalizedError {
    let errorDescription: String?
}

/// Reads one route of the data API. Anything but a success throws, so a failed
/// request is never shown as an empty wallet.
private func xlpGet<T: Decodable>(_ path: String) async throws -> T {
    let base = xlpSetting("XLPBaseURL")
    let key = xlpSetting("XLPAPIKey")
    guard !key.isEmpty, let url = URL(string: "\(base)/data/v1/solana/\(path)") else {
        throw XLPError(errorDescription: "XLP_BASE_URL and XLP_API_KEY are not set.")
    }
    var request = URLRequest(url: url)
    request.setValue("Bearer \(key)", forHTTPHeaderField: "Authorization")

    let (data, response) = try await URLSession.shared.data(for: request)
    let status = (response as? HTTPURLResponse)?.statusCode ?? 0
    guard status == 200 else {
        throw XLPError(errorDescription: "The data API answered \(status).")
    }
    return try JSONDecoder().decode(T.self, from: data)
}

func getAssetPrice(asset: String) async throws -> Double {
    let response: AssetPriceResponse = try await xlpGet("tokens/\(asset)/price")
    guard let usd = response.usd, let price = Double(usd) else {
        throw XLPError(errorDescription: "There is no price for this token.")
    }
    return price
}

func getWalletPortfolio(wallet: String) async throws -> [BalanceV1] {
    var balances: [BalanceV1] = []
    var cursor: String?
    // Stops a wallet full of spam tokens from being paged through without end.
    for _ in 0..<20 {
        let after = cursor.map { "&cursor=\($0)" } ?? ""
        let page: WalletPortfolioResponse = try await xlpGet("wallets/\(wallet)/tokens?limit=100\(after)")
        balances += page.data.compactMap(\.balance)
        guard let next = page.next_cursor else { return balances }
        cursor = next
    }
    // A cut-off list would look like missing money.
    throw XLPError(errorDescription: "This wallet holds too many tokens to list.")
}

func getWalletBalance(wallet: String) async throws -> String {
    let response: WalletBalanceResponse = try await xlpGet("wallets/\(wallet)/balance")
    return "$\(response.total_usd)"
}
