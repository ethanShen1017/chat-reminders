import {manage,parseChatKey} from './schedule.mjs'
import {pathToFileURL} from 'node:url'

export function localScheduler() {
  const db=new Map()
  return async (op,body)=>{
    if(op==='cron.add'){
      const id=body.declarationKey
      if(!db.has(id))db.set(id,{id,enabled:true,configRevision:1,...structuredClone(body)})
      return structuredClone(db.get(id))
    }
    if(op==='cron.list')return {jobs:structuredClone([...db.values()]),hasMore:false}
    const job=db.get(body.id)
    if(!job)throw Error('Missing job')
    if(op==='cron.get')return structuredClone(job)
    if(op!=='cron.update'||job.configRevision!==body.expectedConfigRevision)throw Error('Revision conflict')
    const next={...job,...body.patch,configRevision:job.configRevision+1}
    if(body.patch.payload)next.payload={...job.payload,...body.patch.payload}
    db.set(body.id,next)
    return structuredClone(next)
  }
}
if(process.argv[1] && import.meta.url===pathToFileURL(process.argv[1]).href){
  const chat={...parseChatKey('agent:main:whatsapp:default:group:11111@g.us'),requestId:'demo-01'}
  const rpc=localScheduler()
  const created=await manage(chat,{action:'create',name:'Garden',text:'Check the garden log',cron:'0 8 * * 1',timezone:'UTC'},rpc)
  console.log(created)
  console.log(await manage(chat,{action:'skip_date',id:created.id,date:'2030-01-07'},rpc))
}
