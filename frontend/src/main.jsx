import React,{useState,useEffect,useRef,useCallback} from 'react';
import {createRoot} from 'react-dom/client';
import {Activity,ArrowUpRight,Radio,MessageCircle,Trophy,Sparkles,Send,ChevronRight,LogOut,UserRound,Menu,X,Target,ShieldCheck,RefreshCw,WifiOff,Clock3} from 'lucide-react';
import './style.css';

const base=(import.meta.env.VITE_API_URL||'').replace(/\/$/,'');
async function api(path,options={},token){
  const res=await fetch(base+'/api'+path,{...options,headers:{'Content-Type':'application/json',...(token?{Authorization:'Bearer '+token}:{}),...options.headers}});
  let body;try{body=await res.json()}catch{throw Error('Server returned an invalid response')}
  if(!res.ok)throw Error(body.error||'Request failed');return body;
}
const match='/matches/demo';
const post=(path,data,token)=>api(path,{method:'POST',body:JSON.stringify(data)},token);
function storedAuth(){try{return JSON.parse(localStorage.getItem('krikbuzz-auth'))}catch{return null}}
const teamNames={IND:'India',AUS:'Australia'};
function flag(team){return team==='IND'?'🇮🇳':'🇦🇺'}
const fmtTime=t=>new Date(t).toLocaleTimeString([], {hour:'2-digit',minute:'2-digit'});
function Ball({ball}){const mark=ball.wicket?'W':ball.extra==='wide'?'Wd':ball.extra==='no-ball'?'Nb':ball.runs;return <span className={'ball '+(ball.wicket?'wicket':ball.extra?'extra':ball.runs>=4?'boundary':'')} title={ball.commentary}>{mark}</span>}
function Panel({children,className='',id}){return <section id={id} className={'panel '+className}>{children}</section>}
function PanelHead({icon:Icon,title,sub,children}){return <div className="panel-head"><div className="flex items-center gap-3 min-w-0"><div className="iconbox"><Icon size={19}/></div><div><h2>{title}</h2>{sub&&<p>{sub}</p>}</div></div>{children}</div>}
function Empty({children}){return <p className="empty">{children}</p>}
function ErrorText({error}){return error?<p role="alert" className="error">{error}</p>:null}
function useMatch(){
  const [data,setData]=useState(null),[balls,setBalls]=useState([]),[connection,setConnection]=useState('connecting'),[error,setError]=useState(''),[leaderboard,setLeaderboard]=useState([]),[chat,setChat]=useState([]),[summaries,setSummaries]=useState([]);
  const seq=useRef(0),socket=useRef(null),alive=useRef(true);
  const syncExtras=useCallback(async()=>{try{const [l,c,s]=await Promise.all([api(match+'/leaderboard'),api(match+'/chat'),api(match+'/summaries')]);if(!alive.current)return;setLeaderboard(l.leaderboard);setChat(old=>mergeMessages(c.messages,old));setSummaries(old=>mergeSummaries(s.summaries,old));}catch(e){if(alive.current)setError(e.message)}},[]);
  useEffect(()=>{
    alive.current=true;let retry,attempt=0,closed=false;
    function connect(){
      if(closed)return;setConnection('connecting');
      const wsBase=base?base.replace(/^http/,'ws'):(location.protocol==='https:'?'wss:':'ws:')+'//'+location.host;
      const ws=new WebSocket(wsBase+'/ws?matchId=demo&since='+seq.current);socket.current=ws;
      ws.onmessage=e=>{
        if(closed)return;let msg;try{msg=JSON.parse(e.data)}catch{return}
        if(msg.type==='ball'){
          if(msg.seq<=seq.current)return;
          if(msg.seq!==seq.current+1){ws.close(4000,'Sequence gap');return;}
          seq.current=msg.seq;
          setBalls(old=>[...old,msg].slice(-400));
          setData(old=>({...old,score:msg.score,seq:msg.seq,prediction:Object.hasOwn(msg,"prediction")?msg.prediction:old?.prediction}));
        }else if(msg.type==='ready'){setData(msg.match);setConnection('live');setError('');attempt=0;syncExtras()}
        else if(msg.type==='reset'){seq.current=0;setBalls([])}
        else if(msg.type==='commentary'){setBalls(old=>old.map(b=>b.seq===msg.seq?{...b,commentary:msg.commentary,commentarySource:msg.commentarySource}:b))}
        else if(msg.type==='chat')setChat(old=>mergeMessages(old,[msg.message]));
        else if(msg.type==='leaderboard')setLeaderboard(msg.leaderboard);
        else if(msg.type==='summary')setSummaries(old=>mergeSummaries(old,[msg]));
      };
      ws.onclose=()=>{if(!closed){setConnection('offline');retry=setTimeout(connect,Math.min(10000,750*2**Math.min(attempt++,4)));}};
      ws.onerror=()=>ws.close();
    }
    api(match).then(x=>{if(!closed)setData(prev=>prev?.seq>x.seq?prev:x)}).catch(e=>{if(!closed)setError(e.message)});
    connect();return()=>{alive.current=false;closed=true;clearTimeout(retry);socket.current?.close()};
  },[syncExtras]);
  return {data,balls,connection,error,leaderboard,chat,summaries,syncExtras};
}
function mergeMessages(a,b){return [...new Map([...a,...b].map(x=>[x.id,x])).values()].sort((a,b)=>a.createdAt.localeCompare(b.createdAt)).slice(-100)}
function mergeSummaries(a,b){return [...new Map([...a,...b].map(x=>[x.innings,x])).values()].sort((a,b)=>b.innings-a.innings).slice(0,10)}

