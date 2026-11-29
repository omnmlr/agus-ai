import { decimalAtoms, escape } from './views.mjs';

const e = escape;
const options = (values, selected) => values.map(([value, title]) =>
  `<option value="${e(value)}"${value === selected ? ' selected' : ''}>${e(title)}</option>`).join('');
const maxAtoms = 2n ** 64n - 1n;
const decimalPattern = '[0-9]+([.][0-9]{1,6})?';

export function tokenAtoms(value) {
  const match = /^(0|[1-9][0-9]{0,13})(?:[.]([0-9]{1,6}))?$/.exec(value.trim());
  if (!match) throw new Error('Enter a token amount with up to six decimal places.');
  const result = BigInt(match[1]) * 1_000_000n + BigInt((match[2] ?? '').padEnd(6, '0'));
  if (result > maxAtoms) throw new Error('The amount exceeds the token limit.');
  return result.toString();
}

const kinds = [
  ['phone_human:human_test', 'Attended human test'],
  ['phone_human:human_demonstration', 'Human demonstration'],
  ['phone_human:agent_correction', 'Human correction'],
  ['phone_cooperative:automated_test', 'Cooperative scripted test'],
  ['dedicated_runner:automated_test', 'Dedicated scripted test'],
  ['dedicated_runner:agent_evaluation', 'Dedicated agent evaluation'],
];

