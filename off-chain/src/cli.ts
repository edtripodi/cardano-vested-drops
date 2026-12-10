import { bundledBlueprint } from "./blueprint.js";
import { loadEnv } from "./node.js";

// Runnable entry point for `just dev` / `npm start`: reports which validators
// the bundled blueprint holds and whether the environment is ready for
// transactions. The blueprint is bundled from ../blueprint/plutus.json before
// this runs (the npm "pre" hooks call scripts/bundle-blueprint.mjs).

function printStatus(): void {
  if (bundledBlueprint === null) {
    console.log("No blueprint bundled.");
    console.log("Build the on-chain component first:  just -f ../on-chain/Justfile build");
    return;
  }

  console.log("Bundled on-chain blueprint:");
  for (const { title, compiledCode } of bundledBlueprint.validators) {
    console.log(`  ${title}: ${compiledCode.length / 2} bytes`);
  }
  console.log("");

  const env = loadEnv();
  if (env.ok) {
    console.log("Environment ready.");
  } else {
    console.log("To submit transactions, set the following (see .env.example):");
    for (const key of env.missing) console.log(`  - ${key}`);
  }
}

printStatus();
