import {createHash,randomBytes,timingSafeEqual} from 'node:crypto';
import type {PushStore} from './approval-push';
export type TestReceipt={testId:string;receiptToken:string};
type TestRecord={device:string;tokenHash:string;created:number;acceptedAt?:number;receivedAt?:number;displayedAt?:number;failedAt?:number;error?:string};
const hash=(value:string)=>createHash('sha256').update(value).digest('hex');
const valid=(value:unknown):value is string=>typeof value==='string'&&/^[A-Za-z0-9_-]{43}$/.test(value);
export function createPushDiagnostics(store:PushStore,now=Date.now){
 const key=(id:string)=>'test/'+hash(id);
 async function start(device:string):Promise<TestReceipt>{const testId=randomBytes(32).toString('base64url'),receiptToken=randomBytes(32).toString('base64url');if(!await store.write(key(testId),{device,tokenHash:hash(receiptToken),created:now()}))throw Error('Unable to start test.');return {testId,receiptToken}}
 async function update(id:string,apply:(record:TestRecord)=>TestRecord){for(let i=0;i<6;i++){const row=await store.read(key(id));if(!row)return false;if(await store.write(key(id),apply(row.data),row.etag))return true}return false}
 async function accepted(id:string){return update(id,record=>({...record,acceptedAt:now()}))}
 async function receipt(input:any){
  if(!valid(input?.testId)||!valid(input?.receiptToken)||!['received','displayed','failed'].includes(input.stage))return false;
  const row=await store.read(key(input.testId));if(!row||now()-row.data.created>15*60000)return false;
  if(!timingSafeEqual(Buffer.from(row.data.tokenHash,'hex'),Buffer.from(hash(input.receiptToken),'hex')))return false;
  return update(input.testId,record=>{
   const next={...record,receivedAt:record.receivedAt||now()};
   if(input.stage==='displayed'){next.displayedAt=record.displayedAt||now();delete next.failedAt;delete next.error}
   if(input.stage==='failed'&&!record.displayedAt){next.failedAt=now();next.error=['NotAllowedError','InvalidStateError','TypeError'].includes(input.error)?input.error:'NotificationError'}
   return next;
  });
 }
 async function status(id:unknown,device:string){if(!valid(id))return null;const row=await store.read(key(id));if(!row||row.data.device!==device)return null;const r=row.data as TestRecord;
  return {testId:id,stage:now()-r.created>15*60000?'expired':r.displayedAt?'displayed':r.failedAt?'display-failed':r.receivedAt?'received':r.acceptedAt?'provider-accepted':'pending',error:r.error};
 }
 return {start,accepted,receipt,status};
}
