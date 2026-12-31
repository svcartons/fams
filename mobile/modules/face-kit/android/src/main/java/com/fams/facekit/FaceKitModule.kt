package com.fams.facekit

import android.content.ClipData
import android.content.ClipboardManager
import android.content.Context
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.os.Build
import android.os.SystemClock
import expo.modules.kotlin.exception.CodedException
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition

class NotReady(what: String) : CodedException("NOT_READY", what, null)

class FaceKitModule : Module() {
  private var models: FaceModels? = null

  private fun ready() = models ?: throw NotReady("The face models are not loaded yet")

  private fun picture(bitmap: Bitmap): Picture {
    val pixels = IntArray(bitmap.width * bitmap.height)
    bitmap.getPixels(pixels, 0, bitmap.width, 0, 0, bitmap.width, bitmap.height)
    return Picture(bitmap.width, bitmap.height, pixels)
  }

  private fun describe(face: Face) = mapOf(
    "box" to mapOf("x" to face.box.x, "y" to face.box.y, "width" to face.box.width, "height" to face.box.height),
    "score" to face.score,
    "points" to face.points.map { mapOf("x" to it.x, "y" to it.y) },
    "descriptor" to face.descriptor?.map { it.toDouble() },
  )

  /** Adds how long the work took, for the speed test. */
  private fun timed(work: () -> Map<String, Any?>): Map<String, Any?> {
    val start = SystemClock.elapsedRealtimeNanos()
    val result = work()
    return result + ("ms" to (SystemClock.elapsedRealtimeNanos() - start) / 1e6)
  }

  override fun definition() = ModuleDefinition {
    Name("FaceKit")

    Constant("device") { "${Build.MANUFACTURER} ${Build.MODEL}, Android ${Build.VERSION.RELEASE}" }

    /** Copies the test results. True when the phone's clipboard really holds them. */
    AsyncFunction("copy") { text: String ->
      val board = appContext.reactContext?.getSystemService(Context.CLIPBOARD_SERVICE) as? ClipboardManager
        ?: throw NotReady("This phone has no clipboard")
      board.setPrimaryClip(ClipData.newPlainText("FAMS face trial", text))
      board.primaryClip?.getItemAt(0)?.text?.toString() == text
    }

    // These share one background queue, so two never use a model at the same time
    AsyncFunction("load") {
      timed {
        if (models == null) {
          val context = appContext.reactContext ?: throw NotReady("The app is closing")
          models = FaceModels(context).also { m ->
            // The first run of each model is slow; do it now, as the web kiosk does
            val blank = Bitmap.createBitmap(320, 320, Bitmap.Config.ARGB_8888)
            for (name in listOf("ssd_mobilenetv1" to 512, "tiny_face_detector" to 320, "face_landmark_68" to 112, "face_recognition" to 150)) {
              m.run(name.first, FloatArray(name.second * name.second * 3))
            }
            m.eyeOpenness(blank, SystemClock.uptimeMillis())
          }
        }
        emptyMap()
      }
    }

    /**
     * One look for the blink and turn check: 68 points and the eyes. When the fast detector does not
     * see exactly one face, the main one decides, so one wrong guess does not end the check.
     */
    AsyncFunction("look") {
      timed {
        val shot = CameraFrame.current() ?: return@timed mapOf("faces" to 0)
        val pipeline = FacePipeline(ready())
        val read = picture(shot.bitmap)
        val quick = pipeline.faces(read, fast = true, describe = false, minScore = 0.4)
        val faces = if (quick.size == 1) quick else pipeline.faces(read, fast = false, describe = false, minScore = 0.5)
        val first = faces.firstOrNull()?.let(::describe)
        mapOf(
          "faces" to faces.size,
          "box" to first?.get("box"),
          "points" to first?.get("points"),
          "eyes" to if (faces.size == 1) ready().eyeOpenness(shot.bitmap, shot.at) else null,
        )
      }
    }

    /** Every face in the current camera picture, with its 128 numbers. */
    AsyncFunction("identify") { fast: Boolean ->
      timed {
        val shot = CameraFrame.current() ?: throw NotReady("The camera is not sending pictures")
        val faces = FacePipeline(ready()).faces(picture(shot.bitmap), fast, describe = true, minScore = if (fast) 0.4 else 0.5)
        mapOf("faces" to faces.map(::describe), "width" to shot.bitmap.width, "height" to shot.bitmap.height)
      }
    }

    /** The same work on a test picture inside the app, to compare with the web. */
    AsyncFunction("identifyTestPicture") { name: String, fast: Boolean ->
      val context = appContext.reactContext ?: throw NotReady("The app is closing")
      val options = BitmapFactory.Options().apply { inPremultiplied = false }
      val bitmap = context.assets.open("test-pictures/$name").use { BitmapFactory.decodeStream(it, null, options) }
        ?: throw NotReady("Could not open $name")
      val read = picture(bitmap)
      timed { mapOf("faces" to FacePipeline(ready()).faces(read, fast, describe = true).map(::describe)) }
    }

    OnDestroy {
      models?.close()
      models = null
    }

    View(FaceCameraView::class) {
      Events("onProblem")
    }
  }
}
