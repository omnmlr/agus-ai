import { randomUUID } from 'node:crypto';
import { offerPublicDemonstration } from './public-demonstration.mjs';
import { campaignBudget, disputeDeadline, mayDispute, paymentTerms, pinnedPayout, publicObligation, recordObligation, sumCampaignFunds } from './campaign-compensation.mjs';
import { evidenceExpiresAt, purgeExpiredCampaignEvidence } from './campaign-retention.mjs';
import { createRun, getOwned, notice, publicRun, requestStop, terminal } from './domain.mjs';
import { refreshLifecycles } from './person-routes.mjs';
import { array, digest, requireCondition, stableJson, string } from './security.mjs';
import {
  conflict, exact, hostedAssignmentAllowed, integer, missing, nativeClasses, own, physicalAssignmentAllowed, physicalTarget,
  reviewedPhysicalWorkload, reviewedWorkload,
} from './pilot-policy.mjs';
import { expireNativeLease, publicInstallation, stopNativeLease } from './native-runtime.mjs';
import { qualified } from './qualifications.mjs';
import { expectedTransaction, SCENARIOS } from './verification.mjs';

const minutes = 60_000;
const classes = [...nativeClasses, 'dedicated_runner'];
const taskKinds = ['automated_test', 'human_test', 'agent_evaluation', 'human_demonstration', 'agent_correction'];
const outcomes = ['passed', 'failed', 'blocked'];
const activeAssignments = ['reserved', 'active', 'cleanup_pending', 'stopping'];
const immutableStates = ['accepted', 'partially_accepted', 'cancelled', 'rejected', 'expired', 'interrupted'];

function text(value, field, maximum) {
  const normalized = string(value, field, maximum).trim();
  requireCondition(normalized.length > 0 && !/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/.test(normalized),
    'Invalid ' + field);
  return normalized;
}

function normalizeTask(state, user, input, projectId, config) {
  exact(input, ['title', 'kind', 'runtimeClass', 'buildId', 'count', 'instructions', 'maximumDurationSeconds',
    'minimumApi', 'abi', 'maximumNetworkLatencyMs', 'skill', 'actions', 'referenceRunId', 'scenario', 'expectedTransaction', 'testUnits', 'stopTestUnits', 'trainingEligible', 'compensation'], 'task');
  requireCondition(classes.includes(input.runtimeClass) && taskKinds.includes(input.kind), 'Unsupported assignment class');
  const human = input.runtimeClass === 'phone_human';
  const dedicated = input.runtimeClass === 'dedicated_runner';
  requireCondition(human === ['human_test', 'human_demonstration', 'agent_correction'].includes(input.kind),
    'Task kind does not match the execution class');
  const build = getOwned(state.builds, input.buildId, user, 'Build');
  requireCondition(build.projectId === projectId && build.packageName, 'Build belongs to a different project or lacks a package');
  const skill = input.skill ?? (human ? 'human_reproduction' : null);
  requireCondition((!human && skill === null) || (human && ['human_reproduction', 'wallet_fundamentals'].includes(skill)),
    'Unsupported qualification');
  const abi = input.abi ?? null;
  requireCondition(abi === null || (!dedicated && ['x86_64', 'arm64-v8a'].includes(abi)),
    'Unsupported execution ABI');
  const actions = input.actions ?? (input.runtimeClass === 'phone_cooperative' ? ['describe', 'advance', 'describe'] : []);
  requireCondition(Array.isArray(actions) && actions.length <= 4 && actions.every(action => ['describe', 'advance'].includes(action))
    && (input.runtimeClass === 'phone_cooperative' ? actions.includes('advance') : actions.length === 0),
  'Invalid cooperative action plan');
  const maximumNetworkLatencyMs = input.maximumNetworkLatencyMs == null ? null
    : integer(input.maximumNetworkLatencyMs, 10, 60_000, 'maximum endpoint latency');
  requireCondition(!dedicated || maximumNetworkLatencyMs === null, 'Dedicated latency qualification is unavailable');
  requireCondition(input.kind !== 'agent_evaluation' || dedicated,
    'Agent selection currently uses the dedicated runner observation protocol');
  const minimumApi = integer(input.minimumApi ?? (dedicated ? 0 : 35), dedicated ? 0 : 35, dedicated ? 0 : 100, 'minimum API');
  const testUnits = integer(input.testUnits ?? 0, 0, dedicated ? 0 : 1_000_000, 'test compensation');
  const stopTestUnits = integer(input.stopTestUnits ?? 0, 0, testUnits, 'stop compensation');
  const compensation = paymentTerms(input.compensation, config, dedicated);
  requireCondition(!compensation || testUnits === 0, 'Use one compensation asset per task');
  requireCondition(input.trainingEligible === undefined || typeof input.trainingEligible === 'boolean', 'Invalid training eligibility');
  requireCondition(!(input.trainingEligible && dedicated), 'Dedicated trajectory rights use the legacy run contract');
  const scenario = input.scenario ?? 'app-launch';
  requireCondition(SCENARIOS.includes(scenario), 'Unsupported test scenario');
  requireCondition(dedicated || (scenario === 'app-launch' && input.expectedTransaction === undefined),
    'Phone preview supports its offline reviewed app activity');
  let referenceRunId;
  if (input.kind === 'agent_correction') {
    const reference = getOwned(state.runs, input.referenceRunId, user, 'Reference run');
    requireCondition(reference.projectId === projectId && reference.mode === 'agent' && !!reference.receipt
      && (state.actions[reference.id] ?? []).some(action => action.state === 'completed'),
    'An owned sealed agent run with recorded actions is required');
    referenceRunId = reference.id;
  } else requireCondition(input.referenceRunId === undefined, 'Reference run is only applicable to a correction');
  const transfer = expectedTransaction(input.expectedTransaction, scenario, config);
  return {
    title: text(input.title, 'task title', 100), kind: input.kind, runtimeClass: input.runtimeClass,
    buildId: build.id, buildSha256: build.sha256, packageName: build.packageName,
    count: integer(input.count, 1, 12, 'coverage count'), instructions: text(input.instructions, 'instructions', 2_000),
    maximumDurationSeconds: integer(input.maximumDurationSeconds ?? 120, 30, Math.min(900, config.leaseMs / 1000), 'duration'),
    minimumApi, abi, maximumNetworkLatencyMs, skill, actions, scenario, ...(transfer ? { expectedTransaction: transfer } : {}),
    testUnits, stopTestUnits, ...(compensation && { compensation }), ...(referenceRunId && { referenceRunId }),
    trainingEligible: input.trainingEligible === true, rubric: 'structured-outcome-v1',
  };
}

