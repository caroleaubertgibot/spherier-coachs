// Visual workshop only: local files, fictional state in the browser, no member APIs.
import http from 'node:http';
import fs from 'node:fs/promises';
const routes=new Map([
  ['/','2026-10-23-mois/index.html'],
  ['/mois','2026-10-23-mois/index.html'],
  ['/suivi','2026-10-23-mois/index.html'],
  ['/mois.css','2026-10-23-mois/mois.css'],
  ['/mois.js','2026-10-23-mois/mois.js'],
  ['/arrival.js','2026-10-23-mois/arrival.js'],
  ['/priorities-core.js','../public/spherier-priorities-core.js'],
  ['/reference.json','2026-10-23-couleurs/reference.json'],
]);
export function startPreview(port=Number(process.env.SPHERIER_MOIS_PORT||49808)) {
  const server=http.createServer(async(req,res)=>{
    const path=new URL(req.url,'http://127.0.0.1').pathname;
    if(req.method!=='GET' || !routes.has(path)){res.writeHead(404);res.end('Introuvable');return;}
    try {
      const file=routes.get(path),content=await fs.readFile(new URL(file,import.meta.url));
      const type=file.endsWith('.css')?'text/css':file.endsWith('.js')?'text/javascript':file.endsWith('.json')?'application/json':'text/html';
      res.writeHead(200,{'Content-Type':type+'; charset=utf-8','Cache-Control':'no-store','X-Content-Type-Options':'nosniff'});res.end(content);
    }catch{res.writeHead(500);res.end('Aperçu indisponible');}
  });
  return new Promise((resolve,reject)=>{server.once('error',reject);server.listen(port,'127.0.0.1',()=>resolve({server,url:`http://127.0.0.1:${server.address().port}`}));});
}
if(process.argv[1] && new URL(import.meta.url).pathname===process.argv[1]) {
  const instance=await startPreview();console.log(`Mon suivi · Aperçu local : ${instance.url}/suivi`);
}
