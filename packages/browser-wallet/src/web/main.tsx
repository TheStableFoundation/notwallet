import { createRoot } from "react-dom/client";
import { createClient, workerTransport } from "../client";
import { watchForExtension } from "../standard";
import { App } from "../ui/App";

const worker = new Worker(new URL("./worker.ts", import.meta.url), { type: "module" });
createRoot(document.getElementById("wallet")!).render(<App send={createClient(workerTransport(worker))} findExtension={watchForExtension} />);
