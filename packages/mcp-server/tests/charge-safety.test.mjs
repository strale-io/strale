import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {existsSync,readFileSync} from 'node:fs';
import ts from 'typescript';
import {executeBatch,executeCapability,registerStraleTools,straleGet} from '../dist/tools.js';
import {registerEntryPointTools,ENTRY_POINTS} from '../dist/entry-points.js';

// Every answer here comes from a local server over a real connection, because
// the faults are in how a client reads a broken answer.
const KEY='sk_live_fixture';
const caps=[
  {slug:'vat-validate',name:'VAT',description:'v',category:'validation',price_cents:2,is_free_tier:false,input_schema:{type:'object',properties:{vat_number:{type:'string'}}},output_schema:null},
  {slug:'iban-validate',name:'IBAN',description:'i',category:'validation',price_cents:0,is_free_tier:true,input_schema:null,output_schema:null},
];
const bundle={slug:'kyb-bundle',name:'KYB',description:'k',category:'compliance',price_cents:250,geography:'eu',step_count:2,capabilities:[],transparency_tag:null};
const done=extra=>({result:{transaction_id:'t-1',status:'completed',price_cents:2,output:{valid:true}},meta:{},...extra});

async function api(t,answer){
  const calls=[];
  const server=createServer((req,res)=>{
    let body='';
    req.on('data',c=>{body+=c;});
    req.on('end',()=>{calls.push({url:req.url,headers:req.headers,body:body&&JSON.parse(body)});answer(req,res,calls.length);});
  });
  await new Promise(r=>server.listen(0,'127.0.0.1',r));
  t.after(()=>{server.closeAllConnections();server.close();});
  return {calls,opts:{baseUrl:`http://127.0.0.1:${server.address().port}`,apiKey:KEY,maxPriceCents:200}};
}
const json=(res,status,value)=>{res.writeHead(status,{'content-type':'application/json'});res.end(JSON.stringify(value));};
const broken={
  'a 200 cut off inside its JSON':(_q,res)=>{res.writeHead(200,{'content-type':'application/json'});res.end('{"result":{"transaction_id":"t-1","outp');},
  'a 200 whose connection drops':(_q,res)=>{res.writeHead(200,{'content-type':'application/json','content-length':'500'});res.write('{"result":');setTimeout(()=>res.destroy(),20);},
  'a 200 with an empty object':(_q,res)=>json(res,200,{}),
  'a 200 that is a web page':(_q,res)=>{res.writeHead(200,{'content-type':'text/html'});res.end('<html>ok</html>');},
  'a gateway 502 in JSON':(_q,res)=>json(res,502,{status:'error',code:502,message:'Application failed to respond'}),
  'a gateway 502 with a numeric error_code':(_q,res)=>json(res,502,{error_code:502,message:'Bad gateway'}),
  'a gateway 504 page':(_q,res)=>{res.writeHead(504,{'content-type':'text/html'});res.end('<html>504</html>');},
  'an internal_error':(_q,res)=>json(res,500,{error_code:'internal_error',message:'Something went wrong'}),
  'a 502 that holds a transaction':(_q,res)=>json(res,502,{transaction_id:'t-1',status:'completed'}),
  'a connection that drops before the answer':(q)=>q.socket.destroy(),
  ...Object.fromEntries(['http://127.0.0.1:1/','http:foo','mailto:a','http://[::1'].map(location=>[
    `a redirect to ${location}`,(_q,res)=>{res.writeHead(307,{location});res.end();},
  ])),
};
const read=r=>JSON.parse(r.content[0].text);
const execute=opts=>executeCapability('vat-validate',{vat_number:'SE1'},opts,caps);
const batch=(opts,args={})=>executeBatch({slug:'vat-validate',inputs:[{}],max_total_price_cents:2,...args},opts);
const entryTools=(opts,entry='eu-vat-check')=>{const h={};registerEntryPointTools({registerTool:(n,c,f)=>{h[n]={...c,call:f};}},ENTRY_POINTS.find(e=>e.id===entry),caps,opts);return h;};
const broadTools=(opts,solutions=[])=>{const h={};registerStraleTools({registerTool:(n,c,f)=>{h[n]={...c,call:f};}},caps,solutions,opts);return h;};

