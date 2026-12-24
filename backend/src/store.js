import {MongoClient} from 'mongodb';
export async function mongoStore(uri){
  const client=new MongoClient(uri);await client.connect();
  const db=client.db();const c={};for(const name of ['users','balls','predictions','chat','summaries'])c[name]=db.collection(name);
  await Promise.all([c.users.createIndex({email:1},{unique:true}),c.balls.createIndex({matchId:1,seq:1},{unique:true}),c.predictions.createIndex({matchId:1,userId:1,innings:1,over:1},{unique:true}),c.chat.createIndex({matchId:1,createdAt:1}),c.chat.createIndex({userId:1,createdAt:1}),c.summaries.createIndex({matchId:1,innings:1},{unique:true})]);
  return {
    async insert(name,doc){await c[name].insertOne({...doc});return doc},
    async one(name,filter){return c[name].findOne(filter,{projection:{_id:0}})},
    async list(name,filter={},sort={},limit=0){let cursor=c[name].find(filter,{projection:{_id:0}}).sort(sort);if(limit)cursor=cursor.limit(limit);return cursor.toArray()},
    async update(name,filter,patch){return c[name].updateMany(filter,{$set:patch})},
    async close(){await client.close()}
  };
}
function matches(doc,filter){return Object.entries(filter).every(([k,v])=>typeof v==='object'&&v!==null?Object.entries(v).every(([op,x])=>op==='$gt'?doc[k]>x:op==='$gte'?doc[k]>=x:false):doc[k]===v)}
export function memoryStore(){
  const c=Object.fromEntries(['users','balls','predictions','chat','summaries'].map(k=>[k,[]]));
  const unique={users:['email'],balls:['matchId','seq'],predictions:['matchId','userId','innings','over'],summaries:['matchId','innings']};
  return {async insert(n,d){if(unique[n]&&c[n].some(x=>unique[n].every(k=>x[k]===d[k]))){let e=Error('duplicate');e.code=11000;throw e}c[n].push(structuredClone(d));return d},
  async one(n,f){return structuredClone(c[n].find(d=>matches(d,f))??null)},
  async list(n,f={},sort={},limit=0){let a=c[n].filter(d=>matches(d,f)).sort((a,b)=>{for(const [k,v] of Object.entries(sort)){if(a[k]!==b[k])return (a[k]>b[k]?1:-1)*v}return 0});return structuredClone(limit?a.slice(0,limit):a)},
  async update(n,f,p){for(const d of c[n])if(matches(d,f))Object.assign(d,structuredClone(p));},async close(){}};
}
