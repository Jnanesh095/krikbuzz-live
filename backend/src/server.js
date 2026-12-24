import dotenv from 'dotenv';
import {fileURLToPath} from 'node:url';
import {createApp} from './app.js';
import {mongoStore,memoryStore} from './store.js';
import {aiService} from './ai.js';
import {createClient} from 'redis';
dotenv.config({path:fileURLToPath(new URL('../../.env',import.meta.url))});
dotenv.config();
const env=process.env;
const memory=env.STORE_MODE==='memory';
if(memory&&env.NODE_ENV==='production')throw Error('Memory storage is forbidden in production');
if(memory)console.warn('Temporary demo mode: data disappears on restart.');
const store=memory?memoryStore():await mongoStore(env.MONGODB_URI||'mongodb://127.0.0.1:27017/krikbuzz');
let publisher;
if(env.REDIS_URL){publisher=createClient({url:env.REDIS_URL,disableOfflineQueue:true});publisher.on('error',e=>console.error('Redis:',e.message));await publisher.connect()}
const service=await createApp({store,secret:env.JWT_SECRET,ai:aiService({key:env.GEMINI_API_KEY,model:env.GEMINI_MODEL||'gemini-2.5-flash'}),adminEmail:env.ADMIN_EMAIL,adminPassword:env.ADMIN_PASSWORD,interval:Math.min(2500,Math.max(100,Number(env.BALL_INTERVAL_MS)||2500)),clientDir:fileURLToPath(new URL('../../frontend/dist',import.meta.url)),allowedOrigin:env.ALLOWED_ORIGIN,eventPublisher:publisher?(e)=>publisher.publish("krikbuzz:demo",JSON.stringify(e)):undefined});
service.server.listen(Number(env.PORT)||4000,'0.0.0.0',()=>console.log('Krikbuzz Live listening on port '+(env.PORT||4000)));
for(const sig of ['SIGINT','SIGTERM'])process.once(sig,()=>service.close().then(async()=>{if(publisher?.isOpen)await publisher.quit();process.exit(0)}));
