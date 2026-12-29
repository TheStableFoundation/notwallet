// What every build that may be published has to pass, whichever store it goes to.
// `node release-check.mjs <browser>` checks dist_<browser>.

import { existsSync, readdirSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));

export function releaseProblems(dist) {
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
  expect(
    !manifest.browser_specific_settings?.safari ||
      !files.some((file) => file.endsWith(".js") && readFileSync(file, "utf8").includes("/api/rpc/mainnet")),
    "the Safari build offers mainnet",
  );
  expect(manifest.version === version, `the build is ${manifest.version}, package.json is ${version}: rebuild`);
  // Limits from developer.chrome.com/docs/extensions/reference/manifest.
  expect(manifest.name.length <= 75, "the name is over 75 characters");
  expect(manifest.description.length <= 132, "the description is over 132 characters");
  for (const icon of Object.values(manifest.icons)) expect(existsSync(join(dist, icon)), `${icon} is missing`);
  for (const file of ["LICENSE", "THIRD_PARTY_NOTICES.txt"]) expect(existsSync(join(dist, file)), `${file} is missing`);
  return problems;
}

export function assertPublishable(dist) {
  const problems = releaseProblems(dist);
  if (!problems.length) return;
  console.error(`Not publishable:\n  ${problems.join("\n  ")}`);
  process.exit(1);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) assertPublishable(resolve(here, `dist_${process.argv[2]}`));
