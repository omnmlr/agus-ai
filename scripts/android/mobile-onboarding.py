"""Verify real account phone registration and zero earnings with an Android fixture."""
import json
import os
from pathlib import Path
import subprocess
import sys

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "product-preview"))
import android as ui

ui.APP = "app.agus.companion"
ui.OUT.mkdir(parents=True, exist_ok=True)

def ident(name):
    return f"{ui.APP}:id/{name}"

def expect(text):
    ui.until(lambda: any(text in node.get("text", "") for node in ui.tree().iter("node")), "Missing " + text)

def capture(name):
    (ui.OUT / (name + ".png")).write_bytes(subprocess.check_output(
        [ui.ADB, "-s", "emulator-5554", "exec-out", "screencap", "-p"], timeout=20))

def back():
    ui.adb("shell", "input", "keyevent", "4")

def run():
    ui.adb("shell", "input", "keyevent", "82")
    ui.adb("shell", "wm", "size", "400x890")
    ui.adb("shell", "wm", "density", "160")
    ui.adb("reverse", "tcp:18768", "tcp:18768")
    ui.adb("install", os.environ["AGUS_COMPANION_APK"], timeout=60)
    fixture = Path(__file__).with_name("companion-review-fixture.mjs")
    subprocess.run(["node", str(fixture), "register"], check=True)
    ui.adb("shell", "am", "start", "-W", "-n", ui.APP + "/.MainActivity")
    ui.tap(ident("welcome_get_started"))
    ui.tap(ident("auth_use_password"))
    for field, value in [("origin", "http://127.0.0.1:18768"), ("email", "reviewer@example.invalid"),
                         ("password", "CompanionReviewOnly123")]:
        ui.fill(ident("auth_" + field), value)
    ui.tap(ident("auth_sign_in"))
    ui.tap(ident("open_enrollment"))
    expect("Model")
    expect("Architecture")
    capture("phone-specifications")
    ui.tap("Register this phone")
    ui.until(lambda: any("Registered as" in node.get("text", "") for node in ui.tree().iter("node")),
             "Phone registration did not finish")
    ui.record("Registered an Android Keystore installation on the authenticated account with no runner")
    ui.tap("Set up or open isolated mode")
    expect("Set up isolated mode")
    capture("public-demo-work-profile")
    ui.record("The public release offers managed-profile setup on the supported Android 15 emulator")
    back()
    ui.tap("My devices")
    ui.tap("Rename phone")
    ui.adb("shell", "input", "keyevent", "KEYCODE_MOVE_END")
    ui.adb("shell", "input", "text", "%sChecked")
    ui.tap("Save", scroll=False)
    expect("Checked")
    ui.record("Renamed phone through authenticated API")
    ui.tap("Unregister phone")
    ui.tap("Unregister", scroll=False)
    expect("No phones registered yet")
    ui.record("Unregistered the phone")
    back()
    ui.tap(ident("tab_earnings"))
    expect("0 USDC")
    ui.tap("30 days")
    expect("0 USDC")
    capture("zero-earnings")
    ui.record("Rendered account zero earnings and switched period without an enrolled device")

if __name__ == "__main__":
    try:
        run()
    except Exception:
        print([node.get("text") for node in ui.tree().iter("node") if node.get("text")], flush=True)
        print(ui.adb("logcat", "-d", "-t", "300", "-s", "AndroidRuntime:E", "*:S"), flush=True)
        raise
    finally:
        (ui.OUT / "mobile-checks.json").write_text(json.dumps(ui.marks, indent=2))
