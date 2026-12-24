// The UI side of the protocol.

import { PROTOCOL_VERSION, type Args, type Command, type Request, type Response, type Result } from "./protocol";

export class WalletClientError extends Error {
  constructor(
    readonly code: string,
    message: string,
  ) {
    super(message);
  }
}

export type Transport = (request: Request) => Promise<Response>;

export function createClient(transport: Transport) {
  let next = 0;
  return async function send<C extends Command>(command: C, args: Args<C>): Promise<Result<C>> {
    const response = await transport({ v: PROTOCOL_VERSION, id: ++next, command, args });
    if (!response.ok) throw new WalletClientError(response.error.code, response.error.message);
    return response.result as Result<C>;
  };
}

export type Send = ReturnType<typeof createClient>;

/** Transport to a dedicated worker. */
export function workerTransport(worker: Worker): Transport {
  const waiting = new Map<number, (response: Response) => void>();
  worker.onmessage = ({ data }: MessageEvent<Response>) => {
    waiting.get(data.id)?.(data);
    waiting.delete(data.id);
  };
  return (request) =>
    new Promise((resolve) => {
      waiting.set(request.id, resolve);
      worker.postMessage(request);
    });
}