for(const [name,answer] of Object.entries(broken)){
  test(`strale_execute: after ${name}, the caller gets the key and is told of a possible charge`,async t=>{
    const {calls,opts}=await api(t,answer);
    const res=await execute(opts);
    assert.equal(res.isError,true,res.content[0].text);
    const body=read(res);
    assert.match(body.error,/The call may still have completed and been charged\. Call strale_execute again with the same inputs and this idempotency_key to collect the result without a second charge\.$/);
    assert.ok(body.idempotency_key);
    assert.equal(calls.length,1);
    assert.equal(calls[0].headers['idempotency-key'],body.idempotency_key);
  });
  test(`strale_execute_batch: after ${name}, the caller gets the key and is told of a possible charge`,async t=>{
    const {calls,opts}=await api(t,answer);
    const res=await batch(opts);
    assert.equal(res.isError,true,res.content[0].text);
    const body=read(res);
    assert.match(body.error,/may still have completed and been charged\. Call strale_execute_batch again/);
    assert.equal(calls[0].headers['idempotency-key'],body.idempotency_key);
  });
}

test('the returned key collects the result, on the tool, the bundle, the batch and a narrow entry point',async t=>{
  let lose=true;
  const {calls,opts}=await api(t,(req,res)=>{
    if(lose)return json(res,502,{status:'error',code:502});
    if(req.url.includes('batch'))return json(res,200,{batch_id:'b-1',status:'completed',charged_cents:2,results:[]});
    json(res,200,done());
  });
  const broad=broadTools(opts,[bundle]);
  const narrow=entryTools(opts)['vat-validate'];
  const routes=[
    [broad.strale_execute.call,{slug:'vat-validate',inputs:{vat_number:'SE1'}},'/v1/do'],
    [broad.strale_execute.call,{slug:'kyb-bundle',inputs:{n:1}},'/v1/solutions/kyb-bundle/execute'],
    [broad.strale_execute_batch.call,{slug:'vat-validate',inputs:[{}],max_total_price_cents:2},'/v1/do/batch'],
    [narrow.call,{vat_number:'SE1'},'/v1/do?src=mcp-eu-vat-check'],
  ];
  for(const [call,args,url] of routes){
    calls.length=0;
    lose=true;
    const {idempotency_key}=read(await call(args));
    lose=false;
    const again=await call({...args,idempotency_key});
    assert.equal(again.isError,undefined,again.content[0].text);
    assert.deepEqual(calls.map(c=>c.url),[url,url]);
    assert.equal(calls[0].headers['idempotency-key'],idempotency_key);
    assert.equal(calls[1].headers['idempotency-key'],idempotency_key);
    assert.deepEqual(calls[1].body,calls[0].body);
  }
});

// Slow tools are charged up front: 202 now, 409 while they run, then the result.
const slowApi=(t,charged)=>api(t,(req,res)=>{
  const key=req.headers['idempotency-key'];
  const n=(charged.get(key)??0)+1;
  charged.set(key,n);
  if(n===1)return json(res,202,{result:{transaction_id:'t-9',status:'executing',price_cents:10,poll_url:'/v1/transactions/t-9'},meta:{}});
  if(n===2)return json(res,409,{error_code:'request_in_progress',message:'The original request is still running.'});
  json(res,200,{transaction_id:'t-9',status:'completed',output:{text:'paid'},meta:{idempotency_replay:true}});
});