function revision(state, user, input, config, now) {
  exact(input, ['projectId', 'title', 'objective', 'tasks', 'deadlineAt', 'budgetTestUnits', 'prizePoolAtoms', 'retentionDays', 'visibility', 'contributorIds'], 'campaign');
  const project = getOwned(state.projects, input.projectId, user, 'Project');
  const tasks = array(input.tasks, 'task list', 12).map(task => normalizeTask(state, user, task, project.id, config));
  const allocatedAtoms = sumCampaignFunds(tasks);
  const fundingAmountAtoms = campaignBudget(input.prizePoolAtoms, allocatedAtoms);
  const slots = tasks.reduce((count, task) => count + task.count, 0);
  requireCondition(slots > 0 && slots <= 24, 'Choose between one and 24 coverage slots');
  const budget = integer(input.budgetTestUnits ?? 0, 0, 24_000_000, 'campaign budget');
  requireCondition(tasks.reduce((sum, task) => sum + task.count * task.testUnits, 0) <= budget,
    'Coverage terms exceed the test-unit budget');
  const visibility = input.visibility ?? (config.pilot?.publicAccess ? 'invited' : 'qualified_preview');
  requireCondition(!config.pilot?.publicAccess || visibility === 'invited', 'Publisher campaigns require explicit invitations in the public release');
  requireCondition(['qualified_preview', 'invited'].includes(visibility), 'Unknown visibility');
  const contributorIds = array(input.contributorIds ?? [], 'contributor IDs', 30);
  requireCondition(new Set(contributorIds).size === contributorIds.length
    && contributorIds.every(id => typeof id === 'string' && own(state.users, id) && id !== user.id)
    && (visibility === 'invited' ? contributorIds.length > 0 : contributorIds.length === 0),
  'Supply distinct contributor account IDs for invited campaigns');
  const paidArm64 = tasks.filter(task => task.abi === 'arm64-v8a' && task.compensation);
  if (config.pilot?.physicalDevnet && paidArm64.length) {
    requireCondition(visibility === 'invited' && [...config.pilot.reviewerIds].some(id =>
      id !== user.id && !contributorIds.includes(id) && own(state.users, id)),
    'Paid ARM64 campaigns require invited contributors and a separate dispute reviewer', 'reviewer_required');
    requireCondition(paidArm64.every(task => task.runtimeClass === 'phone_cooperative'
      && reviewedPhysicalWorkload(config.pilot, task, own(state.builds, task.buildId), user.id)),
    'Paid ARM64 work requires the exact reviewed offline cooperative fixture', 'physical_workload_unavailable');
  }
  const value = {
    visibility, contributorIds,
    projectId: project.id, title: text(input.title, 'campaign title', 100), objective: text(input.objective, 'objective', 1_000),
    deadlineAt: integer(input.deadlineAt, now + minutes, now + 30 * 86_400_000, 'deadline'),
    tasks, budgetTestUnits: budget, ...(fundingAmountAtoms !== '0' && { fundingAmountAtoms }),
    ...(input.prizePoolAtoms !== undefined && { prizePoolAtoms: fundingAmountAtoms }),
    retentionDays: integer(input.retentionDays ?? 7, 1, 30, 'retention period'),
  };
  return { ...value, sha256: digest(stableJson(value)) };
}

