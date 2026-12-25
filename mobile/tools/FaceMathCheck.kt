import com.fams.facekit.*
import java.io.File
import java.nio.ByteBuffer
import java.nio.ByteOrder
import kotlin.math.abs
import kotlin.math.max

/** Replays the runs saved by record_steps.py through the app's Kotlin and compares every step. */
private fun floats(f: File): FloatArray {
  val b = ByteBuffer.wrap(f.readBytes()).order(ByteOrder.LITTLE_ENDIAN).asFloatBuffer()
  return FloatArray(b.remaining()).also { b.get(it) }
}

private fun doubles(f: File): DoubleArray {
  val b = ByteBuffer.wrap(f.readBytes()).order(ByteOrder.LITTLE_ENDIAN).asDoubleBuffer()
  return DoubleArray(b.remaining()).also { b.get(it) }
}

fun main(args: Array<String>) {
  var worstPixel = 0f
  var differentPixels = 0L
  var allPixels = 0L
  var worstPlace = 0.0
  var steps = 0
  val folders = File(args[0]).listFiles()!!.filter { it.isDirectory }.sorted()
  check(folders.isNotEmpty()) { "Nothing recorded" }
  for (folder in folders) {
    val lines = File(folder, "steps.txt").readLines()
    val (w, h, count) = lines[0].split(" ").map { it.toInt() }
    val rgb = File(folder, "picture.rgb").readBytes()
    val argb = IntArray(w * h) { i ->
      (0xff shl 24) or ((rgb[i * 3].toInt() and 255) shl 16) or ((rgb[i * 3 + 1].toInt() and 255) shl 8) or (rgb[i * 3 + 2].toInt() and 255)
    }
    var at = 0
    val net = Net { name, pixels ->
      val line = lines[at + 1].split(" ")
      check(line[0] == name) { "$folder step $at: expected ${line[0]}, got $name" }
      val expected = floats(File(folder, "$at.in"))
      check(expected.size == pixels.size)
      for (i in pixels.indices) {
        val d = abs(pixels[i] - expected[i])
        if (d > 0) differentPixels++
        worstPixel = max(worstPixel, d)
      }
      allPixels += pixels.size
      val out = floats(File(folder, "$at.out"))
      at++
      steps++
      var from = 0
      line.drop(1).map { n -> out.copyOfRange(from, from + n.toInt()).also { from += n.toInt() } }
    }
    val faces = FacePipeline(net).faces(Picture(w, h, argb), folder.name.endsWith("tiny"), describe = true)
    check(faces.size == count) { "$folder: expected $count faces, got ${faces.size}" }
    check(at == lines.size - 1) { "$folder: only $at steps ran" }
    val expected = doubles(File(folder, "faces.f64"))
    val mine = faces.flatMap { f -> listOf(f.box.x, f.box.y, f.box.width, f.box.height) + f.points.flatMap { listOf(it.x, it.y) } }
    check(mine.size == expected.size)
    mine.forEachIndexed { i, v -> worstPlace = max(worstPlace, abs(v - expected[i])) }
  }
  println("${folders.size} runs, $steps model steps")
  println("model input: worst difference $worstPixel of 255, $differentPixels of $allPixels values differ")
  println("boxes and points: worst difference %.6f pixels".format(worstPlace))
  check(worstPixel <= 1f && differentPixels < allPixels / 1000 && worstPlace < 0.01) { "The Kotlin steps do not match" }
  println("PASS")
}
