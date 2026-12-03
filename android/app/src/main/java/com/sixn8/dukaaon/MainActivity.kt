package com.sixn8.dukaaon
import expo.modules.splashscreen.SplashScreenManager
import androidx.activity.enableEdgeToEdge
import androidx.core.view.WindowCompat


import android.os.Build
import android.os.Bundle
import androidx.activity.OnBackPressedCallback
import android.content.pm.PackageManager
import androidx.core.content.ContextCompat
import com.facebook.react.modules.core.PermissionListener

import com.facebook.react.ReactActivity
import com.facebook.react.ReactActivityDelegate
import com.facebook.react.defaults.DefaultNewArchitectureEntryPoint.fabricEnabled
import com.facebook.react.defaults.DefaultReactActivityDelegate

import expo.modules.ReactActivityDelegateWrapper

class MainActivity : ReactActivity() {
  /**
   * Back for target SDK 36. Android 16+ no longer calls onBackPressed() (the
   * path React Native 0.79 uses), and the manifest opt-out is ignored on newer
   * Android, so Back closed the app from every screen. This callback sends Back
   * to React Native (BackHandler / navigation); when nothing in JS handles it,
   * React Native calls invokeDefaultOnBackPressed() below.
   */
  private val backCallback = object : OnBackPressedCallback(true) {
    override fun handleOnBackPressed() {
      if (!reactActivityDelegate.onBackPressed()) invokeDefaultOnBackPressed()
    }
  }

  override fun onCreate(savedInstanceState: Bundle?) {
    // Enable edge-to-edge for Android 15 compatibility
    enableEdgeToEdge()
    WindowCompat.setDecorFitsSystemWindows(window, false)
    // Set the theme to AppTheme BEFORE onCreate to support
    // coloring the background, status bar, and navigation bar.
    // This is required for expo-splash-screen.
    // setTheme(R.style.AppTheme);
    // @generated begin expo-splashscreen - expo prebuild (DO NOT MODIFY) sync-f3ff59a738c56c9a6119210cb55f0b613eb8b6af
    SplashScreenManager.registerOnActivity(this)
    // @generated end expo-splashscreen
    super.onCreate(null)
    onBackPressedDispatcher.addCallback(this, backCallback)
  }

  /**
   * React Native 0.79's ReactActivityDelegate only delivers a permission result
   * from onResume(). When every permission asked for is already granted, newer
   * Android answers without pausing the activity, so onResume() never runs and
   * the request hangs: the shop-photo camera never opened, and any
   * request*PermissionsAsync for a granted permission never resolved.
   * Answer those requests directly; anything not yet granted still goes to the
   * system dialog through React Native as before.
   */
  override fun requestPermissions(
      permissions: Array<String>,
      requestCode: Int,
      listener: PermissionListener?
  ) {
    val allGranted = permissions.isNotEmpty() && permissions.all {
      ContextCompat.checkSelfPermission(this, it) == PackageManager.PERMISSION_GRANTED
    }
    if (listener != null && allGranted) {
      val results = IntArray(permissions.size) { PackageManager.PERMISSION_GRANTED }
      window.decorView.post { listener.onRequestPermissionsResult(requestCode, permissions, results) }
      return
    }
    super.requestPermissions(permissions, requestCode, listener)
  }

  /**
   * Returns the name of the main component registered from JavaScript. This is used to schedule
   * rendering of the component.
   */
  override fun getMainComponentName(): String = "main"

  /**
   * Returns the instance of the [ReactActivityDelegate]. We use [DefaultReactActivityDelegate]
   * which allows you to enable New Architecture with a single boolean flags [fabricEnabled]
   */
  override fun createReactActivityDelegate(): ReactActivityDelegate {
    return ReactActivityDelegateWrapper(
          this,
          BuildConfig.IS_NEW_ARCHITECTURE_ENABLED,
          object : DefaultReactActivityDelegate(
              this,
              mainComponentName,
              fabricEnabled
          ){})
  }

  /**
    * Align the back button behavior with Android S
    * where moving root activities to background instead of finishing activities.
    * @see <a href="https://developer.android.com/reference/android/app/Activity#onBackPressed()">onBackPressed</a>
    */
  override fun invokeDefaultOnBackPressed() {
      // The default path goes back through onBackPressedDispatcher; switch our
      // callback off for it, or Back would loop into React Native forever.
      backCallback.isEnabled = false
      try {
          defaultBack()
      } finally {
          backCallback.isEnabled = true
      }
  }

  private fun defaultBack() {
      if (Build.VERSION.SDK_INT <= Build.VERSION_CODES.R) {
          if (!moveTaskToBack(false)) {
              // For non-root activities, use the default implementation to finish them.
              super.invokeDefaultOnBackPressed()
          }
          return
      }

      // Use the default back button implementation on Android S
      // because it's doing more than [Activity.moveTaskToBack] in fact.
      super.invokeDefaultOnBackPressed()
  }
}