export function ownCampaign(state, user, id) {
  const campaign = own(state.campaigns, id);
  missing(campaign?.ownerId === user.id, 'Campaign');
  return campaign;
}

const current = campaign => campaign.revisions.at(-1);
export const assignmentTask = (state, assignment) =>
  state.campaigns[assignment.campaignId].revisions[assignment.campaignRevision - 1].tasks[assignment.taskIndex];

export function campaignView(campaign) {
  const { ownerId, escrow, ...visible } = campaign;
  if (escrow) visible.fundingState = escrow.refund?.state ?? (escrow.funding ? 'funded' : 'awaiting_funding');
  return visible;
}

export function saveCampaign(state, user, input, config, now, id = null) {
  if (id === null) {
    conflict(Object.values(state.campaigns).filter(campaign => campaign.ownerId === user.id && !['cancelled', 'completed'].includes(campaign.state)).length < 16,
      'Close an existing campaign before creating another');
    const first = revision(state, user, input, config, now);
    const campaign = { id: randomUUID(), ownerId: user.id, state: 'draft', revision: 1,
      revisions: [first], createdAt: now, updatedAt: now, assignmentIds: [] };
    state.campaigns[campaign.id] = campaign;
    return { campaign: campaignView(campaign) };
  }
  const campaign = ownCampaign(state, user, id);
  exact(input, ['expectedRevision', 'draft'], 'campaign revision');
  conflict(campaign.state === 'draft' && !campaign.escrow && input.expectedRevision === campaign.revision && campaign.revision < 20,
    'Draft revision changed or publication is final', 'revision_conflict');
  const next = revision(state, user, input.draft, config, now);
  requireCondition(next.projectId === current(campaign).projectId, 'Campaign project is immutable');
  campaign.revisions.push(next);
  campaign.revision++;
  campaign.updatedAt = now;
  return { campaign: campaignView(campaign) };
}

export function stopAssignment(state, assignment, reason, now) {
  const lease = own(state.nativeLeases, assignment.attempt?.leaseId);
  if (lease && !lease.cleanup) {
    stopNativeLease(state, lease.id, reason, now);
    assignment.state = 'stopping';
  } else {
    assignment.state = reason === 'deadline' ? 'expired' : 'cancelled';
  }
  if (assignment.runId) {
    const run = state.runs[assignment.runId];
    if (run && !terminal(run.state) && !run.receipt) requestStop(state, run, reason, now);
  }
}

export function refreshCampaigns(state, now) {
  refreshLifecycles(state, now);
  purgeExpiredCampaignEvidence(state, now);
  for (const lease of Object.values(state.nativeLeases)) {
    expireNativeLease(state, lease, now);
    const assignment = state.assignments[lease.assignmentId];
    if (lease.state === 'stopping' && assignment?.attempt?.leaseId === lease.id && assignment.state === 'active') {
      assignment.state = 'stopping';
    }
  }
  for (const assignment of Object.values(state.assignments)) {
    if (assignment.state === 'reserved' && assignment.reservationExpiresAt <= now) {
      assignment.priorAttempts.push({ ...assignment.attempt, state: 'reservation_expired' });
      assignment.attempt = null;
      assignment.installationId = null;
      assignment.state = assignment.deadlineAt > now &&
        ['active', 'paused'].includes(state.campaigns[assignment.campaignId].state) ? 'open' : 'expired';
    }
    if (assignment.deadlineAt <= now && ['open', 'reserved', 'active', 'awaiting_submission', 'dedicated'].includes(assignment.state)) {
      stopAssignment(state, assignment, 'deadline', now);
    }
  }
}

