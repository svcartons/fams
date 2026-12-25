package com.fams.facekit

import kotlin.math.exp
import kotlin.math.floor
import kotlin.math.hypot
import kotlin.math.max
import kotlin.math.min

/**
 * The steps between the face models, as face-api.js 0.22.2 does them on the web kiosk. No Android
 * code here, so it is tested on a computer. mobile/tools/face_pipeline.py is the same in Python.
 */
class Picture(val width: Int, val height: Int, private val argb: IntArray) {
  init {
    require(argb.size == width * height) { "Picture has the wrong size" }
  }

  /** 0 = red, 1 = green, 2 = blue */
  fun channel(x: Int, y: Int, c: Int): Int = (argb[y * width + x] shr (16 - 8 * c)) and 0xff
}

data class Box(val x: Double, val y: Double, val width: Double, val height: Double) {
  fun floored() = Box(floor(x), floor(y), floor(width), floor(height))
}

data class Found(val box: Box, val score: Double)
data class Point(val x: Double, val y: Double)

/** A whole-pixel part of a picture. */
data class Cut(val x: Int, val y: Int, val width: Int, val height: Int)

private val ANCHORS = arrayOf(
  1.603231 to 2.094468, 6.041143 to 7.080126, 2.882459 to 3.518061, 4.266906 to 5.178857, 9.041765 to 10.66308,
)

object FaceMath {
  const val SSD_SIZE = 512
  const val TINY_SIZE = 320
  const val POINTS_SIZE = 112
  const val FACE_SIZE = 150

  /** The part of `box` inside the picture; null when nothing is left. */
  fun cut(picture: Picture, box: Box): Cut? {
    val x = max(box.x, 0.0)
    val y = max(box.y, 0.0)
    val w = min(box.x + box.width - x, picture.width - x)
    val h = min(box.y + box.height - y, picture.height - y)
    val cut = Cut(floor(x).toInt(), floor(y).toInt(), floor(w).toInt(), floor(h).toInt())
    return cut.takeIf { it.width > 0 && it.height > 0 }
  }

  fun whole(picture: Picture) = Cut(0, 0, picture.width, picture.height)

  /** Where each output pixel reads from, along one side. `inside` is false in the black border. */
  private class Axis(size: Int, offset: Double, length: Double, scale: Double, source: Int) {
    val inside = BooleanArray(size)
    val low = IntArray(size)
    val high = IntArray(size)
    val part = FloatArray(size)

    init {
      for (i in 0 until size) {
        inside[i] = i + 1 > offset + 1e-6 && i < offset + length - 1e-6
        val at = ((i + 0.5 - offset) / scale - 0.5).coerceIn(0.0, source - 1.0)
        low[i] = floor(at).toInt()
        high[i] = min(low[i] + 1, source - 1)
        part[i] = (at - low[i]).toFloat()
      }
    }
  }

  /** Shrinks part of a picture into a black square, as a browser canvas does. RGB, 0..255. */
  fun square(picture: Picture, cut: Cut, size: Int, centre: Boolean): FloatArray {
    val scale = size.toDouble() / max(cut.width, cut.height)
    val w = cut.width * scale
    val h = cut.height * scale
    val ax = Axis(size, if (centre) (size - w) / 2 else 0.0, w, scale, cut.width)
    val ay = Axis(size, if (centre) (size - h) / 2 else 0.0, h, scale, cut.height)
    val out = FloatArray(size * size * 3)
    for (y in 0 until size) {
      if (!ay.inside[y]) continue
      val y0 = cut.y + ay.low[y]
      val y1 = cut.y + ay.high[y]
      val fy = ay.part[y]
      for (x in 0 until size) {
        if (!ax.inside[x]) continue
        val x0 = cut.x + ax.low[x]
        val x1 = cut.x + ax.high[x]
        val fx = ax.part[x]
        for (c in 0..2) {
          val top = picture.channel(x0, y0, c) * (1 - fx) + picture.channel(x1, y0, c) * fx
          val bottom = picture.channel(x0, y1, c) * (1 - fx) + picture.channel(x1, y1, c) * fx
          out[(y * size + x) * 3 + c] = floor(top * (1 - fy) + bottom * fy + 0.5f)
        }
      }
    }
    return out
  }

  private fun overlap(a: Box, b: Box): Double {
    val w = max(0.0, min(a.x + a.width, b.x + b.width) - max(a.x, b.x))
    val h = max(0.0, min(a.y + a.height, b.y + b.height) - max(a.y, b.y))
    val both = w * h
    return both / (a.width * a.height + b.width * b.height - both)
  }

  /** Keeps the best of each group of overlapping boxes, best first. */
  private fun strongest(found: List<Found>, limit: Double): List<Found> {
    val keep = mutableListOf<Found>()
    for (f in found.sortedByDescending { it.score }) {
      if (keep.all { overlap(f.box, it.box) <= limit }) keep += f
    }
    return keep
  }

  private fun rounded(v: Double) = floor(v + 0.5)
  private fun sigmoid(v: Double) = 1 / (1 + exp(-v))

