// Load environment variables
require('dotenv').config();

// Set environment based on build type
// Allow development mode for debug builds
if (!process.env.APP_ENV) {
  process.env.APP_ENV = process.env.NODE_ENV || 'development';
}
if (!process.env.NODE_ENV) {
  process.env.NODE_ENV = 'development';
}

// Guard: fail the build loudly when required client config is absent.
//
// Build time is the right place for this. These values are read at runtime by
// config/secrets.ts, which deliberately does NOT throw — a module-scope throw
// there would blank the screen before React mounts, with no ErrorBoundary and
// no Sentry event. Catching it here means a misconfigured build cannot be
// produced in the first place.
//
// Note EXPO_PUBLIC_ prefixes: only prefixed variables are inlined into the JS
// bundle. A non-prefixed variable is visible to this file but invisible to the
// app, which is exactly the trap that shipped an unusable Supabase config.
const REQUIRED_CLIENT_ENV = [
  ['EXPO_PUBLIC_SUPABASE_URL', 'Supabase project URL, e.g. https://<ref>.supabase.co'],
  ['EXPO_PUBLIC_SUPABASE_ANON_KEY', 'Supabase anon (publishable) key'],
  ['EXPO_PUBLIC_RAZORPAY_KEY_ID', 'Razorpay key id (rzp_live_… / rzp_test_…)'],
];

const missingClientEnv = REQUIRED_CLIENT_ENV.filter(([name]) => !process.env[name]);
if (missingClientEnv.length > 0) {
  throw new Error(
    'Missing required client configuration:\n' +
      missingClientEnv.map(([name, desc]) => `  - ${name}  (${desc})`).join('\n') +
      '\n\nAdd these to your .env file or EAS secrets before building.'
  );
}

// Guard: a secret must never be published to the client bundle. Anything with an
// EXPO_PUBLIC_ prefix is inlined by Metro as a string literal and is trivially
// recoverable from a shipped APK, so holding a provider credential this way is
// equivalent to publishing it.
//
// These are always secrets and are never acceptable in a client build.
const FORBIDDEN_CLIENT_ENV = [
  'EXPO_PUBLIC_RAZORPAY_KEY_SECRET',
  'EXPO_PUBLIC_AZURE_CLIENT_SECRET',
];

// Migration complete: every one of these now reaches its provider through a
// Supabase Edge Function that holds the credential server-side, so their presence
// in a client build is a regression rather than a requirement. Enforced.
const ENFORCE_MIGRATING_SECRETS = true;
const MIGRATING_CLIENT_ENV = [
  // -> ai-chat / ai-translate / ai-ocr edge functions (AWS_* function secrets)
  'EXPO_PUBLIC_AWS_ACCESS_KEY_ID',
  'EXPO_PUBLIC_AWS_SECRET_ACCESS_KEY',
  'EXPO_PUBLIC_AWS_BEDROCK_API_KEY',
  // -> notify-order-whatsapp edge function (AUTHKEY_API_KEY function secret)
  'EXPO_PUBLIC_AUTHKEY_API_KEY',
  'EXPO_PUBLIC_WHATSAPP_ACCESS_TOKEN',
  // -> ai-ocr edge function (AWS Textract)
  'EXPO_PUBLIC_GOOGLE_CLOUD_API_KEY',
  // Azure was removed entirely in favour of AWS.
  'EXPO_PUBLIC_AZURE_TRANSLATOR_KEY',
  'EXPO_PUBLIC_AZURE_COMPUTER_VISION_KEY',
  'EXPO_PUBLIC_AZURE_SPEECH_KEY',
  'EXPO_PUBLIC_AZURE_FOUNDRY_KEY',
  'EXPO_PUBLIC_AZURE_AI_API_KEY',
  'EXPO_PUBLIC_AZURE_OPENAI_API_KEY',
];

const describeLeak = (names) =>
  names.map((name) => `  - ${name}`).join('\n') +
  '\n\nRemove these from .env / EAS secrets. Server-side credentials belong in ' +
  'Supabase Edge Function secrets and must be reached through a proxy function.';