export function changeCampaign(state, user, id, action, input, config, now) {
  const campaign = ownCampaign(state, user, id);
  exact(input, ['expectedRevision'], 'campaign transition');
  conflict(input.expectedRevision === campaign.revision, 'Campaign revision changed', 'revision_conflict');
  const draft = current(campaign);
  if (action === 'launch') {
    if (campaign.state === 'active') return { campaign: campaignView(campaign) };
    conflict(campaign.state === 'draft' && draft.deadlineAt > now, 'Campaign is unavailable');
    if (draft.fundingAmountAtoms) conflict(campaign.escrow?.funding && campaign.escrow.quote.revisionSha256 === draft.sha256
      && config.campaignChain?.network.genesis === campaign.escrow.quote.network.genesis
      && config.campaignChain.depositWallet === campaign.escrow.quote.deposit,
    'Finalize funding for this exact revision before publication', 'funding_required');
    for (const [taskIndex, task] of draft.tasks.entries()) {
      const dedicated = task.runtimeClass === 'dedicated_runner';
      if (!dedicated) {
        const reviewed = reviewedWorkload(config.pilot, { sha256: task.buildSha256, packageName: task.packageName }, user.id);
        conflict(reviewed, 'Phone campaign requires publisher authorization and an operator-reviewed build', 'build_not_reviewed');
      }
      for (let slot = 0; slot < task.count; slot++) {
        const id = randomUUID();
        const terms = { campaignId: campaign.id, revision: campaign.revision, taskIndex, slot,
          buildSha256: task.buildSha256, deadlineAt: draft.deadlineAt, maximumDurationSeconds: task.maximumDurationSeconds,
          testUnits: task.testUnits, stopTestUnits: task.stopTestUnits,
          ...(task.compensation && { compensation: { ...task.compensation, network: campaign.escrow.quote.network } }),
          evidence: 'structured_only', purpose: 'testing', trainingEligible: task.trainingEligible };
        const assignment = {
          id, campaignId: campaign.id, campaignRevision: campaign.revision, ownerId: user.id, taskIndex, slot,
          state: dedicated ? 'dedicated' : 'open', deadlineAt: draft.deadlineAt, attempt: null, priorAttempts: [],
          terms, termsDigest: digest(stableJson(terms)), installationId: null, declines: [],
        };
        if (dedicated) {
          const run = createRun(state, user, {
            projectId: draft.projectId, buildId: task.buildId, scenario: task.scenario,
            mode: task.kind === 'agent_evaluation' ? 'agent' : 'scripted', allocation: 'marketplace',
            maximumDurationSeconds: task.maximumDurationSeconds, expectedTransaction: task.expectedTransaction,
          }, config, now);
          run.campaignDeadlineAt = draft.deadlineAt;
          if (draft.visibility === 'invited') run.campaignContributorIds = draft.contributorIds;
          assignment.runId = run.id;
        }
        state.assignments[id] = assignment;
        campaign.assignmentIds.push(id);
      }
    }
    campaign.state = 'active';
  } else if (action === 'pause' || action === 'resume') {
    conflict(campaign.state === (action === 'pause' ? 'active' : 'paused') && draft.deadlineAt > now,
      'Campaign cannot change participation state');
    campaign.state = action === 'pause' ? 'paused' : 'active';
    for (const assignmentId of campaign.assignmentIds) {
      const assignment = state.assignments[assignmentId];
      if (assignment.runId) state.runs[assignment.runId].campaignPaused = action === 'pause';
      if (action === 'pause' && assignment.state === 'reserved') assignment.reservationExpiresAt = now;
    }
  } else if (action === 'cancel' || action === 'complete') {
    const entries = campaign.assignmentIds.map(assignmentId => state.assignments[assignmentId]);
    if (action === 'cancel') {
      conflict(!['completed', 'cancelled'].includes(campaign.state), 'Campaign is already closed');
      for (const entry of entries) {
        const submittedWork = entry.state === 'submitted' || (entry.terms.compensation && entry.state === 'needs_revision');
        if (!immutableStates.includes(entry.state) && !submittedWork) {
          stopAssignment(state, entry, 'campaign_cancelled', now);
        }
      }
      campaign.state = 'cancelled';
    } else {
      conflict(['active', 'paused'].includes(campaign.state) && entries.every(entry =>
        immutableStates.includes(entry.state) || (entry.runId && terminal(state.runs[entry.runId].state))),
      'Close or finish all active coverage slots before completion');
      campaign.state = 'completed';
    }
  } else missing(false, 'Campaign operation');
  campaign.updatedAt = now;
  return { campaign: campaignView(campaign) };
}

