"""
Records every model input and output for a few pictures, so FaceMathCheck.kt can prove the Kotlin
steps equal the Python ones without a phone.

  python record_steps.py <converted models> <pictures folder> <output folder> [how many]
"""
import sys
from pathlib import Path

import numpy as np
from PIL import Image

from face_pipeline import FacePipeline


class Recorder(FacePipeline):
    log = None

    def run(self, name, pixels):
        out = super().run(name, pixels)
        if self.log is not None:
            self.log.append((name, pixels, out))
        return out


def main(models, pictures, out, count=4):
    app, out = Recorder(Path(models)), Path(out)
    out.mkdir(parents=True, exist_ok=True)
    for f in sorted(Path(pictures).glob("frame_*.png"))[:: max(1, 24 // int(count))]:
        img = np.asarray(Image.open(f).convert("RGB"))
        for kind in ("ssd", "tiny"):
            app.log = []
            faces = app.faces(img, tiny=kind == "tiny")
            folder = out / f"{f.stem}_{kind}"
            folder.mkdir(exist_ok=True)
            img.tofile(folder / "picture.rgb")
            lines = [f"{img.shape[1]} {img.shape[0]} {len(faces)}"]
            for i, (name, pixels, outputs) in enumerate(app.log):
                pixels.astype("<f4").tofile(folder / f"{i}.in")
                np.concatenate([o.ravel() for o in outputs]).astype("<f4").tofile(folder / f"{i}.out")
                lines.append(" ".join([name, *(str(o.size) for o in outputs)]))
            (folder / "steps.txt").write_text("\n".join(lines))
            np.concatenate([np.concatenate([f["box"], f["points"].ravel()]) for f in faces] or [[]]).astype("<f8").tofile(folder / "faces.f64")


if __name__ == "__main__":
    if len(sys.argv) < 4:
        sys.exit(__doc__)
    main(*sys.argv[1:])
