package app.agus.companion;

import android.app.ActivityManager;
import android.app.KeyguardManager;
import android.app.admin.DevicePolicyManager;
import android.content.Context;
import android.content.Intent;
import android.content.IntentFilter;
import android.content.pm.PackageManager;
import android.net.ConnectivityManager;
import android.net.NetworkCapabilities;
import android.os.BatteryManager;
import android.os.Build;
import android.os.UserManager;
import android.provider.Settings;
import android.security.keystore.KeyGenParameterSpec;
import android.security.keystore.KeyProperties;
import android.util.Base64;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.security.KeyPairGenerator;
import java.security.KeyStore;
import java.security.PrivateKey;
import java.security.Signature;
import org.json.JSONException;
import org.json.JSONObject;

final class PhoneRegistration {
    private static final long MIB = 1024 * 1024;

    static JSONObject specifications(Context context) throws JSONException {
        JSONObject data = new JSONObject();
        text(data, "manufacturer", Build.MANUFACTURER);
        text(data, "model", Build.MODEL);
        text(data, "deviceName", Settings.Global.getString(context.getContentResolver(), Settings.Global.DEVICE_NAME));
        text(data, "androidVersion", Build.VERSION.RELEASE);
        if (Build.VERSION.SDK_INT >= 31) text(data, "processor", Build.SOC_MODEL);
        if (Build.SUPPORTED_ABIS.length > 0) text(data, "architecture", Build.SUPPORTED_ABIS[0]);
        data.put("cores", Runtime.getRuntime().availableProcessors());
        data.put("apiLevel", Build.VERSION.SDK_INT);
        var memory = new ActivityManager.MemoryInfo();
        context.getSystemService(ActivityManager.class).getMemoryInfo(memory);
        data.put("ramMiB", memory.totalMem / MIB).put("availableMiB", context.getFilesDir().getUsableSpace() / MIB);
        Intent battery = context.registerReceiver(null, new IntentFilter(Intent.ACTION_BATTERY_CHANGED));
        if (battery != null) {
            int level = battery.getIntExtra(BatteryManager.EXTRA_LEVEL, -1);
            int scale = battery.getIntExtra(BatteryManager.EXTRA_SCALE, 0);
            if (level >= 0 && scale > 0) data.put("batteryPercent", Math.min(100, level * 100 / scale));
            data.put("charging", battery.getIntExtra(BatteryManager.EXTRA_PLUGGED, 0) != 0);
        }
        var network = context.getSystemService(ConnectivityManager.class);
        var capabilities = network.getNetworkCapabilities(network.getActiveNetwork());
        text(data, "network", capabilities == null ? "Offline"
            : capabilities.hasTransport(NetworkCapabilities.TRANSPORT_WIFI) ? "Wi-Fi"
            : capabilities.hasTransport(NetworkCapabilities.TRANSPORT_CELLULAR) ? "Mobile data"
            : capabilities.hasTransport(NetworkCapabilities.TRANSPORT_ETHERNET) ? "Ethernet" : "Connected");
        var policy = context.getSystemService(DevicePolicyManager.class);
        var users = context.getSystemService(UserManager.class);
        data.put("secureLock", context.getSystemService(KeyguardManager.class).isDeviceSecure());
        data.put("managedProfiles", context.getPackageManager().hasSystemFeature(PackageManager.FEATURE_MANAGED_USERS));
        data.put("existingProfile", users.getUserProfiles().size() > 1 || users.isManagedProfile());
        data.put("canCreateProfile", policy != null &&
            policy.isProvisioningAllowed(DevicePolicyManager.ACTION_PROVISION_MANAGED_PROFILE));
        return data;
    }

    private static void text(JSONObject data, String key, String value) throws JSONException {
        if (value == null || "unknown".equalsIgnoreCase(value)) return;
        String clean = value.replaceAll("[\\p{Cntrl}]", " ").trim();
        if (!clean.isEmpty()) data.put(key, clean.substring(0, Math.min(clean.length(), 120)));
    }

    static JSONObject register(Context context, ApiClient api, String account, JSONObject specifications)
        throws IOException, JSONException {
        try {
            String alias = "agus-phone-" + account;
            KeyStore store = KeyStore.getInstance("AndroidKeyStore");
            store.load(null);
            if (!store.containsAlias(alias)) {
                KeyPairGenerator generator = KeyPairGenerator.getInstance(KeyProperties.KEY_ALGORITHM_EC, "AndroidKeyStore");
                generator.initialize(new KeyGenParameterSpec.Builder(alias, KeyProperties.PURPOSE_SIGN)
                    .setKeySize(256).setDigests(KeyProperties.DIGEST_SHA256).build());
                generator.generateKeyPair();
            }
            byte[] encoded = store.getCertificate(alias).getPublicKey().getEncoded();
            JSONObject challenge = api.post("/me/phone-enrollments", new JSONObject().put("publicKey", encode(encoded)));
            JSONObject binding = challenge.getJSONObject("binding");
            if (!account.equals(binding.optString("account"))
                || !"agus.phone.registration.v1".equals(binding.optString("purpose"))) {
                throw new IOException("Registration challenge belongs to another account.");
            }
            Signature signer = Signature.getInstance("SHA256withECDSA");
            signer.initSign((PrivateKey) store.getKey(alias, null));
            byte[] payload = binding.toString().getBytes(StandardCharsets.UTF_8);
            signer.update(payload);
            return api.post(ProviderApi.item("/me/phone-enrollments", challenge.getString("id")) + "/complete",
                new JSONObject().put("proof", new JSONObject().put("payload", encode(payload))
                    .put("signature", encode(signer.sign()))).put("specifications", specifications));
        } catch (java.security.GeneralSecurityException failure) {
            throw new IOException("Android could not create a secure installation key.", failure);
        }
    }

    private static String encode(byte[] value) { return Base64.encodeToString(value, Base64.NO_WRAP); }
}
