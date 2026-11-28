import {scheduleApprovalItems,type PriorityItem} from './priority-inbox';
import type {Workspace} from './schedule';
export type ApprovalPushEvent={kind:'leave'|'presentation'|'clinical';reference:string;submitted:string};
export function schedulePushEvents(state:Workspace):ApprovalPushEvent[]{return state.years.flatMap(year=>scheduleApprovalItems(year,state.leaves,state.activities||[],state.presentations||[])).map(pushEvent)}
export function pushEvent(item:Pick<PriorityItem,'kind'|'id'|'submitted'>):ApprovalPushEvent{return {kind:item.kind,reference:item.id,submitted:item.submitted}}
export function approvalEventKey(event:ApprovalPushEvent){return `${event.kind}:${event.reference}:${event.submitted}`}
export function newApprovalEvents(before:ApprovalPushEvent[],after:ApprovalPushEvent[]){const previous=new Set(before.map(approvalEventKey));return after.filter(event=>!previous.has(approvalEventKey(event)))}
