import {test} from 'node:test';
import assert from 'node:assert/strict';
import {registerStraleTools,maxPriceChosen,stralePost,executeBatch,TOPUP_PAGE_URL,readPackageVersion,mentionsSignupUrl,closestSlugs,accountLimitText,ACCOUNT_LIMIT_START,ACCOUNT_LIMIT_START_ENDS,STRALE_MCP_INSTRUCTIONS} from '../dist/tools.js';
import {readFileSync} from 'node:fs';
test('every shared tool has a title and complete safety annotations',()=>{
  const tools=[];
  registerStraleTools({registerTool:(name,config)=>tools.push({name,...config})},[],[],{baseUrl:'https://example.test',apiKey:'',maxPriceCents:100,web3Assurance:true});
  assert.equal(tools.length,10);
  for(const tool of tools){assert.ok(tool.title);assert.equal(tool.annotations.readOnlyHint,!['strale_execute','strale_execute_batch'].includes(tool.name));assert.equal(Object.keys(tool.annotations).length,4);}
});
test('src survives forwarded HTTP execution and client version comes from metadata',async t=>{
  const pkg=JSON.parse(readFileSync(new URL('../package.json',import.meta.url)));
  assert.equal(readPackageVersion(),pkg.version);
  let observed;
  t.mock.method(globalThis,'fetch',async(url,init)=>{observed={url,init};return Response.json({output:{}});});
  await stralePost('/v1/do?existing=yes',{}, {baseUrl:'https://example.test',apiKey:'fixture',src:'glama'});
  assert.equal(new URL(observed.url).searchParams.get('src'),'glama');
  assert.equal(new URL(observed.url).searchParams.get('existing'),'yes');
  assert.equal(observed.init.headers['X-Strale-Client'],`${pkg.name}/${pkg.version}`);
});
test('sign-up URL matcher accepts both Strale domains and rejects look-alikes',()=>{
  const ok=['https://strale.dev/signup','https://strale.io/signup','https://www.strale.io/signup','https://www.strale.dev/signup','Sign up at https://strale.io/signup for a key.','see https://strale.dev/signup.'];
  const bad=['https://strale.io.evil.com/signup','http://strale.io/signup','http://strale.dev/signup','strale.dev.example/signup','https://strale.dev.example/signup','https://evilstrale.io/signup','https://strale.io/signup.evil','https://strale.io/signups','https://strale.io/docs',''];
  for(const t of ok)assert.equal(mentionsSignupUrl(t),true,t);
  for(const t of bad)assert.equal(mentionsSignupUrl(t),false,t);
});
test('strale_execute answers an unknown slug as not found with suggestions and isError, never an x402 URL',async t=>{
  const handlers={};
  const caps=[{slug:'email-validate',name:'E',description:'e',category:'validation',price_cents:3,is_free_tier:true,input_schema:null,output_schema:null},{slug:'vat-validate',name:'V',description:'v',category:'validation',price_cents:2,is_free_tier:false,input_schema:null,output_schema:null}];
  registerStraleTools({registerTool:(name,_c,h)=>{handlers[name]=h;}},caps,[],{baseUrl:'https://example.test',apiKey:'',maxPriceCents:100});
  t.mock.method(globalThis,'fetch',async()=>{throw new Error('must not call the API');});
  const unknown=await handlers.strale_execute({slug:'email-validator',inputs:{}});
  assert.equal(unknown.isError,true);
  const body=JSON.parse(unknown.content[0].text);
  assert.equal(body.error_code,'not_found');
  assert.equal(body.did_you_mean[0],'email-validate');
  assert.ok(!unknown.content[0].text.includes('/x402/'));
  const paid=await handlers.strale_execute({slug:'vat-validate',inputs:{}});
  assert.equal(paid.isError,true);
});
test('initialize instructions name the first call, and closestSlugs ranks near misses',()=>{
  assert.match(STRALE_MCP_INSTRUCTIONS,/strale_getting_started/);
  assert.deepEqual(closestSlugs('company-data-sweden',['swedish-company-data','uk-company-data','dns-lookup']),['swedish-company-data','uk-company-data']);
  assert.deepEqual(closestSlugs('zzzzzz',['dns-lookup']),[]);
});
test('strale_execute_batch forwards one batch with its Idempotency-Key and returns the API body',async t=>{
  let observed;
  t.mock.method(globalThis,'fetch',async(url,init)=>{observed={url,init};return Response.json({batch_id:'b1',status:'completed',charged_cents:4,results:[{status:'completed'},{status:'completed'}]});});
  const res=await executeBatch({slug:'vat-validate',inputs:[{vat_number:'SE1'},{vat_number:'DE2'}],max_total_price_cents:10,idempotency_key:'run-1'},{baseUrl:'https://example.test',apiKey:'fixture',maxPriceCents:100});
  assert.equal(new URL(observed.url).pathname,'/v1/do/batch');
  assert.equal(observed.init.headers['Idempotency-Key'],'run-1');
  assert.equal(observed.init.headers.Authorization,'Bearer fixture');
  assert.deepEqual(JSON.parse(observed.init.body),{capability_slug:'vat-validate',inputs:[{vat_number:'SE1'},{vat_number:'DE2'}],max_total_price_cents:10});
  assert.equal(res.isError,undefined);
  assert.equal(JSON.parse(res.content[0].text).charged_cents,4);
});
test('strale_execute_batch refuses without a key and points an empty wallet at the top-up page',async t=>{
  t.mock.method(globalThis,'fetch',async()=>Response.json({error_code:'insufficient_balance',message:'Not enough',details:{fix:'Top up.'}},{status:402}));
  const noKey=await executeBatch({slug:'vat-validate',inputs:[{}],max_total_price_cents:2},{baseUrl:'https://example.test',apiKey:'',maxPriceCents:100});
  assert.equal(noKey.isError,true);
  assert.equal(globalThis.fetch.mock.callCount(),0);
  const broke=await executeBatch({slug:'vat-validate',inputs:[{}],max_total_price_cents:2,dry_run:true},{baseUrl:'https://example.test',apiKey:'fixture',maxPriceCents:100});
  assert.equal(broke.isError,true);
  assert.ok(broke.content[0].text.includes(TOPUP_PAGE_URL));
  assert.ok(!broke.content[0].text.includes('/v1/wallet/topup'));
  assert.equal(JSON.parse(globalThis.fetch.mock.calls[0].arguments[1].body).dry_run,true);
});
test('the connector does not offer strale_execute_batch',()=>{
  const names=[];
  registerStraleTools({registerTool:(name)=>names.push(name)},[],[],{baseUrl:'https://example.test',apiKey:'',maxPriceCents:100,connector:true});
  assert.ok(!names.includes('strale_execute_batch'));
});
test('strale_execute runs a solution slug at the bundle route, not POST /v1/do',async t=>{
  const handlers={};
  const sols=[{slug:'kyb-essentials-se',name:'KYB',description:'k',category:'compliance',price_cents:150,geography:'nordic',step_count:4,capabilities:[],transparency_tag:null}];
  registerStraleTools({registerTool:(name,_c,h)=>{handlers[name]=h;}},[],sols,{baseUrl:'https://example.test',apiKey:'fixture',maxPriceCents:200});
  const calls=[];
  t.mock.method(globalThis,'fetch',async(url,init)=>{calls.push({url,init});return Response.json({result:{transaction_id:'tx-1',solution_slug:'kyb-essentials-se',status:'completed',steps:{'swedish-company-data':{name:'A'}},step_count:4,latency_ms:900,price_cents:150,wallet_balance_cents:50},meta:{solution_used:'kyb-essentials-se'}});});
  const res=await handlers.strale_execute({slug:'kyb-essentials-se',inputs:{org_number:'5591674668'}});
  assert.equal(calls.length,1);
  assert.equal(new URL(calls[0].url).pathname,'/v1/solutions/kyb-essentials-se/execute');
  assert.deepEqual(JSON.parse(calls[0].init.body),{inputs:{org_number:'5591674668'},max_price_cents:200});
  assert.equal(res.isError,undefined);
  const body=JSON.parse(res.content[0].text);
  assert.equal(body.output.status,'completed');
  assert.deepEqual(body.output.steps,{'swedish-company-data':{name:'A'}});
  assert.equal(body.price_cents,150);
  assert.equal(body.transaction_id,'tx-1');
  assert.ok(body.next_steps[0].includes('transaction_id "tx-1"'));
});
test('strale_execute without a catalogue reroutes a slug /v1/do names as a solution',async t=>{
  const handlers={};
  registerStraleTools({registerTool:(name,_c,h)=>{handlers[name]=h;}},[],[],{baseUrl:'https://example.test',apiKey:'fixture',maxPriceCents:200});
  const paths=[];
  t.mock.method(globalThis,'fetch',async(url)=>{
    const path=new URL(url).pathname;paths.push(path);
    if(path==='/v1/do')return Response.json({error_code:'invalid_request',message:"'kyb-essentials-se' is a solution",details:{solution_slug:'kyb-essentials-se'}},{status:400});
    return Response.json({result:{transaction_id:'tx-2',solution_slug:'kyb-essentials-se',status:'partial',steps:{},price_cents:150}});
  });
  const res=await handlers.strale_execute({slug:'kyb-essentials-se',inputs:{org_number:'1'}});
  assert.deepEqual(paths,['/v1/do','/v1/solutions/kyb-essentials-se/execute']);
  assert.equal(JSON.parse(res.content[0].text).output.status,'partial');
});
test('a 400 from /v1/do is not retried at the solution route unless details.solution_slug names the same slug',async t=>{
  for(const details of [{solution_slug:'kyb-complete-se'},{},undefined]){
    const handlers={};
    registerStraleTools({registerTool:(name,_c,h)=>{handlers[name]=h;}},[],[],{baseUrl:'https://example.test',apiKey:'fixture',maxPriceCents:200});
    const paths=[];
    const mock=t.mock.method(globalThis,'fetch',async(url)=>{
      paths.push(new URL(url).pathname);
      return Response.json({error_code:'invalid_request',message:'bad input',...(details===undefined?{}:{details})},{status:400});
    });
    const res=await handlers.strale_execute({slug:'kyb-essentials-se',inputs:{org_number:'1'}});
    mock.mock.restore();
    assert.deepEqual(paths,['/v1/do'],`no retry for details=${JSON.stringify(details)}`);
    assert.equal(res.isError,true);
  }
});
test('strale_web3_assurance is listed only when the endpoint is switched on, and ping counts what was registered',async()=>{
  const list=(opts)=>{const tools={};registerStraleTools({registerTool:(name,c,h)=>{tools[name]={c,h};}},[],[],{baseUrl:'https://example.test',apiKey:'',maxPriceCents:100,...opts});return tools;};
  const off=list({});
  assert.ok(!('strale_web3_assurance' in off));
  assert.equal(Object.keys(off).length,9);
  assert.equal(JSON.parse((await off.strale_ping.h()).content[0].text).tools_registered,9);
  const on=list({web3Assurance:true});
  assert.ok('strale_web3_assurance' in on);
  assert.equal(JSON.parse((await on.strale_ping.h()).content[0].text).tools_registered,10);
  const conn=list({connector:true,web3Assurance:true});
  assert.equal(JSON.parse((await conn.strale_ping.h()).content[0].text).tools_registered,Object.keys(conn).length);
  assert.doesNotMatch(off.strale_ping.c.description,/API is reachable\./);
});
test('a free tool with a key is never paid for unless somebody set a maximum, and its answer keeps free_calls',async t=>{
  const handlers={};
  const caps=[{slug:'iban-validate',name:'I',description:'i',category:'validation',price_cents:3,is_free_tier:true,input_schema:null,output_schema:null},{slug:'vat-validate',name:'V',description:'v',category:'validation',price_cents:2,is_free_tier:false,input_schema:null,output_schema:null}];
  const sent=[];
  const freeCalls={monthly_limit:10,used:4,remaining:6,resets_at:'2027-01-01T00:00:00.000Z'};
  t.mock.method(globalThis,'fetch',async(_url,init)=>{sent.push(JSON.parse(init.body).max_price_cents);return Response.json({result:{transaction_id:'t',status:'completed',price_cents:0,output:{ok:true}},meta:{},free_calls:freeCalls});});
  const run=async(options,slug,args={})=>{
    registerStraleTools({registerTool:(name,_c,h)=>{handlers[name]=h;}},caps,[],{baseUrl:'https://example.test',apiKey:'k',...options});
    return handlers.strale_execute({slug,inputs:{},...args});
  };
  const answer=await run({},'iban-validate');
  await run({},'iban-validate',{max_price_cents:3});
  await run({maxPriceCents:50,maxPriceSetByUser:true},'iban-validate');
  await run({},'vat-validate');
  await run({apiKey:''},'iban-validate');
  await run({maxPriceCents:200},'iban-validate');
  assert.deepEqual(sent,[1,3,50,2,1,1]);
  assert.match(answer.content.map(c=>c.text).join('\n'),/"free_calls":\s*\{\s*"monthly_limit":\s*10/);
});
test('only a STRALE_MAX_PRICE_CENTS other than the former default also covers free tools',()=>{
  assert.deepEqual([undefined,'',' ','200',' 200 ','50','2000'].map(v=>maxPriceChosen(v)),[false,false,false,false,false,true,true]);
});

test('the package stops saying when the account limit starts once it has',t=>{
  t.mock.timers.enable({apis:['Date'],now:Date.parse(ACCOUNT_LIMIT_START_ENDS)-1000});
  assert.equal(accountLimitText({},'Allowance.','Off.'),`Allowance. ${ACCOUNT_LIMIT_START}`);
  t.mock.timers.setTime(Date.parse(ACCOUNT_LIMIT_START_ENDS));
  assert.equal(accountLimitText({},'Allowance.','Off.'),'Allowance.');
});
