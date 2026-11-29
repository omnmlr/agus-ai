import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { test } from 'node:test';
import { FailedTransactionMetadata, LiteSVM } from 'litesvm';
import {
  appendTransactionMessageInstruction, createTransactionMessage, generateKeyPairSigner, lamports,
  setTransactionMessageFeePayerSigner, signTransactionMessageWithSigners,
} from '@solana/kit';
import {
  closeCampaignInstruction, initializeCampaignInstruction, PROGRAM_ID, registerReceiptInstruction,
} from './agus-receipts.mjs';
import { DEVNET } from './chain.mjs';

test('compiled AGUS program verifies signers, commitments, replay protection and budget', async () => {
  const artifact = process.env.AGUS_RECEIPTS_SBF;
  assert.ok(artifact, 'Set AGUS_RECEIPTS_SBF to the compiled agus_receipts.so');
  const svm = new LiteSVM();
  svm.addProgramFromFile(PROGRAM_ID, artifact);
  const [authority, verifier, outsider, contributor] = await Promise.all(Array.from({ length: 4 }, () => generateKeyPairSigner()));
  for (const signer of [authority, verifier, outsider]) {
    assert.notEqual(svm.airdrop(signer.address, lamports(1_000_000_000n)) instanceof FailedTransactionMetadata, true);
  }

  async function run(payer, instruction, expectedFailure) {
    svm.expireBlockhash();
    const message = svm.setTransactionMessageLifetimeUsingLatestBlockhash(
      setTransactionMessageFeePayerSigner(payer, createTransactionMessage({ version: 'legacy' })));
    const transaction = await signTransactionMessageWithSigners(appendTransactionMessageInstruction(instruction, message));
    const result = svm.sendTransaction(transaction);
    if (expectedFailure) {
      assert.ok(result instanceof FailedTransactionMetadata, 'The instruction unexpectedly succeeded');
      assert.match(result.meta().logs().join('\n'), expectedFailure);
    } else {
      assert.ok(!(result instanceof FailedTransactionMetadata), String(result));
    }
  }

  const commitment = {
    campaignId: randomUUID(), requirementsDigest: '11'.repeat(32), fundingSignature: 'local-settlement-proof',
    mint: DEVNET.mint, budgetAtoms: '10', maxRewardAtoms: '6',
  };
  const init = await initializeCampaignInstruction(commitment, authority, verifier);
  await run(authority, init.instruction);
  const account = svm.getAccount(init.campaign);
  assert.equal(account.programAddress, PROGRAM_ID);
  assert.deepEqual(Buffer.from(account.data).subarray(0, init.expected.length), init.expected);
  await run(authority, init.instruction, /already in use/);
  const invalidCampaign = await initializeCampaignInstruction({
    ...commitment, campaignId: randomUUID(), requirementsDigest: '00'.repeat(32),
  }, authority, verifier);
  await run(authority, invalidCampaign.instruction, /InvalidDigest/);

  const first = {
    assignmentId: randomUUID(), apkDigest: '12'.repeat(32), evidenceDigest: '13'.repeat(32),
    payoutWallet: contributor.address, rewardAtoms: '6',
  };
  const unauthorized = await registerReceiptInstruction(init.campaign, first, outsider);
  await run(outsider, unauthorized.instruction, /ConstraintHasOne/);
  const invalid = await registerReceiptInstruction(init.campaign, { ...first, apkDigest: '00'.repeat(32) }, verifier);
  await run(verifier, invalid.instruction, /InvalidDigest/);
  const excessive = await registerReceiptInstruction(init.campaign, { ...first, rewardAtoms: '7' }, verifier);
  await run(verifier, excessive.instruction, /InvalidReward/);
  const accepted = await registerReceiptInstruction(init.campaign, first, verifier);
  await run(verifier, accepted.instruction);
  assert.deepEqual(Buffer.from(svm.getAccount(accepted.receipt).data), accepted.expected);

  const duplicateAssignment = await registerReceiptInstruction(init.campaign, { ...first, evidenceDigest: '14'.repeat(32) }, verifier);
  await run(verifier, duplicateAssignment.instruction, /already in use/);
  const duplicateEvidence = await registerReceiptInstruction(init.campaign, { ...first, assignmentId: randomUUID() }, verifier);
  await run(verifier, duplicateEvidence.instruction, /already in use/);
  const second = { ...first, assignmentId: randomUUID(), evidenceDigest: '15'.repeat(32), rewardAtoms: '5' };
  const overBudget = await registerReceiptInstruction(init.campaign, second, verifier);
  await run(verifier, overBudget.instruction, /BudgetExceeded/);
  assert.equal(svm.getAccount(overBudget.receipt).exists, false);
  const withinBudget = await registerReceiptInstruction(init.campaign, { ...second, rewardAtoms: '4' }, verifier);
  await run(verifier, withinBudget.instruction);
  assert.equal(Buffer.from(svm.getAccount(init.campaign).data).readBigUInt64LE(init.expected.length), 10n);

  await run(outsider, closeCampaignInstruction(init.campaign, outsider), /ConstraintSeeds/);
  await run(authority, closeCampaignInstruction(init.campaign, authority));
  const afterClosing = await registerReceiptInstruction(init.campaign, {
    ...first, assignmentId: randomUUID(), evidenceDigest: '16'.repeat(32),
  }, verifier);
  await run(verifier, afterClosing.instruction, /CampaignClosed/);
});