function installationFor(state, user, assignment, id, now, pilot) {
  const installation = own(state.runtimes, id);
  const task = assignmentTask(state, assignment);
  const campaign = own(state.campaigns, assignment.campaignId);
  return installation?.ownerId === user.id && installation.runtimeClass === task.runtimeClass
    && (!pilot || hostedAssignmentAllowed(pilot, campaign, assignment, installation))
    && (campaign.publicDemonstration || installation.deviceTarget !== physicalTarget
      || physicalAssignmentAllowed(pilot, task, own(state.builds, task.buildId), assignment.ownerId, campaign, assignment))
    && publicInstallation(installation, now).readiness === 'ready' && installation.policy.apiLevel >= task.minimumApi
    && (!task.abi || installation.policy.abi === task.abi)
    && (task.maximumNetworkLatencyMs === null || (Number.isSafeInteger(installation.policy.networkLatencyMs)
      && installation.policy.networkLatencyMs <= task.maximumNetworkLatencyMs)) ? installation : null;
}

function canSeeOffer(state, user, assignment, now, pilot) {
  const campaign = state.campaigns[assignment.campaignId];
  const publication = current(campaign);
  if (campaign.publicDemonstration ? pilot?.demonstration?.campaignId !== campaign.id || assignment.demonstrationUserId !== user.id
    : pilot?.publicAccess && publication.visibility !== 'invited') return false;
  return (publication.visibility !== 'invited' || publication.contributorIds.includes(user.id))
    && assignment.state === 'open' && assignment.ownerId !== user.id && !assignment.declines.includes(user.id)
    && assignment.deadlineAt > now && state.campaigns[assignment.campaignId].state === 'active'
    && qualified(state, user.id, assignmentTask(state, assignment).skill, now);
}

function assignmentView(state, assignment, user, now, pilot) {
  const task = assignmentTask(state, assignment);
  const mine = assignment.attempt?.contributorId === user.id;
  const owned = assignment.ownerId === user.id;
  const attempt = mine || owned ? assignment.attempt : null;
  const lease = own(state.nativeLeases, attempt?.leaseId);
  const retentionDeadline = evidenceExpiresAt(state, assignment);
  const retain = retentionDeadline > now;
  return {
    id: assignment.id, campaignId: assignment.campaignId, campaignRevision: assignment.campaignRevision,
    task: owned ? task : { ...task, referenceRunId: undefined },
    ...(task.referenceRunId && (mine || canSeeOffer(state, user, assignment, now, pilot)) && {
      referenceActions: (state.actions[task.referenceRunId] ?? []).map(action => ({ type: action.type, status: action.state })),
    }),
    slot: assignment.slot, state: assignment.state, terms: assignment.terms, termsDigest: assignment.termsDigest,
    expiresAt: assignment.reservationExpiresAt ?? assignment.deadlineAt, deadlineAt: assignment.deadlineAt,
    ...(canSeeOffer(state, user, assignment, now, pilot) && { eligibleInstallationIds: Object.keys(state.runtimes)
      .filter(id => installationFor(state, user, assignment, id, now, pilot)) }),
    ...(attempt && { attempt: { id: attempt.id, startedAt: attempt.startedAt,
      submissions: retain ? attempt.submissions : [], review: retain ? attempt.review : null,
      cleanup: lease?.cleanup ? 'confirmed' : lease ? lease.state : null,
      evidence: retain && lease?.report ? { sha256: lease.report.sha256, outcome: lease.report.outcome,
        evaluation: lease.report.evaluation, provenance: lease.report.provenance } : null,
    } }),
    ...(assignment.runId && owned && { run: publicRun(state.runs[assignment.runId]) }),
    ...(attempt && state.compensation[assignment.id] && { compensation: publicObligation(state.compensation[assignment.id]) }),
    ...(attempt && assignment.dispute && { dispute: assignment.dispute }),
    ...(mine && mayDispute(state, assignment, now) && { disputeEligible: true }),
  };
}

export function listAssignments(state, user, now, pilot) {
  if (pilot.publicAccess) offerPublicDemonstration(state, user, now, pilot);
  return { assignments: Object.values(state.assignments).filter(assignment =>
    assignment.attempt?.contributorId === user.id || canSeeOffer(state, user, assignment, now, pilot))
    .slice(-100).map(assignment => assignmentView(state, assignment, user, now, pilot)) };
}