export function campaignTask(builds, task = {}, fundingNetwork = null) {
  const lane = task.runtimeClass ? task.runtimeClass + ':' + task.kind : kinds[0][0];
  const [runtime, kind] = lane.split(':');
  const dedicated = runtime === 'dedicated_runner';
  const transfer = task.expectedTransaction;
  const requirements = Boolean(task.abi || task.maximumNetworkLatencyMs || (task.minimumApi && task.minimumApi !== 35));
  return `<fieldset class="campaign-task form-stack" data-campaign-task>
    <legend>Coverage task</legend>
    <div class="field-row">
      <label class="field">Task title<input name="taskTitle" value="${e(task.title ?? '')}" maxlength="100" required></label>
      <label class="field">Execution lane<select name="lane">${options(kinds, lane)}</select></label>
    </div>
    <label class="field">Exact build<select name="buildId" required>${options(builds.map(build =>
      [build.id, build.name + ' · ' + build.packageName + ' · ' + build.sha256.slice(0, 12)]), task.buildId)}</select></label>
    <label class="field">Instructions and expected result<textarea name="instructions" maxlength="2000" required placeholder="Describe what to test and what should happen.">${e(task.instructions ?? '')}</textarea></label>
    <div class="field-row">
      <label class="field">Coverage slots<input name="count" type="number" min="1" max="12" value="${e(task.count ?? 1)}" required></label>
      <label class="field">Time limit (seconds)<input name="duration" type="number" min="30" max="600" value="${e(task.maximumDurationSeconds ?? 120)}" required></label>
    </div>
    <label class="field" data-campaign-section="human"${runtime === 'phone_human' ? '' : ' hidden'}>Human qualification<select name="skill">${options([['human_reproduction', 'Structured reproduction'], ['wallet_fundamentals', 'Wallet fundamentals']], task.skill ?? 'human_reproduction')}</select></label>
    <label class="field" data-campaign-section="correction"${kind === 'agent_correction' ? '' : ' hidden'}>Reference run ID<input name="referenceRunId" value="${e(task.referenceRunId ?? '')}"><small>Use a sealed agent run from the same project with recorded actions.</small></label>
    <label class="field" data-campaign-section="cooperative"${runtime === 'phone_cooperative' ? '' : ' hidden'}>Cooperative action plan<input name="cooperativeActions" value="${e((task.actions?.length ? task.actions : ['describe', 'advance', 'describe']).join(', '))}"><small>Up to four describe or advance actions. Include at least one advance.</small></label>
    <div class="form-stack" data-campaign-section="dedicated"${dedicated ? '' : ' hidden'}>
      <label class="field">Dedicated scenario<select name="scenario">${options([
        ['app-launch', 'App launch'], ['wallet-connect', 'Wallet connect'], ['wallet-transfer', 'Wallet transfer'],
        ['wallet-false-success', 'Missing broadcast'],
      ], task.scenario ?? 'app-launch')}</select></label>
      <div class="form-stack" data-campaign-section="transfer"${task.scenario === 'wallet-transfer' ? '' : ' hidden'}>
        <div class="field-row"><label class="field">Network<select name="expectedNetwork">${options([['localnet','Localnet'], ['devnet','Devnet']], transfer?.network ?? 'localnet')}</select></label>
        <label class="field">Expected lamports<input name="expectedLamports" inputmode="numeric" value="${e(transfer?.lamports ?? '')}"></label></div>
        <label class="field">Expected recipient<input name="expectedRecipient" maxlength="44" value="${e(transfer?.recipient ?? '')}"></label>
        <label class="field">Expected payer<input name="expectedPayer" maxlength="44" value="${e(transfer?.payer ?? '')}"></label>
      </div>
    </div>
    <details class="task-options" data-campaign-section="phone"${dedicated ? ' hidden' : ''}${requirements ? ' open' : ''}>
      <summary>Phone requirements</summary>
      <div class="form-stack">
        <div class="field-row"><label class="field">Minimum Android API<input name="minimumApi" type="number" min="35" max="100" value="${e(task.minimumApi || 35)}"></label>
        <label class="field">ABI<select name="abi">${options([['', 'Any qualified ABI'], ['arm64-v8a', 'ARM64'], ['x86_64', 'x86-64']], task.abi ?? '')}</select></label></div>
        <label class="field">Maximum phone RTT (ms)<input name="maximumNetworkLatencyMs" type="number" min="10" max="60000" value="${e(task.maximumNetworkLatencyMs ?? '')}"></label>
      </div>
    </details>
    <details class="task-options" data-campaign-section="phone"${dedicated ? ' hidden' : ''}${task.testUnits || task.compensation || task.trainingEligible ? ' open' : ''}>
      <summary>Compensation and training rights</summary>
      <div class="form-stack">
        <div class="field-row">
          <label class="field">Nontransferable test units<input name="testUnits" type="number" min="0" max="1000000" value="${e(task.testUnits ?? 0)}"></label>
          <label class="field">Partial test units after cleanup<input name="stopTestUnits" type="number" min="0" max="1000000" value="${e(task.stopTestUnits ?? 0)}"></label>
        </div>
        ${fundingNetwork ? `<div class="field-row"><label class="field">Reward per accepted assignment (${e(assetLabel(fundingNetwork))})<input name="reward" inputmode="decimal" pattern="${decimalPattern}" value="${e(decimalAtoms(task.compensation?.amountAtoms, fundingNetwork.decimals) ?? '')}"></label>
        <label class="field">Partial payment after cleanup<input name="partialReward" inputmode="decimal" pattern="${decimalPattern}" value="${e(decimalAtoms(task.compensation?.partialAtoms, fundingNetwork.decimals) ?? '')}"></label></div><p class="subtle">Choose one compensation asset per task.</p>` : ''}
        <label><input type="checkbox" name="training"${task.trainingEligible ? ' checked' : ''}> Permit separate training rights review</label>
      </div>
    </details>
    <button type="button" class="button button-outline" data-action="remove-campaign-task">Remove task</button>
  </fieldset>`;
}

