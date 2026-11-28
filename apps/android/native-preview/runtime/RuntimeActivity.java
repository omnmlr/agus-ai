package app.agus.runtime.preview;

import android.Manifest;
import android.app.Activity;
import android.app.AlertDialog;
import android.app.admin.DevicePolicyManager;
import android.content.ComponentName;
import android.content.Intent;
import android.content.Context;
import android.content.pm.CrossProfileApps;
import android.content.pm.PackageManager;
import android.net.Uri;
import android.os.Bundle;
import android.os.Build;
import android.os.SystemClock;
import android.os.UserManager;
import android.provider.Settings;
import android.text.InputType;
import android.util.Log;
import android.widget.Button;
import android.widget.EditText;
import android.widget.ImageView;
import android.widget.LinearLayout;
import android.widget.ScrollView;
import android.widget.Spinner;
import android.widget.ArrayAdapter;
import android.widget.TextView;
import android.view.WindowInsets;
import android.view.WindowManager;
import android.view.inputmethod.InputMethodManager;
import java.util.UUID;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import org.json.JSONArray;
import org.json.JSONObject;

public class RuntimeActivity extends Activity {
    private static final int PROVISION = 10;
    private static final int FIXTURE = 11;
    private final ExecutorService worker = Executors.newSingleThreadExecutor();
    private LinearLayout layout;
    private LinearLayout screenRoot;
    private TextView message;
    private String person;
    private String personId;
    private String windowId;
    private long windowEnd;
    private boolean busy;
    private boolean platformUi;
    private boolean fixtureUi;

    private static boolean integrated() { return "app.agus.companion".equals(PreviewConfig.CONTROLLER); }

    public static boolean ownsWorkProfile(Context context) { return ProfileAdmin.ownsProfile(context); }

    public static boolean openWorkCopy(Activity activity) {
        if (!integrated() || !knownProfile(activity)) return false;
        var cross = activity.getSystemService(CrossProfileApps.class);
        var profiles = cross == null ? java.util.List.<android.os.UserHandle>of() : cross.getTargetUserProfiles();
        if (profiles.size() != 1) return false;
        try {
            cross.startMainActivity(new ComponentName(activity.getPackageName(), "app.agus.companion.MainActivity"), profiles.get(0));
            return true;
        } catch (RuntimeException blocked) { return false; }
    }

    private static boolean knownProfile(Context context) {
        var users = context.getSystemService(UserManager.class);
        return users != null && users.getUserProfiles().size() > 1
            && context.getSharedPreferences("work_profile_setup", MODE_PRIVATE).getBoolean("provisioned", false);
    }

    @Override public void onCreate(Bundle saved) {
        setTheme(integrated() ? getApplicationInfo().theme : R.style.RuntimeTheme);
        super.onCreate(saved);
        if (Build.VERSION.SDK_INT >= 30) getWindow().setDecorFitsSystemWindows(false);
        getWindow().setSoftInputMode(WindowManager.LayoutParams.SOFT_INPUT_ADJUST_RESIZE);
        render();
        if (ProfileAdmin.ownsProfile(this) && RuntimeState.live == null
            && RuntimeState.prefs(this).getString("pendingLease", null) != null) {
            try {
                RuntimeState.recover(this);
                render();
                status("Interrupted test. Complete Android cleanup before requesting work.");
            } catch (Exception failure) { status("Recovery is blocked. Remove only the disposable work profile or contact the pilot operator."); }
        }
    }