test('a slow tool is paid for once and its result collected with the returned key',async t=>{
  const charged=new Map();
  const {opts}=await slowApi(t,charged);
  const run=broadTools(opts).strale_execute.call;
  const args={slug:'vat-validate',inputs:{vat_number:'SE1'}};
  const accepted=read(await run(args));
  assert.equal(accepted.status,'executing');
  assert.equal(accepted.transaction_id,'t-9');
  assert.equal(accepted.message,'The call is still running and is already paid for. Call strale_execute again with the same inputs and this idempotency_key in a few seconds to collect the result without a second charge.');
  const running=read(await run({...args,idempotency_key:accepted.idempotency_key}));
  assert.equal(running.error_code,'request_in_progress');
  assert.match(running.error,/^The call with this idempotency_key is still running\. Call strale_execute again/);
  const finished=read(await run({...args,idempotency_key:running.idempotency_key}));
  assert.deepEqual(finished.output,{text:'paid'});
  assert.deepEqual([...charged.keys()],[accepted.idempotency_key]);
});

test('a new call that is already running gives the key',async t=>{
  const {calls,opts}=await api(t,(_q,res)=>json(res,409,{error_code:'request_in_progress',message:'Retry with the same Idempotency-Key.'}));
  for(const run of [()=>execute(opts),()=>batch(opts)]){
    calls.length=0;
    const body=read(await run());
    assert.equal(body.idempotency_key,calls[0].headers['idempotency-key']);
    assert.match(body.error,/^The call with this idempotency_key is still running\. Call strale_\w+ again/);
  }
});

test('a retry that meets another error keeps the key',async t=>{
  const {opts}=await api(t,(_q,res)=>json(res,429,{error_code:'rate_limited',message:'Slow down.'}));
  for(const res of [
    await executeCapability('vat-validate',{},opts,caps,{idempotencyKey:'k-1'}),
    await batch(opts,{idempotency_key:'k-1'}),
  ]){
    assert.match(res.content[0].text,/^Error \(rate_limited\): Slow down\./);
    assert.match(res.content[0].text,/The earlier call may still have been charged\. Once this is solved, call strale_\w+ again .* idempotency_key: k-1$/);
  }
  assert.doesNotMatch((await execute(opts)).content[0].text,/earlier call/);
});

test('a key sent with other inputs asks for the original ones, not for a new key',async t=>{
  const {opts}=await api(t,(_q,res)=>json(res,409,{error_code:'idempotency_key_reused',message:'Use a new key.',details:{fix:'Send a new Idempotency-Key.'}}));
  for(const res of [
    await executeCapability('vat-validate',{},opts,caps,{idempotencyKey:'k-1'}),
    await batch(opts,{idempotency_key:'k-1'}),
  ]){
    const body=read(res);
    assert.equal(body.idempotency_key,'k-1');
    assert.match(body.error,/may already have been charged\. Call strale_\w+ again with the original inputs/);
    assert.doesNotMatch(res.content[0].text,/Use a new key|Send a new/);
  }
});

test('a retry that ran and failed is settled: no reminder',async t=>{
  const {opts}=await api(t,(_q,res)=>json(res,500,{error_code:'execution_failed',message:'You were not charged.',details:{transaction_id:'t-1'}}));
  for(const res of [
    await executeCapability('vat-validate',{},opts,caps,{idempotencyKey:'k-1'}),
    await batch(opts,{idempotency_key:'k-1'}),
  ]){
    assert.match(res.content[0].text,/^Error \(execution_failed\): You were not charged\./);
    assert.doesNotMatch(res.content[0].text,/earlier call|k-1/);
  }
});

// The API sends these when it never got as far as the earlier call, so they
// have no transaction and do not say what became of it
// (solution-execute.ts, do/dispatch.ts, do-batch.ts).
const notReached={
  'a bundle that could not take the payment':[500,{error_code:'execution_failed',message:'Failed to process payment.'}],
  'a call that found the wallet busy':[503,{error_code:'timeout_exceeded',message:'Wallet was contended by a concurrent request that took too long. Retry with backoff.',details:{postgres_code:'55P03'}}],
  'a batch that found the wallet busy':[503,{error_code:'timeout_exceeded',message:'The wallet was busy and the batch was not reserved or charged. Retry with backoff.',details:{postgres_code:'55P03'}}],
};
const retries={
  'a bundle that could not take the payment':opts=>broadTools(opts,[bundle]).strale_execute.call({slug:'kyb-bundle',inputs:{},idempotency_key:'k-1'}),
  'a call that found the wallet busy':opts=>broadTools(opts).strale_execute.call({slug:'vat-validate',inputs:{},idempotency_key:'k-1'}),
  'a batch that found the wallet busy':opts=>batch(opts,{idempotency_key:'k-1'}),
};
for(const [name,[status,body]] of Object.entries(notReached)){
  test(`a retry answered by ${name} keeps the key`,async t=>{
    const {opts}=await api(t,(_q,res)=>json(res,status,body));
    const res=await retries[name](opts);
    assert.equal(res.isError,true);
    assert.match(res.content[0].text,/The earlier call may still have been charged\. Once this is solved, call strale_\w+ again .* idempotency_key: k-1$/);
  });
}

