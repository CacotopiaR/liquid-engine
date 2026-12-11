package app.liquid.engine

import android.content.ClipData
import android.content.ClipboardManager
import android.content.ContentValues
import android.content.Context
import android.os.Build
import android.os.Environment
import android.provider.MediaStore
import android.view.WindowManager
import com.facebook.react.bridge.Promise
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.bridge.ReactContextBaseJavaModule
import com.facebook.react.bridge.ReactMethod
import java.io.File
import java.nio.charset.StandardCharsets

/**
 * 吧台高频原生系统能力桥接（04-android-native.md）：
 * 1. FLAG_KEEP_SCREEN_ON 屏幕常亮（SOP 执行页 / Pre-batch 称重清单自动启用，离开即释放）
 * 2. 一键导出标准 JSON / CSV 备份至 Downloads/LiquidEngine/（兼容 Android 10+ MediaStore 与 API 24-28）
 */
class BarNativeModule(reactContext: ReactApplicationContext) :
  ReactContextBaseJavaModule(reactContext) {

  override fun getName(): String = "LiquidBarNative"

  @ReactMethod
  fun setKeepScreenOn(enabled: Boolean) {
    val activity = currentActivity ?: return
    activity.runOnUiThread {
      val window = activity.window ?: return@runOnUiThread
      if (enabled) {
        window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
      } else {
        window.clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
      }
    }
  }

  @ReactMethod
  fun saveToDownloads(filename: String, content: String, mimeType: String, promise: Promise) {
    try {
      val safeName = File(filename).name.ifBlank { "liquid-engine-backup.json" }
      val bytes = content.toByteArray(StandardCharsets.UTF_8)

      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
        val resolver = reactApplicationContext.contentResolver
        val relativePath = "${Environment.DIRECTORY_DOWNLOADS}/LiquidEngine"
        val values = ContentValues().apply {
          put(MediaStore.MediaColumns.DISPLAY_NAME, safeName)
          put(MediaStore.MediaColumns.MIME_TYPE, mimeType)
          put(MediaStore.MediaColumns.RELATIVE_PATH, relativePath)
          put(MediaStore.MediaColumns.IS_PENDING, 1)
        }
        val uri = resolver.insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, values)
          ?: throw IllegalStateException("无法在系统 Downloads 目录创建文件")

        try {
          resolver.openOutputStream(uri)?.use { stream ->
            stream.write(bytes)
            stream.flush()
          } ?: throw IllegalStateException("无法打开输出流写入备份文件")

          val ready = ContentValues().apply {
            put(MediaStore.MediaColumns.IS_PENDING, 0)
          }
          resolver.update(uri, ready, null, null)
        } catch (writeErr: Throwable) {
          resolver.delete(uri, null, null)
          throw writeErr
        }

        promise.resolve("Downloads/LiquidEngine/$safeName")
        return
      }

      @Suppress("DEPRECATION")
      val downloadsDir = Environment.getExternalStoragePublicDirectory(Environment.DIRECTORY_DOWNLOADS)
      val targetDir = File(downloadsDir, "LiquidEngine")
      if (!targetDir.exists() && !targetDir.mkdirs()) {
        throw IllegalStateException("无法创建目录 ${targetDir.absolutePath}")
      }
      val targetFile = File(targetDir, safeName)
      targetFile.writeBytes(bytes)
      promise.resolve(targetFile.absolutePath)
    } catch (e: Throwable) {
      promise.reject("E_DOWNLOADS_EXPORT", e.message ?: "导出至 Downloads/LiquidEngine 失败", e)
    }
  }

  @ReactMethod
  fun copyToClipboard(text: String, promise: Promise) {
    try {
      val clipboard =
        reactApplicationContext.getSystemService(Context.CLIPBOARD_SERVICE) as? ClipboardManager
          ?: throw IllegalStateException("系统剪贴板服务不可用")
      val clip = ClipData.newPlainText("LiquidEngine Feedback", text)
      clipboard.setPrimaryClip(clip)
      promise.resolve(true)
    } catch (e: Throwable) {
      promise.reject("E_CLIPBOARD_COPY", e.message ?: "复制到系统剪贴板失败", e)
    }
  }
}
