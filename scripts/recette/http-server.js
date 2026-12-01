'use strict';

// Adapter for the isolated Cloudron rehearsal. Business handlers are unchanged.
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const { gate, validateEnvironment } = require('./staging-runtime');
const API = new Set(['referential', 'state', 'note', 'snapshot', 'history', 'journal', 'timeline', 'tour', 'access', 'prospect-event', 'refresh']);
const MAX_BODY = 2000000;
const TYPES = { '.html': 'text/html', '.css': 'text/css', '.js': 'text/javascript', '.txt': 'text/plain' };

function createServer({ root = __dirname, env = process.env, handoffClient } = {}) {
  const config = JSON.parse(fs.readFileSync(path.join(root, 'staging-config.json'), 'utf8'));
  const headers = JSON.parse(fs.readFileSync(path.join(root, 'http-headers.json'), 'utf8'));
  validateEnvironment(config.target, env, { requireKey: false });
  const handoffPath=path.join(root,'handoff-config.json');
  const handoff=fs.existsSync(handoffPath)?require(path.join(root,'members-runtime.js')).createSourceGate({config:JSON.parse(fs.readFileSync(handoffPath)),client:handoffClient||require(path.join(root,'supabase-client.js')).creerClientServeur()}):null;
  const server = http.createServer(async (req, res) => {
    const reply = (status, body, extra = {}) => {
      res.writeHead(status, { ...headers, 'Cache-Control': 'no-store', ...extra });
      res.end(req.method === 'HEAD' ? undefined : body);
    };
    try {
      const url = new URL(req.url, config.target.siteUrl);
      if (url.pathname === '/health') return reply(200, 'ok', { 'Content-Type': 'text/plain; charset=utf-8' });
      const api = url.pathname.match(/^\/(?:api|\.netlify\/functions)\/([a-z-]+)$/);
      if (api) {
        if (!API.has(api[1])&&!(handoff&&api[1]==='member-route')) return reply(404, 'Introuvable');
        if (!['GET', 'POST'].includes(req.method)) return reply(405, 'Méthode non autorisée');
        if (req.method === 'POST' && (req.headers.origin && req.headers.origin !== config.target.siteUrl)) return reply(403, 'Origine non autorisée');
        if (req.method === 'POST' && !/^application\/json(?:\s*;|$)/i.test(req.headers['content-type'] || '')) return reply(415, 'JSON requis');
        let bytes = 0;
        const chunks = [];
        for await (const chunk of req) {
          bytes += chunk.length;
          if (bytes > MAX_BODY) { reply(413, 'Requête trop volumineuse'); req.resume(); return; }
          chunks.push(chunk);
        }
        const event = {
          httpMethod: req.method,
          path: url.pathname,
          headers: { ...req.headers, 'x-nf-client-connection-ip': req.headers['x-real-ip'] || req.socket.remoteAddress },
          queryStringParameters: Object.fromEntries(url.searchParams),
          body: Buffer.concat(chunks).toString('utf8'),
          isBase64Encoded: false,
        };
        const gateName=api[1]==='member-route'?'state':api[1];
        const refusal = gate(gateName, event, config, env);
        let result=refusal;
        if(!result&&handoff&&api[1]==='member-route')result=req.method==='GET'?await handoff(event):{statusCode:405,body:'Méthode non autorisée'};
        const personal=['state','note','snapshot','history','journal','timeline','tour'].includes(api[1]);
        if(!result&&handoff&&personal)result=await handoff(event,{write:true});
        if(!result){
          try{result=await require(path.join(root,'server/handlers',api[1]+'.js')).handler(event,{});}
          catch(error){if(handoff&&personal)result=await handoff(event,{write:true});if(!result)throw error;}
          if(handoff&&personal&&result.statusCode>=400)result=await handoff(event,{write:true})||result;
        }
        return reply(result.statusCode, result.body, result.headers);
      }
      if (!['GET', 'HEAD'].includes(req.method)) return reply(405, 'Méthode non autorisée');
      let file = url.pathname === '/' ? 'spherier-v2.html' : url.pathname === '/suivi' ? 'suivi.html' : url.pathname.slice(1);
      if(handoff&&['spherier-v2.html','suivi.html'].includes(file)&&url.searchParams.has('c')){
        const event={httpMethod:'GET',queryStringParameters:{uuid:url.searchParams.get('c')}};
        const permitted=gate('state',event,config,env);
        if(permitted)return reply(permitted.statusCode,permitted.body,permitted.headers);
        const route=await handoff(event);
        if(route.statusCode!==200)return reply(route.statusCode,route.body,route.headers);
        if(JSON.parse(route.body).status!=='legacy')file='member-transition.html';
      }
      // Only flat, generated public assets. Never resolve user input into server files.
      if (!/^[a-zA-Z0-9_-]+\.(html|css|js|txt)$/.test(file)) return reply(404, 'Introuvable');
      const publicFile = path.join(root, 'public', file);
      if (!fs.existsSync(publicFile) || !fs.statSync(publicFile).isFile()) return reply(404, 'Introuvable');
      reply(200, fs.readFileSync(publicFile), { 'Content-Type': TYPES[path.extname(file)] + '; charset=utf-8' });
    } catch {
      // Do not log personal links, request bodies or secrets.
      if (!res.headersSent) reply(500, 'Le serveur de test ne peut pas traiter cette demande.');
      else res.end();
    }
  });
  server.requestTimeout = 30000;
  server.headersTimeout = 15000;
  return server;
}

if (require.main === module) {
  const secretFile = '/app/data/supabase-secret-key';
  if (fs.existsSync(secretFile)) process.env.SUPABASE_SECRET_KEY = fs.readFileSync(secretFile, 'utf8').trim();
  const server = createServer();
  server.listen(3000, '0.0.0.0', () => console.log('Sphérier de recette prêt sur le port interne 3000.'));
  process.on('SIGTERM', () => server.close(() => process.exit(0)));
}
module.exports = { createServer };
