import numpy as np, json, sys
from pathlib import Path
from PIL import Image, ImageFilter, ImageEnhance
from skimage import data
out=Path(sys.argv[1]); out.mkdir(exist_ok=True)
a=Image.fromarray(data.astronaut()); rng=np.random.default_rng(1)
n=0
for w,h in ((640,480),(480,640),(1280,720)):
  for i in range(8):
    bg=Image.fromarray(np.full((h,w,3),rng.integers(40,200),np.uint8))
    s=rng.uniform(.5,1.0)*min(w,h)/512
    im=a.rotate(rng.uniform(-12,12),Image.BICUBIC).resize((int(512*s),)*2,Image.BICUBIC)
    im=ImageEnhance.Brightness(im).enhance(rng.uniform(.5,1.3))
    if i%3==1: im=im.filter(ImageFilter.GaussianBlur(1.2))
    if i%2: im=im.transpose(Image.FLIP_LEFT_RIGHT)
    bg.paste(im,(int(rng.integers(0,max(1,w-im.width))),int(rng.integers(0,max(1,h-im.height)))))
    arr=np.asarray(bg).astype(int)
    if i%4==2: arr=np.clip(arr+rng.normal(0,10,arr.shape),0,255)
    Image.fromarray(arr.astype(np.uint8)).save(out/f"frame_{n:02d}.png"); n+=1
l=data.lfw_subset(); print(l.shape,l.max())
for i in range(0,100,4)[:25]:
  f=Image.fromarray((l[i]/l.max()*255).astype(np.uint8)).resize((237,251),Image.BICUBIC).convert('RGB'); f.save(out/f"face_{i:03d}.png")
json.dump(sorted(p.name for p in out.glob('*.png')),open(out/'list.json','w'))
