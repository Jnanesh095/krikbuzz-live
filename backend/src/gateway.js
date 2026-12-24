// Optional horizontally scaled WebSocket-only replica. HTTP writes stay on primary.
import dotenv from 'dotenv';
import {fileURLToPath} from 'node:url';
import {createServer} from 'node:http';
import {createClient} from 'redis';
import {WebSocketServer,WebSocket} from 'ws';
import {mongoStore} from './store.js';
import {nextPrediction} from './cricket.js';
dotenv.config({path:fileURLToPath(new URL('../../.env',import.meta.url))});
const env=process.env;
if(!env.REDIS_URL)throw Error('REDIS_URL required');
const primary=env.PRIMARY_URL||'http://localhost:4000',store=await mongoStore(env.MONGODB_URI||'mongodb://127.0.0.1:27017/krikbuzz');
const sub=createClient({url:env.REDIS_URL});const clients=new Map();
const server=createServer((req,res)=>{res.writeHead(200,{'Content-Type':'application/json'});res.end(JSON.stringify({status:sub.isReady?'ok':'unavailable'}))});
const wss=new WebSocketServer({noServer:true,maxPayload:2048});
function send(ws,e){if(ws.readyState!==WebSocket.OPEN)return false;if(ws.bufferedAmount>1024*1024){ws.close(1013,'Reconnect');return false}try{ws.send(JSON.stringify(e));return true}catch{ws.terminate();return false}}
function apply(ws,c,e){
  if(e.type==='ball'){
    if(e.seq<=c.seq)return;
    if(e.seq!==c.seq+1){ws.close(1013,'Sequence gap; replay');return}
    c.seq=e.seq;c.latest=e;
  }
  send(ws,e);
}
function disconnect(){for(const ws of clients.keys())ws.close(1013,'Redis reconnecting')}
sub.on('error',e=>{console.error('Redis:',e.message);disconnect()});sub.on('reconnecting',disconnect);sub.on('end',disconnect);
await sub.connect();
await sub.subscribe('krikbuzz:demo',message=>{
  let e;try{e=JSON.parse(message)}catch{return}
  for(const [ws,c] of clients){if(c.replaying){if(c.pending.length>5000)ws.close(1013,'Replay backlog');else c.pending.push(e)}else apply(ws,c,e)}
});
server.on('upgrade',(req,socket,head)=>{
  let since;
  try{const u=new URL(req.url,'http://localhost');const n=u.searchParams.get('since')||'0';since=Number(n);if(!sub.isReady||u.pathname!=='/ws'||u.searchParams.get('matchId')!=='demo'||!/^\d+$/.test(n)||!Number.isSafeInteger(since)||(env.ALLOWED_ORIGIN&&req.headers.origin&&req.headers.origin!==env.ALLOWED_ORIGIN))throw Error()}catch{socket.write('HTTP/1.1 400 Bad Request\r\n\r\n');socket.destroy();return}
  wss.handleUpgrade(req,socket,head,async ws=>{
    const c={seq:since,replaying:true,pending:[],latest:null};clients.set(ws,c);
    ws.isAlive=true;ws.on('pong',()=>ws.isAlive=true);ws.on('close',()=>clients.delete(ws));ws.on('error',()=>clients.delete(ws));
    try{
      const r=await fetch(primary+'/api/matches/demo',{signal:AbortSignal.timeout(5000)});if(!r.ok)throw Error('Primary unavailable');const snapshot=await r.json();
      if(since>snapshot.seq){send(ws,{type:'reset'});ws.close(1008,'Invalid sequence');return}
      // Subscribe before reading durable history; buffered Redis events bridge the race.
      const balls=await store.list('balls',{matchId:'demo',seq:{$gt:since}},{seq:1});
      for(const {nextState,...b} of balls)apply(ws,c,{...b,prediction:nextPrediction(nextState)});
      for(const e of c.pending)apply(ws,c,e);
      c.pending=[];c.replaying=false;
      if(c.seq<snapshot.seq){ws.close(1013,'Incomplete replay');return}
      const more=c.latest&&c.latest.seq>snapshot.seq;
      if(more){snapshot.score=c.latest.score;snapshot.seq=c.seq;snapshot.prediction=c.latest.prediction;}
      if(ws.readyState===WebSocket.OPEN)send(ws,{type:'ready',match:snapshot});
    }catch(e){console.warn('Gateway replay:',e.message);ws.close(1011,'Replay unavailable')}
  })
});
const heartbeat=setInterval(()=>{for(const ws of wss.clients){if(!ws.isAlive){ws.terminate();continue}ws.isAlive=false;ws.ping()}},30000);heartbeat.unref();
server.listen(Number(env.GATEWAY_PORT)||4001,()=>console.log('Redis WebSocket gateway ready'));
for(const sig of ['SIGTERM','SIGINT'])process.once(sig,async()=>{clearInterval(heartbeat);for(const ws of wss.clients)ws.terminate();server.close();await sub.quit();await store.close();process.exit(0)});