test('two new calls never share a key',async t=>{
  const {calls,opts}=await api(t,(_q,res)=>json(res,200,done()));
  await execute(opts);await execute(opts);
  assert.ok(calls[0].headers['idempotency-key']);
  assert.notEqual(calls[0].headers['idempotency-key'],calls[1].headers['idempotency-key']);
});

test('a call that never left says nothing was charged',async()=>{
  const server=createServer();
  await new Promise(r=>server.listen(0,'127.0.0.1',r));
  const {port}=server.address();
  await new Promise(r=>server.close(r));
  const opts={baseUrl:`http://127.0.0.1:${port}`,apiKey:KEY,maxPriceCents:200};
  for(const res of [await execute(opts),await batch(opts)]){
    assert.equal(res.isError,true);
    assert.deepEqual(read(res),{error:'Could not reach Strale (ECONNREFUSED). Nothing was sent, so nothing was charged.'});
  }
  const retry=read(await batch(opts,{idempotency_key:'k-1'}));
  assert.match(retry.error,/Nothing was sent this time\. An earlier call with this idempotency_key may still have been charged\./);
  assert.equal(retry.idempotency_key,'k-1');
  for(const baseUrl of ['http://127.0.0.1:1','http://nowhere.invalid','ftp://127.0.0.1'])
    assert.match(read(await execute({...opts,baseUrl})).error,/Nothing was sent, so nothing was charged\.$/,baseUrl);
});

// The SDK drops an argument a tool does not declare, so each call here is parsed as it parses one.
const ask=(tool,args)=>tool.call(tool.inputSchema.parse(args));
const quotes={
  'a tool':[o=>broadTools(o).strale_execute,{slug:'vat-validate',inputs:{vat_number:'SE1'}},'/v1/do',{dry_run:true,would_execute:'vat-validate',price_cents:2}],
  'a bundle':[o=>broadTools(o,[bundle]).strale_execute,{slug:'kyb-bundle',inputs:{name:'A'}},'/v1/solutions/kyb-bundle/execute',{dry_run:true,would_execute:'kyb-bundle',price_cents:250,wallet_sufficient:true}],
  'a narrow entry point':[o=>entryTools(o)['vat-validate'],{vat_number:'SE1'},'/v1/do',{dry_run:true,would_execute:'vat-validate',price_cents:2}],
};
for(const [name,[tool,args,path,quote]] of Object.entries(quotes)){
  test(`${name}: dry_run reaches the API and its quote comes back unchanged`,async t=>{
    const {calls,opts}=await api(t,(_q,res)=>json(res,200,quote));
    const res=await ask(tool(opts),{...args,dry_run:true});
    assert.equal(res.isError,undefined);
    assert.deepEqual(read(res),quote);
    assert.equal(calls.length,1);
    assert.equal(new URL(calls[0].url,'http://a').pathname,path);
    assert.equal(calls[0].body.dry_run,true);
    assert.equal(calls[0].body.inputs.dry_run,undefined);
  });
  test(`${name}: a lost answer to a dry run never warns of a charge`,async t=>{
    const {opts}=await api(t,broken['a gateway 502 in JSON']);
    const res=await ask(tool(opts),{...args,dry_run:true});
    assert.deepEqual(read(res),{error:'HTTP 502 came back without a result from Strale. Nothing was charged. Try again.'});
  });
  test(`${name}: without dry_run, or with false, the call runs`,async t=>{
    const {calls,opts}=await api(t,(_q,res)=>json(res,200,done()));
    for(const extra of [{},{dry_run:false}]) await ask(tool(opts),{...args,...extra});
    assert.deepEqual(calls.map(c=>c.body.dry_run),[undefined,undefined]);
  });
}