export function contributorTransition(state, user, id, action, input, now, pilot) {
  const assignment = own(state.assignments, id);
  const mine = assignment?.attempt?.contributorId === user.id;
  missing(assignment && (mine || canSeeOffer(state, user, assignment, now, pilot)), 'Assignment');
  if (action === 'accept') {
    exact(input, ['termsDigest', 'installationId', 'consent'], 'assignment acceptance');
    conflict(input.termsDigest === assignment.termsDigest && input.consent === true, 'Review the current testing terms', 'scope_changed');
    if (mine && assignment.state === 'reserved' && assignment.installationId === input.installationId) {
      return { assignment: assignmentView(state, assignment, user, now) };
    }
    conflict(assignment.state === 'open' && canSeeOffer(state, user, assignment, now, pilot), 'Assignment is unavailable', 'assignment_unavailable');
    conflict(!Object.values(state.assignments).some(entry => entry.id !== id &&
      activeAssignments.includes(entry.state) && (entry.attempt?.contributorId === user.id || entry.installationId === input.installationId)),
    'Finish the active assignment first', 'active_assignment');
    conflict(installationFor(state, user, assignment, input.installationId, now, pilot), 'No matching qualified foreground installation', 'profile_unavailable');
    conflict(!Object.values(state.assignments).some(entry => entry.campaignId === assignment.campaignId &&
      entry.taskIndex === assignment.taskIndex && entry.id !== assignment.id && entry.attempt?.contributorId === user.id
      && !['cancelled', 'expired', 'interrupted'].includes(entry.state)), 'This cohort requires distinct contributors');
    assignment.installationId = input.installationId;
    const payoutWallet = assignment.terms.compensation ? pinnedPayout(state.users[user.id], state.campaigns[assignment.campaignId]) : null;
    assignment.attempt = { id: randomUUID(), contributorId: user.id, startedAt: now,
      ...(payoutWallet && { payoutWallet }), submissions: [], review: null,
      consent: { testing: now, contributor: null, developer: null } };
    assignment.state = 'reserved';
    assignment.reservationExpiresAt = Math.min(assignment.deadlineAt, now + 2 * minutes);
  } else if (action === 'decline') {
    exact(input, [], 'decline');
    if (mine) {
      conflict(assignment.state === 'reserved', 'An active assignment must be stopped');
      assignment.priorAttempts.push({ ...assignment.attempt, state: 'declined' });
      assignment.attempt = null;
      assignment.installationId = null;
      assignment.state = 'open';
    }
    conflict(assignment.declines.length < 200, 'Offer response capacity reached');
    if (!assignment.declines.includes(user.id)) assignment.declines.push(user.id);
    return { declined: true };
  } else if (action === 'stop') {
    exact(input, [], 'stop');
    conflict(mine && activeAssignments.includes(assignment.state), 'Assignment has no active attempt');
    stopAssignment(state, assignment, 'owner_stop', now);
  } else missing(false, 'Assignment operation');
  return { assignment: assignmentView(state, assignment, user, now) };
}

function structuredSubmission(state, task, input) {
  exact(input, ['attemptId', 'expectedVersion', 'steps', 'expected', 'actual', 'result', 'category', 'correction'], 'submission');
  requireCondition(outcomes.includes(input.result), 'Choose a structured result');
  requireCondition(['bug', 'usability', 'validation', 'agent_correction'].includes(input.category), 'Choose a finding category');
  const correctionTask = task.kind === 'agent_correction';
  requireCondition((input.category === 'agent_correction') === correctionTask, 'Finding category must match the reviewed task');
  const steps = array(input.steps, 'reproduction steps', 12).map(step => text(step, 'step', 250));
  requireCondition(steps.length > 0, 'Include at least one reproducible step');
  const evidence = { steps, expected: text(input.expected, 'expected outcome', 600),
    actual: text(input.actual, 'observed outcome', 600), result: input.result, category: input.category };
  if (correctionTask) {
    exact(input.correction, ['actionIndex', 'actualAction', 'suggestedAction'], 'correction');
    const { actionIndex, actualAction, suggestedAction } = input.correction;
    const steps = state.actions[task.referenceRunId] ?? [];
    integer(actionIndex, 0, steps.length - 1, 'action index');
    requireCondition(steps[actionIndex].state === 'completed' && steps[actionIndex].type === actualAction
      && ['launch', 'describe', 'tap', 'wait', 'finish'].includes(suggestedAction)
      && actualAction !== suggestedAction, 'Correction must refer to a recorded action and a bounded alternative');
    evidence.correction = { actionIndex, actualAction, suggestedAction };
  } else requireCondition(input.correction === undefined, 'Correction requires a correction assignment');
  return evidence;
}

