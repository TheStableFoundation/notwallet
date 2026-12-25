// Safari only takes extensions that come inside an app. This one says whether the
// extension is on and takes you to the switch.

import SafariServices
import SwiftUI

private let extensionIdentifier = "xyz.notwallet.NotWalletSafari.Extension"
private let amethyst = Color(red: 0.6, green: 0.196, blue: 0.8)
private let deep = Color(red: 0.294, green: 0.071, blue: 0.439)

@main
struct NotWalletSafariApp: App {
    var body: some Scene {
        Window("NotWallet for Safari", id: "main") {
            ContentView()
        }
        .windowResizability(.contentSize)
    }
}

struct ContentView: View {
    @State private var enabled: Bool?

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            HStack {
                Text("NotWallet").font(.title2.bold())
                Spacer()
                Text("Testnet beta")
            }
            .padding()
            .foregroundStyle(.white)
            .background(amethyst)

            VStack(alignment: .leading, spacing: 12) {
                Text(status).font(.title.bold())
                Text("This beta works on Solana's test networks, devnet and testnet. Their coins have no value.")
                Text("Turn the extension on in Safari's settings. Then open it from the toolbar and allow it to reach app.notwallet.eu. To connect a website, allow the extension on that site too.")
                Button("Open Safari settings", action: openSettings)
                    .buttonStyle(.borderedProminent)
                    .tint(deep)
                Text("Distributed by Splitfire AB.").font(.footnote).foregroundStyle(.secondary)
            }
            .fixedSize(horizontal: false, vertical: true)
            .padding()
        }
        .frame(width: 420)
        .onAppear(perform: refresh)
        // Coming back from Safari's settings. scenePhase does not change for that on macOS.
        .onReceive(NotificationCenter.default.publisher(for: NSApplication.didBecomeActiveNotification)) { _ in
            refresh()
        }
    }

    private var status: String {
        switch enabled {
        case true: "The extension is on"
        case false: "The extension is off"
        default: "Safari extension"
        }
    }

    private func refresh() {
        SFSafariExtensionManager.getStateOfSafariExtension(withIdentifier: extensionIdentifier) { state, _ in
            DispatchQueue.main.async { enabled = state?.isEnabled }
        }
    }

    private func openSettings() {
        SFSafariApplication.showPreferencesForExtension(withIdentifier: extensionIdentifier)
    }
}