  /** Turns the main detector's numbers into faces. `boxes` holds top, left, bottom, right. */
  fun ssdFaces(boxes: FloatArray, scores: FloatArray, picture: Picture, minScore: Double): List<Found> {
    val side = max(picture.width, picture.height).toDouble()
    val toX = SSD_SIZE / rounded(picture.width * SSD_SIZE / side) * picture.width
    val toY = SSD_SIZE / rounded(picture.height * SSD_SIZE / side) * picture.height
    val found = scores.indices.filter { scores[it] > minScore }.map { i ->
      val top = boxes[i * 4].toDouble()
      val left = boxes[i * 4 + 1].toDouble()
      Found(Box(left, top, boxes[i * 4 + 3] - left, boxes[i * 4 + 2] - top), scores[i].toDouble())
    }
    return strongest(found, 0.5).map { (b, score) ->
      val left = max(0.0, b.x)
      val top = max(0.0, b.y)
      val right = min(1.0, b.x + b.width)
      val bottom = min(1.0, b.y + b.height)
      Found(Box(left * toX, top * toY, (right - left) * toX, (bottom - top) * toY), score)
    }
  }

  /** Turns the fast detector's grid into faces. */
  fun tinyFaces(grid: FloatArray, cells: Int, picture: Picture, minScore: Double): List<Found> {
    val side = max(picture.width, picture.height).toDouble()
    val fitW = rounded(picture.width * TINY_SIZE / side)
    val fitH = rounded(picture.height * TINY_SIZE / side)
    val toX = max(fitW, fitH) / fitW * picture.width / cells
    val toY = max(fitW, fitH) / fitH * picture.height / cells
    val found = mutableListOf<Found>()
    for (row in 0 until cells) for (col in 0 until cells) for ((a, anchor) in ANCHORS.withIndex()) {
      val at = ((row * cells + col) * ANCHORS.size + a) * 5
      val score = sigmoid(grid[at + 4].toDouble())
      if (score <= minScore) continue
      val w = exp(grid[at + 2].toDouble()) * anchor.first * toX
      val h = exp(grid[at + 3].toDouble()) * anchor.second * toY
      val x = (col + sigmoid(grid[at].toDouble())) * toX
      val y = (row + sigmoid(grid[at + 1].toDouble())) * toY
      found += Found(Box(x - w / 2, y - h / 2, w, h), score)
    }
    return strongest(found, 0.4)
  }

  /** Puts the 68 points back on the full picture. */
  fun points(raw: FloatArray, cut: Cut, box: Box): List<Point> {
    val scale = POINTS_SIZE.toDouble() / max(cut.width, cut.height)
    val padX = (POINTS_SIZE - cut.width * scale) / 2
    val padY = (POINTS_SIZE - cut.height * scale) / 2
    return List(68) { i ->
      Point((raw[i * 2] * POINTS_SIZE - padX) / scale + box.x, (raw[i * 2 + 1] * POINTS_SIZE - padY) / scale + box.y)
    }
  }

  private fun centre(points: List<Point>) = Point(points.sumOf { it.x } / points.size, points.sumOf { it.y } / points.size)

  /** The square around the eyes and mouth that the face model reads. */
  fun faceSquare(points: List<Point>, cut: Cut): Box {
    val parts = listOf(centre(points.subList(36, 42)), centre(points.subList(42, 48)), centre(points.subList(48, 68)))
    val (left, right, mouth) = parts
    val reach = (hypot(mouth.x - left.x, mouth.y - left.y) + hypot(mouth.x - right.x, mouth.y - right.y)) / 2
    val size = floor(reach / 0.45)
    val middle = centre(parts)
    val x = floor(max(0.0, middle.x - 0.5 * size))
    val y = floor(max(0.0, middle.y - 0.43 * size))
    return Box(x, y, min(size, cut.width + x), min(size, cut.height + y))
  }
}

/** Runs a model: square RGB pixels in, its outputs out. */
fun interface Net {
  fun run(name: String, pixels: FloatArray): List<FloatArray>
}

class Face(val box: Box, val score: Double, val points: List<Point>, val descriptor: FloatArray?)

class FacePipeline(private val net: Net) {
  fun detect(picture: Picture, fast: Boolean, minScore: Double): List<Found> {
    val size = if (fast) FaceMath.TINY_SIZE else FaceMath.SSD_SIZE
    val pixels = FaceMath.square(picture, FaceMath.whole(picture), size, centre = false)
    if (fast) {
      val grid = net.run("tiny_face_detector", pixels).single()
      return FaceMath.tinyFaces(grid, Math.round(Math.sqrt(grid.size / 25.0)).toInt(), picture, minScore)
    }
    val (a, b) = net.run("ssd_mobilenetv1", pixels)
    val (boxes, scores) = if (a.size > b.size) a to b else b to a
    return FaceMath.ssdFaces(boxes, scores, picture, minScore)
  }

  fun faces(picture: Picture, fast: Boolean, describe: Boolean, minScore: Double = 0.5): List<Face> =
    detect(picture, fast, minScore).mapNotNull { found ->
      val cut = FaceMath.cut(picture, found.box.floored()) ?: return@mapNotNull null
      val raw = net.run("face_landmark_68", FaceMath.square(picture, cut, FaceMath.POINTS_SIZE, centre = true)).single()
      val points = FaceMath.points(raw, cut, found.box)
      Face(found.box, found.score, points, if (describe) describe(picture, points, cut) else null)
    }

  private fun describe(picture: Picture, points: List<Point>, cut: Cut): FloatArray? {
    val part = FaceMath.cut(picture, FaceMath.faceSquare(points, cut)) ?: return null
    return net.run("face_recognition", FaceMath.square(picture, part, FaceMath.FACE_SIZE, centre = true)).single()
  }
}