function displayBuilder(projects, builds, campaign, fundingNetwork) {
  if (!projects.length || !builds.length) return '<p class="empty">Create a project and <a href="#builds">register an APK</a> to draft a campaign.</p>';
  const draft = campaign?.revisions.at(-1);
  const projectsWithBuilds = projects.filter(project => builds.some(build => build.projectId === project.id));
  const projectId = draft?.projectId ?? projectsWithBuilds[0].id;
  return `<section class="panel campaign-builder"><h2>${campaign ? 'Revise draft' : 'Create campaign draft'}</h2>
    <form id="campaign-form" class="form-stack">
      <fieldset class="form-stack"><legend>Scope</legend>
        <div class="field-row"><label class="field">Project<select name="projectId">${options((draft ? projectsWithBuilds.filter(project => project.id === projectId) : projectsWithBuilds).map(project => [project.id, project.name]), projectId)}</select></label>
        <label class="field">Title<input name="title" required maxlength="100" value="${e(draft?.title ?? '')}"></label></div>
        <label class="field">Objective<textarea name="objective" maxlength="1000" required>${e(draft?.objective ?? '')}</textarea></label>
      </fieldset>
      <section class="campaign-form-section">
        <h3>Coverage</h3><p class="subtle">Choose an execution lane for each task. The campaign uses the structured outcome rubric for reviews.</p>
        <div id="campaign-tasks">${(draft?.tasks ?? [{}]).map(task => campaignTask(builds.filter(build => build.projectId === projectId), task, fundingNetwork)).join('')}</div>
        <button type="button" class="button button-outline" data-action="add-campaign-task">Add coverage task</button>
      </section>
      <fieldset class="form-stack"><legend>Access and budget</legend>
        ${fundingNetwork ? `<label class="field">Total prize pool (${e(assetLabel(fundingNetwork))})
          <input name="prizePool" inputmode="decimal" pattern="${decimalPattern}" value="${e(decimalAtoms(draft?.prizePoolAtoms, fundingNetwork.decimals) ?? '')}">
          <small>Leave blank to fund exactly the listed rewards.</small></label>
          <output data-prize-pool aria-live="polite"></output>` : ''}
        <div class="field-row"><label class="field">Deadline (local time)<input type="datetime-local" name="deadline" required value="${draft ? e(localDateTime(draft.deadlineAt)) : ''}"></label>
        <label class="field">Visibility<select name="visibility">${options([['qualified_preview', 'Qualified preview contributors'], ['invited', 'Invited accounts only']], draft?.visibility ?? 'qualified_preview')}</select></label></div>
        <label class="field" data-campaign-invites${draft?.visibility === 'invited' ? '' : ' hidden'}>Invited account IDs<input name="contributorIds" value="${e(draft?.contributorIds?.join(', ') ?? '')}"><small>Separate contributor account IDs with commas.</small></label>
        <div class="field-row"><label class="field">Campaign budget in test units<input type="number" name="budget" min="0" max="24000000" value="${e(draft?.budgetTestUnits ?? 0)}" required></label>
        <label class="field">Evidence retention (days)<input type="number" name="retention" min="1" max="30" value="${e(draft?.retentionDays ?? 7)}" required></label></div>
      </fieldset>
      <div class="actions"><button type="submit" class="button button-primary">${campaign ? 'Save draft revision' : 'Create draft'}</button><p class="subtle">Review the saved revision before publishing.</p></div>
    </form></section>`;
}

export function updateCampaignTask(row) {
  const [runtime, kind] = row.querySelector('[name=lane]').value.split(':');
  const dedicated = runtime === 'dedicated_runner';
  const shown = {
    human: runtime === 'phone_human', correction: kind === 'agent_correction',
    cooperative: runtime === 'phone_cooperative', phone: !dedicated, dedicated,
    transfer: dedicated && row.querySelector('[name=scenario]').value === 'wallet-transfer',
  };
  for (const part of row.querySelectorAll('[data-campaign-section]')) {
    part.hidden = !shown[part.dataset.campaignSection];
    // Disable hidden inputs so browser validation cannot block a different execution lane.
    for (const field of part.querySelectorAll('input, select, textarea')) field.disabled = part.hidden;
  }
}

function localDateTime(epoch) {
  const date = new Date(epoch);
  return new Date(epoch - date.getTimezoneOffset() * 60_000).toISOString().slice(0, 16);
}

const transition = (action, label) => `<button type="button" class="button button-outline"
  data-action="campaign-transition" data-operation="${action}">${label}</button>`;