test('a dry run stays one when the API names the slug as a bundle',async t=>{
  const {calls,opts}=await api(t,(_q,res,n)=>n===1
    ?json(res,400,{error_code:'invalid_request',message:'is a solution',details:{solution_slug:'kyb-bundle'}})
    :json(res,200,{dry_run:true,price_cents:250}));
  const res=await ask(broadTools(opts).strale_execute,{slug:'kyb-bundle',inputs:{},dry_run:true});
  assert.deepEqual(read(res),{dry_run:true,price_cents:250});
  assert.deepEqual(calls.map(c=>c.body.dry_run),[true,true]);
});

test('a call that cannot cost anything never warns of a charge',async t=>{
  const {opts}=await api(t,broken['a gateway 502 in JSON']);
  const noAccount=await executeCapability('iban-validate',{},{...opts,apiKey:''},caps);
  const dryRun=await batch(opts,{dry_run:true});
  for(const res of [noAccount,dryRun]){
    assert.equal(res.isError,true);
    assert.deepEqual(read(res),{error:'HTTP 502 came back without a result from Strale. Nothing was charged. Try again.'});
  }
});

// The catalogue is cached, so a tool it calls free may have a price by now.
test('with an account, a tool the catalogue calls free gives the key too',async t=>{
  const {calls,opts}=await api(t,broken['a gateway 502 in JSON']);
  const narrow=entryTools(opts)['iban-validate'];
  for(const run of [args=>broadTools(opts).strale_execute.call({slug:'iban-validate',inputs:{},...args}),args=>narrow.call({...args})]){
    calls.length=0;
    const body=read(await run({}));
    assert.match(body.error,/may still have completed and been charged/);
    assert.equal(body.idempotency_key,calls[0].headers['idempotency-key']);
    await run({idempotency_key:body.idempotency_key});
    assert.equal(calls[1].headers['idempotency-key'],body.idempotency_key);
    assert.deepEqual(calls[1].body.inputs,{});
  }
});

test('a slow tool the catalogue calls free is not called paid for, and gives the key',async t=>{
  const {calls,opts}=await api(t,(_q,res)=>json(res,202,{result:{transaction_id:'t-9',status:'executing'}}));
  const body=read(await executeCapability('iban-validate',{},opts,caps));
  assert.match(body.message,/^The call is still running\. Call strale_execute again/);
  assert.equal(body.idempotency_key,calls[0].headers['idempotency-key']);
});

test('an answer with one of the API\'s own codes is passed on as before',async t=>{
  const {opts}=await api(t,(_q,res)=>json(res,402,{error_code:'insufficient_balance',message:'Not enough'}));
  assert.match((await execute(opts)).content[0].text,/^Error \(insufficient_balance\): Not enough/);
  assert.match((await batch(opts)).content[0].text,/^Error \(insufficient_balance\): Not enough/);
});

test('the recorded answer of a failed call is an error, not a result',async t=>{
  const {opts}=await api(t,(_q,res)=>json(res,200,{transaction_id:'t-1',status:'failed',output:null,meta:{idempotency_replay:true}}));
  const res=await broadTools(opts).strale_execute.call({slug:'vat-validate',inputs:{},idempotency_key:'k-1'});
  assert.equal(res.isError,true);
  assert.match(read(res).error,/failed and was not charged/);
});

