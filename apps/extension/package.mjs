// Zips dist_chrome for the Chrome Web Store, after checking it is a build that
// may be published. `pnpm package:chrome` builds first.

import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readFileSync, rmSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { assertPublishable } from "./release-check.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const dist = resolve(here, "dist_chrome");
assertPublishable(dist);

const { version } = JSON.parse(readFileSync(resolve(here, "package.json"), "utf8"));
const zip = resolve(here, `notwallet-chrome-${version}.zip`);
rmSync(zip, { force: true });
execFileSync("zip", ["-qrX", zip, ".", "-x", "*.DS_Store"], { cwd: dist });
console.log(`${zip}\nsha256 ${createHash("sha256").update(readFileSync(zip)).digest("hex")}`);
