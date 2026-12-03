// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

package ai.amd.gaia.hardwarekeyboard

import android.annotation.TargetApi
import android.app.Activity
import android.content.ComponentCallbacks
import android.content.Context
import android.content.res.Configuration
import android.os.Handler
import android.os.Looper
import android.view.KeyEvent
import android.view.KeyboardShortcutGroup
import android.view.Menu
import android.view.Window
import android.widget.EditText
import expo.modules.kotlin.exception.Exceptions
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition

/** Whether a physical keyboard is attached, and, only while JS captures, the few navigation keys a list moves by. */
class GaiaHardwareKeyboardModule : Module() {
  private val context: Context
    get() = appContext.reactContext ?: throw Exceptions.ReactContextLost()

  private val main = Handler(Looper.getMainLooper())
  private var capturing = false
  private var wrapped: Pair<Window, KeyWindowCallback>? = null
  private var configWatch: ComponentCallbacks? = null
  private var lastAttached: Boolean? = null

  override fun definition() = ModuleDefinition {
    Name("GaiaHardwareKeyboard")

    Events("onChange", "onKey")

    Function("isAttached") { attached(context.resources.configuration) }

    Function("setCapturing") { on: Boolean ->
      main.post {
        capturing = on
        val activity = appContext.currentActivity
        if (on && activity != null) wrap(activity) else unwrap()
      }
      Unit
    }

    OnStartObserving("onChange") {
      lastAttached = attached(context.resources.configuration)
      val watch = object : ComponentCallbacks {
        override fun onConfigurationChanged(newConfig: Configuration) = report(attached(newConfig))
        override fun onLowMemory() {}
      }
      context.applicationContext.registerComponentCallbacks(watch)
      configWatch = watch
    }

    OnStopObserving("onChange") {
      configWatch?.let { context.applicationContext.unregisterComponentCallbacks(it) }
      configWatch = null
    }

    OnActivityEntersForeground {
      appContext.currentActivity?.let { activity ->
        if (configWatch != null) report(attached(activity.resources.configuration))
        if (capturing) wrap(activity)
      }
    }

    OnActivityEntersBackground { unwrap() }

    OnActivityDestroys { unwrap() }

    OnDestroy {
      unwrap()
      configWatch?.let { appContext.reactContext?.applicationContext?.unregisterComponentCallbacks(it) }
      configWatch = null
    }
  }

  private fun attached(config: Configuration): Boolean =
    config.keyboard == Configuration.KEYBOARD_QWERTY && config.hardKeyboardHidden == Configuration.HARDKEYBOARDHIDDEN_NO

  private fun report(now: Boolean) {
    if (now == lastAttached) return
    lastAttached = now
    sendEvent("onChange", mapOf("attached" to now))
  }

  private fun wrap(activity: Activity) {
    val window = activity.window ?: return
    if (wrapped?.first === window && window.callback === wrapped?.second) return
    unwrap()
    val original = window.callback ?: return
    val callback = KeyWindowCallback(original, activity) { key -> sendEvent("onKey", mapOf("key" to key)) }
    window.callback = callback
    wrapped = window to callback
  }

  // Puts the original back; if something wrapped over ours since, ours stays in its chain but passes everything through.
  private fun unwrap() {
    val (window, callback) = wrapped ?: return
    wrapped = null
    callback.active = false
    if (window.callback === callback) window.callback = callback.original
  }
}

private val NAV_KEYS = mapOf(
  KeyEvent.KEYCODE_DPAD_UP to "up",
  KeyEvent.KEYCODE_DPAD_DOWN to "down",
  KeyEvent.KEYCODE_MOVE_HOME to "home",
  KeyEvent.KEYCODE_MOVE_END to "end",
  KeyEvent.KEYCODE_ENTER to "enter",
  KeyEvent.KEYCODE_NUMPAD_ENTER to "enter",
  KeyEvent.KEYCODE_SPACE to "space",
)

/** Takes the named keys before the view tree sees them, unless a text field has focus; every other event goes to the original callback. */
private class KeyWindowCallback(
  val original: Window.Callback,
  private val activity: Activity,
  private val onKey: (String) -> Unit,
) : Window.Callback by original {
  @Volatile var active = true

  override fun dispatchKeyEvent(event: KeyEvent): Boolean {
    val key = NAV_KEYS[event.keyCode]
    if (!active || key == null || !event.hasNoModifiers() || activity.currentFocus is EditText) {
      return original.dispatchKeyEvent(event)
    }
    if (event.action == KeyEvent.ACTION_DOWN) onKey(key)
    return true
  }

  @TargetApi(24)
  override fun onProvideKeyboardShortcuts(data: MutableList<KeyboardShortcutGroup>?, menu: Menu?, deviceId: Int) =
    original.onProvideKeyboardShortcuts(data, menu, deviceId)

  @TargetApi(26)
  override fun onPointerCaptureChanged(hasCapture: Boolean) = original.onPointerCaptureChanged(hasCapture)
}