test('a blank or damaged idempotency_key is refused before anything is sent',async t=>{
  const {calls,opts}=await api(t,(_q,res)=>json(res,200,done()));
  for(const idempotency_key of ['','  ','a\nb','k\u20131']){
    for(const res of [await broadTools(opts).strale_execute.call({slug:'vat-validate',inputs:{},idempotency_key}),await batch(opts,{idempotency_key})]){
      assert.equal(res.isError,true);
      assert.match(read(res).error,/^idempotency_key is blank or has a character that cannot be sent\. Nothing was sent\. For a new call, leave idempotency_key out\./);
    }
  }
  assert.equal(calls.length,0);
});

test('an API key with a trailing line break is trimmed on every tool',async t=>{
  const {calls,opts}=await api(t,(_q,res)=>json(res,200,{...done(),balance_cents:1,currency:'EUR'}));
  const tools=broadTools({...opts,apiKey:` ${KEY}\r\n`});
  await tools.strale_execute.call({slug:'vat-validate',inputs:{}});
  await tools.strale_execute_batch.call({slug:'vat-validate',inputs:[{}],max_total_price_cents:2});
  await tools.strale_balance.call({});
  await tools.strale_transaction.call({transaction_id:'t-1'});
  assert.deepEqual(calls.map(c=>c.headers.authorization),Array(4).fill(`Bearer ${KEY}`));
});

test('an API key that cannot be sent is refused without being quoted',async t=>{
  const {calls,opts}=await api(t,(_q,res)=>json(res,200,done()));
  for(const apiKey of ['sk_live_first\nsk_live_second','sk_live_\u2013fixture']){
    const bad={...opts,apiKey,web3Assurance:true};
    const tools=broadTools(bad);
    const results=[
      await tools.strale_execute.call({slug:'vat-validate',inputs:{}}),
      await tools.strale_execute_batch.call({slug:'vat-validate',inputs:[{}],max_total_price_cents:2}),
      await tools.strale_balance.call({}),
      await tools.strale_transaction.call({transaction_id:'t-1'}),
      await tools.strale_web3_assurance.call({target:'aave'}),
      await entryTools(bad)['vat-validate'].call({vat_number:'SE1'}),
    ];
    for(const res of results){
      assert.equal(res.isError,true);
      assert.match(res.content[0].text,/The Strale API key contains a line break or another character that cannot be sent\. Copy it again\./);
      assert.ok(!/sk_live/.test(JSON.stringify(res)),res.content[0].text);
    }
    await assert.rejects(straleGet('/v1/wallet/balance',bad),err=>!/sk_live/.test(String(err.stack)));
  }
  assert.equal(calls.length,0);
});

test('an error page that repeats the request headers is quoted without the key',async t=>{
  const {opts}=await api(t,(req,res)=>{res.writeHead(502);res.end(`bad gateway: ${req.headers.authorization}`);});
  const tools=broadTools(opts);
  for(const res of [await tools.strale_balance.call({}),await tools.strale_transaction.call({transaction_id:'t-1'})]){
    assert.equal(res.isError,true);
    assert.ok(!res.content[0].text.includes(KEY),res.content[0].text);
  }
});

test('an API error that repeats the request headers is shown without the key',async t=>{
  const {opts}=await api(t,(req,res)=>{
    const sent=`Bad header ${req.headers.authorization}`;
    json(res,401,{error_code:'unauthorized',message:sent,details:{fix:sent,seen:[sent]}});
  });
  for(const res of [await execute(opts),await batch(opts)]){
    assert.match(res.content[0].text,/Bad header Bearer \[API key\]/);
    assert.ok(!JSON.stringify(res).includes(KEY),res.content[0].text);
  }
});

test('strale_web3_assurance reports a cut-off answer as an error',async t=>{
  const {opts}=await api(t,broken['a 200 cut off inside its JSON']);
  const res=await broadTools({...opts,web3Assurance:true}).strale_web3_assurance.call({target:'aave'});
  assert.equal(res.isError,true);
});

