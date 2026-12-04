// Prints the pinned values the funded frontend needs for a devnet deployment.
//   node --experimental-strip-types tools/program-hash.ts [path/to/fuzzy_markets.so]
// Run it after EVERY program upgrade: the frontend refuses a program whose hash differs from the one pinned here.
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { trimTrailingZeros } from '../src/funded/model.ts';

const path = process.argv[2] ?? 'target/deploy/fuzzy_markets.so';
const binary = readFileSync(path);
const digest = createHash('sha256').update(trimTrailingZeros(binary)).digest('hex');
console.log('Program file:', path, `(${binary.length} bytes)`);
console.log('SHA-256 (trailing zero padding removed):', digest);
console.log('\nSet these in the hosting environment, then rebuild the site:');
console.log('VITE_FUNDED_NETWORK=devnet');
console.log('VITE_FUNDED_DEVNET_PROGRAM_SHA256=' + digest);
console.log('VITE_FUNDED_DEVNET_RPC=<your dedicated https devnet RPC url>');
console.log('VITE_FUNDED_DEVNET_GENESIS=<output of: solana genesis-hash --url devnet>');
console.log('VITE_FUNDED_DEVNET_UPGRADE_AUTHORITY=<output of: solana program show 83xZCXAXJKtXsXgqDu3cfFxBnNr9tg1SGJDfCHFsftkq --url devnet  (Authority line)>');
