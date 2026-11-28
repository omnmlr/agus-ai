import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { resolve } from 'node:path';
import { digest } from '../../services/control-plane/src/security.mjs';
import { createControlPlane } from '../../services/control-plane/src/server.mjs';
import { pilotConfig } from '../../services/control-plane/src/pilot-policy.mjs';
import { verifyNativeReceipt } from '../../packages/developer-client/src/native-receipt.mjs';

const directory = resolve(process.argv[2]);
const action = process.argv[3];
const journey = process.env.AGUS_PREVIEW_JOURNEY ?? 'full';
const publicDemo = process.env.AGUS_PREVIEW_PUBLIC_DEMO === '1';
if (!['full', 'safety', 'cooperative', 'partner', 'signer', 'correction', 'physical'].includes(journey)) throw Error('Unknown Android preview journey');
const endpoint = 'http://127.0.0.1:18765/api/v1';
const testUser = { email: 'reviewer@example.invalid', password: 'DisposablePilotPassword123' };

async function request(method, path, token, body, expected) {
  const response = await fetch(endpoint + path, {
    method, redirect: 'error',
    headers: { ...(token ? { Authorization: 'Bearer ' + token } : {}),
      ...(body ? { 'Content-Type': 'application/json' } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  const value = await response.json();
  if (expected ? response.status !== expected : !response.ok) throw Error(path + ' returned ' + response.status + ' ' + value.error?.code);
  return value;
}

const partner = ['partner', 'signer'].includes(journey);
const artifact = partner ? 'partner' : 'fixture';
const apk = await readFile(resolve(directory, artifact + '.apk'));
const reviewed = { sha256: digest(apk), packageName: partner ? 'org.example.agus.checklist' : 'app.agus.preview.fixture',
  signerSha256: (await readFile(resolve(directory, (journey === 'signer' ? 'fixture' : artifact) + '-signer.txt'), 'utf8')).trim() };

if (action === 'serve') {
  const data = resolve(directory, 'database');
  await mkdir(data, { recursive: true, mode: 0o700 });
  const env = {
    AGUS_LOCAL_DATA_DIR: data, AGUS_PROVIDER_BOOTSTRAP_TOKEN: 'disposable-local-fixture-only',
    AGUS_PRODUCT_PILOT: '1', AGUS_NATIVE_MANIFEST_PKCS8: (await readFile(resolve(directory, 'manifest.pkcs8'), 'utf8')).trim(),
    AGUS_NATIVE_REVIEWED_BUILDS: JSON.stringify([reviewed]),
    ...(journey === 'physical' && { AGUS_NATIVE_PHYSICAL_PREVIEW: '1' }),
  };
  const app = await createControlPlane({ env, ...(publicDemo && {
    env: { ...env, AGUS_PUBLIC_ORIGIN: 'https://agusai.grindcity.app',
      AGUS_ANDROID_CERT_SHA256: reviewed.signerSha256.match(/../g).join(':') },
    overrides: { pilot: { ...pilotConfig(env), tier: 'public-demo', publicAccess: true } },
    demonstrationApk: apk,
  }) });
  app.server.listen(18765, '127.0.0.1');
  process.once('SIGTERM', () => app.server.close(() => app.store.close()));
} else if (action === 'seed' && publicDemo) {
  await request('POST', '/auth/register', null, testUser);
} else if (action === 'review' && publicDemo) {
  const { token } = await request('POST', '/auth/login', null, testUser);
  const { assignments } = await request('GET', '/me/assignments', token);
  const completed = assignments.find(item => item.state === 'accepted');
  if (!completed) throw Error('Public demonstration did not complete without a reviewer');
  const evidence = await request('GET', '/assignments/' + completed.id + '/receipt', token);
  const trustedKey = (await readFile(resolve(directory, 'manifest.public.b64'), 'utf8')).trim();
  const verified = verifyNativeReceipt(evidence.receipt, trustedKey);
  const { earnings } = await request('GET', '/me/account-earnings?days=7', token);
  if (!verified.cleanupConfirmed || verified.buildSha256 !== reviewed.sha256 || verified.assignmentId !== completed.id
    || earnings.completed !== 1 || earnings.totals.settledAtoms !== '0') {
    throw Error('Public demonstration receipt or account activity did not verify');
  }
  await writeFile(resolve(directory, 'phone_cooperative-receipt.json'), JSON.stringify(evidence, null, 2) + '\n');
  await writeFile(resolve(directory, 'campaign-evidence.json'), JSON.stringify({
    scope: 'Android 15 AOSP x86_64 emulator', completed: earnings.completed,
    settledAtoms: earnings.totals.settledAtoms, cleanupConfirmed: verified.cleanupConfirmed, buildSha256: reviewed.sha256,
  }, null, 2) + '\n');
} else if (action === 'seed') {
  const correction = journey === 'correction' ? JSON.parse(await readFile(resolve(directory, 'agent.private.json'), 'utf8')) : null;
  const { token } = correction ? { token: correction.developer } : await request('POST', '/auth/register', null, {
    email: 'developer@example.invalid', password: 'DisposableBuilderPassword123',
  });
  const contributor = await request('POST', '/auth/register', null, testUser);
  await request('POST', '/me/qualifications/duplicate-onboarding-v1/submissions', contributor.token, {
    sequence: ['continue', 'review', 'continue'], expectedCode: 'single_continue', actualCode: 'multiple_continue',
    walletAnswer: 'finalized_effects', evidenceNote: 'Compare the reviewed onboarding action counter twice.',
  });
  const { project } = correction ? { project: { id: correction.projectId } }
    : await request('POST', '/projects', token, { name: 'Onboarding preview' });
  const { build } = await request('POST', '/builds', token, {
    name: 'Pinned test build', sha256: reviewed.sha256, packageName: reviewed.packageName,
    projectId: project.id, apkBase64: apk.toString('base64'),
  });
  const task = { buildId: build.id, count: 1, maximumDurationSeconds: 180, testUnits: 5 };
  const cases = [
    { ...task, kind: 'human_demonstration', runtimeClass: 'phone_human', title: 'Detect duplicate onboarding',
      trainingEligible: true, instructions: 'Tap Continue, return to review, and tap Continue again. Record what differs.' },
    { ...task, kind: 'automated_test', runtimeClass: 'phone_cooperative', title: 'Cooperative onboarding check',
      instructions: 'Run the reviewed action sequence.' },
    { ...task, kind: 'human_test', runtimeClass: 'phone_human', title: 'Owner interruption', stopTestUnits: 2,
      instructions: 'Stop the foreground assignment using the Android notification.' },
    { ...task, kind: 'human_test', runtimeClass: 'phone_human', title: 'Offline authority expiry', stopTestUnits: 2,
      instructions: 'Confirm the watchdog suspends the app when authority expires offline.' },
  ];
  const physicalTasks = [cases[0], cases[2]].map((entry, index) => ({
    ...entry, abi: 'arm64-v8a', kind: 'human_test', trainingEligible: false, testUnits: 0, stopTestUnits: 0,
    title: index === 0 ? 'Physical onboarding check' : 'Physical emergency stop',
  }));
  const tasks = journey === 'physical' ? physicalTasks : correction ? [{ ...task, kind: 'agent_correction', runtimeClass: 'phone_human', title: 'Correct the sealed relay action',
    instructions: 'Compare the completed describe action with launching the reviewed app.', referenceRunId: correction.runId, trainingEligible: true }]
    : journey === 'safety' ? cases.slice(2) : ['cooperative', 'partner', 'signer'].includes(journey) ? [cases[1]] : cases;
  if (journey === 'partner') {
    await request('POST', '/campaigns', token, { projectId: project.id, title: 'Unauthorized action',
      objective: 'Reject an action outside the SDK contract', deadlineAt: Date.now() + 3_600_000,
      tasks: [{ ...cases[1], actions: ['advance', 'shell'] }] }, 400);
  }
  const { campaign } = await request('POST', '/campaigns', token, { projectId: project.id, title: 'Onboarding regression',
    objective: 'Verify signed evidence and safe cleanup for authorized Android testing.',
    deadlineAt: Date.now() + 3_600_000,
    ...(journey === 'physical' && { visibility: 'invited', contributorIds: [contributor.user.id] }),
    budgetTestUnits: tasks.reduce((total, entry) => total + entry.testUnits, 0), tasks });
  await request('POST', '/campaigns/' + campaign.id + '/launch', token, { expectedRevision: 1 });
  await writeFile(resolve(directory, 'seed.private.json'), JSON.stringify({ token, campaignId: campaign.id }), { mode: 0o600 });
} else if (action === 'review') {
  const { token, campaignId } = JSON.parse(await readFile(resolve(directory, 'seed.private.json'), 'utf8'));
  const path = '/campaigns/' + campaignId + '/report';
  const { report } = await request('GET', path, token);
  const trustedKey = (await readFile(resolve(directory, 'manifest.public.b64'), 'utf8')).trim();
  for (const assignment of report.assignments) {
    const successful = journey === 'physical' ? assignment.task.title === 'Physical onboarding check'
      : journey !== 'signer' && ['human_demonstration', 'automated_test', 'agent_correction'].includes(assignment.task.kind);
    if (assignment.state !== (successful ? 'submitted' : 'interrupted')) {
      throw Error(assignment.task.title + ' is ' + assignment.state);
    }
    if (successful) {
      const evidence = await request('GET', '/assignments/' + assignment.id + '/receipt', token);
      const verified = verifyNativeReceipt(evidence.receipt, trustedKey);
      if (!verified.cleanupConfirmed || verified.buildSha256 !== reviewed.sha256
        || verified.assignmentId !== assignment.id || verified.attemptId !== assignment.attempt.id) {
        throw Error('Receipt did not verify against the built fixture, reviewed assignment and cleanup');
      }
      await writeFile(resolve(directory, assignment.task.runtimeClass + '-receipt.json'), JSON.stringify(evidence, null, 2) + '\n');
    }
    if (journey === 'signer' || (journey === 'physical' && !successful)) {
      if (assignment.attempt.evidence) throw Error('Wrong signer obtained a report');
      continue;
    }
    await request('POST', '/assignments/' + assignment.id + '/reviews', token, {
      attemptId: assignment.attempt.id, version: successful ? 1 : 0, decision: successful ? 'accept' : 'partial',
      reason: 'Completed the authorized preview workflow.',
    });
  }
  await request('POST', '/campaigns/' + campaignId + '/complete', token, { expectedRevision: 1 });
  const updated = (await request('GET', path, token)).report;
  const expected = { full: 14, safety: 4, cooperative: 5, partner: 5, signer: 0, correction: 5, physical: 0 }[journey];
  if (updated.acceptedTestUnits !== expected || (journey === 'full' && updated.cells[0].failed !== 1)
    || (['full', 'cooperative', 'partner'].includes(journey) && updated.cells.find(cell => cell.runtimeClass === 'phone_cooperative')?.passed !== 1)) {
    throw Error('Unexpected campaign report');
  }
  const demo = updated.assignments.find(assignment => ['human_demonstration', 'agent_correction'].includes(assignment.task.kind));
  const rehearsal = { interrupted: updated.assignments.filter(item => item.state === 'partially_accepted').length };
  if (journey === 'correction') {
    const reference = JSON.parse(await readFile(resolve(directory, 'correction-reference.json'), 'utf8'));
    const evidence = updated.assignments[0].attempt.submissions[0]?.evidence;
    if (evidence?.correction?.actionIndex !== reference.actionIndex || evidence.correction.actualAction !== reference.actual
      || evidence.correction.suggestedAction !== reference.suggested || updated.assignments[0].state !== 'accepted') {
      throw Error('The Android correction differs from the sealed reference');
    }
    rehearsal.correction = { ...evidence.correction, referenceManifestSha256: reference.manifestSha256, source: reference.deviceSource };
  }
  if (demo) {
    const consentPath = '/me/assignments/' + demo.id + '/training-consent';
    await request('PUT', consentPath, token, { termsDigest: demo.termsDigest, grant: true });
    const exportPath = '/campaigns/' + campaignId + '/exports';
    const prepared = (await request('POST', exportPath, token, { purpose: 'training', assignmentIds: [demo.id] })).export;
    const exported = (await request('GET', exportPath + '/' + prepared.id, token)).export;
    if (journey === 'correction') {
      const { referenceManifestSha256: _reference, source: _source, ...correction } = rehearsal.correction;
      const delivered = exported.data.rows[0];
      if (JSON.stringify(delivered.correction) !== JSON.stringify(correction) || JSON.stringify(delivered).includes(demo.task.referenceRunId)) {
        throw Error('Correction export did not retain exactly the individually consented action');
      }
      rehearsal.exportedCorrection = delivered.correction;
    } else {
      const actions = exported.data.rows[0].actions.map(action => action.action);
      if (actions.join(',') !== 'continue,review,continue') throw Error('Unexpected native demonstration actions');
      rehearsal.approvedHumanActions = actions;
    }
    if (JSON.stringify(exported).includes('Duplicate submission observed')) throw Error('Narrative leaked into training export');
    const contributor = await request('POST', '/auth/login', null, testUser);
    await request('DELETE', consentPath, contributor.token);
    const denied = await fetch(endpoint + exportPath + '/' + prepared.id, { headers: { Authorization: 'Bearer ' + token } });
    if (denied.status !== 403) throw Error('Withdrawn export remained accessible');
    rehearsal.existingExportDeniedAfterWithdrawal = true;
  }
  const evidence = { cells: updated.cells, acceptedTestUnits: updated.acceptedTestUnits,
    scope: journey === 'physical' ? 'Attended ARM64 lab, synthetic identities, no compensation'
      : 'AOSP emulator, synthetic identities, nontransferable test units',
    evidence: updated.assignments.map(assignment => assignment.attempt.evidence),
    rehearsal };
  await writeFile(resolve(directory, 'campaign-evidence.json'), JSON.stringify(evidence, null, 2) + '\n');
} else throw Error('Expected serve, seed or review');