const assetLabel = network => network.cluster === 'devnet' ? 'Devnet test USDC' : 'Localnet test SPL';
const amount = (atoms, network) => {
  const decimal = decimalAtoms(atoms, network.decimals);
  return decimal === null ? 'Amount unavailable' : `${decimal} ${assetLabel(network)}`;
};
const transfer = (value, network) => `<p>${e(amount(value.amountAtoms, network))} · ${e(value.state.replaceAll('_', ' '))}</p>
  ${value.signature ? `<p>${explorer(value.signature, network)}</p>` : ''}
  ${value.reason ? `<p>${e(value.reason.replaceAll('_', ' '))}</p>` : ''}`;

function explorer(signature, network) {
  return network?.cluster === 'devnet' && /^[1-9A-HJ-NP-Za-km-z]{64,88}$/.test(signature)
    ? `<a href="https://explorer.solana.com/tx/${e(signature)}?cluster=devnet" target="_blank" rel="noopener noreferrer">View on Solana Explorer</a>`
    : `<code>${e(signature)}</code>`;
}

function fundingPanel(campaign, escrow, fundingNetwork, totals, walletFunding, pollarKey) {
  const revision = campaign.revisions.at(-1);
  if (!revision.fundingAmountAtoms) return '';
  const quote = escrow?.quote;
  const network = quote?.network ?? fundingNetwork;
  const canRequest = campaign.state === 'draft' && !quote && fundingNetwork;
  return `<section class="panel"><h2>Campaign funding</h2>
    ${network ? `<p>${e(amount(revision.fundingAmountAtoms, network))}</p>` : ''}
    ${canRequest ? `<p>Verify the developer’s account wallet in the companion before requesting the quote. Quoting locks the revision.</p>
      <button class="button button-outline" type="button" data-action="campaign-funding-quote">Quote and lock this revision</button>` : ''}
    ${quote && !escrow.funding ? `<p>Funding window ends ${e(new Date(quote.expiresAt).toLocaleString())}</p>` : ''}
    ${quote && !escrow.funding && walletFunding && !escrow.fundingSignature && campaign.state === 'draft' ? `
      <label class="field">Devnet wallet<select data-campaign-wallet aria-label="Devnet wallet"><option>Finding wallets…</option></select></label>
      <div class="actions">
        <button class="button button-primary" type="button" data-action="campaign-wallet-fund" disabled>Fund with wallet</button>
        ${pollarKey ? '<button class="button button-outline" type="button" data-action="campaign-wallet-fund" data-pollar="true" disabled>Fund with Pollar</button>' : ''}
      </div>` : ''}
    ${escrow?.fundingSignature && !escrow.funding ? `<p>Waiting for funding finality. ${explorer(escrow.fundingSignature, network)}</p>
      <button class="button button-outline" type="button" data-action="campaign-funding-reconcile">Recheck funding</button>` : ''}
    ${quote ? `<details><summary>Funding details</summary><p>Funding wallet <code>${e(quote.funder)}</code></p>
      <p>Revision <code>${e(quote.revisionSha256)}</code></p><p>Mint <code>${e(quote.network.mint)}</code></p>
      <button class="button button-outline" type="button" data-action="campaign-funding-download">Download funding quote</button>
      ${!escrow.funding && !escrow.fundingSignature && fundingNetwork ? `<form data-form="campaign-funding-verify" class="form-stack">
        <label class="field">Finalized funding signature<input name="signature" required maxlength="88"></label>
        <button type="submit" class="button button-outline">Verify an existing transfer</button></form>` : ''}
      </details>` : ''}
    ${escrow?.funding ? `<p>Funding finalized. ${explorer(escrow.funding.signature, network)}</p>` : ''}
    ${totals ? `<dl class="data-pairs run-summary">${[['Reserved', totals.reservedAtoms], ['Earned awaiting payment', totals.earnedAtoms],
      ['Paid', totals.paidAtoms], ['Unallocated', totals.remainingAtoms]].map(([label, value]) =>
      `<div><dt>${label}</dt><dd>${e(amount(value, network))}</dd></div>`).join('')}</dl>` : ''}
    ${escrow?.refund ? `<h3>Refund</h3>${transfer(escrow.refund, network)}` : ''}
    ${escrow?.funding && fundingNetwork && ['completed', 'cancelled'].includes(campaign.state) &&
      !['finalized', 'empty'].includes(escrow.refund?.state) ? `<button class="button button-outline" type="button" data-action="campaign-funding-refund">Request or reconcile refund</button>` : ''}
    ${!fundingNetwork ? '<p>Settlement operations are unavailable on this control plane.</p>' : ''}
  </section>`;
}

