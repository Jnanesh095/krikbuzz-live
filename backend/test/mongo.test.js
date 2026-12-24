import test from 'node:test';
import assert from 'node:assert/strict';
import {MongoClient} from 'mongodb';
import {mongoStore} from '../src/store.js';
import {createApp} from '../src/app.js';
import {randomUUID} from 'node:crypto';
test('Mongo restart recovery (set TEST_MONGODB_URI to enable)',{skip:!process.env.TEST_MONGODB_URI},async()=>{
  const client=new MongoClient(process.env.TEST_MONGODB_URI);
  await client.connect();const dbName='krikbuzz_test_'+randomUUID().replaceAll('-','');
  const url=new URL(process.env.TEST_MONGODB_URI);url.pathname='/'+dbName;
  const opts={secret:'integration-test-secret-minimum-32-chars',auto:false};
  let a;
  try{
    a=await createApp({...opts,store:await mongoStore(url.toString())});await a.advance({runs:4});await a.close();a=null;
    a=await createApp({...opts,store:await mongoStore(url.toString())});assert.equal(a.snapshot().seq,1);assert.equal(a.snapshot().score.runs,4);
    assert.equal((await a.advance({runs:1})).seq,2);
  }finally{if(a)await a.close();await client.db(dbName).dropDatabase();await client.close();}
});
