export const approvalKinds=['leave','presentation','clinical','all'] as const;
export function approvalDestination(kind:unknown){return typeof kind==='string'&&(approvalKinds as readonly string[]).includes(kind)?'/?approval='+kind:'/'}
export function safeApprovalReturn(value:unknown){return typeof value==='string'&&approvalKinds.some(kind=>value==='/?approval='+kind)?value:'/'}