const publishedSecrets = FORBIDDEN_CLIENT_ENV.filter((name) => !!process.env[name]);
if (publishedSecrets.length > 0) {
  throw new Error(
    'Refusing to build: these secrets would be inlined into the JS bundle and ' +
      'are recoverable from the shipped app:\n' +
      describeLeak(publishedSecrets)
  );
}

const migratingSecrets = MIGRATING_CLIENT_ENV.filter((name) => !!process.env[name]);
if (migratingSecrets.length > 0) {
  const message =
    'These credentials will be inlined into the JS bundle and are recoverable ' +
    'from the shipped app:\n' +
    describeLeak(migratingSecrets);
  if (ENFORCE_MIGRATING_SECRETS) {
    throw new Error('Refusing to build: ' + message);
  }
  console.warn('\n[app.config] SECURITY WARNING: ' + message + '\n');
}

// Over-the-air updates.
//
// Updates are served from our own infrastructure (S3 + CloudFront + a Lambda that
// implements the Expo Updates protocol) rather than EAS Update. Two reasons:
// end-to-end code signing is gated behind EAS's $199/mo Production plan, and this
// app already has an AWS account for Bedrock/Textract, so the marginal cost is a
// bucket and a distribution.
//
// EXPO_UPDATE_URL is intentionally optional. Until the AWS side is provisioned it
// is unset, and updates stay disabled so builds keep working exactly as before.
// Setting it is the single switch that turns OTA on — no code change required.
//
// Note this is read by `expo-updates configuration:syncnative`, which writes the
// values into android/app/src/main/AndroidManifest.xml and res/values/strings.xml.
// This project builds from a committed android/ directory and does not run
// `expo prebuild`, so syncnative is how app config reaches the native project.
const updateUrl = process.env.EXPO_UPDATE_URL;
const updatesEnabled = !!updateUrl;

if (!updatesEnabled) {
  console.warn(
    '\n[app.config] EXPO_UPDATE_URL is not set — over-the-air updates are DISABLED ' +
      'for this build. Shipping JS changes will require a full store release.\n'
  );
}

// Code signing for updates.
//
// This is coupled to updatesEnabled on purpose: if OTA is on, signing is
// mandatory. An unsigned update channel means whoever can write to the S3 bucket
// or the Lambda can execute arbitrary JavaScript inside every installed app, with
// no store review in the path. For an app that takes payments that is not an
// acceptable default, so a missing certificate is a hard build failure rather than
// a silent downgrade to unsigned.
//
// The certificate is public — expo-updates inlines its PEM contents into
// AndroidManifest.xml, so it ships inside the APK regardless — and is committed.
// The private key is not: it lives in AWS Secrets Manager and is read only by the
// manifest Lambda.
//
// keyid and alg must match what the server sends in the expo-signature header.
// 'main' and 'rsa-v1_5-sha256' are what `expo-updates codesigning:configure`
// defaults to, and what infra/lambda/manifest is configured with.
const CODE_SIGNING_CERTIFICATE_PATH = './certs/code-signing/certificate.pem';

function resolveCodeSigning() {
  if (!updatesEnabled) {
    return null;
  }

  const fs = require('fs');
  const path = require('path');
  const absolute = path.join(__dirname, CODE_SIGNING_CERTIFICATE_PATH);

  if (!fs.existsSync(absolute)) {
    throw new Error(
      'Refusing to build with over-the-air updates enabled but no code signing ' +
        `certificate.\n\n  expected: ${absolute}\n\n` +
        'Without it, any write access to the update bucket becomes arbitrary code ' +
        'execution on every installed app.\n\n' +
        'Generate a keypair with:\n' +
        '  node node_modules/expo-updates/bin/cli.js codesigning:generate \\\n' +
        '    --key-output-directory certs/code-signing \\\n' +
        '    --certificate-output-directory certs/code-signing \\\n' +
        '    --certificate-validity-duration-years 10 \\\n' +
        '    --certificate-common-name "Dukaaon"\n\n' +
        'The certificate is committed; the private key goes to Secrets Manager. ' +
        'See infra/README.md.'
    );
  }

  return {
    codeSigningCertificate: CODE_SIGNING_CERTIFICATE_PATH,
    codeSigningMetadata: {
      keyid: 'main',
      alg: 'rsa-v1_5-sha256',
    },
  };
}