    private void render() {
        screenRoot = new LinearLayout(this);
        screenRoot.setOrientation(LinearLayout.VERTICAL);
        if (Build.VERSION.SDK_INT >= 30) screenRoot.setOnApplyWindowInsetsListener((view, insets) -> {
            var bounds = insets.getInsets(WindowInsets.Type.systemBars() | WindowInsets.Type.ime());
            view.setPadding(bounds.left, bounds.top, bounds.right, bounds.bottom);
            return insets;
        });
        var scroll = new ScrollView(this);
        layout = new LinearLayout(this);
        layout.setOrientation(LinearLayout.VERTICAL);
        layout.setPadding(dp(22), dp(22), dp(22), dp(24));
        scroll.setFillViewport(true);
        scroll.addView(layout);
        screenRoot.addView(scroll, new LinearLayout.LayoutParams(-1, 0, 1));
        setContentView(screenRoot);
        screenRoot.requestApplyInsets();
        var brand = new ImageView(this);
        brand.setImageResource(integrated() ? R.drawable.brand_lockup_dark : R.drawable.brand_lockup_light);
        brand.setContentDescription(getString(R.string.brand_name));
        brand.setScaleType(ImageView.ScaleType.FIT_CENTER);
        layout.addView(brand, new LinearLayout.LayoutParams(dp(145), dp(33)));
        TextView title = label(integrated() ? "Isolated mode" : getString(R.string.runtime_preview));
        title.setTextSize(28);
        title.setTypeface(android.graphics.Typeface.DEFAULT, android.graphics.Typeface.BOLD);
        title.setAccessibilityHeading(true);
        title.setPadding(0, dp(14), 0, dp(6));
        message = label("");
        message.setAccessibilityLiveRegion(android.view.View.ACCESSIBILITY_LIVE_REGION_POLITE);
        message.setVisibility(android.view.View.GONE);
        String deviceBlocker = RuntimeState.deviceBlocker(this);
        if (!ProfileAdmin.ownsProfile(this)) {
            if (deviceBlocker != null) {
                label(deviceBlocker);
                if (integrated()) button("Back to AGUS", this::finish);
                return;
            }
            var users = getSystemService(UserManager.class);
            if (integrated() && (users.isManagedProfile() || users.getUserProfiles().size() > 1)) {
                label(knownProfile(this) ? "Open the briefcase-badged AGUS app under Work. Turn the Work profile on in Android if it is paused."
                    : "Android already has a work profile or another private space. AGUS needs its own work profile. Use another compatible phone or contact the administrator of that profile.");
                if (knownProfile(this)) button("Open Work copy of AGUS", () -> {
                    if (!openWorkCopy(this)) status("Open the briefcase-badged AGUS app from Android’s Work tab.");
                });
                return;
            }
            if (integrated() || RuntimeState.physical()) {
                label("Android will ask you to create a separate work profile for reviewed tests.");
                label(integrated() ? "After setup, open the briefcase-badged AGUS app from your Work apps."
                    : "After setup, open the briefcase-badged Work Runtime from your Work apps.");
            } else {
                label("Local test environment. Use a disposable device and credentials.");
            }
            button(integrated() ? "Set up isolated mode" : "Set up test work profile", this::provision);
            return;
        }
        if (deviceBlocker != null) label(deviceBlocker);
        if (RuntimeState.physical()) label("AGUS work profile · Approved tests only");
        if (RuntimeState.live != null) {
            var work = RuntimeState.live;
            label(work.stopped ? "Cleanup pending" : "Authorized test session");
            if (!work.stopped) {
                button("Stop test now", () -> {
                    work.stop();
                    render();
                    status("Stopped locally. Complete Android cleanup.");
                    run(() -> { work.notifyOwnerStop(); return null; });
                });
                button(integrated() ? "Allow this test to install" : "Allow Android installation source", this::openInstallerSource);
                button(integrated() ? "Prepare reviewed app" : "Stage reviewed APK", () -> run(() -> {
                    RuntimeState.install(this, work); return "Queued for Android approval";
                }));
                button(integrated() ? "Start app check" : "Launch reviewed fixture", () -> launchFixture(work));
            }
            button("Review Android confirmation", this::confirmPackageOperation);
            button(integrated() ? "Remove test app" : "Remove fixture", () -> {
                work.stop();
                RuntimeState.requestRemoval(this, work);
                render();
            });
            button("Confirm clean profile", () -> run(() -> {
                work.stop();
                work.acknowledge();
                mark("PROFILE_CLEANED");
                runOnUiThread(() -> { stopService(new Intent(this, RuntimeWatchdog.class)); render(); });
                return "Cleanup confirmed by AGUS.";
            }));
            return;
        }
        if (PreviewConfig.MANIFEST_KEY.isEmpty()) {
            label("Isolated mode is set up. Reviewed work requires the activated AGUS release.");
            profileRemoval();
            return;
        }
        if (person == null) {
            if (integrated()) label("Sign in with the same AGUS account. Android keeps this sign-in separate from your personal profile.");
            EditText email = input(integrated() ? "Account email" : "Preview account email", InputType.TYPE_CLASS_TEXT | InputType.TYPE_TEXT_VARIATION_EMAIL_ADDRESS);
            EditText password = input(integrated() ? "Password" : "Preview password", InputType.TYPE_CLASS_TEXT | InputType.TYPE_TEXT_VARIATION_PASSWORD);
            button("Sign in to AGUS", () -> {
                String account = email.getText().toString().trim();
                String secret = password.getText().toString();
                run(() -> acceptProfileIdentity(PilotApi.request("POST", "/auth/login", null,
                    new JSONObject().put("email", account).put("password", secret))));
            });
            if (!"development".equals(PreviewConfig.TIER)) {
                EditText code = input("Six-digit email code", InputType.TYPE_CLASS_NUMBER);
                button("Send email code", () -> {
                    String account = email.getText().toString().trim();
                    run(() -> {
                        PilotApi.request("POST", "/auth/email/start", null, new JSONObject().put("email", account));
                        return "If this address can sign in, check your inbox for the email code.";
                    });
                });
                button("Verify email code", () -> {
                    String account = email.getText().toString().trim();
                    String value = code.getText().toString().trim();
                    if (!value.matches("[0-9]{6}")) { status("Enter the six-digit email code."); return; }
                    run(() -> acceptProfileIdentity(PilotApi.request("POST", "/auth/email/verify", null,
                        new JSONObject().put("email", account).put("code", value))));
                });
            }
        } else {
            if (!RuntimeState.prefs(this).contains("installation")) {
                if (integrated()) {
                    label("Check this work profile before taking approved app checks.");
                    button("Qualify for reviewed app checks", () -> enroll("phone_cooperative"));
                } else {
                    button("Enroll this phone for human testing", () -> enroll("phone_human"));
                    if (!RuntimeState.physical()) button("Enroll this phone for cooperative testing", () -> enroll("phone_cooperative"));
                }
            } else {
                label(integrated() ? "Work profile enrolled" : RuntimeState.prefs(this).getString("runtimeClass", ""));
                if (integrated()) label("For paid Devnet assignments, connect your payout wallet in Earnings in the personal copy of AGUS.");
                button("Enable stop notification", () -> requestPermissions(new String[]{Manifest.permission.POST_NOTIFICATIONS}, 12));
                button(integrated() ? "Make myself available" : "Open foreground window", this::openWindow);
                button(integrated() ? "Find eligible assignments" : "Show my assignments", this::assignments);
                button("Qualification exercise", this::qualification);
                button("Campaign earnings", () -> run(() -> {
                    var earnings = PilotApi.request("GET", "/me/campaign-earnings", person, null).getJSONObject("earnings");
                    StringBuilder summary = new StringBuilder(earnings.getLong("testUnits") + " nontransferable test units.");
                    JSONArray funded = earnings.optJSONArray("funded");
                    if (funded != null) for (int index = 0; index < funded.length(); index++) {
                        JSONObject row = funded.getJSONObject(index);
                        JSONObject network = row.getJSONObject("network");
                        summary.append("\n").append(asset(network)).append("\nFinalized: ").append(amount(row.getString("finalizedAtoms"), network))
                            .append(" · Pending: ").append(amount(row.getString("pendingAtoms"), network))
                            .append(" · Under review: ").append(amount(row.getString("reviewAtoms"), network));
                    }
                    return summary.toString();
                }));
                button("Revoke installation", () -> new AlertDialog.Builder(this).setTitle("Revoke this installation?")
                    .setNegativeButton("Back", null).setPositiveButton("Revoke", (dialog, which) -> revoke()).show());
            }
        }
        profileRemoval();
    }

