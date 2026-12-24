export const MAX_OVERS = 5;
export const TEAMS = [{code:'IND',name:'India',players:['R. Sharma','S. Gill','V. Kohli','S. Yadav','H. Pandya','R. Jadeja','A. Patel','K. Yadav','J. Bumrah','M. Siraj','A. Singh']},{code:'AUS',name:'Australia',players:['T. Head','M. Marsh','S. Smith','G. Maxwell','M. Stoinis','T. David','M. Wade','P. Cummins','M. Starc','A. Zampa','J. Hazlewood']}];
export const BUCKETS=['0-5','6-10','11+'];
export const bucketFor=n=>n<=5?BUCKETS[0]:n<=10?BUCKETS[1]:BUCKETS[2];
export function pointsFor(guess, actual){let d=Math.abs(BUCKETS.indexOf(guess)-BUCKETS.indexOf(bucketFor(actual)));return d===0?10:d===1?3:0}
export function initial(innings=1,target=null){return {innings,game:Math.ceil(innings/2),team:TEAMS[(innings-1)%2].code,target,runs:0,wickets:0,legalBalls:0,overRuns:0,overStarted:false,striker:0,nonStriker:1,nextBatter:2,batters:{},finished:false}}
export function score(s){return {innings:s.innings,game:s.game,team:s.team,target:s.target,runs:s.runs,wickets:s.wickets,legalBalls:s.legalBalls,overs:`${Math.floor(s.legalBalls/6)}.${s.legalBalls%6}`,runRate:s.legalBalls?Number((s.runs*6/s.legalBalls).toFixed(2)):0,finished:s.finished}}
export function nextPrediction(s){let over=Math.floor(s.legalBalls/6)+1+(s.overStarted?1:0);return over<=MAX_OVERS?{innings:s.innings,over}:null}
export function randomDelivery(){let n=Math.random();return n<.06?{extra:'wide',runs:0}:n<.10?{extra:'no-ball',runs:0}:n<.17?{runs:0,wicket:true}: {runs:[0,0,1,1,1,2,2,3,4,4,6][Math.floor(Math.random()*11)]}}
export function delivery(state,seq,input,matchId='demo'){
  const s=structuredClone(state), over=Math.floor(s.legalBalls/6)+1, ball=s.legalBalls%6+1;
  const legal=!input.extra, runs=input.runs, extras=legal?0:1, total=runs+extras, wicket=Boolean(input.wicket&&legal);
  const batter=TEAMS[(s.innings-1)%2].players[s.striker];
  const stats=s.batters[batter]??={runs:0,balls:0};
  stats.runs+=runs;if(legal)stats.balls++;
  s.runs+=total;s.overRuns+=total;s.overStarted=true;
  if(legal)s.legalBalls++;
  if(wicket){s.wickets++;if(s.nextBatter<11)s.striker=s.nextBatter++;}
  else if(runs%2)[s.striker,s.nonStriker]=[s.nonStriker,s.striker];
  const overComplete=legal&&s.legalBalls%6===0;
  if(overComplete)[s.striker,s.nonStriker]=[s.nonStriker,s.striker];
  s.finished=s.wickets>=10||s.legalBalls>=MAX_OVERS*6||(s.target!==null&&s.runs>=s.target);
  const settled=overComplete||s.finished, overTotal=settled?s.overRuns:null;
  if(overComplete){s.overRuns=0;s.overStarted=false;}
  const next=s.finished?initial(s.innings+1,s.innings%2===1?s.runs+1:null):s;
  const commentary=wicket?`${batter} is out!`:input.extra?`${input.extra==='wide'?'Wide':'No-ball'}: ${total} added.`:`${batter} — ${runs===0?'dot ball':runs===4?'four runs!':runs===6?'six runs!':runs+' run'+(runs===1?'':'s')}.`;
  return {type:'ball',matchId,seq,innings:s.innings,game:s.game,over,ball,batter,runs,extras,totalRuns:total,extra:input.extra??null,wicket,legal,score:score(s),batters:s.batters,overComplete,overTotal,inningsComplete:s.finished,commentary,commentarySource:'fallback',nextState:next,createdAt:new Date().toISOString()};
}
