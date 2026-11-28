package app.agus.runtime.preview;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageInstaller;
import android.util.Log;

public class PackageResult extends BroadcastReceiver {
    record Confirmation(Intent intent, boolean install) {}
    static volatile Confirmation confirmation;

    @Override public void onReceive(Context context, Intent intent) {
        if (!ProfileAdmin.ownsProfile(context)) return;
        int status = intent.getIntExtra(PackageInstaller.EXTRA_STATUS, PackageInstaller.STATUS_FAILURE);
        String action = intent.getAction();
        boolean install = "install".equals(action);
        var work = RuntimeState.live;
        if (status == PackageInstaller.STATUS_PENDING_USER_ACTION) {
            Intent pending = intent.getParcelableExtra(Intent.EXTRA_INTENT, Intent.class);
            if (install && (work == null || !work.eligible())) {
                if (work != null) work.stop();
            } else if (pending != null) {
                confirmation = new Confirmation(pending, install);
            }
            return;
        }
        if (confirmation != null && confirmation.install() == install) confirmation = null;
        if (install) {
            RuntimeState.finishInstall(context, intent.getIntExtra(PackageInstaller.EXTRA_SESSION_ID, -1));
            ProfileAdmin.restrictInstalls(context, true);
            if (work != null && !work.eligible()) work.stop();
        }
        Log.i("AgusPreview", action + "_status_" + status);
    }
}