function assignmentCard(assignment, fundingNetwork) {
  const latest = assignment.attempt?.submissions.at(-1);
  const evidence = latest?.evidence;
  const review = assignment.attempt?.review;
  const completeReview = assignment.state === 'submitted' && latest;
  const partialReview = assignment.state === 'interrupted' && assignment.attempt?.cleanup === 'confirmed'
    && (assignment.terms.stopTestUnits > 0 || BigInt(assignment.terms.compensation?.partialAtoms ?? 0) > 0n);
  const entitlement = assignment.compensation;
  const reviewForm = completeReview || partialReview ? `<form data-form="campaign-review" class="form-stack"
      data-assignment="${e(assignment.id)}" data-attempt="${e(assignment.attempt.id)}" data-version="${latest?.version ?? 0}">
      <label class="field">Decision<select name="decision">${options(partialReview
        ? [['partial', 'Accept the disclosed partial entitlement']]
        : [['accept', 'Accept work'], ['revise', 'Request revision'], ['reject', 'Reject work']])}</select></label>
      <label class="field">Review reason<input name="reason" required maxlength="400"></label>
      <button type="submit" class="button button-primary">Save review</button></form>` : '';
  return `<section class="panel"><h3>${e(assignment.task.title)} · Slot ${assignment.slot + 1}</h3>
    <p>${e(assignment.task.runtimeClass)} · ${e(assignment.state)}</p>
    ${assignment.run ? `<p><a href="#runs/${e(assignment.run.id)}">Open dedicated run</a> · ${e(assignment.run.evaluationOutcome ?? assignment.run.state)}</p>` : ''}
    ${assignment.attempt ? `<p>Cleanup ${e(assignment.attempt.cleanup ?? 'not due')}</p>` : ''}
    ${evidence ? `<h4>${e(evidence.category)} · ${e(evidence.result)}</h4><ol>${evidence.steps.map(step => `<li>${e(step)}</li>`).join('')}</ol>
      <p>Expected: ${e(evidence.expected)}</p><p>Observed: ${e(evidence.actual)}</p>
      <p>Evidence SHA-256 <code>${e(latest.sha256)}</code></p>` : ''}
    ${review ? `<p>${e(review.decision)} · ${e(review.reason)}</p>` : ''}${reviewForm}
    ${entitlement?.amountAtoms ? transfer(entitlement.payout ?? { state: entitlement.state, amountAtoms: entitlement.amountAtoms }, entitlement.network)
      : entitlement ? `<p>${entitlement.testUnits} nontransferable test units · ${e(entitlement.state)}</p>` : ''}
    ${assignment.dispute ? `<p>Dispute ${e(assignment.dispute.state)} · ${e(assignment.dispute.resolution ?? assignment.dispute.reason)}</p>` : ''}
    <div class="actions">
    ${fundingNetwork && entitlement?.amountAtoms && entitlement.payout?.state !== 'finalized' ? `<button type="button" class="button button-outline" data-action="campaign-payout" data-assignment="${e(assignment.id)}">Reconcile payout</button>` : ''}
    ${assignment.attempt?.evidence ? `<button data-action="campaign-receipt" data-assignment="${e(assignment.id)}" class="button button-outline">Download signed receipt</button>` : ''}
    ${assignment.terms.trainingEligible && assignment.state === 'accepted' ? `
      <button data-action="campaign-training-grant" data-assignment="${e(assignment.id)}" data-terms="${e(assignment.termsDigest)}" class="button button-outline">Grant developer training rights</button>
      <button data-action="campaign-training-withdraw" data-assignment="${e(assignment.id)}" class="button button-outline">Withdraw training rights</button>
      <button data-action="campaign-export" data-assignment="${e(assignment.id)}" class="button button-outline">Download redacted training export</button>` : ''}
    </div></section>`;
}

