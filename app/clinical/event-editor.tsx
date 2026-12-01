import {useEffect, useRef} from 'react';
import {NumericInput} from './numeric-input';
import {treatmentDoseTotals, doseUnits} from '../../lib/clinical/dose';
import {unknownTreatmentFields, type CaseEvent} from '../../lib/clinical/model';

export function newTreatmentEvent(category?: CaseEvent['category'], agent?: string): CaseEvent {
    return {id:crypto.randomUUID(),type:'Treatment',date:'',datePrecision:'unknown',
        title:category==='medication'?'Prescribed medication':category==='dissolution'?'Dissolution treatment':'New treatment',
        details:'',category,agent};
}
export function TreatmentSummary({events}:{events:CaseEvent[]}) {
    const totals=treatmentDoseTotals(events.filter(e=>e.category==='dissolution'));
    return <section className="clinical-event-totals" aria-label="Treatment summary"><h3>Treatment summary</h3>
        <p>Calculated from dissolution entries. Each agent and unit stays separate.</p>
        {totals.totals.map(t=><p key={t.agent+t.unit}><strong>{t.agent}: {Number(t.amount.toPrecision(12))} {t.unit}</strong></p>)}
        {!totals.totals.length&&<p className="muted">No complete numerical dissolution doses yet.</p>}
        {totals.incomplete>0&&<p>{totals.incomplete} partial entries are excluded from the totals.</p>}
        <small>Unknown doses are not zero. These totals do not replace original descriptions or session, cycle and treatment day counts.</small>
    </section>;
}
export default function EventEditor({events,onChange,category,agents=[]}:{
    events:CaseEvent[];onChange:(events:CaseEvent[])=>void;category?:'medication'|'dissolution';agents?:string[];
}) {
    const addedEvent=useRef(''),editor=useRef<HTMLElement>(null);
    function addEvent(agent?:string, kind=category) {
        const event=newTreatmentEvent(kind,agent);addedEvent.current=event.id;onChange([...events,event]);
    }
    useEffect(()=>{
        if(!addedEvent.current)return;
        const row=editor.current?.querySelector<HTMLElement>('[data-event-id="'+addedEvent.current+'"]');
        if(!row)return;addedEvent.current='';row.focus({preventScroll:true});row.scrollIntoView({block:'start'});
    },[events]);
    return <section ref={editor}>{!category&&<><h3>History & management timeline</h3><p className="muted">Management entries appear here automatically. Add another entry only for a separate treatment or event.</p></>}
        {events.map((event,i)=>{
            if(category&&(event.type!=='Treatment'||event.category!==category))return null;
            const update=(patch:Partial<CaseEvent>)=>onChange(events.map(e=>e.id===event.id?{...e,...patch}:e));
            const unknown=new Set(event.unknownDetails||[]);
            const unknownControl=(field:typeof unknownTreatmentFields[number],label:string,known:boolean)=><label className="clinical-check">
                <input type="checkbox" checked={unknown.has(field)} disabled={known&&!unknown.has(field)}
                    onChange={e=>update({unknownDetails:e.target.checked?[...unknown,field]:[...unknown].filter(v=>v!==field)})}/>{label} unknown</label>;
            const medication=event.type==='Treatment'&&event.category==='medication',dissolution=event.type==='Treatment'&&event.category==='dissolution';
            const suggestedDissolution=medication&&/dissolution/i.test(event.title);
            return <fieldset className="clinical-event" key={event.id} data-event-id={event.id} tabIndex={-1}>
                <legend>{dissolution?'Dissolution':medication?'Medication':'Event '+(i+1)} · {event.agent||event.title}</legend>
                {suggestedDissolution&&<div className="banner warning"><div><p>This entry is named dissolution but saved as a medication. Check its category.</p>
                    <button type="button" className="button small" onClick={()=>update({category:'dissolution'})}>Confirm: move to dissolution</button></div></div>}
                <div className="form-grid">
                    {!category&&<label>Event type<select value={event.type} onChange={e=>update({type:e.target.value as CaseEvent['type']})}>{['Injection','History','Investigation','Treatment','Follow-up'].map(t=><option key={t}>{t}</option>)}</select></label>}
                    {!category&&<label>Event title<input maxLength={160} value={event.title} onChange={e=>update({title:e.target.value})}/></label>}
                    {event.type==='Treatment'&&<>
                        {!category&&<label>Treatment category<select value={event.category||''} onChange={e=>update({category:e.target.value as CaseEvent['category']})}><option value="">Choose category</option><option value="dissolution">Dissolution</option><option value="medication">Medication</option><option value="procedure">Procedure</option><option value="injection">Injection</option></select></label>}
                        {dissolution?<label>Agent<select value={event.agent||''} onChange={e=>update({agent:e.target.value})}><option value="">Choose agent</option>{[...new Set(['Hyaluronidase','Saline','Sodium thiosulfate','Other',...agents,...(event.agent?[event.agent]:[])])].map(a=><option key={a}>{a}</option>)}</select></label>
                            :<label>{medication?'Medication name':'Agent'}<input value={event.agent||''} maxLength={120} onChange={e=>update({agent:e.target.value})}/></label>}
                    </>}
                    <label>{medication?'Start date':dissolution?'Date performed':'Event date'}<select value={event.datePrecision} onChange={e=>update({datePrecision:e.target.value as CaseEvent['datePrecision'],date:''})}>
                        <option value="unknown">Date unknown</option><option value="day">Exact date</option><option value="month">Month known</option><option value="year">Year known</option></select></label>
                    {event.datePrecision!=='unknown'&&<label>{medication?'Date started':'Date performed'}<input type={event.datePrecision==='day'?'date':event.datePrecision==='month'?'month':'number'} value={event.date} onChange={e=>update({date:e.target.value})}/></label>}
                    {medication&&<label>Date stopped (optional)<input type="date" value={event.stopDate||''} onChange={e=>update({stopDate:e.target.value})}/></label>}
                    {event.type==='Injection'&&<><label>Injected material type<select value={event.material||''} onChange={e=>update({material:e.target.value})}><option value="">Choose material</option>{['HA','CaHA','PLLA','PCL','PMMA','Silicone','PN','PDO','Other'].map(m=><option key={m}>{m}</option>)}</select></label><label>Product brand (private)<input value={event.brand||''} maxLength={120} onChange={e=>update({brand:e.target.value})}/></label></>}
                    <div className="clinical-dose-pair clinical-event-dose"><label>Dose / amount<NumericInput value={event.amount||''} onValue={amount=>update({amount})}/></label>
                        <label>Unit<select value={event.unit||''} onChange={e=>update({unit:e.target.value})}><option value="">Choose unit</option>{[...new Set([...doseUnits.filter(u=>u!=='Multiple agents: see treatment events'),'g','mcg','tablets','applications','threads',...(event.unit?[event.unit]:[])])].map(u=><option key={u}>{u}</option>)}</select></label></div>
                    {event.type==='Treatment'&&<label>Route / technique{!medication?' (optional)':''}<select value={event.route||''} onChange={e=>update({route:e.target.value})}><option value="">Choose route / technique</option>{[...new Set(['Intradermal','Subcutaneous','Intraarterial','Intralesional','Multiplane','Ultrasound guided','Oral','Topical','Intravenous','Intramuscular','Other',...(event.route?[event.route]:[])])].map(r=><option key={r}>{r}</option>)}</select></label>}
                    {medication&&<><label>Frequency<input value={event.frequency||''} maxLength={120} placeholder="e.g. twice daily" onChange={e=>update({frequency:e.target.value})}/></label><label>Duration<NumericInput value={event.duration||''} onValue={duration=>update({duration})}/></label><label>Duration unit<select value={event.durationUnit||''} onChange={e=>update({durationUnit:e.target.value as CaseEvent['durationUnit']})}><option value="">Choose unit</option>{['days','weeks','months','years'].map(u=><option key={u}>{u}</option>)}</select></label></>}
                </div>
                {(medication||dissolution)&&<div className="form-grid">
                    {unknownControl('dose','Dose',!!(event.amount&&event.unit))}
                    {medication&&<>{unknownControl('route','Route',!!event.route)}{unknownControl('frequency','Frequency',!!event.frequency)}{unknownControl('duration','Duration',!!(event.duration&&event.durationUnit))}</>}
                </div>}
                {medication&&<button type="button" className="button small" onClick={()=>update({unknownDetails:[...new Set([...unknown,
                    ...(!event.amount||!event.unit?['dose' as const]:[]),...(!event.route?['route' as const]:[]),
                    ...(!event.frequency?.trim()?['frequency' as const]:[]),...(!event.duration||!event.durationUnit?['duration' as const]:[])])]})}>Mark missing medication details unknown</button>}
                <details open={!!(event.details||event.response)}><summary>Notes / original description and response (optional)</summary>
                    <label>Details / original description<textarea maxLength={6000} value={event.details} onChange={e=>update({details:e.target.value})}/></label>
                    <label>Response / outcome<textarea maxLength={2000} value={event.response||''} onChange={e=>update({response:e.target.value})}/></label>
                </details>
                <button type="button" className="button small" onClick={()=>onChange(events.filter(e=>e.id!==event.id))}>Remove entry</button>
            </fieldset>;
        })}
        <div className="clinical-answer-status">{category==='dissolution'&&agents.length>0?agents.map(agent=><button key={agent} type="button" className="button" disabled={events.length>=150} onClick={()=>addEvent(agent)}>Add {agent} treatment</button>):
            <button type="button" className="button" disabled={events.length>=150} onClick={()=>addEvent()}>{category==='medication'?'Add medication':category==='dissolution'?'Add dissolution treatment':'Add dated event'}</button>}
            {!category&&<><button type="button" className="button" disabled={events.length>=150} onClick={()=>addEvent(undefined,'dissolution')}>Add dissolution</button><button type="button" className="button" disabled={events.length>=150} onClick={()=>addEvent(undefined,'medication')}>Add medication</button></>}
        </div>
        {!category&&<TreatmentSummary events={events}/>}
    </section>;
}
