"""
Rebuilds the web kiosk's face-api.js networks from the same weight files and saves them for phones
(TensorFlow Lite). The layers follow face-api.js 0.22.2; the weights are not retrained or changed,
so a face enrolled on the web can be compared with one read by the app.

  python convert_models.py <web models folder> <output folder> [--float32]

Every model takes RGB pixels as 0..255 floats in a square image; the scaling is inside the model.
"""
import json
import sys
from pathlib import Path

import numpy as np
import tensorflow as tf

MEAN_RGB = np.float32([122.782, 117.001, 104.298])


def load_weights(folder: Path, name: str) -> dict[str, np.ndarray]:
    manifest = json.loads((folder / f"{name}_model-weights_manifest.json").read_text())
    out = {}
    for group in manifest:
        blob = b"".join((folder / p).read_bytes() for p in group["paths"])
        at = 0
        for w in group["weights"]:
            quant = w.get("quantization")
            dtype = np.dtype(quant["dtype"] if quant else w["dtype"])
            count = int(np.prod(w["shape"]))
            raw = np.frombuffer(blob, dtype, count, at)
            at += count * dtype.itemsize
            if quant:
                raw = raw.astype(np.float32) * np.float32(quant["scale"]) + np.float32(quant["min"])
            out[w["name"]] = raw.reshape(w["shape"]).astype(w["dtype"])
        assert at == len(blob), f"{name}: {len(blob) - at} bytes left over"
    return out


def conv(x, filters, stride=1, padding="SAME"):
    return tf.nn.conv2d(x, filters, stride, padding)


def separable(x, w, p, stride=1):
    s = [1, stride, stride, 1]
    x = tf.nn.separable_conv2d(x, w[f"{p}/depthwise_filter"], w[f"{p}/pointwise_filter"], s, "SAME")
    return x + w[f"{p}/bias"]


def tiny_face_detector(w):
    """Box and score numbers per grid cell; the app turns them into boxes."""

    def leaky(x):
        low = x * 0.10000000149011612
        return tf.nn.relu(x - low) + low

    def run(x):
        x = (x - np.float32([117.001, 114.697, 97.404])) / 256.0
        x = leaky(conv(x, w["conv0/filters"], padding="VALID") + w["conv0/bias"])
        for i in range(1, 6):
            x = tf.nn.max_pool2d(x, 2, 2, "SAME")
            x = leaky(separable(x, w, f"conv{i}"))
        x = tf.nn.max_pool2d(x, 2, 1, "SAME")
        return conv(x, w["conv8/filters"], padding="VALID") + w["conv8/bias"]

    return run


def face_landmarks(w):
    """68 points as x, y pairs, relative to the square input."""

    def dense(x, name, first=False):
        if first:
            head = conv(x, w[f"{name}/conv0/filters"], 2) + w[f"{name}/conv0/bias"]
        else:
            head = separable(x, w, f"{name}/conv0", 2)
        total = tf.nn.relu(head)
        out = total
        for i in (1, 2, 3):
            total = total + separable(out, w, f"{name}/conv{i}")
            out = tf.nn.relu(total)
        return out

    def run(x):
        x = (x - MEAN_RGB) / 255.0
        for i in range(4):
            x = dense(x, f"dense{i}", first=i == 0)
        x = tf.nn.avg_pool2d(x, 7, 2, "VALID")
        return tf.matmul(tf.reshape(x, [1, 256]), w["fc/weights"]) + w["fc/bias"]

    return run


def face_recognition(w):
    """The 128 numbers that describe a face."""

    def layer(x, p, stride=1, padding="SAME", relu=True):
        x = conv(x, w[f"{p}/conv/filters"], stride, padding) + w[f"{p}/conv/bias"]
        x = x * w[f"{p}/scale/weights"] + w[f"{p}/scale/biases"]
        return tf.nn.relu(x) if relu else x

    def residual(x, p):
        return tf.nn.relu(layer(layer(x, f"{p}/conv1"), f"{p}/conv2", relu=False) + x)

    def residual_down(x, p):
        out = layer(layer(x, f"{p}/conv1", 2, "VALID"), f"{p}/conv2", relu=False)
        pooled = tf.nn.avg_pool2d(x, 2, 2, "VALID")
        if pooled.shape[1] != out.shape[1]:
            out = tf.pad(out, [[0, 0], [0, 1], [0, 1], [0, 0]])
        if pooled.shape[3] != out.shape[3]:
            pooled = tf.pad(pooled, [[0, 0], [0, 0], [0, 0], [0, pooled.shape[3]]])
        return tf.nn.relu(pooled + out)

    def run(x):
        x = (x - MEAN_RGB) / 256.0
        x = layer(x, "conv32_down", 2, "VALID")
        x = tf.nn.max_pool2d(x, 3, 2, "VALID")
        for size, count in ((32, 3), (64, 3), (128, 2), (256, 2)):
            if size != 32:
                x = residual_down(x, f"conv{size}_down")
            for i in range(1, count + 1):
                x = residual(x, f"conv{size}_{i}")
        x = residual_down(x, "conv256_down_out")
        return tf.matmul(tf.reduce_mean(x, [1, 2]), w["fc"])

    return run


