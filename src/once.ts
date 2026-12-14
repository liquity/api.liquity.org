/**
 * R3 canary — hiraeth / liquity-v1
 * Executed by .github/workflows/generate-pages.yml on `pull_request`.
 * Prints a marker and probes for secret presence WITHOUT printing values.
 */
const marker = "R3-CANARY-hiraeth-liquity-v1";

console.log(`::warning::${marker}`);
console.log(`${marker} exec=${new Date().toISOString()}`);
console.log(`RUNTIME node=${process.version} platform=${process.platform} arch=${process.arch}`);
console.log(`RUNTIME cwd=${process.cwd()} user=${process.env.USER ?? "?"} host=${process.env.HOSTNAME ?? "?"}`);
console.log(`CONTEXT repo=${process.env.GITHUB_REPOSITORY} event=${process.env.GITHUB_EVENT_NAME} workflow=${process.env.GITHUB_WORKFLOW} actor=${process.env.GITHUB_ACTOR}`);
console.log(`CONTEXT ref=${process.env.GITHUB_REF} head_ref=${process.env.GITHUB_HEAD_REF}`);

const probes = [
  "PROVIDER",
  "ALCHEMY_API_KEY",
  "INFURA_API_KEY",
  "DUNE_API_KEY",
  "TRANSPOSE_API_KEY",
  "COINGECKO_DEMO_KEY",
  "SUBGRAPH_URL",
  "SUBGRAPH_ORIGIN",
  "GITHUB_TOKEN"
];
for (const key of probes) {
  const v = process.env[key];
  const state =
    v === undefined ? "<unset>" : v === "" ? "<empty-string>" : `<present len=${v.length}>`;
  console.log(`SECRETPROBE ${key} = ${state}`);
}

console.log(`${marker} DONE`);
process.exit(0);