    private void profileRemoval() {
        button(integrated() ? "Remove isolated mode" : "Remove test work profile", () -> new AlertDialog.Builder(this).setTitle("Remove the AGUS work profile?")
            .setMessage("Android removes the apps and data in this work profile.")
            .setNegativeButton("Back", null).setPositiveButton("Remove profile", (dialog, which) ->
                getSystemService(DevicePolicyManager.class).wipeData(0)).show());
    }

    private String acceptProfileIdentity(JSONObject result) throws Exception {
        String identifier = result.getJSONObject("user").getString("id");
        if (!RuntimeState.prefs(this).getString("personId", identifier).equals(identifier)) {
            PilotApi.request("POST", "/auth/logout", result.getString("token"), new JSONObject());
            throw new SecurityException("Sign in as this profile’s enrolled preview account.");
        }
        person = result.getString("token");
        personId = identifier;
        runOnUiThread(this::render);
        mark("PROFILE_PERSON_AUTHENTICATED");
        return "Signed in.";
    }

    private void provision() {
        String blocker = RuntimeState.deviceBlocker(this);
        if (blocker != null) { status(blocker); return; }
        var users = getSystemService(UserManager.class);
        if (!users.isUserUnlocked()) { status("Unlock Android to set up the test profile."); return; }
        if (users.isManagedProfile() || users.getUserProfiles().size() != 1) {
            status("An existing profile is present. Setup cannot continue.");
            return;
        }
        String action = DevicePolicyManager.ACTION_PROVISION_MANAGED_PROFILE;
        if (!getSystemService(DevicePolicyManager.class).isProvisioningAllowed(action)) {
            status("Android work-profile setup is unavailable.");
            return;
        }
        try {
            startActivityForResult(new Intent(action).putExtra(DevicePolicyManager.EXTRA_PROVISIONING_DEVICE_ADMIN_COMPONENT_NAME,
                ProfileAdmin.component(this)), PROVISION);
        } catch (RuntimeException unavailable) {
            status("Android could not start work-profile setup. Check for an existing profile, organization policy or an OS update.");
        }
    }

