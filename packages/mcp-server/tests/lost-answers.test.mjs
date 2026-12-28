import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {fileURLToPath} from 'node:url';
import {setTimeout as sleep} from 'node:timers/promises';
import {Client} from '@modelcontextprotocol/sdk/client/index.js';
import {StdioClientTransport} from '@modelcontextprotocol/sdk/client/stdio.js';
import {createLostAnswers} from '../dist/lost-answers.js';

// The published server runs as its own process and a real MCP client stops
// waiting for it. The API here charges once per Idempotency-Key, as Strale does.
const caps=[
  {slug:'vat-validate',name:'VAT',description:'v',category:'validation',price_cents:2,is_free_tier:false,input_schema:null,output_schema:null},
  {slug:'iban-validate',name:'IBAN',description:'i',category:'validation',price_cents:0,is_free_tier:true,input_schema:null,output_schema:null},
];
const bundles=[{slug:'kyb-bundle',name:'KYB',description:'k',category:'compliance',price_cents:250,geography:'eu',step_count:2,capabilities:[]}];
const text=r=>r.content.map(c=>c.text).join('\n');
const SHARED=/Nothing was charged again/;

async function connect(t,answer,{key='sk_live_fixture'}={}){
  const charged=[];
  const json=(res,status,value)=>{res.writeHead(status,{'content-type':'application/json'});res.end(JSON.stringify(value));};
  const api=createServer((req,res)=>{
    let body='';
    req.on('data',c=>{body+=c;});
    req.on('end',()=>{
      if(req.url.startsWith('/v1/capabilities'))return json(res,200,{capabilities:caps});
      if(req.method==='GET')return json(res,200,{solutions:bundles});
      const n=charged.push({url:req.url,key:req.headers['idempotency-key']});
      answer({n,json:(status,value)=>json(res,status,value),drop:()=>req.socket.destroy()});
    });
  });
  await new Promise(r=>api.listen(0,'127.0.0.1',r));
  const client=new Client({name:'test',version:'1'});
  await client.connect(new StdioClientTransport({
    command:process.execPath,
    args:[fileURLToPath(new URL('../dist/server.js',import.meta.url))],
    env:{STRALE_BASE_URL:`http://127.0.0.1:${api.address().port}`,STRALE_API_KEY:key},
    stderr:'ignore',
  }));
  t.after(async()=>{await client.close();api.closeAllConnections();api.close();});
  const call=(name,args,timeout=10_000)=>client.callTool({name,arguments:args},undefined,{timeout});
  const givesUp=(name,args)=>assert.rejects(call(name,args,150),/timed out/i);
  return {charged,call,givesUp};
}
const result=n=>({result:{transaction_id:`t-${n}`,status:'completed',price_cents:2,output:{run:n}},meta:{}});
const slow=(ms,answer=result)=>async({n,json})=>{await sleep(ms);json(200,answer(n));};
const vat={slug:'vat-validate',inputs:{vat_number:'SE1',country:'SE'}};
const calls={
  'a tool':['strale_execute',vat],
  'a bundle':['strale_execute',{slug:'kyb-bundle',inputs:{name:'A'}}],
  'a batch':['strale_execute_batch',{slug:'vat-validate',inputs:[{vat_number:'SE1'}],max_total_price_cents:2}],
};

for(const [name,[tool,args]] of Object.entries(calls)){
  test(`${name}: the client gave up and asks again after the answer came: one charge`,async t=>{
    const {charged,call,givesUp}=await connect(t,slow(400,n=>tool==='strale_execute'?result(n):{batch_id:`b-${n}`,status:'completed',charged_cents:2,results:[]}));
    await givesUp(tool,args);
    await sleep(500);
    const again=await call(tool,args);
    assert.equal(charged.length,1);
    assert.match(text(again),/t-1|b-1/);
    assert.match(text(again),SHARED);
  });
  test(`${name}: the client gave up twice while it ran: one charge`,async t=>{
    const {charged,call,givesUp}=await connect(t,slow(700));
    await givesUp(tool,args);
    await givesUp(tool,args);
    const again=await call(tool,args);
    assert.equal(charged.length,1);
    assert.match(text(again),SHARED);
  });
}

