import { ownCampaign } from './campaigns.mjs';
import { conflict, own } from './pilot-policy.mjs';
import { digest } from './security.mjs';

const hexDigest = value => typeof value === 'string' && /^[0-9a-f]{64}$/.test(value);

export function campaignCommitments(state, user, id) {
  const campaign = ownCampaign(state, user, id);
  const { quote, funding } = campaign.escrow ?? {};
  const revision = campaign.revisions.at(-1);
  conflict(funding?.commitment === 'finalized' && quote?.revisionSha256 === revision.sha256
    && funding.amountAtoms === revision.fundingAmountAtoms && funding.cluster === quote.network.cluster
    && funding.mint === quote.network.mint, 'The campaign has no finalized funding for this revision', 'funding_required');
  const maxRewardAtoms = revision.tasks.reduce((max, task) => {
    const reward = BigInt(task.compensation?.amountAtoms ?? 0);
    return reward > max ? reward : max;
  }, 0n);
  const receipts = campaign.assignmentIds.flatMap(assignmentId => {
    const assignment = own(state.assignments, assignmentId);
    const obligation = own(state.compensation, assignmentId);
    const lease = own(state.nativeLeases, assignment?.attempt?.leaseId);
    if (!obligation?.amountAtoms || !['accepted', 'partially_accepted'].includes(assignment?.state)
      || !hexDigest(assignment.terms.buildSha256) || !hexDigest(lease?.report?.sha256) || !hexDigest(lease?.cleanup?.sha256)) return [];
    return [{
      assignmentId,
      apkDigest: assignment.terms.buildSha256,
      evidenceDigest: digest(`agus:execution-evidence:v1:${lease.report.sha256}:${lease.cleanup.sha256}`),
      payoutWallet: obligation.payoutWallet,
      rewardAtoms: obligation.amountAtoms,
    }];
  });
  return { commitments: {
    campaignId: id, cluster: quote.network.cluster, genesis: quote.network.genesis, mint: quote.network.mint,
    requirementsDigest: revision.sha256, fundingSignature: funding.signature, budgetAtoms: funding.amountAtoms,
    fundingQuote: quote,
    maxRewardAtoms: maxRewardAtoms.toString(), receipts,
  } };
}
