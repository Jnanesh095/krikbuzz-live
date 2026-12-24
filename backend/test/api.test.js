import {test} from 'node:test';
import assert from 'node:assert/strict';
import {WebSocket} from 'ws';
import {once} from 'node:events';
import {createApp} from '../src/app.js';
import {memoryStore} from '../src/store.js';
import {aiService} from '../src/ai.js';
const pause=ms=>new Promise(r=>setTimeout(r,ms));
async function setup(t,options={}){
 const service=await createApp({store:memoryStore(),secret:'test-secret-which-is-at-least-32-characters',auto:false,adminEmail:'admin@example.com',adminPassword:'testadmin123',...options});
 service.server.listen(0,'127.0.0.1');await once(service.server,'listening');const base='http://127.0.0.1:'+service.server.address().port;
 t.after(()=>service.close());
 async function req(path,body,token){const r=await fetch(base+'/api'+path,{method:body===undefined?'GET':'POST',headers:{'Content-Type':'application/json',...(token?{Authorization:'Bearer '+token}:{})},body:body===undefined?undefined:JSON.stringify(body)});return {status:r.status,data:await r.json()}}
 async function fan(name='Fan'){return (await req('/auth/signup',{name,email:name+'@example.com',password:'password123',role:'admin'})).data}
 async function ws(since=0){let socket=new WebSocket(base.replace('http','ws')+'/ws?matchId=demo&since='+since);const events=[];socket.on('message',m=>events.push(JSON.parse(m)));await once(socket,'open');return {socket,events}}
 return {service,req,fan,ws};
}
async function until(predicate,timeout=2000){let end=Date.now()+timeout;while(!predicate()){if(Date.now()>end)throw Error('Timed out waiting for event');await pause(10)}}
const M='/matches/demo';
test('M1 health, signup/login, role injection denied, admin simulation',async t=>{
 const {req,fan}=await setup(t);
 assert.deepEqual((await req('/health')).data,{status:'ok'});const a=await fan();assert.equal(a.user.role,'fan');assert.ok(a.token);assert.equal(a.user.passwordHash,undefined);
 assert.equal((await req('/auth/signup',{name:'Fan',email:'fan@example.com',password:'password123'})).status,409);
 assert.equal((await req('/auth/login',{email:'fan@example.com',password:'wrongpass'})).status,401);
 assert.equal((await req(M+'/simulate',{},a.token)).status,403);
 assert.equal((await req(M+'/simulate',{})).status,401);
 const admin=(await req('/auth/login',{email:'admin@example.com',password:'testadmin123'})).data;assert.equal(admin.user.role,'admin');
 assert.equal((await req(M+'/simulate',{runs:4},admin.token)).data.ball.score.runs,4);
 assert.equal((await req('/matches')).data.matches[0].id,'demo');
});
test('M2/M3 two fans receive ordered broadcast within 1s; missed-ball replay before live',async t=>{
 const {service,ws,req}=await setup(t);const a=await ws(),b=await ws();
 await until(()=>a.events.some(x=>x.type==='ready')&&b.events.some(x=>x.type==='ready'));
 const start=Date.now();await service.advance({runs:1});await until(()=>a.events.some(x=>x.seq===1)&&b.events.some(x=>x.seq===1),1000);assert.ok(Date.now()-start<1000);
 b.socket.close();await service.advance({runs:0,extra:'wide'});await service.advance({runs:6});
 const re=await ws(1);await service.advance({runs:0});await until(()=>re.events.some(x=>x.seq===4));
 assert.deepEqual(re.events.filter(x=>x.type==='ball').map(x=>x.seq),[2,3,4]);
 const stored=(await req(M+'/balls?since=1')).data.balls;assert.deepEqual(stored.map(x=>x.seq),[2,3,4]);assert.equal(stored.at(-1).score.overs,'0.3');
 assert.equal((await req(M+'/balls?since=-1')).status,400);
});
test('M4 predicts once, locks on wide, awards exact and adjacent points',async t=>{
 const {service,req,fan}=await setup(t);const a=await fan('A'),b=await fan('B');
 const pred={innings:1,over:1,bucket:'6-10'};
 assert.equal((await req(M+'/predictions',pred,a.token)).status,201);
 assert.equal((await req(M+'/predictions',pred,a.token)).status,409);
 assert.equal((await req(M+'/predictions',{...pred,bucket:'0-5'},b.token)).status,201);
 await service.advance({runs:0,extra:'wide'});assert.equal((await req(M+'/predictions',pred,a.token)).status,409);
 for(let i=0;i<6;i++)await service.advance({runs:1});
 const list=(await req(M+'/leaderboard')).data.leaderboard;assert.deepEqual(list.map(x=>x.points),[10,3]);
});
test('M5 chat moderation 422, broadcast, persistence, rate limiting 429',async t=>{
 const {req,fan,ws}=await setup(t);const a=await fan(),c=await ws();await until(()=>c.events.some(x=>x.type==='ready'));
 assert.equal((await req(M+'/chat',{text:'you idiot'},a.token)).status,422);
 for(let i=0;i<4;i++)assert.equal((await req(M+'/chat',{text:'Great match '+i},a.token)).status,201);
 assert.equal((await req(M+'/chat',{text:'one more'},a.token)).status,429);
 await until(()=>c.events.filter(x=>x.type==='chat').length===4);
 assert.equal((await req(M+'/chat')).data.messages.length,4);
});
test('M6 slow AI does not block deliveries; ask uses only stored facts; commentary update persisted',async t=>{
 let release;const pending=new Promise(r=>release=r);const ai={...aiService(),enabled:true,commentary:()=>pending,summary:async()=>''};
 const {service,req,ws}=await setup(t,{ai});const c=await ws();await until(()=>c.events.some(x=>x.type==='ready'));
 await service.advance({runs:6});await until(()=>c.events.some(x=>x.type==='ball'));assert.equal(c.events.find(x=>x.type==='ball').commentarySource,'fallback');
 assert.match((await req(M+'/ask',{question:'Who is the top scorer?'})).data.answer,/6 runs/);
 assert.match((await req(M+'/ask',{question:'What is the weather tomorrow?'})).data.answer,/cannot answer/);
 release('Six runs!');await until(()=>c.events.some(x=>x.type==='commentary'));assert.equal((await req(M+'/balls?since=0')).data.balls[0].commentarySource,'gemini');
});
test('simulator loops by itself',async t=>{
 const {service}=await setup(t,{auto:true,interval:30});await until(()=>service.snapshot().seq>=3);assert.ok(service.snapshot().seq>=3);
});
test('G2 innings summary delivers three stored highlights',async t=>{
 const {service,req,ws}=await setup(t);const c=await ws();await until(()=>c.events.some(x=>x.type==='ready'));
 for(let i=0;i<10;i++)await service.advance({runs:0,wicket:true});
 await until(()=>c.events.some(x=>x.type==='summary'));
 const {data}=await req(M+'/summaries');assert.equal(data.summaries[0].highlights.length,3);assert.equal(data.summaries[0].innings,1);
});
