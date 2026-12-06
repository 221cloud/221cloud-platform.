const CACHE="nexus-ai-shell-v2";
const SHELL=["/nexus-ai/","/nexus-ai/styles.css","/nexus-ai/app.js","/nexus-ai/manifest.webmanifest","/nexus-ai/icon.svg"];
self.addEventListener("install",event=>event.waitUntil(caches.open(CACHE).then(cache=>cache.addAll(SHELL)).then(()=>self.skipWaiting())));
self.addEventListener("activate",event=>event.waitUntil(caches.keys().then(keys=>Promise.all(keys.filter(key=>key!==CACHE).map(key=>caches.delete(key)))).then(()=>self.clients.claim())));
self.addEventListener("fetch",event=>{
 const request=event.request;const url=new URL(request.url);
 if(request.method!=="GET"||url.origin!==self.location.origin||url.pathname.startsWith("/api/")||!url.pathname.startsWith("/nexus-ai/"))return;
 event.respondWith(fetch(request).then(response=>{if(response.ok&&(request.mode==="navigate"||SHELL.includes(url.pathname))){const copy=response.clone();caches.open(CACHE).then(cache=>cache.put(request,copy));}return response;}).catch(async()=>(await caches.match(request))||(await caches.match("/nexus-ai/"))));
});
