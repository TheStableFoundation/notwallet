import type { APIRoute } from "astro";
import { route } from "../../lib/rpc-proxy";

// Devnet for good: released extensions call this address without naming a network.
export const POST: APIRoute = ({ request, clientAddress }) => route(request, "devnet", clientAddress);
