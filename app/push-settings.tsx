import {useEffect,useState} from 'react';
import {Bell} from 'lucide-react';
type Config={eligible:boolean;enabled?:boolean;publicKey?:string;clinical?:boolean;productionOnly?:boolean};
async function pushApi(body?:unknown){const response=await fetch('/api/push',{method:body?'POST':'GET',headers:body?{'Content-Type':'application/json'}:undefined,body:body?JSON.stringify(body):undefined,cache:'no-store'});const data=await response.json();if(!response.ok)throw Error(data.error||'Unable to update notifications.');return data}
function bytes(key:string){return Uint8Array.from(atob(key.replace(/-/g,'+').replace(/_/g,'/')),c=>c.charCodeAt(0))}
function waitForState(worker:ServiceWorker,state:ServiceWorkerState){if(worker.state===state||state==='installed'&&['activating','activated'].includes(worker.state))return Promise.resolve();return new Promise<void>((resolve,reject)=>{const timer=setTimeout(()=>{cleanup();reject(Error('App update is taking longer than expected. Reopen the app and try again.'))},15000);const change=()=>{if(worker.state===state||state==='installed'&&['activating','activated'].includes(worker.state)){cleanup();resolve()}else if(worker.state==='redundant'){cleanup();reject(Error('App update failed. Reopen the app and try again.'))}};const cleanup=()=>{clearTimeout(timer);worker.removeEventListener('statechange',change)};worker.addEventListener('statechange',change);change()})}
async function pushRegistration(){
 const registration=await navigator.serviceWorker.register('/sw.js',{scope:'/',updateViaCache:'none'});await registration.update();
 if(registration.installing)await waitForState(registration.installing,'installed');
 if(registration.waiting){const waiting=registration.waiting;const active=waitForState(waiting,'activated');waiting.postMessage({type:'RAMA_ACTIVATE_PUSH'});await active}
 if(registration.active?.state!=='activated'){const worker=registration.installing||registration.active;if(worker)await waitForState(worker,'activated')}
 return registration;
}
export default function PushSettings(){
 const [config,setConfig]=useState<Config>(),[busy,setBusy]=useState(false),[message,setMessage]=useState(''),[error,setError]=useState(''),[supported,setSupported]=useState(false),[iosNeedsInstall,setIosNeedsInstall]=useState(false),[blocked,setBlocked]=useState(false);
 useEffect(()=>{let alive=true;const ios=/iPad|iPhone|iPod/.test(navigator.userAgent)||navigator.platform==='MacIntel'&&navigator.maxTouchPoints>1;const installed=matchMedia('(display-mode: standalone)').matches||Boolean((navigator as Navigator & {standalone?:boolean}).standalone);setIosNeedsInstall(ios&&!installed);setSupported('serviceWorker' in navigator&&'PushManager' in window&&'Notification' in window);setBlocked('Notification' in window&&Notification.permission==='denied');void pushApi().then(async data=>{if(!alive)return;setConfig(data);if(data.enabled&&'serviceWorker' in navigator){const registration=await navigator.serviceWorker.getRegistration();const subscription=await registration?.pushManager.getSubscription();if(alive&&!subscription)setConfig({...data,enabled:false})}}).catch(e=>{if(alive)setError(e.message)});return()=>{alive=false}},[]);
 async function enable(){setBusy(true);setError('');setMessage('');let fresh:PushSubscription|undefined;
  try{
   // Permission is requested directly from this tap, before waiting on network or worker updates.
   const permission=await Notification.requestPermission();setBlocked(permission==='denied');if(permission!=='granted')throw Error('Notifications were not enabled. You can try again from this page.');
   const registration=await pushRegistration();let subscription=await registration.pushManager.getSubscription();
   if(!subscription){subscription=await registration.pushManager.subscribe({userVisibleOnly:true,applicationServerKey:bytes(config!.publicKey!)});fresh=subscription}
   await pushApi({action:'subscribe',subscription:subscription.toJSON()});setConfig(current=>current?{...current,enabled:true}:current);setMessage('Notifications enabled on this device. Use Send test to check delivery.');
  }catch(e){if(fresh)await fresh.unsubscribe().catch(()=>{});setError((e as Error).message)}finally{setBusy(false)}
 }
 async function action(kind:'disable'|'test'|'retry'){setBusy(true);setError('');setMessage('');try{const result=await pushApi({action:kind});if(kind==='disable'){const registration=await navigator.serviceWorker.getRegistration();await registration?.pushManager.getSubscription().then(s=>s?.unsubscribe());setConfig(current=>current?{...current,enabled:false}:current);setMessage('Notifications disabled on this device.')}else if(kind==='test')setMessage('Test sent. Check your notification panel. Delivery depends on your phone settings.');else{
  if(config?.clinical){const response=await fetch('/api/clinical/inbox',{cache:'no-store'});if(!response.ok)throw Error('Schedule requests checked. Reconnect Google in Clinical Settings to check clinical requests.');}
  setMessage(result.failed?'Some alerts could not be delivered. Check the approval inbox and retry later.':'Pending approvals checked. Previously delivered requests are not sent again.');
 }}catch(e){setError((e as Error).message)}finally{setBusy(false)}}
 if(config&&!config.eligible)return null;
 return <section className="panel push-settings"><h2><Bell size={20}/>Approval notifications</h2><p>Receive a generic mobile alert for requests awaiting your approval. Patient details are never included.</p>
 {!config&&!error&&<p role="status">Checking this device…</p>}
 {iosNeedsInstall&&<p>On iPhone or iPad, add this app to your Home Screen, open it from its icon, then return here to enable notifications. Requires iOS/iPadOS 16.4 or later.</p>}
 {!supported&&!iosNeedsInstall&&<p>This browser does not support mobile push. Try a current version of Chrome on Android, or the installed app on iPhone/iPad.</p>}
 {config?.productionOnly&&<p>Notification delivery is enabled only on the live app. Preview deployments do not send alerts.</p>}
 {blocked&&<p>Notifications are blocked. Allow them in your browser or phone notification settings, then reopen this page.</p>}
 {config?.eligible&&!config.productionOnly&&supported&&!iosNeedsInstall&&<><p><strong>{config.enabled?'Enabled on this device':'Not enabled on this device'}</strong></p><div className="push-actions">{config.enabled?<><button type="button" className="button" disabled={busy} onClick={()=>void action('test')}>Send test</button><button type="button" className="button" disabled={busy} onClick={()=>void action('retry')}>Check pending approvals</button><button type="button" className="button" disabled={busy} onClick={()=>void action('disable')}>Disable on this device</button></>:<button type="button" className="button primary" disabled={busy||blocked||!config.publicKey} onClick={()=>void enable()}>Enable notifications</button>}</div>{!config.clinical&&<p className="muted">Leave and presentation alerts are available. Clinical alerts require your clinical-owner Google sign-in.</p>}</>}
 {message&&<p role="status">{message}</p>}{error&&<p role="alert">{error}</p>}
 <p className="muted">Alerts can arrive while the app is closed. Opening private information still requires a valid sign-in. There is no background polling.</p></section>;
}