    private void enroll(String kind) {
        run(() -> {
            ProfileAdmin.requireProfile(this);
            String blocker = RuntimeState.deviceBlocker(this);
            if (blocker != null) throw new SecurityException(blocker);
            if (!ProfileAdmin.sharingRestricted(this) || !ProfileAdmin.installRestricted(this)) {
                throw new SecurityException("Android work-profile restrictions are unavailable.");
            }
            JSONObject begin = new JSONObject().put("runtimeClass", kind).put("appVersion", "phone-preview-1")
                .put("policyVersion", "managed-profile-v1");
            if (!"emulator".equals(RuntimeState.deviceTarget())) begin.put("deviceTarget", RuntimeState.deviceTarget());
            JSONObject enrollment = PilotApi.request("POST", "/me/runtime-enrollments", person, begin).getJSONObject("enrollment");
            JSONObject binding = enrollment.getJSONObject("binding");
            if (!PreviewConfig.TIER.equals(binding.optString("tier", "development"))
                || !RuntimeState.deviceTarget().equals(binding.optString("deviceTarget", "emulator"))
                || !kind.equals(binding.optString("runtimeClass"))) {
                throw new SecurityException("Enrollment belongs to a different preview environment");
            }
            JSONObject body = new JSONObject().put("publicKey", PilotApi.publicKey())
                .put("proof", PilotApi.sign(binding));
            JSONObject result = PilotApi.request("POST", "/me/runtime-enrollments/" + enrollment.getString("id") + "/complete", person, body);
            if (!RuntimeState.prefs(this).edit().putString("installation", result.getJSONObject("installation").getString("id"))
                .putString("credential", result.getString("credential")).putString("runtimeClass", kind)
                .putString("personId", personId).putLong("sequence", 0).commit())
                throw new IllegalStateException("Local enrollment could not be saved");
            mark("PROFILE_RUNTIME_ENROLLED");
            runOnUiThread(this::render);
            return "Installation enrolled.";
        });
    }

    private void revoke() {
        run(() -> {
            var preferences = RuntimeState.prefs(this);
            PilotApi.request("DELETE", "/me/runtime-installations/" + preferences.getString("installation", ""), person, null);
            preferences.edit().remove("installation").remove("runtimeClass").remove("credential").remove("sequence").remove("personId").commit();
            windowId = null;
            runOnUiThread(this::render);
            return "Installation revoked. Remove the test profile before setting up another device.";
        });
    }

    private void openWindow() {
        if (!RuntimeState.stopNotificationAvailable(this)) {
            status("Enable the Stop notification to open a testing window.");
            return;
        }
        if (!RuntimeState.locallySafe(this) || !ProfileAdmin.installRestricted(this)) {
            status("Check Android work-profile policy, unlock state, battery, storage and temperature.");
            return;
        }
        windowId = UUID.randomUUID().toString();
        windowEnd = SystemClock.elapsedRealtime() + 600_000;
        run(() -> {
            RuntimeState.heartbeat(this, windowId, windowEnd);
            mark("PROFILE_WINDOW_OPEN");
            return integrated() ? "You’re available for up to ten minutes. Check for eligible assignments." : "Foreground participation window opened for up to ten minutes.";
        });
    }

    private void assignments() {
        run(() -> {
            if (windowId != null && windowEnd > SystemClock.elapsedRealtime()) RuntimeState.heartbeat(this, windowId, windowEnd);
            var received = PilotApi.request("GET", "/me/assignments", person, null).getJSONArray("assignments");
            var rows = new JSONArray();
            for (int index = 0; index < received.length(); index++) {
                var item = received.getJSONObject(index);
                if (!integrated() || !"open".equals(item.optString("state")) || eligibleHere(item)) rows.put(item);
            }
            runOnUiThread(() -> assignmentList(rows));
            return rows.length() == 0 ? "No eligible assignments are available." : "Select an assignment to review its terms.";
        });
    }

    private boolean eligibleHere(JSONObject item) {
        String installationId = RuntimeState.prefs(this).getString("installation", "");
        var eligible = item.optJSONArray("eligibleInstallationIds");
        if (!installationId.isEmpty() && eligible != null) {
            for (int index = 0; index < eligible.length(); index++) {
                if (installationId.equals(eligible.optString(index))) return true;
            }
        }
        return false;
    }

