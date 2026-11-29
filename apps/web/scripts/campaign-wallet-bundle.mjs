import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';

export const campaignWalletPath = '/campaign-wallet-sdk.mjs';

export async function campaignWalletBundle() {
  const result = await build({
    entryPoints: [fileURLToPath(new URL('../src/campaign-wallet.mjs', import.meta.url))],
    bundle: true, format: 'esm', platform: 'browser', target: 'es2022', minify: true, write: false,
  });
  return result.outputFiles[0].contents;
}