const codeSigning = resolveCodeSigning();

// Expo configuration
const expoConfig = {
  name: "dukaaon",
  slug: "dukaaon",
  version: "1.1.0",
  updates: {
    enabled: updatesEnabled,
    // `url` must be absent rather than undefined when disabled, otherwise the
    // native sync writes an empty EXPO_UPDATE_URL that the client then tries to
    // fetch from.
    ...(updatesEnabled ? { url: updateUrl } : {}),
    // Check on launch, but never block the splash screen waiting for the network.
    // A downloaded update is applied on the *next* launch; the app decides when to
    // prompt-and-reload rather than reloading under the user mid-task.
    checkAutomatically: 'ON_LOAD',
    fallbackToCacheTimeout: 0,
    // Present only when updates are enabled — see resolveCodeSigning above.
    ...(codeSigning ?? {}),
  },
  // Fingerprint policy, not a hand-maintained version string. The fingerprint is a
  // hash of the native layer (dependencies, native project files, config), so an
  // update physically cannot be served to a binary whose native code differs.
  // Given how much native surface this app carries (Firebase, Razorpay, maps,
  // voice), that guard is what makes OTA safe rather than a way to brick installs.
  runtimeVersion: {
    policy: 'fingerprint',
  },
  // Portrait only: layouts are built for a phone held upright (header + nav fill a landscape screen).
  orientation: "portrait",
  icon: "./assets/icon.png",
  userInterfaceStyle: "light",
  scheme: "dukaaon",
  splash: {
    image: "./assets/splash.png",
    resizeMode: "contain",
    backgroundColor: "#ffffff"
  },
  // Only bundle essential assets, exclude large files that can be loaded from CDN
  // Excluded: products/*.jpg (use CDN), wholesalers/*.jpg (use CDN), large logos
  assetBundlePatterns: [
    "assets/icon.png",
    "assets/adaptive-icon.png",
    "assets/splash.png",
    "assets/images/logo.png",
    "assets/images/categories/*.png",
    "assets/images/placeholder.png"
    // Note: product images and wholesaler images should be loaded from CDN, not bundled
  ],
  owner: "nithinv16",
  ios: {
    supportsTablet: true,
    bundleIdentifier: "com.dukaaon.app",
    infoPlist: {
      NSMicrophoneUsageDescription: "This app needs access to microphone for voice search and AI ordering functionality",
      NSSpeechRecognitionUsageDescription: "This app needs speech recognition for AI voice ordering",
      // Enable UPI app queries for iOS to allow direct app redirection
      LSApplicationQueriesSchemes: [
        "tez",        // Google Pay
        "phonepe",    // PhonePe
        "paytmmp",    // Paytm
        "bhim",       // BHIM
        "credpay",    // CRED UPI
      ]
    }
  },
  android: {
    adaptiveIcon: {
      foregroundImage: "./assets/adaptive-icon.png",
      backgroundColor: "#ffffff"
    },
    package: "com.sixn8.dukaaon",
    versionCode: 524,
    // Google Play policy (Dec 2026): no broad photo/video permissions. The gallery
    // uses the system photo picker, which needs none on Android 13+.
    blockedPermissions: [
      "android.permission.READ_MEDIA_IMAGES",
      "android.permission.READ_MEDIA_VIDEO",
    ],
    permissions: [
      "CAMERA",
      "WRITE_EXTERNAL_STORAGE",
      "READ_EXTERNAL_STORAGE",
      "INTERNET",
      "ACCESS_FINE_LOCATION",
      "ACCESS_COARSE_LOCATION",
      "RECORD_AUDIO",
      "FOREGROUND_SERVICE",
      "FOREGROUND_SERVICE_DATA_SYNC",
      "FOREGROUND_SERVICE_LOCATION",
      "FOREGROUND_SERVICE_MICROPHONE"
    ],
    googleServicesFile: "./google-services.json",
    config: {
      googleMobileAdsAppId: process.env.GOOGLE_MOBILE_ADS_APP_ID,
      googleMaps: {
        apiKey: process.env.GOOGLE_MAPS_API_KEY
      }
    },
    // Add queries for UPI apps to enable direct app redirection
    queries: [
      {
        package: ["com.google.android.apps.nbu.paisa.user"], // Google Pay
      },
      {
        package: ["com.phonepe.app"], // PhonePe
      },
      {
        package: ["net.one97.paytm"], // Paytm
      },
      {
        package: ["in.org.npci.upiapp"], // BHIM
      },
      {
        intent: [
          {
            action: "android.intent.action.SEND",
          },
        ],
      },
    ],
    intentFilters: [
      {
        action: "VIEW",
        autoVerify: true,
        data: [
          {
            scheme: "dukaaon"
          }
        ],
        category: ["BROWSABLE", "DEFAULT"]
      },
      {
        action: "android.intent.action.GET_CONTENT",
        category: ["DEFAULT", "OPENABLE"],
        data: [
          {
            mimeType: "image/*"
          }
        ]
      },
      {
        action: "android.intent.action.PICK",
        category: ["DEFAULT"],
        data: [
          {
            mimeType: "image/*"
          }
        ]
      }
    ]
  },
  web: {
    favicon: "./assets/favicon.png"
  },
  plugins: [
    "./app.plugin.js",
    [
      "expo-image-picker",
      {
        "photosPermission": "The app accesses your photos to let you share them.",
        "cameraPermission": "The app accesses your camera to let you take photos.",
        "microphonePermission": "This app needs access to your microphone for video recording."
      }
    ],
    [
      "expo-av",
      {
        "microphonePermission": "This app needs access to your microphone for voice search and AI ordering."
      }
    ],
    [
      "expo-build-properties",
      {
        "android": {
          "compileSdkVersion": 36,
          "targetSdkVersion": 36,
          "buildToolsVersion": "36.0.0",
          "kotlinVersion": "1.9.25",
          // NDK version 26.1+ required for 16 KB page size support (Android 15+)
          // This is critical for Google Play compatibility starting November 1, 2025
          "ndkVersion": "26.1.10909125",
          "enableProguardInReleaseBuilds": true,
          "enableSeparateBuildPerCPUArchitecture": true,
          "enableShrinkResourcesInReleaseBuilds": true,
          "packagingOptions": {
            "pickFirst": [
              "**/libc++_shared.so",
              "**/libjsc.so"
            ],
            "exclude": [
              "**/com/android/support/**"
            ]
          },
          "manifestPlaceholders": {
            "enableEdgeToEdge": "true"
          },
          "proguardFiles": [
            "proguard-android-optimize.txt",
            "proguard-rules.pro"
          ],
          // Note: applyScript and gradleScriptPaths can cause plugin conflicts
          // Only use if absolutely necessary and ensure scripts don't apply plugins
          // "applyScript": [
          //   "eas-nuclear-exclusions.gradle"
          // ],
          // "gradleScriptPaths": [
          //   "./android/eas-ultimate-fix.gradle"
          // ],
          gradleProperties: {
            "android.useAndroidX": "true",
            "android.enableJetifier": "false",
            "android.suppressUnsupportedCompileSdk": "35",
            "android.forceResolveConflicts": "true",
            "android.excludeGroups": "com.android.support",
            "android.dependency.excludeGroups": "com.android.support",
            "android.dependency.forceReplace": "true",
            "android.dependency.failOnConflict": "true",
            "android.dependency.rejectSupportLibraries": "true",
            "android.forceAndroidXOnly": "true",
            "android.rejectSupportLibraries": "true",
            "android.enableStrictDependencyChecking": "true",
            "android.enableResourceNamespacing": "true",
            "android.nonTransitiveRClass": "true",
            "android.overridePathCheck": "true",
            "android.suppressUnsupportedOptionWarnings": "true",
            // 16 KB page size support - Required for Google Play compatibility starting November 1, 2025
            "android.enableNativeLibraryAlignment": "true",
            "android.bundle.nativeLibsAlignment": "16384",
            "android.bundle.zipalign.enabled": "true",
            "android.bundle.zipalign.alignment": "16384"
          },
          "buildTypes": {
            "release": {
              "minifyEnabled": true,
              "shrinkResources": true
            }
          }
        }
      }
    ],

    "expo-router",
    "expo-splash-screen",
    [
      "@react-native-firebase/app",
      {
        "android_package_name": "com.sixn8.dukaaon"
      }
    ],
    [
      "@react-native-firebase/messaging",
      {
        "android_package_name": "com.sixn8.dukaaon",
        "notification": {
          "icon": "./assets/icon.png",
          "color": "#FF7D00"
        }
      }
    ]
  ],
  extra: {
    eas: {
      projectId: "901fe813-2538-4174-82e8-0dec810541a4"
    },
    // AWS credentials are deliberately absent.
    //
    // `extra` is published in the app manifest and is readable from the installed
    // app, so putting an IAM access key or secret here leaks it just as surely as
    // an EXPO_PUBLIC_ variable does. All AWS access now goes through the
    // ai-translate / ai-ocr / ai-chat edge functions, which hold credentials in
    // Supabase function secrets.
    // Supabase Configuration
    supabaseUrl: process.env.EXPO_PUBLIC_SUPABASE_URL,
    supabaseAnonKey: process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY,
    // Google Maps Configuration
    googleMapsApiKey: process.env.EXPO_PUBLIC_GOOGLE_MAPS_API_KEY,
    // Firebase config moved to extra
    firebaseApiKey: process.env.FIREBASE_API_KEY,
    firebaseAuthDomain: process.env.FIREBASE_AUTH_DOMAIN || "dukaaon.firebaseapp.com",
    firebaseProjectId: process.env.FIREBASE_PROJECT_ID || "dukaaon",
    firebaseStorageBucket: process.env.FIREBASE_STORAGE_BUCKET || "dukaaon.firebasestorage.app",
    firebaseMessagingSenderId: process.env.FIREBASE_MESSAGING_SENDER_ID || "65500862893",
    firebaseAppId: process.env.FIREBASE_APP_ID || "1:65500862893:android:6a09ec9c33c6d77924",
    firebaseSHA1: "7F:F7:22:7E:85:44:45:6B:5A:53:63:18:AF:D1:DD:5D",
    firebaseSHA256: "99:21:9E:F9:6E:B3:A7:12:CB:49:42:C0:55:77:FE:D8:C3:1E:A0:0",
    // Add phone auth settings
    firebasePhoneAuthSettings: {
      defaultCountry: "IN",
      defaultNationalNumber: "",
      loginHint: ""
    },
    // AI Ordering Configuration
    aiOrdering: {
      enabled: true,
      speechRecognition: {
        provider: 'native',
        language: 'en-IN'
      }
    },
    // Razorpay Configuration — key id only. The key secret lives in Supabase
    // function secrets and is used solely by the razorpay edge functions.
    EXPO_PUBLIC_RAZORPAY_KEY_ID: process.env.EXPO_PUBLIC_RAZORPAY_KEY_ID
    // The AuthKey API key was removed from `extra`. It was published here with a
    // live key as the default, so it shipped in the manifest even when the env
    // var was unset. WhatsApp sending is now server-side in the
    // notify-order-whatsapp edge function, which also means the client can no
    // longer choose the recipient of a message.
  }
};

// Export the Expo configuration
module.exports = expoConfig;

// Add hooks outside of the Expo config object
module.exports.hooks = {
  postInstall: './prepare-for-eas.js',
};
