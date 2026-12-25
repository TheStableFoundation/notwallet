import type { APIRoute } from "astro";
import { route } from "../../../lib/rpc-proxy";

export const POST: APIRoute = ({ params, request, clientAddress }) =>
  route(request, params.network ?? "", clientAddress);