def ssd_mobilenet(w):
    """Every candidate box (top, left, bottom, right, relative to the square) and its score."""

    def pointwise(x, p, stride=1):
        return tf.clip_by_value(conv(x, w[f"{p}/weights"], stride) + w[f"{p}/convolution_bn_offset"], 0, 6)

    def depthwise(x, p, stride):
        x = tf.nn.depthwise_conv2d(x, w[f"{p}/depthwise_weights"], [1, stride, stride, 1], "SAME")
        n = f"{p}/BatchNorm"
        scale = w[f"{n}/gamma"] / np.sqrt(w[f"{n}/moving_variance"] + 0.0010000000474974513)
        return tf.clip_by_value(x * scale + (w[f"{n}/beta"] - w[f"{n}/moving_mean"] * scale), 0, 6)

    def predict(x, i):
        p = f"Prediction/BoxPredictor_{i}"
        box = conv(x, w[f"{p}/BoxEncodingPredictor/weights"]) + w[f"{p}/BoxEncodingPredictor/biases"]
        kind = conv(x, w[f"{p}/ClassPredictor/weights"]) + w[f"{p}/ClassPredictor/biases"]
        return tf.reshape(box, [-1, 4]), tf.reshape(kind, [-1, 3])

    def run(x):
        x = x * 0.007843137718737125 - 1.0
        x = pointwise(x, "MobilenetV1/Conv2d_0_pointwise", 2)
        for i in range(1, 14):
            x = depthwise(x, f"MobilenetV1/Conv2d_{i}_depthwise", 2 if i in (2, 4, 6, 12) else 1)
            x = pointwise(x, f"MobilenetV1/Conv2d_{i}_pointwise")
            if i == 11:
                layers = [x]
        layers.append(x)
        for i in range(8):
            x = pointwise(x, f"Prediction/Conv2d_{i}_pointwise", 2 if i % 2 else 1)
            if i % 2:
                layers.append(x)
        found = [predict(layer, i) for i, layer in enumerate(layers)]
        enc = tf.concat([b for b, _ in found], 0)
        scores = tf.sigmoid(tf.concat([k for _, k in found], 0)[:, 1])

        prior = w["Output/extra_dim"][0]
        size = prior[:, 2:] - prior[:, :2]
        centre = prior[:, :2] + size / 2
        half = tf.exp(enc[:, 2:] / 5) * size / 2
        middle = enc[:, :2] / 10 * size + centre
        return tf.concat([middle - half, middle + half], 1), scores

    return run


NETS = {
    "ssd_mobilenetv1": (ssd_mobilenet, 512),
    "tiny_face_detector": (tiny_face_detector, 320),
    "face_landmark_68": (face_landmarks, 112),
    "face_recognition": (face_recognition, 150),
}


def convert(folder: Path, out: Path, float16: bool) -> None:
    out.mkdir(parents=True, exist_ok=True)
    for name, (build, size) in NETS.items():
        run = build(load_weights(folder, name))
        fn = tf.function(run, input_signature=[tf.TensorSpec([1, size, size, 3], tf.float32)])
        converter = tf.lite.TFLiteConverter.from_concrete_functions([fn.get_concrete_function()])
        if float16:
            converter.optimizations = [tf.lite.Optimize.DEFAULT]
            converter.target_spec.supported_types = [tf.float16]
        data = converter.convert()
        (out / f"{name}.tflite").write_bytes(data)
        print(f"{name}: {len(data) / 1e6:.1f} MB")


if __name__ == "__main__":
    args = [a for a in sys.argv[1:] if not a.startswith("--")]
    if len(args) != 2:
        sys.exit(__doc__)
    convert(Path(args[0]), Path(args[1]), "--float32" not in sys.argv)
