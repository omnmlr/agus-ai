import { cp, mkdir, rm, writeFile } from 'node:fs/promises';
import { campaignWalletBundle, campaignWalletPath } from './campaign-wallet-bundle.mjs';
import { generatedAssets } from './site.mjs';

const source = new URL('../public/', import.meta.url);
const distribution = new URL('../dist/', import.meta.url);
await rm(distribution, { recursive: true, force: true });
await cp(source, distribution, { recursive: true });
for (const [path, content] of generatedAssets()) {
  const file = new URL(path.slice(1), distribution);
  await mkdir(new URL('.', file), { recursive: true });
  await writeFile(file, content);
}
await writeFile(new URL(campaignWalletPath.slice(1), distribution), await campaignWalletBundle());
console.log('Web assets built in apps/web/dist/');
