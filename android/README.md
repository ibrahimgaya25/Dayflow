# DayFlow for Android

The Android build packages the same DayFlow HTML, CSS, and JavaScript served by GitHub Pages. It includes the fonts and icons for offline use. The build substitutes Android notification and backup controls where the browser relies on Web Push or browser file downloads.

Build with Node.js, JDK 17 or later, Android SDK Platform 35, and Build Tools 35.0.0. Set `ANDROID_SDK_ROOT` and `JAVA_HOME`, then run `bash android/build.sh`. GitHub Actions can also produce a test APK.

The build uses package ID `com.dayflow.android`. The default test signer can install the APK for sideload testing. CI creates a new test key on a clean runner, so independent CI builds cannot update each other. For consistent updates, keep a stable keystore outside the repository and provide `DAYFLOW_KEYSTORE`, `DAYFLOW_KEY_ALIAS`, `DAYFLOW_STORE_PASSWORD`, and `DAYFLOW_KEY_PASSWORD` to the build.

In DayFlow Settings, enable Android notifications and allow precise timing if Android offers it. Reminders use Android alarms. Android can delay alarms without precise timing permission or suppress them after a force stop until the app is reopened. The daily summary schedules 31 days ahead and refreshes when the app opens or tasks change.

To move tasks from the website, export a DayFlow backup from the website and import it in the Android app. Both clients use the same backup format.
