package com.dayflow.android;

import android.app.*;
import android.content.*;
import android.os.Build;
import org.json.*;

public final class Reminders extends BroadcastReceiver {
    private static final String ALARM = "com.dayflow.android.NEXT_REMINDER";
    private static final String CHANNEL = "dayflow-reminders";
    private static final long GRACE = 10 * 60 * 1000;

    private static SharedPreferences prefs(Context context) {
        return context.getSharedPreferences("dayflow-reminders", Context.MODE_PRIVATE);
    }
    private static PendingIntent alarm(Context context) {
        return PendingIntent.getBroadcast(context, 1, new Intent(context, Reminders.class).setAction(ALARM),
            PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT);
    }
    static boolean exact(Context context) {
        return Build.VERSION.SDK_INT < 31 || context.getSystemService(AlarmManager.class).canScheduleExactAlarms();
    }
    static synchronized void save(Context context, String json) {
        if (json == null || json.length() > 1000000) return;
        if (json.equals(prefs(context).getString("jobs", "[]"))) return;
        try {
            JSONArray jobs = new JSONArray(json);
            if (jobs.length() > 1000) return;
            prefs(context).edit().putString("jobs", json).commit();
            arm(context);
        } catch (JSONException ignored) { }
    }
    static synchronized void test(Context context) {
        prefs(context).edit().putLong("test", System.currentTimeMillis() + 20000).commit();
        arm(context);
    }
    static synchronized void arm(Context context) {
        SharedPreferences prefs = prefs(context);
        long next = prefs.getLong("test", Long.MAX_VALUE);
        long cutoff = System.currentTimeMillis() - GRACE;
        JSONArray jobs = jobs(prefs);
        for (int i = 0; i < jobs.length(); i++) {
            JSONObject job = jobs.optJSONObject(i);
            if (job == null) continue;
            long at = job.optLong("at", 0);
            if (at >= cutoff) next = Math.min(next, at);
        }
        AlarmManager manager = context.getSystemService(AlarmManager.class);
        PendingIntent pending = alarm(context);
        if (next == Long.MAX_VALUE) { manager.cancel(pending); return; }
        long trigger = Math.max(next, System.currentTimeMillis() + 250);
        if (exact(context)) {
            try { manager.setExactAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, trigger, pending); return; }
            catch (SecurityException ignored) { }
        }
        manager.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, trigger, pending);
    }
    private static JSONArray jobs(SharedPreferences prefs) {
        try { return new JSONArray(prefs.getString("jobs", "[]")); }
        catch (JSONException error) { return new JSONArray(); }
    }
    @Override public void onReceive(Context context, Intent intent) {
        synchronized (Reminders.class) {
            if (!ALARM.equals(intent.getAction())) { arm(context); return; }
            SharedPreferences prefs = prefs(context);
            long now = System.currentTimeMillis();
            long test = prefs.getLong("test", Long.MAX_VALUE);
            SharedPreferences.Editor editor = prefs.edit();
            if (test <= now) {
                if (test >= now - GRACE) notify(context, "test", "test", 0);
                editor.remove("test");
            }
            JSONArray jobs = jobs(prefs), remaining = new JSONArray();
            for (int i = 0; i < jobs.length(); i++) {
                JSONObject job = jobs.optJSONObject(i);
                if (job == null) continue;
                long at = job.optLong("at", 0);
                if (at > now) remaining.put(job);
                else if (at >= now - GRACE) {
                    String id = job.optString("id");
                    String delivered = "delivered:" + id;
                    if (prefs.getLong(delivered, -1) != at) {
                        notify(context, id, job.optString("kind"), job.optInt("count"));
                        editor.putLong(delivered, at);
                    }
                }
            }
            for (java.util.Map.Entry<String, ?> entry : prefs.getAll().entrySet()) {
                if (entry.getKey().startsWith("delivered:") && entry.getValue() instanceof Long
                    && (Long) entry.getValue() < now - GRACE) editor.remove(entry.getKey());
            }
            editor.putString("jobs", remaining.toString()).commit();
            arm(context);
        }
    }
    private static void notify(Context context, String id, String kind, int count) {
        NotificationManager manager = context.getSystemService(NotificationManager.class);
        if (!manager.areNotificationsEnabled()) return;
        manager.createNotificationChannel(new NotificationChannel(CHANNEL, "DayFlow reminders", NotificationManager.IMPORTANCE_HIGH));
        String title, body = "Open DayFlow to see your plan.";
        String screen = "today";
        switch (kind) {
            case "summary":
                title = "Your DayFlow morning summary";
                body = "You have " + count + (count == 1 ? " task" : " tasks") + " planned today.";
                break;
            case "focus": title = "Focus session complete"; screen = "focus"; break;
            case "break": title = "Break over"; screen = "focus"; break;
            case "test": title = "DayFlow test reminder"; body = "Your phone received a DayFlow notification."; break;
            default: title = "A DayFlow task is due";
        }
        Intent open = new Intent(context, DayFlowActivity.class).putExtra("view", screen).addFlags(Intent.FLAG_ACTIVITY_CLEAR_TOP);
        int number = id.hashCode();
        PendingIntent click = PendingIntent.getActivity(context, number, open, PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT);
        Notification notice = new Notification.Builder(context, CHANNEL)
            .setSmallIcon(android.R.drawable.ic_lock_idle_alarm).setContentTitle(title).setContentText(body)
            .setContentIntent(click).setAutoCancel(true).setVisibility(Notification.VISIBILITY_PRIVATE).build();
        try { manager.notify("dayflow", number, notice); } catch (SecurityException ignored) { }
    }
}