test('every tool that runs a capability takes an idempotency_key, and it never reaches the inputs',async t=>{
  const {calls,opts}=await api(t,(_q,res)=>json(res,200,done()));
  const narrow=entryTools(opts);
  for(const slug of ['vat-validate','iban-validate'])assert.ok(narrow[slug].inputSchema.shape.idempotency_key.isOptional());
  for(const connector of [false,true]){
    const shape=broadTools({...opts,connector}).strale_execute.inputSchema.shape;
    assert.ok(shape.idempotency_key.isOptional());
  }
  await narrow['vat-validate'].call({vat_number:'SE1',idempotency_key:'k-1'});
  assert.deepEqual(calls[0].body.inputs,{vat_number:'SE1'});
});

test('only a tool whose posts are not kept says so, in its errors and never in a tool list',async t=>{
  const answers={
    lost:(_q,res)=>json(res,502,{status:'error',code:502}),
    slow:(_q,res)=>json(res,202,{result:{transaction_id:'t-9',status:'executing'},meta:{}}),
    running:(_q,res)=>json(res,409,{error_code:'request_in_progress',message:'Still running.'}),
    reused:(_q,res)=>json(res,409,{error_code:'idempotency_key_reused',message:'Use a new key.'}),
  };
  for(const [name,answer] of Object.entries(answers)){
    const {opts}=await api(t,answer);
    const said=async slug=>[
      (await executeCapability(slug,{query:'q'},opts,caps,{idempotencyKey:'k-1'})).content[0].text,
      name==='slow'?'':(await batch(opts,{slug,idempotency_key:'k-1'})).content[0].text,
    ];
    const [one,many]=await said('hacker-news-search');
    assert.match(one,/(without a second charge|collect its result)\. Exception: the posts this tool returns are sent once and not kept/,name);
    if(name!=='slow')assert.match(many,/Exception: the posts this tool returns are sent once and not kept/,name);
    assert.doesNotMatch((await said('vat-validate')).join(),/posts/,name);
  }
  const {opts}=await api(t,(_q,res)=>json(res,200,{}));
  for(const [name,{description,inputSchema}] of Object.entries({...broadTools(opts,[bundle]),...entryTools(opts)})){
    const shape=inputSchema?.shape??inputSchema??{};
    assert.doesNotMatch([description,...Object.values(shape).map(f=>f.description??'')].join(),/hacker|written by other people/i,name);
  }
});

test('every package keeps the same charge-safety file',()=>{
  const own=readFileSync(new URL('../src/charge-safety.ts',import.meta.url),'utf8');
  for(const name of ['sdk-typescript','cli','ai-sdk-strale']){
    const copy=new URL(`../../${name}/src/charge-safety.ts`,import.meta.url);
    assert.ok(existsSync(copy),name);
    assert.equal(readFileSync(copy,'utf8'),own,name);
  }
});

test('the n8n and Zapier copies are made from the same charge-safety file',()=>{
  const own=readFileSync(new URL('../src/charge-safety.ts',import.meta.url),'utf8');
  // n8n's rules for community nodes do not allow the name globalThis, and Node 18 has no global crypto.
  const n8n=readFileSync(new URL('../../n8n-nodes-strale/nodes/Strale/chargeSafety.ts',import.meta.url),'utf8');
  assert.equal(n8n,own.replace('globalThis.crypto?.',"(typeof crypto === 'undefined' ? undefined : crypto)?."));
  // The Zapier app is plain CommonJS without a build step.
  const zapier=readFileSync(new URL('../../zapier-strale/lib/charge-safety.js',import.meta.url),'utf8');
  const {outputText}=ts.transpileModule(own,{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}});
  assert.equal(zapier,outputText);
});

test('a bundle that was stopped says so when it is collected by key',async t=>{
  const {bundle_stopped}=JSON.parse(readFileSync(new URL('../../../apps/api/src/lib/do/__fixtures__/replayed-call.json',import.meta.url),'utf8'));
  const {opts}=await api(t,(_q,res)=>json(res,200,bundle_stopped));
  const answer=(await broadTools(opts,[bundle]).strale_execute.call({slug:'kyb-bundle',inputs:{n:1},idempotency_key:'k-1'})).content[0].text;
  assert.match(answer,/"gated":\s*\{[^}]*"charged":\s*false/);
  assert.match(answer,/"price_cents":\s*0/);
});
