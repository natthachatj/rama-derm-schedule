export async function bindPushDevice(registration:Pick<ServiceWorkerRegistration,'pushManager'>,applicationServerKey:Uint8Array<ArrayBuffer>,repair=false){
 let subscription=await registration.pushManager.getSubscription();
 const previous=subscription?.options.applicationServerKey;
 const mismatch=!!previous&&(previous.byteLength!==applicationServerKey.byteLength||new Uint8Array(previous).some((value,index)=>value!==applicationServerKey[index]));
 if(subscription&&(repair||mismatch)){if(!await subscription.unsubscribe())throw Error('Unable to reset the old notification connection. Reopen the app and try again.');subscription=null}
 if(subscription)return {subscription,created:false};
 return {subscription:await registration.pushManager.subscribe({userVisibleOnly:true,applicationServerKey}),created:true};
}
