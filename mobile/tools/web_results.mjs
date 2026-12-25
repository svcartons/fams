import { chromium } from 'playwright-core'; import http from 'node:http'; import fs from 'node:fs'; import path from 'node:path';
const FE='/Users/jayanthkrishna/Downloads/Build with existing design/frontend';
const srv=http.createServer((q,r)=>{const u=decodeURIComponent(q.url.split('?')[0]);const p=u==='/'?null:u.startsWith('/models')?FE+'/public'+u:u==='/f.js'?FE+'/node_modules/face-api.js/dist/face-api.min.js':path.join(process.cwd(),u);
 if(!p){r.setHeader('content-type','text/html');return r.end('<script src=/f.js></script>')} fs.readFile(p,(e,d)=>{if(e){r.statusCode=404;return r.end()} r.end(d)})}).listen(0);
const port=srv.address().port; const b=await chromium.launch({channel:'chrome',headless:true});
const pg=await b.newPage(); pg.on('console',m=>console.log('page:',m.text())); await pg.goto(`http://localhost:${port}/`);
const res=await pg.evaluate(async()=>{
 const f=faceapi; await Promise.all([f.nets.ssdMobilenetv1,f.nets.tinyFaceDetector,f.nets.faceLandmark68Net,f.nets.faceRecognitionNet].map(n=>n.loadFromUri('/models')));
 const list=await(await fetch('/imgs/list.json')).json(); const out={backend:f.tf.getBackend(),images:{}};
 for(const n of list){ const im=new Image(); im.src='/imgs/'+n; await im.decode();
  const c=document.createElement('canvas'); c.width=im.naturalWidth;c.height=im.naturalHeight; c.getContext('2d').drawImage(im,0,0);
  if(n.startsWith('face')){ out.images[n]={descriptor:Array.from(await f.nets.faceRecognitionNet.computeFaceDescriptor(c))}; continue; }
  const e={}; for(const [k,o] of [['ssd',new f.SsdMobilenetv1Options({minConfidence:.5})],['tiny',new f.TinyFaceDetectorOptions({inputSize:320,scoreThreshold:.5})]]){
   const all=await f.detectAllFaces(c,o).withFaceLandmarks().withFaceDescriptors();
   e[k]=all.map(d=>({box:[d.detection.box.x,d.detection.box.y,d.detection.box.width,d.detection.box.height],score:d.detection.score,points:d.landmarks.positions.map(p=>[p.x,p.y]),descriptor:Array.from(d.descriptor)})); }
  out.images[n]=e; }
 return out;});
fs.writeFileSync('web.json',JSON.stringify(res)); console.log(res.backend,Object.keys(res.images).length); await b.close(); srv.close();
