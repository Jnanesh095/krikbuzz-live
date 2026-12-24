import test from 'node:test';
import assert from 'node:assert/strict';
import {initial,delivery,pointsFor,nextPrediction} from '../src/cricket.js';
import {answerFrom,aiService} from '../src/ai.js';
test('extras count as runs but never as legal balls; lock on first wide',()=>{
  let b=delivery(initial(),1,{runs:0,extra:'wide'});
  assert.equal(b.score.runs,1);assert.equal(b.score.overs,'0.0');assert.equal(b.score.runRate,0);assert.deepEqual(nextPrediction(b.nextState),{innings:1,over:2});
  b=delivery(b.nextState,2,{runs:2,extra:'no-ball'});assert.equal(b.score.runs,4);assert.equal(b.score.legalBalls,0);
  for(let i=3;i<=8;i++)b=delivery(b.nextState,i,{runs:1});
  assert.equal(b.score.overs,'1.0');assert.equal(b.score.runs,10);assert.equal(b.score.runRate,10);assert.equal(b.overTotal,10);
  assert.deepEqual(nextPrediction(b.nextState),{innings:1,over:2});
});
test('innings roll forever and chase stops without needing six balls',()=>{
  let s=initial(),b;
  for(let i=1;i<=30;i++){b=delivery(s,i,{runs:1});s=b.nextState}
  assert.equal(b.inningsComplete,true);
  assert.equal(s.innings,2);assert.equal(s.target,31);
  for(let i=31;i<=36;i++){b=delivery(s,i,{runs:6});s=b.nextState}
  assert.equal(b.score.runs,36);assert.equal(b.inningsComplete,true);assert.equal(s.innings,3);assert.equal(s.game,2);
});
test('ten wickets terminate innings; prediction points use adjacent bucket',()=>{
  let s=initial(),b;for(let i=1;i<=10;i++){b=delivery(s,i,{runs:0,wicket:true});s=b.nextState}
  assert.equal(b.score.wickets,10);assert.equal(s.innings,2);assert.equal(b.overTotal,0);
  assert.equal(pointsFor('0-5',5),10);assert.equal(pointsFor('6-10',5),3);assert.equal(pointsFor('11+',5),0);assert.equal(pointsFor('11+',11),10);
});
test('Q&A returns exact stored facts and refuses unknown intent',()=>{
  const b=delivery(initial(),1,{runs:4});assert.match(answerFrom('TOP_SCORER',[b]),/R\. Sharma — 4 runs/);
  assert.match(answerFrom('SCORE',[b]),/4\/0 after 0\.1/);assert.match(answerFrom('UNKNOWN',[b]),/cannot answer/);
});
test('AI moderation provider response is strict; untrusted output fails closed',async()=>{
  const service=aiService({key:'test',fetcher:async()=>({ok:true,json:async()=>({candidates:[{content:{parts:[{text:'BLOCK'}]}}]})})});
  assert.equal(await service.moderate('plain message'),false);
  const bad=aiService({key:'test',fetcher:async()=>({ok:true,json:async()=>({candidates:[{content:{parts:[{text:'maybe'}]}}]})})});
  await assert.rejects(()=>bad.moderate('plain message'),/Moderation unavailable/);
});