    private void assignmentList(JSONArray rows) {
        render();
        for (int index = 0; index < rows.length(); index++) {
            JSONObject item = rows.optJSONObject(index);
            if (item == null) continue;
            var task = item.optJSONObject("task");
            label(task.optString("title") + " · " + item.optString("state"));
            if ("open".equals(item.optString("state"))) {
                label(task.optString("instructions"));
                if ("human_demonstration".equals(task.optString("kind"))) {
                    label("This task records the fixture’s named actions and relative times as structured evidence.");
                }
                if (!integrated()) label(task.optString("packageName") + "\n" + task.optString("buildSha256"));
                JSONObject terms = item.optJSONObject("terms").optJSONObject("compensation");
                if (terms == null) {
                    label(task.optInt("testUnits") == 0 ? "Unpaid reviewed demonstration · structured evidence only"
                        : task.optInt("testUnits") + " nontransferable test units · structured evidence only");
                } else {
                    JSONObject network = terms.optJSONObject("network");
                    label(amount(terms.optString("amountAtoms"), network) + " " + asset(network) + " on acceptance. Partial after eligible interruption: "
                        + amount(terms.optString("partialAtoms"), network) + ". Verify your account wallet in Companion before accepting.");
                }
                boolean canAccept = eligibleHere(item);
                if (!canAccept) label("Open a compatible foreground testing window to accept this assignment.");
                if (canAccept) button("Accept reviewed assignment", () -> new AlertDialog.Builder(this).setTitle("Authorize this foreground test?")
                    .setMessage(terms == null ? "Android will ask you to approve installation of the reviewed app in this work profile."
                        : "Android will ask you to approve the reviewed app. Your accepted terms bind the verified payout wallet. "
                            + "Devnet test USDC has no monetary value.")
                    .setNegativeButton("Back", null).setPositiveButton("Authorize", (dialog, button) -> accept(item)).show());
                button("Decline assignment", () -> run(() -> {
                    PilotApi.request("POST", "/me/assignments/" + item.optString("id") + "/decline", person, new JSONObject());
                    runOnUiThread(this::render);
                    return "Offer declined.";
                }));
            } else if (java.util.List.of("awaiting_submission", "needs_revision").contains(item.optString("state"))) {
                if (integrated() && "phone_cooperative".equals(task.optString("runtimeClass"))
                    && "awaiting_submission".equals(item.optString("state"))) {
                    button("Review and submit result", () -> submitCooperative(item));
                } else button("Prepare structured submission", () -> submission(item));
            }
            var attempt = item.optJSONObject("attempt");
            if (attempt != null && item.optJSONObject("terms").optBoolean("trainingEligible")) {
                button("Training consent", () -> training(item));
            }
            if (attempt != null && attempt.optJSONObject("review") != null) {
                label(attempt.optJSONObject("review").optString("reason"));
            }
            JSONObject entitlement = item.optJSONObject("compensation");
            if (entitlement != null && entitlement.has("amountAtoms")) {
                JSONObject network = entitlement.optJSONObject("network");
                JSONObject payout = entitlement.optJSONObject("payout");
                String paymentState = payout == null ? "payout eligible" : payout.optString("state").replace('_', ' ');
                label(amount(entitlement.optString("amountAtoms"), network) + " " + asset(network) + " · " + paymentState);
                if (payout != null && payout.has("signature")) label(payout.optString("signature"));
                if (payout == null || !"finalized".equals(payout.optString("state"))) {
                    button("Reconcile payout", () -> run(() -> {
                        PilotApi.request("POST", "/assignments/" + item.getString("id") + "/payment", person, new JSONObject());
                        runOnUiThread(this::assignments);
                        return "Payout status checked.";
                    }));
                }
            }
            JSONObject dispute = item.optJSONObject("dispute");
            if (dispute != null) label("Dispute " + dispute.optString("state") + " · " + dispute.optString("resolution", dispute.optString("reason")));
            if (item.optBoolean("disputeEligible")) button("Open compensation dispute", () -> dispute(item));
        }
    }

    private void submitCooperative(JSONObject item) {
        JSONObject attempt = item.optJSONObject("attempt");
        JSONObject evidence = attempt == null ? null : attempt.optJSONObject("evidence");
        String evaluation = evidence == null ? "" : evidence.optString("evaluation");
        if (!"passed".equals(evaluation) && !"failed".equals(evaluation)) {
            status("A verified result is unavailable. Ask the assignment owner to review this run.");
            return;
        }
        new AlertDialog.Builder(this).setTitle("Submit this result?")
            .setMessage("The reviewed app check " + evaluation + ". AGUS will send only the structured outcome.")
            .setNegativeButton("Back", null).setPositiveButton("Submit", (dialog, which) -> run(() -> {
                PilotApi.request("POST", "/assignments/" + item.getString("id") + "/submissions", person, new JSONObject()
                    .put("attemptId", attempt.getString("id")).put("expectedVersion", 0)
                    .put("steps", new JSONArray().put("Opened the reviewed fixture and ran the approved check"))
                    .put("expected", "The fixture accepts one advance and returns a ready state")
                    .put("actual", "The signed app check " + evaluation).put("result", evaluation).put("category", "validation"));
                mark("PERSON_SUBMISSION_SAVED");
                runOnUiThread(this::assignments);
                return "Result submitted.";
            })).show();
    }

    private static String asset(JSONObject network) {
        return "devnet".equals(network.optString("cluster")) ? "Devnet test USDC" : "Localnet test SPL";
    }