export function campaignsView({ campaigns, projects = [], builds = [], report, unavailable, fundingNetwork, escrow, walletFunding, pollarKey }) {
  if (unavailable) return '<h1>Campaigns</h1><p class="empty">This account or deployment lacks private campaign preview access.</p>';
  const campaign = report?.campaign;
  const latest = campaign?.revisions.at(-1);
  const publishable = campaign?.state === 'draft' && (!campaign.revisions.at(-1).fundingAmountAtoms || Boolean(escrow?.funding && fundingNetwork));
  return `<div class="page-title"><h1>Campaigns</h1><p>Commission scoped testing and review coverage, submissions, and payment state.</p></div>
    <section class="panel"><div class="panel-heading"><h2>Campaigns in this workspace</h2>${campaign ? '<a class="button button-outline" href="#campaigns">New campaign</a>' : ''}</div>
    ${campaigns.length ? `<ul class="data-list">${campaigns.map(entry =>
      `<li><a href="#campaigns/${e(entry.id)}">${e(entry.revisions.at(-1).title)}</a> · ${e(entry.state)}</li>`).join('')}</ul>`
      : '<p class="empty">No campaigns yet.</p>'}</section>
    ${campaign ? `<section class="panel"><h2>${e(campaign.revisions.at(-1).title)}</h2>
      <p>${e(campaign.revisions.at(-1).objective)}</p><p>Revision ${campaign.revision} · ${e(campaign.state)}</p>
      <dl class="data-pairs run-summary"><div><dt>Due</dt><dd>${e(new Date(latest.deadlineAt).toLocaleString())}</dd></div>
      <div><dt>Visibility</dt><dd>${latest.visibility === 'invited' ? 'Invited accounts' : 'Qualified preview contributors'}</dd></div>
      <div><dt>Retention</dt><dd>${e(latest.retentionDays)} days</dd></div><div><dt>Revision SHA-256</dt><dd><code>${e(latest.sha256)}</code></dd></div></dl>
      ${campaign.state === 'draft' ? `<details class="draft-review" open><summary>Review coverage before publication</summary><ul class="data-list">${latest.tasks.map(task =>
        `<li><strong>${e(task.title)}</strong><p>${e(kinds.find(([kind]) => kind === task.runtimeClass + ':' + task.kind)?.[1] ?? task.kind)} · ${task.count} slots · ${task.maximumDurationSeconds}s · ${e(task.packageName)}</p><p>${e(task.instructions)}</p></li>`).join('')}</ul></details>` : ''}
      <div class="actions">${publishable ? transition('launch', 'Publish reviewed campaign') : ''}
      ${campaign.state === 'active' ? transition('pause', 'Pause new allocations') : campaign.state === 'paused' ? transition('resume', 'Resume allocations') : ''}
      ${['active', 'paused'].includes(campaign.state) ? transition('complete', 'Complete campaign') : ''}
      ${!['cancelled', 'completed'].includes(campaign.state) ? transition('cancel', 'Cancel campaign') : ''}
      <button type="button" class="button button-outline" data-action="retry">Refresh report</button>
      <button type="button" class="button button-outline" data-action="download-campaign-report">Download report</button></div>
      <h3>Coverage by task</h3><ul class="data-list">${report.cells.map(cell =>
        `<li>${e(campaign.revisions.at(-1).tasks[cell.taskIndex].title)} · ${cell.measured}/${cell.planned} measured,
          ${cell.accepted} accepted, ${cell.failed} failed, ${cell.blocked} blocked, ${cell.unverified} unverified, ${cell.missing} missing</li>`).join('')}</ul>
      <p>${report.acceptedTestUnits} accepted and ${report.reservedTestUnits} reserved nontransferable test units.</p></section>
      ${fundingPanel(campaign, escrow, fundingNetwork, report.fundingTotals, walletFunding, pollarKey)}
      ${report.assignments.map(assignment => assignmentCard(assignment, fundingNetwork)).join('')}` : ''}
    ${!campaign || (campaign.state === 'draft' && !escrow) ? displayBuilder(projects, builds, campaign, fundingNetwork) : ''}`;
}

