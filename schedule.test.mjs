import {test} from 'node:test'
import assert from 'node:assert/strict'
import {manage,parseChatKey} from './schedule.mjs'
import {localScheduler} from './demo.mjs'

const ctx={to:'11111@g.us',requestId:'request-1',accountId:'default'}
const job={action:'create',name:'Standup',text:'Read agenda',cron:'0 8 * * 1',timezone:'UTC'}
test('rejects unrelated routes and invalid dates',async()=>{
  assert.equal(parseChatKey('agent:main:mail:group:11111@g.us'),null)
  for(const patch of [{cron:'bad'},{timezone:'Unknown/Invalid'},{at:'2030-02-03T00:00:00',cron:null}]){
    await assert.rejects(manage(ctx,{...job,...patch},localScheduler()))
  }
})
test('a repeated request maintains one scheduled record',async()=>{
  const rpc=localScheduler()
  await manage(ctx,job,rpc)
  await manage(ctx,job,rpc)
  assert.equal((await manage(ctx,{action:'list'},rpc)).jobs.length,1)
})
test('cross-group and cross-account access denied',async()=>{
  const rpc=localScheduler(),{id}=await manage(ctx,job,rpc)
  for(const other of [{...ctx,to:'22222@g.us'},{...ctx,accountId:'elsewhere'}]){
    await assert.rejects(manage(other,{action:'cancel',id},rpc))
    assert.equal((await manage(other,{action:'list'},rpc)).jobs.length,0)
  }
})
test('pause, resume, and a calendar exclusion',async()=>{
  const rpc=localScheduler(),{id}=await manage(ctx,job,rpc)
  assert.equal((await manage(ctx,{action:'pause',id},rpc)).enabled,false)
  assert.equal((await manage(ctx,{action:'resume',id},rpc)).enabled,true)
  const skip={action:'skip_date',id,date:'2030-01-01'}
  await manage(ctx,skip,rpc)
  assert.deepEqual((await manage(ctx,skip,rpc)).excludedDates,[skip.date])
  await assert.rejects(manage(ctx,{...skip,date:'2030-02-30'},rpc))
})
test('expired context stops creation',async()=>{
  await assert.rejects(manage(ctx,job,localScheduler(),{assertCurrent(){throw Error('expired')}}))
})
