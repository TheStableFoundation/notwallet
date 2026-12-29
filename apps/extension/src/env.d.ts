/// <reference types="vite/client" />
/** The networks this build offers, and where each one's requests go. */
declare const __NETWORKS__: import("../../../packages/browser-wallet/src/protocol").Network[];
declare const __RPC_URLS__: { devnet: string; testnet: string; mainnet?: string };
declare const __ICON__: `data:image/png;base64,${string}`;