export function campaignDraft(form, data) {
  const projectId = data.get('projectId');
  const tasks = [...form.querySelectorAll('[data-campaign-task]')].map(row => {
    const get = name => row.querySelector('[name="' + name + '"]')?.value ?? '';
    const [runtimeClass, kind] = get('lane').split(':');
    const dedicated = runtimeClass === 'dedicated_runner';
    if (!dedicated && get('partialReward').trim() && !get('reward').trim()) {
      throw new Error('Set a per-assignment reward before adding a partial payment.');
    }
    return {
      title: get('taskTitle'), instructions: get('instructions'), buildId: get('buildId'), count: Number(get('count')),
      runtimeClass, kind, maximumDurationSeconds: Number(get('duration')),
      ...(kind === 'agent_correction' && { referenceRunId: get('referenceRunId').trim() }),
      ...(runtimeClass === 'phone_human' && { skill: get('skill') }),
      ...(runtimeClass === 'phone_cooperative' && { actions: get('cooperativeActions').split(/[,\s]+/).filter(Boolean) }),
      ...(!dedicated && { minimumApi: Number(get('minimumApi')), ...(get('abi') && { abi: get('abi') }),
        ...(get('maximumNetworkLatencyMs') && { maximumNetworkLatencyMs: Number(get('maximumNetworkLatencyMs')) }),
        testUnits: Number(get('testUnits')), stopTestUnits: Number(get('stopTestUnits')),
        trainingEligible: row.querySelector('[name=training]').checked }),
      ...(!dedicated && get('reward') && { compensation: { amountAtoms: tokenAtoms(get('reward')),
        partialAtoms: get('partialReward').trim() ? tokenAtoms(get('partialReward')) : '0' } }),
      ...(dedicated && { scenario: get('scenario'), ...(get('scenario') === 'wallet-transfer' && {
        expectedTransaction: { network: get('expectedNetwork'), recipient: get('expectedRecipient').trim(),
          lamports: Number(get('expectedLamports')), ...(get('expectedPayer').trim() && { payer: get('expectedPayer').trim() }) },
      }) }),
    };
  });
  if (!tasks.length) throw new Error('Add at least one coverage task.');
  return { projectId, title: data.get('title'), objective: data.get('objective'), tasks, deadlineAt: new Date(data.get('deadline')).getTime(),
    visibility: data.get('visibility'),
    ...(data.get('visibility') === 'invited' && { contributorIds: data.get('contributorIds').split(/[,\s]+/).filter(Boolean) }),
    ...(data.get('prizePool')?.trim() && { prizePoolAtoms: tokenAtoms(data.get('prizePool')) }),
    budgetTestUnits: Number(data.get('budget')), retentionDays: Number(data.get('retention')) };
}


export function updatePrizePool(form) {
  const output = form?.querySelector('[data-prize-pool]');
  if (!output) return;
  try {
    const tasks = [...form.querySelectorAll('[data-campaign-task]')].flatMap(row => {
      const reward = row.querySelector('[name=reward]');
      if (!reward || reward.disabled || !reward.value.trim()) return [];
      return [{ reward: BigInt(tokenAtoms(reward.value)), count: BigInt(row.querySelector('[name=count]').value) }];
    });
    const allocated = tasks.reduce((total, task) => total + task.count * task.reward, 0n);
    const pool = form.elements.prizePool.value.trim();
    const budget = pool ? BigInt(tokenAtoms(pool)) : allocated;
    if (!allocated) output.value = '';
    else if (budget < allocated) output.value = 'The prize pool is too small for the planned assignments.';
    else {
      const planned = tasks.reduce((count, task) => count + task.count, 0n);
      const reward = tasks[0].reward;
      output.value = tasks.every(task => task.reward === reward)
        ? `${planned} planned · up to ${budget / reward} affordable at this reward`
        : `${planned} paid assignments fit the prize pool`;
    }
  } catch {
    output.value = '';
  }
}
