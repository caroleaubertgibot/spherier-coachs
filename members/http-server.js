'use strict';
const http=require('node:http'),fs=require('node:fs'),path=require('node:path');
const {createGate,validateEnvironment,reply}=require('./runtime');
const API=new Set(['referential','state','note','snapshot','history','journal','timeline','tour','access','refresh','prospect-event']);
function createServer({root=__dirname,env=process.env,client,invoke}={}){
 const config=JSON.parse(fs.readFileSync(path.join(root,'members-config.json')));
 validateEnvironment(config,env);
 const gate=createGate({config,env,client});
 const handlers=new Map();
 const call=(name,event)=>{
  if(!config.handoff)return invoke(name,event);
  if(!handlers.has(name))handlers.set(name,require('./source-handler').wrap({name,client,config:config.handoff,handler:e=>invoke(name,e)}));
  return handlers.get(name)(event);
 };
 const headers=JSON.parse(fs.readFileSync(path.join(root,'http-headers.json')));
 const server=http.createServer(async(req,res)=>{
  const send=(status,body,extra={})=>{res.writeHead(status,{...headers,'Cache-Control':'no-store',...extra});res.end(req.method==='HEAD'?undefined:body);};
  try{
   const url=new URL(req.url,config.siteUrl);
   if(url.pathname==='/health'){
    const result=await gate('referential',{httpMethod:'GET'});
    return send(result?503:200,result?'unavailable':'ok',{'Content-Type':'text/plain'});
   }
   const match=url.pathname.match(/^\/(?:api|\.netlify\/functions)\/([a-z-]+)$/);
   if(match){
    const name=match[1];if(!API.has(name)&&!(name==='member-route'&&config.handoff))return send(404,'Introuvable');
    if(!['GET','POST'].includes(req.method))return send(405,'Méthode non autorisée');
    if(req.method==='POST'&&req.headers.origin&&req.headers.origin!==config.siteUrl)return send(403,'Origine non autorisée');
    if(req.method==='POST'&&!/^application\/json(?:\s*;|$)/i.test(req.headers['content-type']||''))return send(415,'JSON requis');
    let bytes=0;const chunks=[];
    for await(const chunk of req){bytes+=chunk.length;if(bytes>2000000){send(413,'Requête trop volumineuse');req.resume();return;}chunks.push(chunk);}
    const event={httpMethod:req.method,path:url.pathname,queryStringParameters:Object.fromEntries(url.searchParams),body:Buffer.concat(chunks).toString('utf8'),headers:{...req.headers,'x-nf-client-connection-ip':req.headers['x-real-ip']||req.socket.remoteAddress},isBase64Encoded:false};
    const result=await gate(name==='member-route'?'state':name,event)||await call(name,event);
    return send(result.statusCode,result.body,result.headers);
   }
   if(!['GET','HEAD'].includes(req.method))return send(405,'Méthode non autorisée');
   let file=url.pathname==='/'?'spherier-v2.html':url.pathname==='/suivi'?'suivi.html':url.pathname.slice(1);
   if(['spherier-v2.html','suivi.html'].includes(file)&&!url.searchParams.has('c'))file='members-welcome.html';
   if(!/^[a-zA-Z0-9_-]+\.(html|css|js|txt)$/.test(file))return send(404,'Introuvable');
   const target=path.join(root,'public',file);if(!fs.existsSync(target)||!fs.statSync(target).isFile())return send(404,'Introuvable');
   const type={'.html':'text/html','.css':'text/css','.js':'text/javascript','.txt':'text/plain'}[path.extname(file)];
   return send(200,fs.readFileSync(target),{'Content-Type':type+'; charset=utf-8'});
  }catch{
   if(!res.headersSent){const e=reply(503,'members_unavailable','Ton espace est temporairement indisponible. Tes données sont conservées.');send(e.statusCode,e.body,e.headers);}else res.end();
  }
 });
 server.requestTimeout=30000;server.headersTimeout=15000;return server;
}
if(require.main===module){
 for(const [name,file] of Object.entries({SUPABASE_SECRET_KEY:'supabase-secret-key',NOTION_TOKEN:'notion-token'})){
  const p='/app/data/'+file;if(fs.existsSync(p))process.env[name]=fs.readFileSync(p,'utf8').trim();
 }
 const referenceConfig=JSON.parse(fs.readFileSync('/app/data/reference-config.json','utf8'));
 for(const key of ['DB_THEMES','DB_COMPETENCES','DB_RESSOURCES']){
  if(!/^[0-9a-f-]{32,36}$/i.test(referenceConfig[key]||''))throw Error('Configuration du référentiel absente');
  process.env[key]=referenceConfig[key];
 }
 if(!process.env.NOTION_TOKEN)throw Error('Accès au référentiel absent');
 const {creerClientServeur}=require('./supabase-client');
 // Business handlers log only error codes in this artifact, never UUIDs or bodies.
 console.error=()=>process.stderr.write('Spherier members: request failed\n');
 const server=createServer({client:creerClientServeur(),invoke:(name,event)=>require('./server/handlers/'+name+'.js').handler(event,{})});
 server.listen(3000,'0.0.0.0',()=>console.log('Sphérier membres prêt'));
 process.on('SIGTERM',()=>server.close(()=>process.exit(0)));
}
module.exports={createServer};