function LoginModal({onClose,onAuth}){
  const [signup,setSignup]=useState(false),[name,setName]=useState(''),[email,setEmail]=useState(''),[password,setPassword]=useState(''),[busy,setBusy]=useState(false),[error,setError]=useState('');
  const dialog=useRef(null);
  useEffect(()=>{dialog.current.showModal();},[]);
  async function submit(e){e.preventDefault();setBusy(true);setError('');try{const a=await post('/auth/'+(signup?'signup':'login'),signup?{name,email,password}:{email,password});onAuth(a);onClose()}catch(e){setError(e.message)}finally{setBusy(false)}}
  return <dialog ref={dialog} className="auth-dialog" onCancel={e=>{e.preventDefault();onClose()}}><div className="flex justify-between items-center mb-5"><h2 className="text-2xl font-bold">{signup?'Join the stands':'Welcome back'}</h2><button className="quiet" onClick={onClose} aria-label="Close sign in"><X/></button></div><p className="text-muted mb-5">Sign in to make predictions and join live fan chat.</p><form className="grid gap-4" onSubmit={submit}>{signup&&<label>Name<input autoComplete="name" required maxLength={60} value={name} onChange={e=>setName(e.target.value)}/></label>}<label>Email<input type="email" autoComplete="email" required value={email} onChange={e=>setEmail(e.target.value)}/></label><label>Password<input required minLength={signup?8:1} type="password" autoComplete={signup?'new-password':'current-password'} value={password} onChange={e=>setPassword(e.target.value)}/></label><ErrorText error={error}/><button disabled={busy} className="primary">{busy?'Please wait…':signup?'Create account':'Sign in'}</button></form><button className="text-mint mt-5 text-sm" onClick={()=>{setSignup(!signup);setError('')}}>{signup?'Already a fan? Sign in':'New here? Create an account'}</button></dialog>
}
function Scoreboard({data,balls,connection,auth}){
  const s=data?.score,team=s?.team??'IND',recent=balls.filter(b=>b.innings===s?.innings&&b.over===balls.filter(x=>x.innings===s?.innings).at(-1)?.over),[simError,setSimError]=useState('');
  async function simulate(){try{setSimError('');await post(match+'/simulate',{},auth.token)}catch(e){setSimError(e.message)}}
  return <section id="overview" className="scoreboard">
    <div className="score-top"><div className="flex flex-wrap items-center gap-3"><span className={'live-pill '+(connection!=='live'?'paused':'')}><span className="live-dot"/>{connection==='live'?'LIVE':connection==='offline'?'RECONNECTING':'CONNECTING'}</span><span className="text-sm text-slate-200">Demo series · {data?.format??'5-over demo'}</span></div><span className="score-seq"><Activity size={14}/> Delivery #{data?.seq??'—'}</span></div>
    <div className="score-main">
      <div className="teams"><div className="team"><span className="flag">{flag('IND')}</span><div><p>IND</p><span>India</span></div>{team==='IND'&&<span className="batting">BATTING</span>}</div><div className="versus">vs</div><div className="team"><span className="flag">{flag('AUS')}</span><div><p>AUS</p><span>Australia</span></div>{team==='AUS'&&<span className="batting">BATTING</span>}</div></div>
      <div className="score-number"><p>{teamNames[team]} · Innings {s?.innings??1}</p><div><strong>{s?.runs??'—'}<span>/{s?.wickets??'—'}</span></strong><span className="overs">({s?.overs??'—'} ov)</span></div><span className="score-status">{s?.finished?'Innings complete · next innings starting':s?.target?'Chasing '+s.target:'Simulated live action'}</span></div>
      <div className="metrics"><div><span>RUN RATE</span><strong>{s?.runRate?.toFixed(2)??'—'}</strong></div><div><span>LEGAL BALLS</span><strong>{s?.legalBalls??'—'}<small> / {(data?.maxOvers??5)*6}</small></strong></div><div><span>GAME</span><strong>{s?.game??'—'}</strong></div></div>
    </div>
    <div className="score-bottom"><div className="flex items-center gap-3 flex-wrap"><span className="text-xs font-semibold text-slate-300">THIS OVER</span><div className="flex gap-1.5 flex-wrap">{recent.length?recent.map(b=><Ball key={b.seq} ball={b}/>):<span className="text-sm text-slate-300">Awaiting first ball</span>}</div></div>{auth?.user.role==='admin'&&<button onClick={simulate} className="small-button">Simulate delivery</button>}<span className="text-xs text-slate-300">Auto-updates every 2.5s</span></div><ErrorText error={simError}/>
  </section>
}
function Feed({balls,connection}){
  const [wicketsOnly,setWicketsOnly]=useState(false);
  const visible=balls.filter(b=>!wicketsOnly||b.wicket).slice(-30).reverse();
  return <Panel id="commentary" className="feed"><PanelHead icon={Radio} title="Ball-by-ball" sub="Every delivery, as it happens"><div className="flex gap-1"><button className={'filter '+(!wicketsOnly?'selected':'')} onClick={()=>setWicketsOnly(false)}>All</button><button className={'filter '+(wicketsOnly?'selected':'')} onClick={()=>setWicketsOnly(true)}>Wickets</button></div></PanelHead><div className="feed-list" aria-label="Ball commentary">{visible.length?visible.map(b=><article key={b.seq} className="feed-row"><div className="ball-time"><strong>{b.over-1}.{b.ball}</strong><small>#{b.seq}</small></div><Ball ball={b}/><div className="flex-1 min-w-0"><div className="flex items-center gap-2"><strong className="text-sm">{b.batter}</strong>{b.wicket&&<span className="tag red">WICKET</span>}{!b.wicket&&b.runs>=4&&<span className="tag">BOUNDARY</span>}</div><p>{b.commentary}</p><span className="text-xs text-muted">{b.score.team} · {b.score.runs}/{b.score.wickets} · {b.score.overs} ov {b.commentarySource==='gemini'&&<span className="text-mint">✦ AI</span>}</span></div></article>):<Empty>{connection==='connecting'?'Loading deliveries…':wicketsOnly?'No wickets yet.':'Waiting for the first delivery.'}</Empty>}</div></Panel>
}
function Predictions({data,auth,onLogin,balls}){
  const p=data?.prediction,[bucket,setBucket]=useState(''),[own,setOwn]=useState([]),[error,setError]=useState(''),[busy,setBusy]=useState(false);
  useEffect(()=>{setBucket('');setError('')},[p?.innings,p?.over]);
  useEffect(()=>{let active=true;if(!auth){setOwn([]);return}api(match+'/predictions',{},auth.token).then(x=>{if(active)setOwn(x.predictions)}).catch(e=>{if(active)setError(e.message)});return()=>{active=false}},[auth,balls.filter(x=>x.overTotal!==null).at(-1)?.seq]);
  const placed=own.find(x=>x.innings===p?.innings&&x.over===p?.over);
  async function submit(){if(!auth){onLogin();return}if(!bucket||!p)return;setBusy(true);setError('');try{const r=await post(match+'/predictions',{...p,bucket},auth.token);setOwn(old=>[r.prediction,...old])}catch(e){setError(e.message)}finally{setBusy(false)}}
  return <Panel id="predictions"><PanelHead icon={Target} title="Predict the over" sub="Make every ball count"><span className="tag">+10 PTS</span></PanelHead><div className="panel-body"><div className="flex justify-between items-center mb-3"><span className="text-sm text-muted">Runs in the next over</span><span className="text-xs font-bold text-mint">{p?'OVER '+p.over:'LOCKED'}</span></div><div className="grid grid-cols-3 gap-2">{['0-5','6-10','11+'].map(x=><button key={x} disabled={!p||!!placed||busy} aria-pressed={(placed?.bucket??bucket)===x} onClick={()=>setBucket(x)} className={'bucket '+((placed?.bucket??bucket)===x?'chosen':'')}><strong>{x}</strong><span>runs</span></button>)}</div><button className="primary w-full mt-3" disabled={!!placed||!p||busy||(!bucket&&!!auth)} onClick={submit}>{placed?'Prediction locked in':busy?'Submitting…':!auth?'Sign in to predict':'Lock prediction'}{!placed&&<ChevronRight size={17}/>}</button><p className="hint"><ShieldCheck size={14}/> Locks at first delivery · 10 exact, 3 adjacent</p><ErrorText error={error}/>{own.find(x=>x.points!=null)&&<p className="text-xs mt-2 text-muted">Last result: +{own.find(x=>x.points!=null).points} points</p>}</div></Panel>
}
function Leaderboard({list}){return <Panel id="leaderboard"><PanelHead icon={Trophy} title="Fan leaderboard" sub="Top match predictors"/><div className="px-5 pb-4"><div className="table-heading"><span>RANK / FAN</span><span>PTS</span></div>{list.length?list.slice(0,10).map(r=><div className="rank-row" key={r.userId}><span className={'rank '+(r.rank===1?'first':'')}>{r.rank}</span><span className="avatar">{r.name[0]?.toUpperCase()}</span><div className="flex-1 truncate"><strong className="text-sm">{r.name}</strong><p className="text-xs text-muted">{r.correct} correct · {r.predictions} scored</p></div><strong className="text-mint tabular-nums">{r.points}</strong></div>):<Empty>Predict an over to earn your place here.</Empty>}</div></Panel>}
function Chat({messages,auth,onLogin}){
  const [value,setValue]=useState(''),[busy,setBusy]=useState(false),[error,setError]=useState('');
  const bottom=useRef(null);useEffect(()=>{if(bottom.current){const el=bottom.current;el.scrollTop=el.scrollHeight}},[messages.length,messages.at(-1)?.id]);
  async function send(e){e.preventDefault();if(!auth){onLogin();return}if(!value.trim())return;setBusy(true);setError('');try{await post(match+'/chat',{text:value},auth.token);setValue('')}catch(e){setError(e.message)}finally{setBusy(false)}}
  return <Panel id="chat"><PanelHead icon={MessageCircle} title="Fan chat" sub="The virtual stands"><span className="tag">LIVE</span></PanelHead><div className="chat-list" ref={bottom} role="log" aria-label="Fan messages">{messages.length?messages.map(m=><div key={m.id} className="chat-msg"><span className="avatar">{m.name[0]?.toUpperCase()}</span><div className="min-w-0"><div className="flex gap-2 items-center"><strong className="text-sm">{m.name}</strong><time className="text-xs text-muted">{fmtTime(m.createdAt)}</time></div><p className="break-words">{m.text}</p></div></div>):<Empty>No messages yet. Start the conversation!</Empty>}</div><form onSubmit={send} className="chat-form"><label className="sr-only" htmlFor="message">Chat message</label><input id="message" placeholder={auth?'Share your match take…':'Sign in to join chat'} maxLength={500} value={value} onChange={e=>setValue(e.target.value)} readOnly={!auth} onClick={()=>!auth&&onLogin()}/><button className="send" aria-label="Send chat message" disabled={busy||(!value.trim()&&!!auth)}><Send size={18}/></button></form><div className="px-5 pb-4"><ErrorText error={error}/><p className="hint"><ShieldCheck size={14}/> Moderated · 5 messages / 10 sec</p></div></Panel>
}
function Ask({enabled}){
  const [q,setQ]=useState(''),[answer,setAnswer]=useState(''),[busy,setBusy]=useState(false),[error,setError]=useState('');
  async function ask(question){if(!question.trim())return;setQ(question);setBusy(true);setError('');setAnswer('');try{const r=await post(match+'/ask',{question});setAnswer(r.answer)}catch(e){setError(e.message)}finally{setBusy(false)}}
  return <Panel id="ask" className="ask-panel"><PanelHead icon={Sparkles} title="Ask the match" sub={enabled?'Gemini · Grounded in match data':'Match-data mode · Gemini not configured'}/><div className="panel-body pt-0"><p className="text-sm text-muted mb-3">Get answers based on the actual simulated deliveries.</p><div className="suggestions">{['Who is the top scorer?','What is the run rate?','How many wickets?'].map(question=><button key={question} disabled={busy} onClick={()=>ask(question)}>{question}<ArrowUpRight size={13}/></button>)}</div><form className="chat-form !px-0 !pb-0" onSubmit={e=>{e.preventDefault();ask(q)}}><label htmlFor="ask-input" className="sr-only">Ask a question</label><input id="ask-input" placeholder="Ask about the match…" maxLength={500} value={q} onChange={e=>setQ(e.target.value)}/><button className="send" aria-label="Ask question" disabled={busy||!q.trim()}><Send size={18}/></button></form>{busy&&<p className="hint" role="status">Checking stored match facts…</p>}{answer&&<div className="answer" role="status"><Sparkles size={17}/><p>{answer}</p></div>}<ErrorText error={error}/></div></Panel>
}
function App(){
  const {data,balls,connection,error,leaderboard,chat,summaries,syncExtras}=useMatch();
  const [auth,setAuth]=useState(storedAuth),[login,setLogin]=useState(false),[menu,setMenu]=useState(false);
  function setUser(a){setAuth(a);if(a)localStorage.setItem('krikbuzz-auth',JSON.stringify(a));else localStorage.removeItem('krikbuzz-auth')}
  const nav=[['Overview','#overview'],['Commentary','#commentary'],['Predictions','#predictions'],['Fan chat','#chat'],['Ask AI','#ask']];
  return <><header className="header"><div className="header-inner"><a href="#overview" className="brand"><span className="logo"><Activity size={23} strokeWidth={3}/></span><span>Krikbuzz<span className="brand-live">Live</span></span></a><nav aria-label="Main navigation" className={menu?'nav open':'nav'}>{nav.map(([name,href])=><a key={href} href={href} onClick={()=>setMenu(false)}>{name}</a>)}</nav><div className="flex items-center gap-2">{auth?<><span className="hidden sm:inline text-sm text-muted">{auth.user.name}</span><button className="quiet" onClick={()=>setUser(null)} aria-label="Sign out"><LogOut size={19}/></button></>:<button className="login-button" onClick={()=>setLogin(true)}><UserRound size={16}/> Sign in</button>}<button className="quiet mobile-menu" onClick={()=>setMenu(!menu)} aria-label="Toggle navigation" aria-expanded={menu}>{menu?<X/>:<Menu/>}</button></div></div></header>
  <main className="container-main"><div className="page-top"><div><div className="crumb">CRICKET <ChevronRight size={13}/> MATCH CENTRE</div><h1>Live match centre</h1><p>Follow the game. Predict the action. Join the fans.</p></div><div className="demo-marker"><span className="live-dot"/><span>SIMULATED MATCH</span></div></div>
  {connection==='offline'&&<div className="notice" role="status"><WifiOff size={18}/> Connection lost. Reconnecting and recovering missed deliveries…</div>}{error&&<div className="notice" role="alert">{error}<button onClick={syncExtras} className="small-button"><RefreshCw size={14}/> Retry</button></div>}
  <Scoreboard data={data} balls={balls} connection={connection} auth={auth}/>
  <div className="content-grid"><div className="main-col"><Feed balls={balls} connection={connection}/>{summaries.length>0&&<Panel><PanelHead icon={Clock3} title="Innings recap" sub={'Innings '+summaries[0].innings+' · '+summaries[0].source}/><ul className="summary-list">{summaries[0].highlights.map((h,i)=><li key={i}>{h}</li>)}</ul></Panel>}<Chat messages={chat} auth={auth} onLogin={()=>setLogin(true)}/></div><aside className="side-col"><Predictions data={data} auth={auth} onLogin={()=>setLogin(true)} balls={balls}/><Leaderboard list={leaderboard}/><Ask enabled={data?.aiEnabled}/></aside></div>
  <footer><span>Krikbuzz Live</span><span>Independent simulated cricket demo · Not a real fixture</span></footer></main>{login&&<LoginModal onClose={()=>setLogin(false)} onAuth={setUser}/>}</>
}
createRoot(document.getElementById('root')).render(<App/>);
