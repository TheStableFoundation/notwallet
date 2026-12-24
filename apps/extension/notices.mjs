// The licence texts of everything compiled into the extension.

import { execFileSync } from "node:child_process";
import { readdirSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";

const LICENSE_FILE = /^(licen[cs]e|copying|notice|unlicense)/i;

function entry(name, version, license, dir) {
  const texts = readdirSync(dir, { withFileTypes: true })
    .filter((file) => file.isFile() && LICENSE_FILE.test(file.name))
    .map((file) => readFileSync(join(dir, file.name), "utf8").trim())
    .sort();
  return [`${name} ${version} (${license ?? "see below"})`, ...texts].join("\n\n");
}

/** npm packages, from the module ids the bundler actually used. */
function npmEntries(moduleIds) {
  const dirs = new Set();
  for (const id of moduleIds) {
    const path = id.replace(/^\0/, "").split("?")[0];
    const at = path.lastIndexOf("/node_modules/");
    if (at < 0) continue;
    const [scope, name] = path.slice(at + "/node_modules/".length).split("/");
    dirs.add(resolve(path.slice(0, at), "node_modules", scope.startsWith("@") ? `${scope}/${name}` : scope));
  }
  return [...dirs].map((dir) => {
    const pkg = JSON.parse(readFileSync(join(dir, "package.json"), "utf8"));
    return entry(pkg.name, pkg.version, pkg.license, dir);
  });
}

/** Rust crates linked into the WebAssembly: normal dependencies, no proc macros. */
function crateEntries(manifest) {
  const metadata = JSON.parse(
    execFileSync(
      "cargo",
      ["metadata", "--format-version", "1", "--filter-platform", "wasm32-unknown-unknown", "--manifest-path", manifest],
      { encoding: "utf8", maxBuffer: 64 * 1024 * 1024, stdio: ["ignore", "pipe", "ignore"] },
    ),
  );
  const packages = new Map(metadata.packages.map((pkg) => [pkg.id, pkg]));
  const nodes = new Map(metadata.resolve.nodes.map((node) => [node.id, node]));
  const root = metadata.packages.find((pkg) => pkg.name === "smbcloud-wallet-wasm");
  const seen = new Set();
  const queue = [root.id];
  while (queue.length) {
    const id = queue.pop();
    if (seen.has(id) || packages.get(id).targets.some((t) => t.kind.includes("proc-macro"))) continue;
    seen.add(id);
    for (const dep of nodes.get(id).deps) {
      if (dep.dep_kinds.some((kind) => kind.kind === null)) queue.push(dep.pkg);
    }
  }
  return [...seen]
    .map((id) => packages.get(id))
    // Crates without a registry source are this repository's own.
    .filter((pkg) => pkg.source)
    .map((pkg) => entry(pkg.name, pkg.version, pkg.license, dirname(pkg.manifest_path)));
}

export function thirdPartyNotices(moduleIds, manifest) {
  const entries = [...npmEntries(moduleIds), ...crateEntries(manifest)].sort();
  return `Third-party software included in this extension.\n\n${entries.join("\n\n----\n\n")}\n`;
}