test('the kept answer is given once, and the call after it is a new one',async t=>{
  const {charged,call,givesUp}=await connect(t,slow(300));
  await givesUp('strale_execute',vat);
  await sleep(300);
  await call('strale_execute',vat);
  const fresh=await call('strale_execute',vat);
  assert.equal(charged.length,2);
  assert.notEqual(charged[0].key,charged[1].key);
  assert.doesNotMatch(text(fresh),SHARED);
});

test('a repeat after an answer that arrived is a new call',async t=>{
  const {charged,call}=await connect(t,slow(0));
  await call('strale_execute',vat);
  assert.doesNotMatch(text(await call('strale_execute',vat)),SHARED);
  assert.equal(charged.length,2);
});

test('the same inputs in another order are the same call; other inputs are not',async t=>{
  const {charged,call,givesUp}=await connect(t,slow(300));
  await givesUp('strale_execute',vat);
  await sleep(300);
  await call('strale_execute',{slug:'vat-validate',inputs:{vat_number:'SE2',country:'SE'}});
  assert.equal(charged.length,2);
  const again=await call('strale_execute',{slug:'vat-validate',inputs:{country:'SE',vat_number:'SE1'},max_price_cents:50});
  assert.equal(charged.length,2);
  assert.match(text(again),/t-1/);
});

test('a key the caller sends is always used',async t=>{
  const {charged,call,givesUp}=await connect(t,slow(300));
  await givesUp('strale_execute',vat);
  await call('strale_execute',{...vat,idempotency_key:'k-1'});
  assert.deepEqual(charged.map(c=>c.key).slice(1),['k-1']);
});

test('an unseen answer that charged nothing is not kept',async t=>{
  const {charged,call,givesUp}=await connect(t,async({n,json})=>{
    if(n>1)return json(200,result(n));
    await sleep(300);
    json(500,{error_code:'execution_failed',message:'You were not charged.',details:{transaction_id:'t-1'}});
  });
  await givesUp('strale_execute',vat);
  const again=await call('strale_execute',vat);
  assert.equal(charged.length,2);
  assert.match(text(again),/t-2/);
  assert.doesNotMatch(text(again),SHARED);
});

test('an unseen answer that may have been charged is given with its key',async t=>{
  const {charged,call,givesUp}=await connect(t,async({drop})=>{await sleep(300);drop();});
  await givesUp('strale_execute',vat);
  await sleep(300);
  const again=await call('strale_execute',vat);
  assert.equal(charged.length,1);
  assert.equal(JSON.parse(again.content[0].text).idempotency_key,charged[0].key);
  assert.doesNotMatch(text(again),SHARED);
});

test('without an API key nothing is kept',async t=>{
  const {charged,call,givesUp}=await connect(t,slow(300),{key:''});
  const free={slug:'iban-validate',inputs:{iban:'x'}};
  await givesUp('strale_execute',free);
  await call('strale_execute',free);
  assert.equal(charged.length,2);
});

test('an unseen answer is kept for 10 minutes',async t=>{
  t.mock.timers.enable({apis:['setTimeout']});
  for(const [minutes,runs] of [[9,1],[10,2]]){
    const ask=createLostAnswers();
    let n=0;
    const run=async()=>({content:[{type:'text',text:String(++n)}]});
    await ask('id',AbortSignal.abort(),run);
    t.mock.timers.tick(minutes*60_000);
    await ask('id',undefined,run);
    assert.equal(n,runs);
  }
});

test('a call that throws is not kept, for the caller or for one that waited with it',async()=>{
  const ask=createLostAnswers();
  let n=0;
  const run=async()=>{if(++n===1)throw new Error('broken');return {content:[{type:'text',text:'ok'}]};};
  const [first,second]=await Promise.allSettled([ask('id',undefined,run),ask('id',undefined,run)]);
  assert.equal(first.reason?.message,'broken');
  assert.equal(second.value.content[0].text,'ok');
});
