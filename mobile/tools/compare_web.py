"""
Compares the converted models with results saved from the real web library.

  python compare_web.py <converted models> <pictures folder> <web results json>
"""
import json
import sys
from pathlib import Path

import numpy as np
from PIL import Image

from face_pipeline import FacePipeline, square


def spread(name, values):
    v = np.array(values)
    print(f"  {name:<28} middle {np.median(v):.4f}   95% {np.percentile(v, 95):.4f}   worst {v.max():.4f}")


def main(models, pictures, web_file):
    app, web = FacePipeline(Path(models)), json.loads(Path(web_file).read_text())["images"]
    crops, worst = [], []
    for kind in ("ssd", "tiny"):
        missed, box, points, number = [], [], [], []
        frames = {n: r for n, r in web.items() if kind in r}
        for name, r in frames.items():
            img = np.asarray(Image.open(Path(pictures) / name).convert("RGB"))
            mine = app.faces(img, tiny=kind == "tiny")
            if len(mine) != len(r[kind]):
                missed.append(f"{name}: web {len(r[kind])}, app {len(mine)}")
                continue
            for theirs in r[kind]:
                near = min(mine, key=lambda m: abs(m["box"][0] - theirs["box"][0]) + abs(m["box"][1] - theirs["box"][1]))
                wide = theirs["box"][2]
                box.append(np.abs(np.subtract(near["box"], theirs["box"])).max() / wide)
                points.append(np.abs(near["points"] - np.array(theirs["points"])).max() / wide)
                number.append(np.linalg.norm(near["descriptor"] - np.array(theirs["descriptor"])))
                worst.append((number[-1], kind, name))
        print(f"{kind}: {len(frames)} pictures, {len(number)} faces compared, {len(missed)} with a different count {missed}")
        if number:
            spread("box, share of face width", box)
            spread("points, share of face width", points)
            spread("face distance web to app", number)
    for name, r in web.items():
        if "descriptor" in r:
            img = np.asarray(Image.open(Path(pictures) / name).convert("RGB"))
            mine = app.run("face_recognition", square(img, 150, True))[0][0]
            crops.append((mine, np.array(r["descriptor"])))
    if crops:
        print(f"face model alone: {len(crops)} people")
        spread("face distance web to app", [np.linalg.norm(a - b) for a, b in crops])
        pairs = [(i, j) for i in range(len(crops)) for j in range(i)]
        change = [abs(np.linalg.norm(crops[i][0] - crops[j][1]) - np.linalg.norm(crops[i][1] - crops[j][1])) for i, j in pairs]
        spread("change in match distance", change)
        flips = sum((np.linalg.norm(crops[i][0] - crops[j][1]) < 0.55) != (np.linalg.norm(crops[i][1] - crops[j][1]) < 0.55) for i, j in pairs)
        print(f"  match decisions at 0.55 that differ: {flips} of {len(pairs)}")
    print("largest:", [(round(float(d), 4), k, n) for d, k, n in sorted(worst, reverse=True)[:4]])


if __name__ == "__main__":
    if len(sys.argv) != 4:
        sys.exit(__doc__)
    main(*sys.argv[1:])