export function sendSubmission(state, user, id, input, now) {
  const assignment = own(state.assignments, id);
  missing(assignment?.attempt?.contributorId === user.id, 'Assignment');
  conflict(assignment.attempt.id === input.attemptId && ['awaiting_submission', 'needs_revision'].includes(assignment.state),
    'Assignment must finish profile cleanup before submission', 'cleanup_unconfirmed');
  const campaign = state.campaigns[assignment.campaignId];
  conflict(now <= assignment.deadlineAt && campaign.state !== 'cancelled', 'Submission window closed', 'grant_expired');
  const submissions = assignment.attempt.submissions;
  conflict(submissions.length === input.expectedVersion && submissions.length < 4, 'Submission version changed', 'revision_conflict');
  const evidence = structuredSubmission(state, assignmentTask(state, assignment), input);
  submissions.push({ version: submissions.length + 1, at: now, sha256: digest(stableJson(evidence)), evidence });
  assignment.state = 'submitted';
  if (campaign.publicDemonstration && assignment.demonstrationUserId === user.id) {
    const lease = own(state.nativeLeases, assignment.attempt.leaseId);
    const passed = lease?.cleanup && lease.report?.evaluation === 'passed';
    assignment.state = passed ? 'accepted' : 'rejected';
    assignment.attempt.review = { submissionVersion: 1, at: now, decision: passed ? 'accept' : 'reject',
      reason: passed ? 'The signed reviewed check passed and cleanup was confirmed.' : 'The signed demonstration check did not pass.' };
    return { assignment: assignmentView(state, assignment, user, now) };
  }
  notice(state, assignment.ownerId, 'assignment.submitted', { campaignId: campaign.id, assignmentId: id }, now);
  return { assignment: assignmentView(state, assignment, user, now) };
}

export function reviewSubmission(state, user, id, input, now) {
  const assignment = own(state.assignments, id);
  missing(assignment?.ownerId === user.id, 'Assignment');
  exact(input, ['attemptId', 'version', 'decision', 'reason'], 'review');
  requireCondition(['accept', 'revise', 'reject', 'partial'].includes(input.decision), 'Unknown review action');
  const attempt = assignment.attempt;
  const latest = attempt?.submissions.at(-1);
  conflict(assignment.dispute?.state !== 'open', 'An independent reviewer is resolving this assignment');
  conflict(evidenceExpiresAt(state, assignment) > now, 'Review retention has expired', 'grant_expired');
  if (input.decision === 'partial') {
    const lease = own(state.nativeLeases, attempt?.leaseId);
    conflict(assignment.state === 'interrupted' && attempt?.id === input.attemptId && attempt?.contributorId !== user.id
      && input.version === 0 && lease?.cleanup
      && (assignment.terms.stopTestUnits > 0 || BigInt(assignment.terms.compensation?.partialAtoms ?? 0) > 0n),
    'Partial credit requires disclosed terms and a cleaned interrupted attempt');
    attempt.review = { at: now, decision: 'partial', reason: text(input.reason, 'review reason', 400) };
    recordObligation(state, assignment, attempt, assignment.terms.stopTestUnits, 'interrupted', now);
    assignment.state = 'partially_accepted';
    notice(state, attempt.contributorId, 'assignment.reviewed', { assignmentId: id, decision: input.decision }, now);
    return { assignment: assignmentView(state, assignment, user, now) };
  }
  conflict(assignment.state === 'submitted' && attempt?.contributorId !== user.id && attempt?.id === input.attemptId
    && latest?.version === input.version, 'Submission is no longer reviewable', 'revision_conflict');
  conflict(input.decision !== 'revise' || (latest.version < 4 && now < assignment.deadlineAt
    && state.campaigns[assignment.campaignId].state !== 'cancelled'), 'Revision window is closed');
  attempt.review = { submissionVersion: latest.version, at: now, decision: input.decision,
    reason: text(input.reason, 'review reason', 400) };
  assignment.state = { accept: 'accepted', revise: 'needs_revision', reject: 'rejected' }[input.decision];
  if (input.decision === 'accept') {
    recordObligation(state, assignment, attempt, assignment.terms.testUnits, 'accepted', now);
  }
  notice(state, attempt.contributorId, 'assignment.reviewed', { assignmentId: id, decision: input.decision }, now);
  return { assignment: assignmentView(state, assignment, user, now) };
}

