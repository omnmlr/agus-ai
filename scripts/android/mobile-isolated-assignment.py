"""Exercise the integrated work-profile controller and a reviewed signed fixture on an Android emulator."""
import json
import os
from pathlib import Path
import sys

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "product-preview"))
import android as ui

ui.APP = "app.agus.companion"

def ident(name):
    return f"{ui.APP}:id/{name}"

def open_app(profile):
    result = ui.adb("shell", "am", "start", "-W", "--user", profile, "-n", ui.APP + "/.MainActivity")
    if "Error" in result:
        raise AssertionError(result)

def contains(text):
    return any(text in node.get("text", "") for node in ui.tree().iter("node"))

def run():
    ui.adb("uninstall", ui.APP)
    ui.adb("reverse", "tcp:18765", "tcp:18765")
    ui.adb("install", os.environ["AGUS_COMPANION_APK"], timeout=60)
    open_app("0")
    ui.tap(ident("welcome_get_started"))
    ui.tap(ident("auth_use_password"))
    for field, value in [("origin", "http://127.0.0.1:18765"), ("email", "reviewer@example.invalid"),
                         ("password", "DisposablePilotPassword123")]:
        ui.fill(ident("auth_" + field), value)
    ui.tap(ident("auth_sign_in"))
    ui.tap(ident("open_enrollment"))
    ui.tap("Register this phone")
    ui.until(lambda: contains("Registered as"), "Phone registration did not finish")
    ui.tap("Set up or open isolated mode")
    ui.tap("Set up isolated mode")
    approvals = []

    def provision():
        selected = ui.touch({"accept & continue", "next", "got it"})
        if selected:
            approvals.append(selected)
        return ui.user() if "next" in approvals else None

    profile = ui.until(provision, "Android work-profile approval did not finish", 130)
    assert "accept & continue" in approvals
    open_app(profile)
    ui.record("Android provisioned a Work copy of the same AGUS package with visible system consent")

    ui.fill("Account email", "reviewer@example.invalid")
    ui.fill("Password", "DisposablePilotPassword123")
    ui.tap("Sign in to AGUS")
    ui.expect("PROFILE_PERSON_AUTHENTICATED")
    ui.tap("Qualify for reviewed app checks")
    ui.expect("PROFILE_RUNTIME_ENROLLED")
    ui.tap("Enable stop notification")
    ui.tap("Allow", scroll=False)
    ui.tap("Make myself available")
    ui.expect("PROFILE_WINDOW_OPEN")
    ui.tap("Find eligible assignments")
    ui.tap("Accept reviewed assignment")
    ui.tap("Authorize", scroll=False)
    ui.expect("PROFILE_LEASE_CLAIMED")
    ui.tap("Allow this test to install")
    ui.tap("Allow from this source", scroll=False)
    ui.adb("shell", "input", "keyevent", "KEYCODE_BACK")
    ui.tap("Prepare reviewed app")
    ui.confirm_action("install_status_0", 1, {"review android confirmation", "install", "ok"})
    assert ui.package_present(profile) and not ui.package_present("0")
    ui.tap("Start app check")
    ui.expect("PROFILE_REPORT_VERIFIED")
    ui.tap("Remove test app")
    ui.confirm_action("remove_status_0", 1, {"review android confirmation", "uninstall", "ok"})
    ui.until(lambda: not ui.package_present(profile), "Fixture remains installed")
    ui.tap("Confirm clean profile")
    ui.expect("PROFILE_CLEANED")
    ui.tap("Find eligible assignments")
    ui.tap("Review and submit result")
    ui.tap("Submit", scroll=False)
    ui.expect("PERSON_SUBMISSION_SAVED")
    ui.record("Accepted, approved, ran and removed the signed cooperative fixture in Work, then submitted its verified result")
    ui.tap("Remove isolated mode")
    ui.tap("Remove profile", scroll=False)
    ui.until(lambda: ui.user() is None, "Isolated mode did not remove its profile")
    open_app("0")
    assert not ui.package_present("0")
    ui.record("Removed the managed profile and returned to personal AGUS")

if __name__ == "__main__":
    try:
        run()
    except Exception:
        print([node.get("text") for node in ui.tree().iter("node") if node.get("text")], flush=True)
        print(ui.adb("logcat", "-d", "-t", "600", "-s", "AndroidRuntime:E", "AgusPreview:I", "*:S"), flush=True)
        raise
    finally:
        (ui.OUT / "isolated-checks.json").write_text(json.dumps(ui.marks, indent=2) + "\n")
