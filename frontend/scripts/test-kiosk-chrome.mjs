// Run after a production build with Playwright available in NODE_PATH and Chrome installed.
// The test uses a temporary browser context and a local fake API only.
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
const { chromium } = createRequire(import.meta.url)('playwright');
const build = resolve(process.argv[2] || 'dist');
import {createServer} from 'node:http';
import {readFile} from 'node:fs/promises';
import assert from 'node:assert/strict';
const sent = [];
const healthReports = [];
const server=createServer(async(req,res)=>{
 const route=req.url.split('?')[0];
 if(route.startsWith('/api/')){
  res.setHeader('Content-Type','application/json');
  if(route.endsWith('/bulk-sync')){
   let body='';for await(const chunk of req)body+=chunk;
   const events=JSON.parse(body).events;sent.push(...events);
   return res.end(JSON.stringify({results:events.map(e=>({clientEventId:e.clientEventId,status:'merged'}))}));
  }
  if(route.endsWith('/device-health')) {
   let body='';for await(const chunk of req)body+=chunk;
   healthReports.push(JSON.parse(body));
   return res.end(JSON.stringify({ok:true}));
  }
  if(route.endsWith('/settings'))return res.end(JSON.stringify({kiosk_offline_mode:'true'}));
  res.statusCode=503;return res.end('{}');
 }
 try {
  if(route.includes('..'))throw Error();
  const name=route==='/kiosk'||route==='/'?'/index.html':route;
  res.setHeader('Content-Type',name.endsWith('.js')?'text/javascript':name.endsWith('.css')?'text/css':name.endsWith('.html')?'text/html':'application/octet-stream');
  res.end(await readFile(build+name));
 }catch{res.statusCode=404;res.end();}
});
await new Promise(r=>server.listen(0,'127.0.0.1',r));
const browser=await chromium.launch({channel:'chrome',headless:true});
const context=await browser.newContext({viewport:{width:390,height:844}});
const page=await context.newPage();
page.setDefaultTimeout(20000);
page.on('pageerror',e=>console.log(e.message));
await page.addInitScript(()=>localStorage.setItem('fams_kiosk_token','fams-kiosk-1.test'));
try{
 await page.goto('http://127.0.0.1:'+server.address().port+'/kiosk');
 await page.waitForFunction(() => performance.getEntriesByType('resource').some(e => e.name.includes('/api/device-health')));
 assert.equal(healthReports[0]?.pendingQueueSize, 0);
 await page.evaluate(async()=>await navigator.serviceWorker.ready.then(()=>true));
 await context.setOffline(true);
 await page.reload();
 assert.equal(sent.length,0);
 await page.evaluate(async () => {
   const db = await new Promise((resolve, reject) => {
     const request = indexedDB.open('fams_kiosk');
     request.onupgradeneeded = () => {
       if (!request.result.objectStoreNames.contains('offline_queue')) request.result.createObjectStore('offline_queue', { keyPath: 'localId' });
     };
     request.onsuccess = () => resolve(request.result);
     request.onerror = () => reject(request.error);
   });
   await new Promise((resolve, reject) => {
     const tx = db.transaction('offline_queue', 'readwrite');
     const store = tx.objectStore('offline_queue');
     tx.oncomplete = resolve;
     tx.onabort = () => reject(tx.error);
     for (let n = 0; n < 7000; n++) store.put({
       company: 1, localId: 'week-' + n, clientEventId: 'week-' + n,
       employeeCode: 'TEST' + (n % 250), eventType: 'auto', method: 'face',
       timestamp: new Date(Date.now() - (7000 - n) * 86400).toISOString(), confidence: 91
     });
   });
   db.close();
 });
 await page.reload();
 await page.reload();
 await page.getByText('7000 waiting to sync').waitFor();
 await context.setOffline(false);
 await page.getByText('7000 waiting to sync').waitFor({state:'hidden', timeout:60000});
 assert.equal(sent.length,7000);
 assert.equal(new Set(sent.map(e => e.clientEventId)).size,7000);
 console.log('Real Chrome IndexedDB and 7000 synthetic photo-free records passed');
 console.log('Chrome offline reloads, reconnect and sync passed');
} catch(err) {console.log((await page.locator('body').innerText()).slice(0,350));throw err;}
finally{await browser.close();server.close();}