    private static String amount(String atoms, JSONObject network) {
        return new java.math.BigDecimal(new java.math.BigInteger(atoms), network.optInt("decimals", 6)).toPlainString();
    }

    private void dispute(JSONObject item) {
        EditText reason = new EditText(this);
        reason.setHint("Reason for the dispute");
        reason.setFilters(new android.text.InputFilter[]{new android.text.InputFilter.LengthFilter(400)});
        new AlertDialog.Builder(this).setTitle("Open compensation dispute").setView(reason)
            .setNegativeButton("Back", null).setPositiveButton("Submit", (dialog, which) -> {
                String value = reason.getText().toString().trim();
                if (value.isEmpty()) { status("Enter a dispute reason before submitting."); return; }
                run(() -> {
                    PilotApi.request("POST", "/assignments/" + item.getString("id") + "/dispute", person, new JSONObject().put("reason", value));
                    runOnUiThread(this::assignments);
                    return "Dispute sent for review.";
                });
            }).show();
    }

    private void accept(JSONObject offer) {
        if (!hasWindow() || checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED) {
            status("Open a foreground window with Stop notifications first.");
            return;
        }
        run(() -> {
            String packageName = offer.getJSONObject("task").getString("packageName");
            if (!PreviewConfig.REVIEWED_PACKAGES.contains(packageName)) throw new SecurityException("This workload package is outside the controller admission list.");
            if (!RuntimeState.absent(this, packageName)) {
                mark("PROFILE_PACKAGE_COLLISION_REJECTED");
                throw new SecurityException("An existing workload package requires operator cleanup.");
            }
            RuntimeState.heartbeat(this, windowId, windowEnd);
            String installation = RuntimeState.prefs(this).getString("installation", null);
            String offerId = offer.getString("id");
            PilotApi.request("POST", "/me/assignments/" + offerId + "/accept", person, new JSONObject()
                .put("termsDigest", offer.getString("termsDigest")).put("installationId", installation).put("consent", true));
            long sentAt = SystemClock.elapsedRealtime();
            var grant = PilotApi.request("POST", "/runtime/installations/" + installation + "/claim",
                RuntimeState.prefs(this).getString("credential", null), new JSONObject().put("assignmentId", offerId)).getJSONObject("lease");
            var work = new RuntimeState.Session(this, grant, windowId, windowEnd, sentAt);
            work.requireLive();
            if (!RuntimeState.prefs(this).edit().putString("pendingLease", grant.toString()).commit()) {
                throw new IllegalStateException("One-time grant could not be saved");
            }
            RuntimeState.live = work;
            runOnUiThread(() -> {
                try {
                    startForegroundService(new Intent(this, RuntimeWatchdog.class));
                    render();
                    status("Claim verified. Approve Android installation.");
                    mark("PROFILE_LEASE_CLAIMED");
                } catch (RuntimeException denied) {
                    work.stop();
                    render();
                    status("Stop notification unavailable. Finish cleanup to continue.");
                }
            });
            return null;
        });
    }

    private boolean hasWindow() { return windowId != null && SystemClock.elapsedRealtime() < windowEnd; }

