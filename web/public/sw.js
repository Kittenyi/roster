const version='roster-1.4.1-v1'
const files=['','index.css','app.js','ce-180.png','ce-192.png','ce-512.png','manifest.webmanifest'].map(f=>'/roster/'+f)
self.addEventListener('install',e=>e.waitUntil(caches.open(version).then(c=>c.addAll(files)).then(()=>self.skipWaiting())))
self.addEventListener('activate',e=>e.waitUntil(self.clients.claim()))
self.addEventListener('fetch',e=>{
  const url=new URL(e.request.url)
  if(e.request.method!=='GET'||url.origin!==location.origin||!files.includes(url.pathname))return
  e.respondWith(caches.open(version).then(async c=>(await c.match(url.pathname))||fetch(e.request)))
})
