package com.fams.facekit

import android.content.Context
import android.graphics.Bitmap
import android.os.SystemClock
import android.util.Size
import androidx.camera.core.CameraSelector
import androidx.camera.core.ImageAnalysis
import androidx.camera.core.Preview
import androidx.camera.core.UseCase
import androidx.camera.core.resolutionselector.ResolutionSelector
import androidx.camera.core.resolutionselector.ResolutionStrategy
import androidx.camera.lifecycle.ProcessCameraProvider
import androidx.camera.view.PreviewView
import androidx.core.content.ContextCompat
import androidx.lifecycle.LifecycleOwner
import expo.modules.kotlin.AppContext
import expo.modules.kotlin.viewevent.EventDispatcher
import expo.modules.kotlin.views.ExpoView
import java.util.concurrent.Executors

/** The newest camera picture, upright and not mirrored, as the web kiosk reads it. */
object CameraFrame {
  class Shot(val bitmap: Bitmap, val at: Long)

  @Volatile
  var latest: Shot? = null

  /** Null when the camera has not sent a picture for a second. */
  fun current(): Shot? = latest?.takeIf { SystemClock.uptimeMillis() - it.at < 1000 }
}

class FaceCameraView(context: Context, appContext: AppContext) : ExpoView(context, appContext) {
  override val shouldUseAndroidLayout = true

  private val onProblem by EventDispatcher()
  private val preview = PreviewView(context).apply {
    layoutParams = LayoutParams(LayoutParams.MATCH_PARENT, LayoutParams.MATCH_PARENT)
    implementationMode = PreviewView.ImplementationMode.COMPATIBLE
  }
  private val worker = Executors.newSingleThreadExecutor()
  private var camera: ProcessCameraProvider? = null
  private var uses: Array<UseCase> = emptyArray()
  private var attached = false

  init {
    addView(preview)
  }

  override fun onAttachedToWindow() {
    super.onAttachedToWindow()
    attached = true
    val waiting = ProcessCameraProvider.getInstance(context)
    waiting.addListener({
      if (!attached) return@addListener
      try {
        start(waiting.get())
      } catch (e: Exception) {
        onProblem(mapOf("message" to (e.message ?: "The camera could not start")))
      }
    }, ContextCompat.getMainExecutor(context))
  }

  private fun start(provider: ProcessCameraProvider) {
    val owner = appContext.throwingActivity as LifecycleOwner
    val shown = Preview.Builder().build().also { it.surfaceProvider = preview.surfaceProvider }
    val read = ImageAnalysis.Builder()
      .setResolutionSelector(
        ResolutionSelector.Builder().setResolutionStrategy(
          ResolutionStrategy(Size(1280, 720), ResolutionStrategy.FALLBACK_RULE_CLOSEST_HIGHER_THEN_LOWER),
        ).build(),
      )
      .setBackpressureStrategy(ImageAnalysis.STRATEGY_KEEP_ONLY_LATEST)
      .setOutputImageFormat(ImageAnalysis.OUTPUT_IMAGE_FORMAT_RGBA_8888)
      .setOutputImageRotationEnabled(true)
      .build()
    read.setAnalyzer(worker) { image ->
      image.use { CameraFrame.latest = CameraFrame.Shot(it.toBitmap(), SystemClock.uptimeMillis()) }
    }
    uses = arrayOf(shown, read)
    provider.bindToLifecycle(owner, CameraSelector.DEFAULT_FRONT_CAMERA, *uses)
    camera = provider
  }

  override fun onDetachedFromWindow() {
    attached = false
    camera?.unbind(*uses)
    camera = null
    CameraFrame.latest = null
    super.onDetachedFromWindow()
  }
}