    private void openInstallerSource() {
        RuntimeState.live.requireLive();
        ProfileAdmin.restrictInstalls(this, false);
        if (!getPackageManager().canRequestPackageInstalls()) {
            platformUi = true;
            startActivity(new Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES, Uri.parse("package:" + getPackageName())));
        } else status("Android source is authorized for this operation.");
    }

    private void confirmPackageOperation() {
        var confirmation = PackageResult.confirmation;
        if (confirmation == null) { status("Android has no pending confirmation."); return; }
        PackageResult.confirmation = null;
        if (confirmation.install()) {
            var work = RuntimeState.live;
            if (work == null || !work.eligible()) {
                if (work != null) work.stop();
                status("Installation authority ended. Complete cleanup.");
                return;
            }
        }
        platformUi = true;
        startActivity(confirmation.intent());
    }

    private void launchFixture(RuntimeState.Session work) throws Exception {
        work.requireLive();
        if (RuntimeState.absent(this, work.packageName) || !ProfileAdmin.installRestricted(this)
            || RuntimeState.prefs(this).getBoolean("packagePending", false)) throw new SecurityException("Finish Android installation first");
        if (!RuntimeState.installedSignerMatches(this, work)) throw new SecurityException("Installed signer changed");
        fixtureUi = true;
        startActivityForResult(new Intent().setComponent(new ComponentName(work.packageName, work.component))
            .putExtra("manifest", work.grant.getJSONObject("manifest").toString()).putExtra("deadline", work.expiry), FIXTURE);
    }

    @Override protected void onActivityResult(int code, int result, Intent data) {
        super.onActivityResult(code, result, data);
        if (code == PROVISION && integrated()) {
            if (result == RESULT_OK) {
                getSharedPreferences("work_profile_setup", MODE_PRIVATE).edit().putBoolean("provisioned", true).apply();
                render();
                if (!openWorkCopy(this)) status("Setup finished. Open the briefcase-badged AGUS app from Android’s Work tab.");
            } else {
                render();
                status("Setup did not finish. Retry after checking Android policy and any existing profile.");
            }
            return;
        }
        if (code != FIXTURE) return;
        fixtureUi = false;
        var work = RuntimeState.live;
        if (work == null) return;
        if (result != RESULT_OK || data == null || !work.eligible()) {
            work.stop();
            render();
            status("Test stopped. Remove the fixture to complete cleanup.");
            return;
        }
        run(() -> {
            try {
                work.report(new JSONArray(data.getStringExtra("observations")));
                mark("PROFILE_REPORT_VERIFIED");
                return "Evidence saved. Remove fixture and confirm cleanup.";
            } finally {
                work.stop();
                runOnUiThread(this::render);
            }
        });
    }

    @Override protected void onResume() { super.onResume(); platformUi = false; }

    @Override protected void onStop() {
        super.onStop();
        if (!platformUi && !fixtureUi && RuntimeState.live != null) RuntimeState.live.stop();
    }

    private void qualification() {
        run(() -> {
            var current = PilotApi.request("GET", "/me/qualifications", person, null);
            runOnUiThread(() -> {
                render();
                var exercise = current.optJSONObject("exercise");
                var previous = current.optJSONObject("current");
                if (previous != null) {
                    label(previous.optString("status") + " · " + previous.optString("feedback"));
                    var appeal = previous.optJSONObject("appeal");
                    if (appeal != null) label("Appeal " + appeal.optString("state") + " " + appeal.optString("decisionReason"));
                    else if ("remediation".equals(previous.optString("status"))) button("Appeal qualification result", () -> {
                        var reason = new EditText(this);
                        reason.setHint("Explain why the rubric result should be reviewed");
                        new AlertDialog.Builder(this).setTitle("Qualification appeal").setView(reason).setNegativeButton("Back", null)
                            .setPositiveButton("Submit appeal", (dialog, which) -> run(() -> {
                                PilotApi.request("POST", "/me/qualifications/" + previous.getString("id") + "/appeal",
                                    person, new JSONObject().put("reason", reason.getText().toString()));
                                return "Appeal submitted for preview operator review.";
                            })).show();
                    });
                }
                label(exercise.optString("reproduction"));
                EditText order = input("Action sequence, comma separated", InputType.TYPE_CLASS_TEXT);
                Spinner expected = choices("single_continue", "no_action", "multiple_continue");
                Spinner actual = choices("single_continue", "no_action", "multiple_continue");
                label(exercise.optString("wallet"));
                Spinner wallet = choices("skip", "wallet_callback", "screen_message", "finalized_effects");
                EditText finding = input("Redacted evidence note", InputType.TYPE_CLASS_TEXT);
                button("Submit qualification", () -> {
                    JSONObject answer = new JSONObject().put("sequence", new JSONArray(java.util.Arrays.asList(order.getText().toString().trim().split("[, ]+"))))
                        .put("expectedCode", expected.getSelectedItem()).put("actualCode", actual.getSelectedItem())
                        .put("walletAnswer", wallet.getSelectedItem()).put("evidenceNote", finding.getText().toString());
                    run(() -> PilotApi.request("POST", "/me/qualifications/" + exercise.optString("version") + "/submissions",
                        person, answer).getJSONObject("current").getString("feedback"));
                });
            });
            return null;
        });
    }

    private void training(JSONObject item) {
        run(() -> {
            String path = "/me/assignments/" + item.getString("id") + "/training-consent";
            var consent = PilotApi.request("GET", path, person, null);
            runOnUiThread(() -> new AlertDialog.Builder(this).setTitle("Separate training-data permission")
                .setMessage("AGUS can deliver redacted, accepted evidence only while both grants are current. " +
                    (consent.isNull("contributorGrantedAt") ? "You have no active training grant." : "You have an active training grant."))
                .setNegativeButton("Back", null).setNeutralButton("Withdraw", (dialog, which) -> run(() -> {
                    PilotApi.request("DELETE", path, person, null);
                    return "Training consent withdrawn for future deliveries.";
                })).setPositiveButton("Grant", (dialog, which) -> run(() -> {
                    PilotApi.request("PUT", path, person, new JSONObject().put("termsDigest", item.getString("termsDigest")).put("grant", true));
                    return "Training grant recorded. Testing permission is unchanged.";
                })).show());
            return null;
        });
    }

    private void submission(JSONObject assignment) {
        render();
        label("Confirm that your report contains only the reviewed test fixture and disposable data.");
        EditText steps = input("Reproduction steps, one per line", InputType.TYPE_CLASS_TEXT | InputType.TYPE_TEXT_FLAG_MULTI_LINE);
        EditText expected = input("Expected outcome", InputType.TYPE_CLASS_TEXT);
        EditText actual = input("Actual outcome", InputType.TYPE_CLASS_TEXT);
        boolean autonomous = "phone_cooperative".equals(assignment.optJSONObject("task").optString("runtimeClass"));
        Spinner result = autonomous ? choices("passed", "failed", "blocked") : choices("failed", "passed", "blocked");
        boolean correction = "agent_correction".equals(assignment.optJSONObject("task").optString("kind"));
        Spinner category = correction ? choices("agent_correction") : choices("bug", "usability", "validation");
        EditText actionIndex = correction ? input("Recorded action index starting at zero", InputType.TYPE_CLASS_NUMBER) : null;
        Spinner alternative = correction ? choices("launch", "describe", "tap", "wait", "finish") : null;
        var reference = assignment.optJSONArray("referenceActions");
        if (correction && reference != null) for (int index = 0; index < reference.length(); index++) {
            var action = reference.optJSONObject(index);
            label(index + " · " + action.optString("type") + " · " + action.optString("status"));
        }
        var attempt = assignment.optJSONObject("attempt");
        var review = makeButton("Review submission", () -> {
            getSystemService(InputMethodManager.class).hideSoftInputFromWindow(screenRoot.getWindowToken(), 0);
            JSONObject body = new JSONObject().put("attemptId", attempt.optString("id"))
                .put("expectedVersion", attempt.optJSONArray("submissions").length())
                .put("steps", new JSONArray(java.util.Arrays.asList(steps.getText().toString().split("\\n"))))
                .put("expected", expected.getText().toString()).put("actual", actual.getText().toString())
                .put("result", result.getSelectedItem()).put("category", category.getSelectedItem());
            if (correction) {
                int index = Integer.parseInt(actionIndex.getText().toString());
                body.put("correction", new JSONObject().put("actionIndex", index)
                    .put("actualAction", reference.getJSONObject(index).getString("type")).put("suggestedAction", alternative.getSelectedItem()));
            }
            new AlertDialog.Builder(this).setTitle("Send this test report?")
                .setMessage(body.getJSONArray("steps") + "\nExpected: " + body.getString("expected") + "\nActual: " + body.getString("actual"))
                .setNegativeButton("Back", null).setPositiveButton("Send report", (dialog, button) -> run(() -> {
                    PilotApi.request("POST", "/assignments/" + assignment.optString("id") + "/submissions", person, body);
                    runOnUiThread(this::render);
                    mark("PERSON_SUBMISSION_SAVED");
                    return "Submission ready for developer review.";
                })).show();
        });
        screenRoot.addView(review, 0);
    }

    private Spinner choices(String... values) {
        var field = new Spinner(this);
        field.setAdapter(new ArrayAdapter<>(this, android.R.layout.simple_spinner_dropdown_item, values));
        layout.addView(field);
        return field;
    }

    private EditText input(String hint, int type) {
        var field = new EditText(this);
        field.setHint(hint);
        field.setInputType(type);
        layout.addView(field);
        return field;
    }

    private int dp(int value) {
        return Math.round(value * getResources().getDisplayMetrics().density);
    }

    private TextView label(String text) {
        var value = new TextView(this);
        value.setText(text);
        value.setTextSize(15);
        value.setPadding(0, dp(4), 0, dp(4));
        layout.addView(value);
        return value;
    }

    private void button(String label, Click action) { layout.addView(makeButton(label, action)); }

    private Button makeButton(String label, Click action) {
        var button = new Button(this);
        button.setAllCaps(false);
        button.setMinHeight(dp(48));
        button.setText(label);
        button.setOnClickListener(view -> {
            if (busy) return;
            try { action.run(); }
            catch (Exception failure) { status(failure.getMessage()); }
        });
        return button;
    }

    private void status(String detail) {
        message.setText(detail == null ? "Action unavailable." : detail);
        message.setVisibility(message.length() == 0 ? android.view.View.GONE : android.view.View.VISIBLE);
    }
    private void run(Operation action) {
        busy = true;
        worker.execute(() -> {
            String result;
            try { result = action.run(); }
            catch (Exception failure) { result = failure.getMessage(); }
            String detail = result;
            runOnUiThread(() -> {
                busy = false;
                if (detail != null) status(detail);
            });
        });
    }

    private static void mark(String value) { Log.i("AgusPreview", value); }
    interface Click { void run() throws Exception; }
    interface Operation { String run() throws Exception; }

    @Override protected void onDestroy() {
        worker.shutdownNow();
        super.onDestroy();
    }
}
