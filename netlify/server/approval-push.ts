import {createPushDiagnostics,type TestReceipt} from './push-diagnostics';
import {createCipheriv,createDecipheriv,createHash,randomBytes} from 'node:crypto';
import {getStore} from '@netlify/blobs';
import * as webpush from 'web-push';
import {cookies,cookie,getAuthenticatedUser,siteOrigin,verifyPayload} from './auth';
import {passwordStore,type PasswordStore} from './password-store';
import {clinicalOwner} from './clinical/google';
import {loadSnapshot} from './store';
import {schedulePushEvents,approvalEventKey,type ApprovalPushEvent} from '../../lib/approval-push';
import type {AppUser} from '../../lib/schedule-api';
const DEVICE='__Host-rama_push_device';
const hash=(s:string)=>createHash('sha256').update(s).digest('hex');
export type PushStore=PasswordStore;
type Subscription={endpoint:string;expirationTime?:number|null;keys:{p256dh:string;auth:string}};
type Identity={userId:string;subject:string;email:string;local:boolean;epoch:string;passwordVersion?:string};
type Device={id:string;identity:Identity;endpointHash:string;sealed:string;updated:number};
type Keys={publicKey:string;privateKey:string};
function encryptionKey(){const secret=process.env.SESSION_SECRET;if(!secret||secret.length<32)throw Error('Session configuration is required.');return createHash('sha256').update('approval-push-v1:'+secret).digest()}
export function sealPush(value:unknown){const iv=randomBytes(12),cipher=createCipheriv('aes-256-gcm',encryptionKey(),iv);const content=Buffer.concat([cipher.update(JSON.stringify(value),'utf8'),cipher.final()]);return Buffer.concat([iv,cipher.getAuthTag(),content]).toString('base64')}
export function openPush<T>(text:string):T{const data=Buffer.from(text,'base64'),cipher=createDecipheriv('aes-256-gcm',encryptionKey(),data.subarray(0,12));cipher.setAuthTag(data.subarray(12,28));return JSON.parse(Buffer.concat([cipher.update(data.subarray(28)),cipher.final()]).toString('utf8'))}
export function validateSubscription(value:any):Subscription{
 if(!value||typeof value.endpoint!=='string'||value.endpoint.length>4096)throw Error('Invalid push subscription.');
 const url=new URL(value.endpoint);
 const allowed=url.hostname==='fcm.googleapis.com'||url.hostname==='android.googleapis.com'||url.hostname==='updates.push.services.mozilla.com'||url.hostname.endsWith('.push.services.mozilla.com')||url.hostname==='web.push.apple.com'||url.hostname.endsWith('.push.apple.com')||url.hostname.endsWith('.notify.windows.com');
 if(url.protocol!=='https:'||url.username||url.password||url.port||url.hash||!allowed)throw Error('Unsupported push provider.');
 if(!/^[A-Za-z0-9_-]+={0,2}$/.test(value.keys?.p256dh||'')||!/^[A-Za-z0-9_-]+={0,2}$/.test(value.keys?.auth||''))throw Error('Invalid push keys.');
 const key=Buffer.from(value.keys.p256dh,'base64url'),auth=Buffer.from(value.keys.auth,'base64url');if(key.length!==65||key[0]!==4||auth.length!==16)throw Error('Invalid push keys.');
 return {endpoint:url.href,keys:{p256dh:value.keys.p256dh,auth:value.keys.auth},expirationTime:typeof value.expirationTime==='number'?value.expirationTime:null};
}
export function createApprovalPush(deps:{store:PushStore;keys:()=>Promise<Keys>;eligible:(identity:Identity,kind:ApprovalPushEvent['kind'])=>Promise<boolean>;send:(subscription:Subscription,payload:string,keys:Keys,topic:string)=>Promise<unknown>;now?:()=>number}){
 const now=deps.now||Date.now;
 async function devices(){return ((await deps.store.read('devices'))?.data.devices||[]) as Device[]}
 async function edit(update:(items:Device[])=>Device[]){for(let i=0;i<8;i++){const row=await deps.store.read('devices');if(await deps.store.write('devices',{devices:update(row?.data.devices||[])},row?.etag))return}throw Error('Devices changed. Please retry.');}
 async function register(id:string,identity:Identity,input:unknown){const subscription=validateSubscription(input),endpointHash=hash(subscription.endpoint);await edit(items=>{const others=items.filter(d=>d.id!==id&&d.endpointHash!==endpointHash&&now()-d.updated<180*86400000);if(others.length>=16)throw Error('Device limit reached. Disable an unused device first.');return [...others,{id,identity,endpointHash,sealed:sealPush(subscription),updated:now()}]});}
 async function removeDevice(id:string){await edit(items=>items.filter(d=>d.id!==id))}
 async function removeUser(userId:string){await edit(items=>items.filter(d=>d.identity.userId!==userId))}
 async function notify(events:ApprovalPushEvent[],onlyDevice?:string,test=false,receipt?:TestReceipt){let sent=0,failed=0;const items=(await devices()).filter(d=>!onlyDevice||d.id===onlyDevice);if(!items.length||!events.length)return {sent,failed};
 const keys=await deps.keys();const permissions=new Map<string,boolean>();
 async function deliver(device:Device){
  const claimed:{key:string;lease:string;event:ApprovalPushEvent}[]=[];
  for(const event of events){const permission=device.id+':'+event.kind;if(!permissions.has(permission))permissions.set(permission,await deps.eligible(device.identity,event.kind));if(!permissions.get(permission))continue;
   const ledger='delivery/'+device.id+'/'+hash(approvalEventKey(event));
   for(let i=0;i<4;i++){const old=await deps.store.read(ledger);if(old?.data.status==='sent'||old?.data.until>now())break;const lease=randomBytes(12).toString('hex');if(await deps.store.write(ledger,{status:'sending',lease,until:now()+30000},old?.etag)){claimed.push({key:ledger,lease,event});break}}
  }
  if(!claimed.length)return;
  const kinds=new Set(claimed.map(c=>c.event.kind)),kind=kinds.size===1?claimed[0].event.kind:'all';
  try{await deps.send(openPush<Subscription>(device.sealed),JSON.stringify({title:'RAMA Derm Sx',body:test?'Test notification: this device is connected.':'A request needs your approval.',kind,url:'/?approval='+kind,tag:test?'rama-push-test':'rama-approvals',...(test&&receipt?{receipt}:{})}),keys,test?'rama-push-test':'rama-approvals');sent++;
   for(const c of claimed){const row=await deps.store.read(c.key);if(row?.data.lease===c.lease)await deps.store.write(c.key,{status:'sent',at:now()},row.etag)}
  }catch(error){failed++;const code=(error as {statusCode?:number}).statusCode;
   if(code===404||code===410){await edit(current=>current.filter(d=>!(d.id===device.id&&d.endpointHash===device.endpointHash)));return;}
   for(const c of claimed){const row=await deps.store.read(c.key);if(row?.data.lease===c.lease)await deps.store.write(c.key,{status:'retry',until:now()+60000},row.etag)}
  }
 }
 // At most four provider connections at once; one generic alert per device/batch.
 for(let offset=0;offset<items.length;offset+=4)await Promise.all(items.slice(offset,offset+4).map(deliver));
 return {sent,failed};
 }

 return {devices,register,removeDevice,removeUser,notify};
}
function pushStore():PushStore{const blobs=getStore({name:'rama-derm-approval-push',consistency:'strong'});return {read:async key=>{const row=await blobs.getWithMetadata(key,{type:'json'});return row?{data:row.data,etag:row.etag}:null},write:async(key,data,etag)=>(await blobs.setJSON(key,data,etag?{onlyIfMatch:etag}:{onlyIfNew:true})).modified}}
let keysPromise:Promise<Keys>|undefined;
async function vapidKeys(store:PushStore){return keysPromise??=(async()=>{let row=await store.read('vapid');if(!row){const keys=webpush.generateVAPIDKeys();await store.write('vapid',{sealed:sealPush(keys)});row=await store.read('vapid')}if(!row)throw Error('Unable to initialize push.');return openPush<Keys>(row.data.sealed)})().catch(error=>{keysPromise=undefined;throw error})}
function scheduleAdmin(user:AppUser|null){return !!user&&(user.localAccess?user.localAccess.admin:!!process.env.ADMIN_EMAIL&&user.email.toLowerCase()===process.env.ADMIN_EMAIL.trim().toLowerCase())}
export async function pushRecipientEligible(identity:Identity,kind:ApprovalPushEvent['kind'],store:PushStore=passwordStore()){const generation=(await store.read('sessions/'+hash(identity.subject)))?.data.generation||'0';if(generation!==identity.epoch)return false;
 let user:AppUser={userId:identity.userId,email:identity.email,displayName:'',fullName:null};
 if(identity.local){const account=(await store.read('accounts'))?.data.accounts?.find((a:any)=>a.id===identity.subject);if(!account||account.disabled||account.mustChange||account.version!==identity.passwordVersion||account.target.kind!=='admin')return false;user={...user,localAccess:{admin:true,memberships:[]}};}
 return kind==='clinical'?clinicalOwner(user):scheduleAdmin(user);
}
export function pushDeliveryAllowed(request:Request){return (!process.env.CONTEXT||process.env.CONTEXT==='production')&&new URL(request.url).origin===siteOrigin()}
function runtime(){const store=pushStore();return createApprovalPush({store,keys:()=>vapidKeys(store),eligible:pushRecipientEligible,send:async(subscription,payload,keys,topic)=>webpush.sendNotification(subscription,payload,{vapidDetails:{subject:siteOrigin(),...keys},TTL:3600,urgency:'normal',topic,timeout:5000})})}
export async function notifyApprovals(events:ApprovalPushEvent[],request:Request){if(!pushDeliveryAllowed(request))return {sent:0,failed:0};return runtime().notify(events)}
export async function forgetPushDevice(request:Request){if(!pushDeliveryAllowed(request))return;const secret=cookies(request)[DEVICE];if(secret&&/^[a-zA-Z0-9_-]{43}$/.test(secret))await runtime().removeDevice(hash(secret))}
export async function forgetPushUser(userId:string,request:Request){if(pushDeliveryAllowed(request))await runtime().removeUser(userId)}
const json=(value:unknown,status=200,headers:Record<string,string>={})=>Response.json(value,{status,headers:{'Cache-Control':'no-store',...headers}});
export async function handleApprovalPush(request:Request){
 try{const user=await getAuthenticatedUser(request);if(!user)return json({error:'Sign in first.'},401);
 const canSchedule=scheduleAdmin(user),canClinical=clinicalOwner(user),allowed=canSchedule||canClinical;
 if(!allowed)return request.method==='GET'?json({eligible:false}):json({error:'Approval access required.'},403);
 if(!pushDeliveryAllowed(request))return json({eligible:true,productionOnly:true});
 const service=runtime();const current=cookies(request)[DEVICE];const deviceId=current&&/^[a-zA-Z0-9_-]{43}$/.test(current)?hash(current):undefined;
 if(request.method==='GET'){
  const enabled=!!(deviceId&&(await service.devices()).some(d=>d.id===deviceId&&d.identity.userId===user.userId));
  const key=await vapidKeys(pushStore());return json({eligible:true,enabled,publicKey:key.publicKey,clinical:canClinical});
 }
 if(request.method!=='POST'||request.headers.get('origin')!==siteOrigin())return json({error:'Invalid request origin.'},403);
 const reader=request.body?.getReader();if(!reader)return json({error:'Request body required.'},400);let size=0,text='';const decoder=new TextDecoder();while(true){const {done,value}=await reader.read();if(done)break;size+=value.byteLength;if(size>8192){await reader.cancel();return json({error:'Request too large.'},413)}text+=decoder.decode(value,{stream:true})}const body=JSON.parse(text+decoder.decode());
 if(body.action==='disable'){if(deviceId)await service.removeDevice(deviceId);return json({enabled:false},200,{'Set-Cookie':cookie(DEVICE,'',0)})}
 if(body.action==='subscribe'){
  const secret=current&&deviceId?current:randomBytes(32).toString('base64url');const token=await verifyPayload(cookies(request)['__Host-rama_session']||'','session');
  if(typeof token.sub!=='string')return json({error:'Sign in again.'},401);
  const identity:Identity={userId:user.userId,subject:token.sub,email:user.email,local:!!user.localAccess,epoch:typeof token.generation==='string'?token.generation:'0',passwordVersion:typeof token.version==='string'?token.version:undefined};
  await service.register(hash(secret),identity,body.subscription);
  return json({enabled:true},200,{'Set-Cookie':cookie(DEVICE,secret,180*86400)});
 }
 if(body.action==='test'){
  if(!deviceId||!(await service.devices()).some(d=>d.id===deviceId&&d.identity.userId===user.userId))return json({error:'Enable this device first.'},400);
  const diagnostics=createPushDiagnostics(pushStore()),receipt=await diagnostics.start(deviceId);
  const result=await service.notify([{kind:canSchedule?'leave':'clinical',reference:'test-'+receipt.testId,submitted:new Date().toISOString()}],deviceId,true,receipt);
  if(result.sent)await diagnostics.accepted(receipt.testId);
  return json({ok:result.sent>0,...result,testId:receipt.testId,stage:result.sent?'provider-accepted':'failed',...(!result.sent?{error:'The test was not accepted. Repair the notification connection and try again.'}:{})},result.sent?200:503);
 }
 if(body.action==='testStatus'){
  if(!deviceId||!(await service.devices()).some(d=>d.id===deviceId&&d.identity.userId===user.userId))return json({error:'Enable this device first.'},400);
  const status=await createPushDiagnostics(pushStore()).status(body.testId,deviceId);return status?json(status):json({error:'This test is unavailable. Send a new test.'},404);
 }
 if(body.action==='retry'){
  if(!deviceId||!(await service.devices()).some(d=>d.id===deviceId&&d.identity.userId===user.userId))return json({error:'Enable this device first.'},400);
  const events=canSchedule?schedulePushEvents((await loadSnapshot()).state):[];
  const result=await service.notify(events,deviceId);return json(result);
 }
 return json({error:'Unknown notification action.'},400);
 }catch{return json({error:'Notifications are temporarily unavailable. Your approval inbox is unchanged.'},503)}
}

// This endpoint accepts only a short-lived random capability delivered inside the encrypted test push.
// It returns no account or notification data, and works even when the browser session has expired.
export async function handlePushReceipt(request:Request){
 if(!pushDeliveryAllowed(request)||request.method!=='POST'||request.headers.get('origin')!==siteOrigin())return json({error:'Invalid receipt.'},403);
 try{const reader=request.body?.getReader();if(!reader)return json({error:'Invalid receipt.'},400);let size=0,text='';const decoder=new TextDecoder();while(true){const {done,value}=await reader.read();if(done)break;size+=value.byteLength;if(size>2048){await reader.cancel();return json({error:'Invalid receipt.'},413)}text+=decoder.decode(value,{stream:true})}const input=JSON.parse(text+decoder.decode());const accepted=await createPushDiagnostics(pushStore()).receipt(input);return new Response(null,{status:accepted?204:404,headers:{'Cache-Control':'no-store'}})}catch{return json({error:'Receipt unavailable.'},503)}
}
