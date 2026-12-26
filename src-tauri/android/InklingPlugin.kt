package app.inkling.plugin

import android.app.Activity
import android.app.AlertDialog
import android.content.ContentValues
import android.content.Intent
import android.os.Build
import android.os.Environment
import android.provider.MediaStore
import android.widget.Toast
import androidx.core.content.FileProvider
import app.tauri.annotation.Command
import app.tauri.annotation.InvokeArg
import app.tauri.annotation.TauriPlugin
import app.tauri.plugin.Invoke
import app.tauri.plugin.Plugin
import java.io.File

@InvokeArg
class InstallArgs {
  lateinit var path: String
  lateinit var version: String
  var ask: Boolean = false
}

@InvokeArg
class SaveArgs {
  lateinit var path: String
  lateinit var name: String
  lateinit var mime: String
}

/** Called from src/android.rs. */
@TauriPlugin
class InklingPlugin(private val activity: Activity) : Plugin(activity) {
  @Command
  fun install(invoke: Invoke) {
    try {
      val args = invoke.parseArgs(InstallArgs::class.java)
      val uri = FileProvider.getUriForFile(activity, "${activity.packageName}.fileprovider", File(args.path))
      // The system installer asks the user to confirm, and the first time also
      // to allow Inkling to install apps.
      val intent = Intent(Intent.ACTION_VIEW)
        .setDataAndType(uri, "application/vnd.android.package-archive")
        .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION or Intent.FLAG_ACTIVITY_NEW_TASK)
      activity.runOnUiThread {
        if (activity.isFinishing) return@runOnUiThread
        if (args.ask) {
          AlertDialog.Builder(activity)
            .setTitle("Update ready")
            .setMessage("Inkling ${args.version} is downloaded. Install it now?")
            .setPositiveButton("Install") { _, _ -> activity.startActivity(intent) }
            .setNegativeButton("Later", null)
            .show()
        } else {
          activity.startActivity(intent)
        }
      }
      invoke.resolve()
    } catch (e: Exception) {
      invoke.reject(e.message ?: "Could not open the installer")
    }
  }

  @Command
  fun save(invoke: Invoke) {
    try {
      val args = invoke.parseArgs(SaveArgs::class.java)
      val source = File(args.path)
      val where: String
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
        val values = ContentValues().apply {
          put(MediaStore.Downloads.DISPLAY_NAME, args.name)
          put(MediaStore.Downloads.MIME_TYPE, args.mime)
        }
        val resolver = activity.contentResolver
        val target = resolver.insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, values)
          ?: throw IllegalStateException("Could not create the file")
        resolver.openOutputStream(target).use { out ->
          source.inputStream().use { it.copyTo(out!!) }
        }
        where = "Downloads"
      } else {
        // Before Android 10 the shared folder needs a storage permission.
        val dir = activity.getExternalFilesDir(Environment.DIRECTORY_DOWNLOADS)
          ?: throw IllegalStateException("No storage available")
        source.copyTo(File(dir, args.name), overwrite = true)
        where = dir.absolutePath
      }
      activity.runOnUiThread { Toast.makeText(activity, "Saved to $where", Toast.LENGTH_LONG).show() }
      invoke.resolve()
    } catch (e: Exception) {
      invoke.reject(e.message ?: "Could not save the file")
    }
  }
}
