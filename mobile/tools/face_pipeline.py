"""
What the app does with a camera picture, in Python: the reference for the native code. It follows
face-api.js step by step (find the face, 68 points, crop, 128 numbers).
"""
from pathlib import Path

import numpy as np
import tensorflow as tf

ANCHORS = [(1.603231, 2.094468), (6.041143, 7.080126), (2.882459, 3.518061), (4.266906, 5.178857), (9.041765, 10.66308)]


def square(img: np.ndarray, size: int, centre: bool) -> np.ndarray:
    """Fits the picture into a black square, as a browser canvas does when it shrinks an image."""
    h, w = img.shape[:2]
    scale = size / max(h, w)
    out_w, out_h = w * scale, h * scale
    dx = (size - out_w) / 2 if centre else 0.0
    dy = (size - out_h) / 2 if centre else 0.0

    def axis(offset, length, source):
        i = np.arange(size)
        inside = (i + 1 > offset + 1e-6) & (i < offset + length - 1e-6)
        at = np.clip((i + 0.5 - offset) / scale - 0.5, 0, source - 1)
        low = np.floor(at).astype(int)
        return inside, low, np.minimum(low + 1, source - 1), at - low

    in_x, x0, x1, fx = axis(dx, out_w, w)
    in_y, y0, y1, fy = axis(dy, out_h, h)
    src = img.astype(np.float32)
    fx, fy = fx[None, :, None], fy[:, None, None]
    top = src[y0][:, x0] * (1 - fx) + src[y0][:, x1] * fx
    low = src[y1][:, x0] * (1 - fx) + src[y1][:, x1] * fx
    out = np.floor(top * (1 - fy) + low * fy + 0.5)
    out[~in_y] = 0
    out[:, ~in_x] = 0
    return out.astype(np.float32)


def crop(img, box):
    """face-api's clipAtImageBorders, then the cut."""
    x, y, w, h = box
    ih, iw = img.shape[:2]
    cx, cy = max(x, 0), max(y, 0)
    cw, ch = min(x + w - cx, iw - cx), min(y + h - cy, ih - cy)
    cx, cy, cw, ch = (int(np.floor(v)) for v in (cx, cy, cw, ch))
    return img[cy:cy + ch, cx:cx + cw]


def overlap(a, b):
    w = max(0.0, min(a[0] + a[2], b[0] + b[2]) - max(a[0], b[0]))
    h = max(0.0, min(a[1] + a[3], b[1] + b[3]) - max(a[1], b[1]))
    both = w * h
    return both / (a[2] * a[3] + b[2] * b[3] - both)


def strongest(found, limit):
    """Keeps the best box of each group that overlaps."""
    keep = []
    for f in sorted(found, key=lambda f: -f[1]):
        if all(overlap(f[0], k[0]) <= limit for k in keep):
            keep.append(f)
    return keep


class FacePipeline:
    def __init__(self, models: Path):
        self.nets = {}
        for f in Path(models).glob("*.tflite"):
            net = tf.lite.Interpreter(str(f), num_threads=4)
            net.allocate_tensors()
            self.nets[f.stem] = net

    def run(self, name, pixels):
        net = self.nets[name]
        net.set_tensor(net.get_input_details()[0]["index"], pixels[None].astype(np.float32))
        net.invoke()
        return [net.get_tensor(o["index"]) for o in net.get_output_details()]

    def detect_ssd(self, img, min_score=0.5):
        h, w = img.shape[:2]
        side = max(h, w)
        out = self.run("ssd_mobilenetv1", square(img, 512, False))
        boxes = next(o for o in out if o.ndim == 2)
        scores = next(o for o in out if o.ndim == 1)
        # face-api rounds the shrunk size before scaling back
        fit_w, fit_h = np.floor(w * 512 / side + 0.5), np.floor(h * 512 / side + 0.5)
        found = []
        for i in np.where(scores > min_score)[0]:
            t, l, b, r = boxes[i]
            found.append(((l, t, r - l, b - t), float(scores[i])))
        result = []
        for (l, t, bw, bh), s in strongest(found, 0.5):
            r, b = min(1.0, l + bw), min(1.0, t + bh)
            l, t = max(0.0, l), max(0.0, t)
            fx, fy = 512 / fit_w * w, 512 / fit_h * h
            result.append(((l * fx, t * fy, (r - l) * fx, (b - t) * fy), s))
        return result

    def detect_tiny(self, img, min_score=0.5):
        h, w = img.shape[:2]
        side = max(h, w)
        grid = self.run("tiny_face_detector", square(img, 320, False))[0][0]
        n = grid.shape[0]
        cells = grid.reshape(n, n, 5, 5)
        fit_w, fit_h = np.floor(w * 320 / side + 0.5), np.floor(h * 320 / side + 0.5)
        fit = max(fit_w, fit_h)
        sig = lambda v: 1 / (1 + np.exp(-v))
        found = []
        for row, col, a in zip(*np.where(sig(cells[..., 4]) > min_score)):
            v = cells[row, col, a].astype(np.float64)
            bw = np.exp(v[2]) * ANCHORS[a][0] / n * fit / fit_w * w
            bh = np.exp(v[3]) * ANCHORS[a][1] / n * fit / fit_h * h
            cx = (col + sig(v[0])) / n * fit / fit_w * w
            cy = (row + sig(v[1])) / n * fit / fit_h * h
            found.append(((cx - bw / 2, cy - bh / 2, bw, bh), float(sig(v[4]))))
        return strongest(found, 0.4)

    def landmarks(self, img, box):
        face = crop(img, tuple(np.floor(v) for v in box))
        h, w = face.shape[:2]
        scale = 112 / max(h, w)
        raw = self.run("face_landmark_68", square(face, 112, True))[0].reshape(68, 2).astype(np.float64)
        pad = np.array([(112 - w * scale) / 2, (112 - h * scale) / 2])
        return (raw * 112 - pad) / scale + np.array(box[:2])

    def describe(self, img, points, box):
        """Cut around the eyes and mouth (face-api's dlib alignment). `box` is the detected face."""
        eyes_mouth = [points[36:42].mean(0), points[42:48].mean(0), points[48:68].mean(0)]
        reach = (np.linalg.norm(eyes_mouth[2] - eyes_mouth[0]) + np.linalg.norm(eyes_mouth[2] - eyes_mouth[1])) / 2
        size = np.floor(reach / 0.45)
        cx, cy = np.mean(eyes_mouth, axis=0)
        x, y = np.floor(max(0, cx - 0.5 * size)), np.floor(max(0, cy - 0.43 * size))
        face_h, face_w = crop(img, tuple(np.floor(v) for v in box)).shape[:2]
        cut = (x, y, min(size, face_w + x), min(size, face_h + y))
        return self.run("face_recognition", square(crop(img, cut), 150, True))[0][0]

    def faces(self, img, tiny=False):
        out = []
        for box, score in (self.detect_tiny if tiny else self.detect_ssd)(img):
            pts = self.landmarks(img, box)
            out.append({"box": box, "score": score, "points": pts, "descriptor": self.describe(img, pts, box)})
        return out