function campaignFundingTotals(state, campaign, assignments, now) {
  const { quote, funding, refund } = campaign.escrow ?? {};
  if (!funding) return null;
  let reserved = 0n;
  let earned = 0n;
  let paid = 0n;
  for (const assignment of assignments) {
    const obligation = own(state.compensation, assignment.id);
    if (obligation?.amountAtoms) {
      if (obligation.payout?.state === 'finalized') paid += BigInt(obligation.amountAtoms);
      else earned += BigInt(obligation.amountAtoms);
    } else if (assignment.terms.compensation && (!immutableStates.includes(assignment.state)
      || assignment.dispute?.state === 'open'
      || (assignment.dispute?.state !== 'resolved' && disputeDeadline(state, assignment) > now))) {
      reserved += BigInt(assignment.terms.compensation.amountAtoms);
    }
  }
  const remaining = BigInt(quote.amountAtoms) - reserved - earned - paid - BigInt(refund?.amountAtoms ?? 0);
  return { reservedAtoms: reserved.toString(), earnedAtoms: earned.toString(), paidAtoms: paid.toString(),
    remainingAtoms: remaining.toString() };
}

export function campaignReport(state, user, id, now) {
  const campaign = ownCampaign(state, user, id);
  const entries = campaign.assignmentIds.map(assignmentId => state.assignments[assignmentId]);
  const cells = current(campaign).tasks.map((task, taskIndex) => {
    const eligible = entries.filter(assignment => assignment.taskIndex === taskIndex);
    const evidence = eligible.map(assignment => {
      if (assignment.runId) return state.runs[assignment.runId].evaluationOutcome ?? null;
      const lease = own(state.nativeLeases, assignment.attempt?.leaseId);
      return task.runtimeClass === 'phone_human'
        ? assignment.state === 'accepted' ? (assignment.attempt?.submissions.at(-1)?.evidence ?? assignment.attempt?.submissions.at(-1)?.finding)?.result ?? null : null
        : lease?.report?.evaluation ?? null;
    });
    return { taskIndex, kind: task.kind, runtimeClass: task.runtimeClass, planned: task.count,
      attempted: eligible.filter(entry => entry.attempt || (entry.runId && state.runs[entry.runId]?.startedAt)).length,
      accepted: eligible.filter(entry => entry.state === 'accepted').length,
      measured: evidence.filter(value => value !== null).length, passed: evidence.filter(value => value === 'passed').length,
      failed: evidence.filter(value => value === 'failed').length, blocked: evidence.filter(value => value === 'blocked').length,
      unverified: evidence.filter(value => value === 'unverified').length,
      missing: task.count - evidence.filter(value => value !== null).length,
    };
  });
  const findings = entries.flatMap(entry => {
    const latest = entry.attempt?.submissions.at(-1);
    const evidence = latest?.evidence ?? latest?.finding;
    if (entry.state !== 'accepted' || !evidence || evidence.result === 'passed') return [];
    return [{ assignmentId: entry.id, taskIndex: entry.taskIndex, category: evidence.category, result: evidence.result,
      findingSha256: entry.attempt.submissions.at(-1).sha256 }];
  });
  return { report: { campaign: campaignView(campaign), cells, findings,
    fundingTotals: campaignFundingTotals(state, campaign, entries, now),
    reservedTestUnits: entries.filter(entry => !immutableStates.includes(entry.state)).reduce((sum, entry) => sum + entry.terms.testUnits, 0),
    acceptedTestUnits: entries.reduce((sum, entry) => sum + (state.compensation[entry.id]?.testUnits ?? 0), 0),
    assignments: entries.map(entry => assignmentView(state, entry, user, now)) } };
}

export function signedAssignmentReceipt(state, user, id, now) {
  const assignment = own(state.assignments, id);
  missing(assignment && (assignment.ownerId === user.id || assignment.attempt?.contributorId === user.id), 'Assignment');
  const lease = own(state.nativeLeases, assignment.attempt?.leaseId);
  missing(lease?.report && evidenceExpiresAt(state, assignment) > now, 'Evidence receipt');
  const installation = state.runtimes[lease.installationId];
  return { receipt: { manifest: lease.manifest, report: lease.report, cleanup: lease.cleanup,
    algorithm: 'ECDSA-P256-SHA256-DER', publicKey: installation.publicKey } };
}
