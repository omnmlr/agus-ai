import { initializeCampaignInstruction, PROGRAM_ID, readCommitment, receiptRpc, registerReceiptInstruction, sendInstruction } from './agus-receipts.mjs';
import { assertDevnet, assertFinalizedTransfer, assertSignature, connectDevnet, DEVNET, readKeypair } from './chain.mjs';

const [origin, id] = process.argv.slice(2);
const { AGUS_OWNER_SESSION, AGUS_RECEIPTS_AUTHORITY_FILE, AGUS_RECEIPTS_VERIFIER_FILE, AGUS_DEVNET_RPC_URL } = process.env;
if (!origin || !/^[0-9a-f-]{36}$/.test(id ?? '') || !AGUS_OWNER_SESSION || !AGUS_RECEIPTS_AUTHORITY_FILE || !AGUS_RECEIPTS_VERIFIER_FILE) {
  throw new Error('Pass the control-plane origin and campaign UUID. Set AGUS_OWNER_SESSION and both receipt signer file bindings.');
}
const url = new URL(origin);
if (!['https:', 'http:'].includes(url.protocol) || url.username || url.password || url.origin !== origin
  || (url.protocol === 'http:' && !['127.0.0.1', '[::1]'].includes(url.hostname))) throw new Error('Use HTTPS or loopback');
const response = await fetch(`${origin}/api/v1/campaigns/${id}/commitments`, {
  headers: { authorization: `Bearer ${AGUS_OWNER_SESSION}` }, redirect: 'error', signal: AbortSignal.timeout(10_000),
});
if (!response.ok) throw new Error(`AGUS refused the commitment export (HTTP ${response.status})`);
const { commitments } = await response.json();
const { fundingQuote: quote, fundingSignature, requirementsDigest } = commitments;
if (commitments.cluster !== DEVNET.cluster || commitments.genesis !== DEVNET.genesis || commitments.mint !== DEVNET.mint
  || commitments.campaignId !== id || quote.revisionSha256 !== requirementsDigest || quote.amountAtoms !== commitments.budgetAtoms
  || quote.memo !== `agus:campaign:funding:v1:${id}:${requirementsDigest}`) {
  throw new Error('The export does not describe the exact Devnet-funded campaign revision');
}
const rpc = connectDevnet(AGUS_DEVNET_RPC_URL);
await receiptRpc({ send: () => assertDevnet(rpc) });
const proof = await receiptRpc(rpc.getTransaction(assertSignature(fundingSignature), {
  encoding: 'jsonParsed', commitment: 'finalized', maxSupportedTransactionVersion: 0,
}));
if (!proof) throw new Error('Finalized Devnet funding could not be found');
await assertFinalizedTransfer(proof, fundingSignature, {
  payer: quote.funder, recipient: quote.deposit, amountAtoms: quote.amountAtoms, memo: quote.memo, afterSlot: quote.afterSlot,
  timeWindow: { from: Math.floor(quote.createdAt / 1_000), until: Math.floor(quote.expiresAt / 1_000) },
});

const { value: program } = await receiptRpc(rpc.getAccountInfo(PROGRAM_ID, { encoding: 'base64', commitment: 'finalized' }));
if (!program?.executable) throw new Error('The receipt program is unavailable on Devnet');
const [authority, verifier] = await Promise.all([readKeypair(AGUS_RECEIPTS_AUTHORITY_FILE), readKeypair(AGUS_RECEIPTS_VERIFIER_FILE)]);
const init = await initializeCampaignInstruction(commitments, authority, verifier);
const result = { program: PROGRAM_ID, campaign: init.campaign, receipts: [] };
if (!await readCommitment(rpc, init.campaign, init.expected, 10)) {
  result.initializeSignature = await sendInstruction(rpc, authority, init.instruction);
}
for (const item of commitments.receipts) {
  const receipt = await registerReceiptInstruction(init.campaign, item, verifier);
  const entry = { assignmentId: item.assignmentId, address: receipt.receipt };
  if (!await readCommitment(rpc, receipt.receipt, receipt.expected)) {
    entry.signature = await sendInstruction(rpc, verifier, receipt.instruction);
  }
  result.receipts.push(entry);
}
console.log(JSON.stringify(result, null, 2));
