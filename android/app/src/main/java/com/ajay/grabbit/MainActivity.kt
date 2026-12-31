package com.ajay.grabbit

import android.app.Activity
import android.content.ContentValues
import android.os.Bundle
import android.os.Environment
import android.provider.MediaStore
import android.widget.Button
import android.widget.EditText
import android.widget.LinearLayout
import android.widget.ScrollView
import android.widget.TextView
import com.yausername.ffmpeg.FFmpeg
import com.yausername.youtubedl_android.YoutubeDL
import com.yausername.youtubedl_android.YoutubeDLRequest
import java.io.File
import kotlin.concurrent.thread

// ponytail: proof of concept, one download at a time and only while the app is open.
// A queue and a foreground service come if downloads work on a real phone.
class MainActivity : Activity() {
    private lateinit var status: TextView
    private val buttons = mutableListOf<Button>()

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        val url = EditText(this).apply { hint = "Paste a YouTube link"; isSingleLine = true }
        status = TextView(this).apply { setTextIsSelectable(true) }
        val root = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            fitsSystemWindows = true
            setPadding(48, 48, 48, 48)
            addView(url)
        }
        for ((label, audio) in listOf("Download MP3" to true, "Download MP4" to false)) {
            val button = Button(this).apply {
                text = label
                isEnabled = false
                setOnClickListener { download(url.text.toString().trim(), audio) }
            }
            buttons += button
            root.addView(button)
        }
        root.addView(status)
        setContentView(ScrollView(this).apply { addView(root) })

        status.text = "Preparing…"
        thread {
            try {
                YoutubeDL.getInstance().init(applicationContext)
                FFmpeg.getInstance().init(applicationContext)
            } catch (e: Exception) {
                show("Setup failed: ${e.message}")
                return@thread
            }
            // The bundled yt-dlp is older than what YouTube needs; offline is not fatal.
            val update = runCatching {
                YoutubeDL.getInstance().updateYoutubeDL(applicationContext, YoutubeDL.UpdateChannel.STABLE)
            }
            runOnUiThread { buttons.forEach { it.isEnabled = true } }
            show(if (update.isSuccess) "Ready" else "Ready (yt-dlp update failed: ${update.exceptionOrNull()?.message})")
        }
    }

    private fun show(text: String) = runOnUiThread { status.text = text }

    private fun download(url: String, audio: Boolean) {
        if (!url.startsWith("https://")) return show("Paste a link that starts with https://")
        buttons.forEach { it.isEnabled = false }
        show("Starting…")
        thread {
            val dir = File(cacheDir, "job").apply { deleteRecursively(); mkdirs() }
            try {
                val request = YoutubeDLRequest(url).apply {
                    addOption("--no-playlist")
                    addOption("-o", "${dir.absolutePath}/%(title).150B.%(ext)s")
                    if (audio) {
                        addOption("-x")
                        addOption("--audio-format", "mp3")
                    } else {
                        addOption("-f", "bv*[vcodec^=avc1][height<=1080]+ba[ext=m4a]/b[ext=mp4]/b")
                        addOption("--merge-output-format", "mp4")
                    }
                }
                YoutubeDL.getInstance().execute(request) { progress, eta, _ ->
                    if (progress >= 0) show("${progress.toInt()}%  ·  ${eta}s left")
                }
                val file = dir.listFiles()?.maxByOrNull { it.length() } ?: error("yt-dlp produced no file")
                save(file, audio)
                show("Saved to Download/Grabbit:\n${file.name}")
            } catch (e: Exception) {
                show("Failed:\n${e.message}")
            } finally {
                dir.deleteRecursively()
                runOnUiThread { buttons.forEach { it.isEnabled = true } }
            }
        }
    }

    private fun save(file: File, audio: Boolean) {
        val values = ContentValues().apply {
            put(MediaStore.Downloads.DISPLAY_NAME, file.name)
            put(MediaStore.Downloads.MIME_TYPE, if (audio) "audio/mpeg" else "video/mp4")
            put(MediaStore.Downloads.RELATIVE_PATH, "${Environment.DIRECTORY_DOWNLOADS}/Grabbit")
        }
        val uri = contentResolver.insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, values)
            ?: error("Could not create the file in Downloads")
        contentResolver.openOutputStream(uri)!!.use { out -> file.inputStream().use { it.copyTo(out) } }
    }
}
