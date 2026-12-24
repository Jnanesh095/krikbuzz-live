import express from 'express';
import cors from 'cors';
import bcrypt from 'bcrypt';
import jwt from 'jsonwebtoken';
import {randomUUID} from 'node:crypto';
import {createServer} from 'node:http';
import {WebSocketServer,WebSocket} from 'ws';
import {existsSync} from 'node:fs';
import {resolve} from 'node:path';
import {initial,score,delivery,randomDelivery,pointsFor,BUCKETS,nextPrediction,MAX_OVERS,TEAMS} from './cricket.js';
import {answerFrom,aiService} from './ai.js';

const error=(status,message)=>Object.assign(new Error(message),{status});
const safeUser=({id,email,name,role})=>({id,email,name,role});
const asyncRoute=fn=>(req,res,next)=>Promise.resolve(fn(req,res,next)).catch(next);
const matchId='demo';
const publicBall=({nextState,...b})=>b;
const validSince=s=>{if(s===undefined||s===null||s==='')return 0;if(!/^\d+$/.test(String(s))||!Number.isSafeInteger(Number(s)))throw error(400,'Invalid seq');return Number(s)};
export async function createApp({store,secret,ai=aiService(),interval=2500,auto=true,adminEmail,adminPassword,adminName='Match Admin',clientDir,allowedOrigin,eventPublisher}){
  if(!secret||secret.length<32)throw Error('JWT_SECRET must be at least 32 characters');
  if(adminEmail&&adminPassword){
    const email=adminEmail.toLowerCase().trim();
    if(!await store.one('users',{email})){
      if(adminPassword.length<8||Buffer.byteLength(adminPassword)>72)throw Error('Invalid admin password');
      await store.insert('users',{id:randomUUID(),email,name:adminName,role:'admin',passwordHash:await bcrypt.hash(adminPassword,12)});
    }else if((await store.one('users',{email})).role!=='admin')throw Error('Admin email already belongs to a fan; choose a different bootstrap email');
  }
  let latest=(await store.list('balls',{matchId},{seq:-1},1))[0],state=latest?.nextState??initial(),seq=latest?.seq??0;
  const app=express(),server=createServer(app),wss=new WebSocketServer({noServer:true,maxPayload:2048});
  const clients=new Set(),rate=new Map();let tail=Promise.resolve(),stopped=false;
  const serial=fn=>{const p=tail.then(fn);tail=p.catch(()=>{});return p};
  const send=(ws,event)=>{if(ws.readyState!==WebSocket.OPEN)return;if(ws.bufferedAmount>1024*1024){ws.close(1013,'Reconnect to replay');return}try{ws.send(JSON.stringify(event))}catch{ws.terminate()}};
  const broadcast=e=>{for(const ws of clients)send(ws,e);if(eventPublisher)Promise.resolve(eventPublisher(e)).catch(err=>console.warn("Redis publish:",err.message))};
  const standings=async()=>{
    const all=await store.list('predictions',{matchId});const map=new Map();
    for(const p of all){if(p.points==null)continue;const row=map.get(p.userId)??{userId:p.userId,name:p.name,points:0,correct:0,predictions:0};row.points+=p.points;row.correct+=p.points===10?1:0;row.predictions++;map.set(p.userId,row)}
    return [...map.values()].sort((a,b)=>b.points-a.points||b.correct-a.correct||a.name.localeCompare(b.name)||a.userId.localeCompare(b.userId)).map((x,i)=>({...x,rank:i+1}))
  };
  async function settle(b){if(b.overTotal===null)return;const list=await store.list('predictions',{matchId,innings:b.innings,over:b.over});for(const p of list)await store.update('predictions',{matchId,userId:p.userId,innings:b.innings,over:b.over},{points:pointsFor(p.bucket,b.overTotal),actualRuns:b.overTotal});}
  // Recompute any unresolved predictions after a process interruption.
  for(const p of await store.list('predictions',{matchId})){
    if(p.points!=null)continue;
    const bs=await store.list('balls',{matchId,innings:p.innings,over:p.over},{seq:1});
    const b=bs.find(x=>x.overTotal!==null);if(b)await settle(b);
    else if(p.innings<state.innings)await store.update('predictions',{matchId,userId:p.userId,innings:p.innings,over:p.over},{void:true,points:null});
  }
  const snapshot=()=>({id:matchId,matchId,teams:TEAMS.map(({code,name})=>({code,name})),status:'live',format:'5-over demo',maxOvers:MAX_OVERS,seq,score:latest?.score??score(state),nextInnings:state.innings,prediction:nextPrediction(state),aiEnabled:ai.enabled});
  const background=new Set();
  function task(fn){const p=Promise.resolve().then(fn).catch(e=>console.warn('Background task:',e.message)).finally(()=>background.delete(p));background.add(p)}
  async function advance(input=randomDelivery()){
    return serial(async()=>{
      if(![0,1,2,3,4,5,6].includes(input.runs)||![undefined,null,'wide','no-ball'].includes(input.extra)||typeof (input.wicket??false)!=='boolean'||(input.wicket&&(input.extra||input.runs!==0)))throw error(400,'Invalid delivery');
      const b=delivery(state,seq+1,input,matchId);
      await store.insert('balls',b);seq=b.seq;state=b.nextState;latest=b;
      // Fan-out precedes commentary, summaries and prediction settlement.
      broadcast({...publicBall(b),prediction:nextPrediction(state)});
      task(async()=>{if(!ai.enabled)return;const commentary=await ai.commentary(publicBall(b));await serial(async()=>{await store.update('balls',{matchId,seq:b.seq},{commentary,commentarySource:'gemini'});broadcast({type:'commentary',seq:b.seq,commentary,commentarySource:'gemini'})})});
      if(b.inningsComplete)task(async()=>{
        const facts={team:b.score.team,runs:b.score.runs,wickets:b.score.wickets,overs:b.score.overs,topScorer:Object.entries(b.batters).sort((a,c)=>c[1].runs-a[1].runs)[0],runRate:b.score.runRate};
        let highlights=[`${facts.team} finished on ${facts.runs}/${facts.wickets} in ${facts.overs} overs.`,`${facts.topScorer[0]} led with ${facts.topScorer[1].runs} runs.`,`Run rate: ${facts.runRate.toFixed(2)}.`],source='fallback';
        if(ai.enabled)try{const lines=(await ai.summary(facts)).split(/\n/).map(x=>x.trim()).filter(Boolean);if(lines.length===3){highlights=lines;source='gemini'}}catch{}
        const summary={matchId,innings:b.innings,highlights,source};await store.insert('summaries',summary);broadcast({type:'summary',...summary});
      });
      if(b.overTotal!==null){await settle(b);if(b.inningsComplete)await store.update('predictions',{matchId,innings:b.innings,over:{$gt:b.over}},{void:true,points:null});broadcast({type:'leaderboard',leaderboard:await standings()});}
      return publicBall(b);
    })
  }
  app.disable('x-powered-by');app.use(cors(allowedOrigin?{origin:allowedOrigin}:{}));app.use(express.json({limit:'16kb'}));
  const auth=asyncRoute(async(req,res,next)=>{const token=req.headers.authorization?.match(/^Bearer (.+)$/i)?.[1];if(!token)throw error(401,'Sign in required');let payload;try{payload=jwt.verify(token,secret,{algorithms:['HS256']})}catch{throw error(401,'Invalid or expired token')}const user=await store.one('users',{id:payload.sub});if(!user)throw error(401,'Unknown user');req.user=user;next()});
  const tokenFor=user=>({token:jwt.sign({sub:user.id},secret,{algorithm:'HS256',expiresIn:'7d'}),user:safeUser(user)});
  app.get('/api/health',(_,res)=>res.json({status:'ok'}));
  app.post('/api/auth/signup',asyncRoute(async(req,res)=>{
    let {email,password,name}=req.body??{};if(typeof email!=='string'||!/^\S+@\S+\.\S+$/.test(email.trim())||email.length>254||typeof name!=='string'||!name.trim()||name.length>60||typeof password!=='string'||password.length<8||Buffer.byteLength(password)>72)throw error(400,'Enter a valid email, name and password (8–72 bytes)');
    const user={id:randomUUID(),email:email.trim().toLowerCase(),name:name.trim(),role:'fan',passwordHash:await bcrypt.hash(password,12)};
    try{await store.insert('users',user)}catch(e){if(e.code===11000)throw error(409,'Email already registered');throw e}res.status(201).json(tokenFor(user));
  }));
  app.post('/api/auth/login',asyncRoute(async(req,res)=>{
    const {email,password}=req.body??{};if(typeof email!=='string'||typeof password!=='string'||Buffer.byteLength(password)>72)throw error(400,'Invalid credentials');
    const user=await store.one('users',{email:email.trim().toLowerCase()});if(!user||!await bcrypt.compare(password,user.passwordHash))throw error(401,'Invalid credentials');res.json(tokenFor(user));
  }));
  app.get('/api/matches',(_,res)=>res.json({matches:[snapshot()]}));
  app.param('id',(req,res,next,id)=>id===matchId?next():next(error(404,'Match not found')));
  app.get('/api/matches/:id/balls',asyncRoute(async(req,res)=>res.json({balls:(await store.list('balls',{matchId,seq:{$gt:validSince(req.query.since)}},{seq:1})).map(publicBall)})));
  app.get('/api/matches/:id',(_,res)=>res.json(snapshot()));
  app.get('/api/matches/:id/leaderboard',asyncRoute(async(_,res)=>res.json({leaderboard:await standings()})));
  app.get('/api/matches/:id/chat',asyncRoute(async(_,res)=>res.json({messages:(await store.list('chat',{matchId},{createdAt:-1},100)).reverse()})));
  app.get('/api/matches/:id/summaries',asyncRoute(async(_,res)=>res.json({summaries:await store.list('summaries',{matchId},{innings:-1},10)})));
  app.get('/api/matches/:id/predictions',auth,asyncRoute(async(req,res)=>res.json({predictions:await store.list('predictions',{matchId,userId:req.user.id},{innings:-1,over:-1})})));
  app.post('/api/matches/:id/predictions',auth,asyncRoute(async(req,res)=>{
    const {innings,over,bucket}=req.body??{};
    if(!Number.isSafeInteger(innings)||!Number.isInteger(over)||!BUCKETS.includes(bucket))throw error(400,'Invalid prediction');
    const p=await serial(async()=>{
      const target=nextPrediction(state);
      if(!target||target.innings!==innings||target.over!==over)throw error(409,'Prediction locked or over not open');
      const p={matchId,userId:req.user.id,name:req.user.name,innings,over,bucket,points:null,createdAt:new Date().toISOString()};
      try{return await store.insert('predictions',p)}catch(e){if(e.code===11000)throw error(409,'Already predicted for this over');throw e}
    });res.status(201).json({prediction:p});
  }));
  app.post('/api/matches/:id/chat',auth,asyncRoute(async(req,res)=>{
    const text=req.body?.text;if(typeof text!=='string'||!text.trim()||text.length>500)throw error(400,'Message must be 1–500 characters');
    const now=Date.now(),id=req.user.id,attempts=(rate.get(id)??[]).filter(t=>now-t<10000);
    if(attempts.length>=5)throw error(429,'Slow down: 5 messages per 10 seconds');attempts.push(now);rate.set(id,attempts);
    let allowed;try{allowed=await ai.moderate(text.trim())}catch{throw error(503,'Moderation temporarily unavailable; please retry')}
    if(!allowed)throw error(422,'Message blocked by moderation');
    const message={id:randomUUID(),matchId,userId:id,name:req.user.name,text:text.trim(),createdAt:new Date().toISOString()};
    await store.insert('chat',message);broadcast({type:'chat',message});res.status(201).json({message});
  }));
  app.post('/api/matches/:id/ask',asyncRoute(async(req,res)=>{
    const q=req.body?.question;if(typeof q!=='string'||!q.trim()||q.length>500)throw error(400,'Enter a question up to 500 characters');
    const intent=await ai.intent(q),head=(await store.list('balls',{matchId},{seq:-1},1))[0];
    const balls=head?await store.list('balls',{matchId,innings:head.innings},{seq:1}):[];
    res.json({answer:answerFrom(intent,balls)});
  }));
  app.post('/api/matches/:id/simulate',auth,asyncRoute(async(req,res)=>{if(req.user.role!=='admin')throw error(403,'Admin only');res.json({ball:await advance(req.body?.runs!==undefined?req.body:randomDelivery())})}));
  app.use('/api',(_,res)=>res.status(404).json({error:'Not found'}));
  if(clientDir&&existsSync(resolve(clientDir,'index.html'))){app.use(express.static(clientDir));app.get('*',(_,res)=>res.sendFile(resolve(clientDir,'index.html')))}
  app.use((err,req,res,next)=>{const status=err.status||500;if(status>=500)console.error(err.message);res.status(status).json({error:status===500?'Internal server error':err.message})});
  server.on('upgrade',(req,socket,head)=>{
    let url;try{url=new URL(req.url,'http://localhost');if(url.pathname!=='/ws'||url.searchParams.get('matchId')!==matchId)throw Error();validSince(url.searchParams.get('since'));if(allowedOrigin&&req.headers.origin&&req.headers.origin!==allowedOrigin)throw Error()}catch{socket.write('HTTP/1.1 400 Bad Request\r\n\r\n');socket.destroy();return}
    wss.handleUpgrade(req,socket,head,ws=>{
      ws.isAlive=true;ws.on('pong',()=>ws.isAlive=true);ws.on('error',()=>clients.delete(ws));ws.on('close',()=>clients.delete(ws));
      serial(async()=>{const since=validSince(url.searchParams.get('since'));if(since>seq){send(ws,{type:'reset',reason:'Sequence no longer available'});ws.close(1008,'Invalid sequence');return}
        const balls=await store.list('balls',{matchId,seq:{$gt:since}},{seq:1});
        for(const b of balls)send(ws,publicBall(b));
        send(ws,{type:'ready',match:snapshot()});if(ws.readyState===WebSocket.OPEN)clients.add(ws);
      }).catch(()=>ws.close(1011,'Replay failed'));
    })
  });
  const heartbeat=setInterval(()=>{for(const ws of wss.clients){if(!ws.isAlive){ws.terminate();continue}ws.isAlive=false;ws.ping()}for(const [id,t] of rate)if(t.every(x=>Date.now()-x>=10000))rate.delete(id)},30000);heartbeat.unref();
  let timer;
  function tick(){if(stopped)return;advance().catch(e=>console.error('Simulator:',e.message)).finally(()=>{if(!stopped)timer=setTimeout(tick,interval)})}
  if(auto)timer=setTimeout(tick,interval);
  return {app,server,advance,snapshot,async close(){stopped=true;clearTimeout(timer);clearInterval(heartbeat);for(const ws of wss.clients)ws.terminate();await tail;await Promise.allSettled([...background]);await new Promise(r=>server.close(r));await store.close()}};
}
