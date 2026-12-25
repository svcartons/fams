package com.fams.facekit

import android.content.Context
import android.graphics.Bitmap
import com.google.mediapipe.framework.image.BitmapImageBuilder
import com.google.mediapipe.tasks.core.BaseOptions
import com.google.mediapipe.tasks.vision.core.RunningMode
import com.google.mediapipe.tasks.vision.facelandmarker.FaceLandmarker
import org.tensorflow.lite.Interpreter
import java.nio.ByteBuffer
import java.nio.ByteOrder

/** The converted web models and MediaPipe's blink model, read from the app's own files. */
class FaceModels(private val context: Context) : Net {
  private class Loaded(val net: Interpreter, val input: ByteBuffer, val outputs: List<ByteBuffer>)

  private val loaded = listOf("ssd_mobilenetv1", "tiny_face_detector", "face_landmark_68", "face_recognition")
    .associateWith { load("$it.tflite") }
  private val eyes: FaceLandmarker = loadEyes()
  private var lastEyeTime = 0L

  private fun asset(name: String): ByteBuffer {
    val bytes = context.assets.open(name).use { it.readBytes() }
    return buffer(bytes.size).put(bytes).apply { rewind() }
  }

  private fun buffer(size: Int): ByteBuffer = ByteBuffer.allocateDirect(size).order(ByteOrder.nativeOrder())

  private fun load(name: String): Loaded {
    val threads = Runtime.getRuntime().availableProcessors().coerceIn(1, 4)
    val net = Interpreter(asset(name), Interpreter.Options().setNumThreads(threads))
    net.allocateTensors()
    val outputs = List(net.outputTensorCount) { buffer(net.getOutputTensor(it).numBytes()) }
    return Loaded(net, buffer(net.getInputTensor(0).numBytes()), outputs)
  }

  override fun run(name: String, pixels: FloatArray): List<FloatArray> {
    val (net, input, outputs) = loaded.getValue(name).let { Triple(it.net, it.input, it.outputs) }
    input.rewind()
    input.asFloatBuffer().put(pixels)
    outputs.forEach { it.rewind() }
    net.runForMultipleInputsOutputs(arrayOf(input), outputs.withIndex().associate { (i, b) -> i to b })
    return outputs.map { out ->
      out.rewind()
      FloatArray(out.capacity() / 4).also { out.asFloatBuffer().get(it) }
    }
  }

  private fun loadEyes(): FaceLandmarker = FaceLandmarker.createFromOptions(
    context,
    FaceLandmarker.FaceLandmarkerOptions.builder()
      .setBaseOptions(BaseOptions.builder().setModelAssetBuffer(asset("face_landmarker.task")).build())
      .setRunningMode(RunningMode.VIDEO)
      .setNumFaces(1)
      .setOutputFaceBlendshapes(true)
      .build(),
  )

  /** 1 = wide open, 0 = shut; null when no face is found. Same sum as eyeOpenness() on the web. */
  fun eyeOpenness(frame: Bitmap, time: Long): Double? {
    lastEyeTime = maxOf(time, lastEyeTime + 1) // MediaPipe refuses a time that does not move on
    val scores = eyes.detectForVideo(BitmapImageBuilder(frame).build(), lastEyeTime).faceBlendshapes().orElse(null)?.firstOrNull()
    val left = scores?.find { it.categoryName() == "eyeBlinkLeft" }?.score() ?: return null
    val right = scores.find { it.categoryName() == "eyeBlinkRight" }?.score() ?: return null
    return 1.0 - (left + right) / 2.0
  }

  fun close() {
    loaded.values.forEach { it.net.close() }
    eyes.close()
  }
}
