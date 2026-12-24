// Zips dist_chrome for the Chrome Web Store, after checking it is a build that
// may be published. `pnpm package:chrome` builds first.

import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const dist = resolve(here, "dist_chrome");
const manifest = JSON.parse(readFileSync(join(dist, "manifest.json"), "utf8"));
const { version } = JSON.parse(readFileSync(join(here, "package.json"), "utf8"));
const files = readdirSync(dist, { recursive: true, withFileTypes: true })
  .filter((file) => file.isFile())
  .map((file) => join(file.parentPath, file.name));

const problems = [];
const expect = (ok, problem) => ok || problems.push(problem);

expect(!process.env.NOTWALLET_RPC, "NOTWALLET_RPC is set");
expect(
  JSON.stringify(manifest.host_permissions) === '["https://app.notwallet.eu/*"]',
  "host_permissions is not app.notwallet.eu alone: rebuild without NOTWALLET_RPC",
);
expect(
  !files.some((file) => file.endsWith(".js") && readFileSync(file, "utf8").includes("127.0.0.1:8899")),
  "the build points at a local validator",
);
expect(manifest.version === version, `dist_chrome is ${manifest.version}, package.json is ${version}: rebuild`);
// Limits from developer.chrome.com/docs/extensions/reference/manifest.
expect(manifest.name.length <= 75, "the name is over 75 characters");
expect(manifest.description.length <= 132, "the description is over 132 characters");
for (const icon of Object.values(manifest.icons)) expect(existsSync(join(dist, icon)), `${icon} is missing`);
for (const file of ["LICENSE", "THIRD_PARTY_NOTICES.txt"]) expect(existsSync(join(dist, file)), `${file} is missing`);

if (problems.length) {
  console.error(`Not packaged:\n  ${problems.join("\n  ")}`);
  process.exit(1);
}

const zip = resolve(here, `notwallet-chrome-${version}.zip`);
rmSync(zip, { force: true });
execFileSync("zip", ["-qrX", zip, ".", "-x", "*.DS_Store"], { cwd: dist });
console.log(`${zip}\nsha256 ${createHash("sha256").update(readFileSync(zip)).digest("hex")}`);
