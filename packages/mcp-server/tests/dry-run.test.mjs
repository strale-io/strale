import {test} from 'node:test';
import assert from 'node:assert/strict';
import {McpServer} from '@modelcontextprotocol/sdk/server/mcp.js';
import {Client} from '@modelcontextprotocol/sdk/client/index.js';
import {InMemoryTransport} from '@modelcontextprotocol/sdk/inMemory.js';
import {registerStraleTools} from '../dist/tools.js';
import {findEntryPoint,registerEntryPointTools} from '../dist/entry-points.js';

// A real MCP client and server, because it is the SDK that drops arguments a
// tool does not declare. The stand-in API runs and charges whatever it is sent,
// unless POST /v1/do is asked for a dry run, as the real one.
const cap=(slug,price_cents,is_free_tier=false,properties={q:{type:'string'}})=>({slug,name:slug,description:`${slug}.`,category:'validation',price_cents,is_free_tier,input_schema:{type:'object',properties},output_schema:null});
const caps=[cap('dear-tool',15),cap('url-to-markdown',5,true),cap('web-extract',15),cap('link-extract',15,false,{q:{type:'string'},max_price:{type:'number'},budget_cents:{type:'number'},dryRun:{type:'boolean'}})];
const sols=[{slug:'kyb-bundle',name:'b',description:'d',category:'compliance',price_cents:250,geography:'eu',step_count:2,capabilities:[]}];
const text=r=>r.content.map(c=>c.text).join('\n');

async function connect(t,{entry,apiKey='k',...options}={}){
  const sent=[];
  let charged=0;
  t.mock.method(globalThis,'fetch',async(url,init)=>{
    const body=JSON.parse(init.body);
    const path=new URL(url).pathname;
    sent.push({path,body,key:init.headers['Idempotency-Key']});
    const slug=body.capability_slug??path.split('/')[3];
    const price=[...caps,...sols].find(c=>c.slug===slug).price_cents;
    if(body.dry_run===true&&path.startsWith('/v1/do'))
      return Response.json({dry_run:true,would_execute:slug,price_cents:price,wallet_balance_cents:200,wallet_sufficient:price<=200});
    charged+=price;
    return Response.json({result:{transaction_id:'t',status:'completed',price_cents:price,output:{ok:true}},meta:{}});
  });
  const server=new McpServer({name:'s',version:'1'});
  const opts={baseUrl:'https://example.test',apiKey,...options};
  if(entry)registerEntryPointTools(server,findEntryPoint(entry),caps,opts);
  else registerStraleTools(server,caps,sols,opts);
  const client=new Client({name:'c',version:'1'});
  const [a,b]=InMemoryTransport.createLinkedPair();
  await Promise.all([server.connect(a),client.connect(b)]);
  t.after(()=>client.close());
  const call=(name,args)=>client.callTool({name,arguments:args});
  return {call,sent,client,charged:()=>charged};
}
const run=args=>({slug:'dear-tool',inputs:{q:'x'},...args});

for(const connector of [false,true]){
  const where=connector?'the connector':'the broad server';
  test(`${where}: a dry run of a tool and of a bundle gives the price and never runs or charges`,async t=>{
    const {call,sent,charged}=await connect(t,{connector});
    for(const [slug,price] of [['dear-tool',15],['kyb-bundle',250]]){
      const res=await call('strale_execute',{slug,inputs:{q:'x'},dry_run:true});
      assert.notEqual(res.isError,true);
      const quote=JSON.parse(text(res));
      assert.deepEqual([quote.dry_run,quote.would_execute,quote.price_cents,quote.wallet_sufficient],[true,slug,price,price<=200]);
      // The bundle route would run it: it has no dry run.
      assert.equal(sent.at(-1).path,'/v1/do');
      assert.equal(sent.at(-1).body.dry_run,true);
    }
    assert.equal(charged(),0);
    await call('strale_execute',run({dry_run:false}));
    assert.equal(sent.at(-1).body.dry_run,undefined);
    assert.equal(charged(),15);
  });
}

test('a dry run is not sent with the key of an earlier call',async t=>{
  const {call,sent}=await connect(t);
  await call('strale_execute',run({dry_run:true,idempotency_key:'k-1'}));
  assert.notEqual(sent[0].key,'k-1');
  await call('strale_execute',run({idempotency_key:'k-1'}));
  assert.equal(sent[1].key,'k-1');
});

test('a dry run answered by an API that does not run the bundle stays a dry run',async t=>{
  const {call}=await connect(t,{maxPriceCents:500});
  const paths=[];
  t.mock.method(globalThis,'fetch',async url=>{
    paths.push(new URL(url).pathname);
    return Response.json({error_code:'invalid_request',message:'That is a solution.',details:{solution_slug:'new-bundle'}},{status:400});
  });
  assert.equal((await call('strale_execute',{slug:'new-bundle',inputs:{},dry_run:true})).isError,true);
  assert.deepEqual(paths,['/v1/do']);
});

const refusedOn=async(t,options,tool,args,right)=>{
  const {call,sent}=await connect(t,options);
  for(const [name,value] of right.names){
    const res=await call(tool,{...args,[name]:value});
    assert.equal(res.isError,true,name);
    assert.match(text(res),right.says,name);
    assert.ok(text(res).includes(`'${name}'`),name);
    assert.match(text(res),/Nothing ran and nothing was charged\./);
  }
  assert.equal(sent.length,0);
};
const DRY=[['dryRun',true],['dry-run',true],['DryRun','true'],['dryrun',1],['is_dry_run',true]];
const LIMIT=[['maxPriceCents',1],['max_price',1],['max-price-cents',1],['maxPrice',1],['max_cost_cents',1],['max_price_eur',1],['price_limit',1],['spendLimitCents',1],
  ['max_price_usd',1],['maxPriceUsdCents',1],['max_price_per_call',1],['max_price_per_call_cents',1],['max_price_cents_per_call',1],['max_budget_cents',1],['max_budget_usd',1],['budget_cents',1],['budget_usd',1],['max_cents',1],['max_usd',1],['max_charge_cents',1],['max_cost_usd',1]];

test('strale_execute refuses a misspelt dry run and price limit, and names the right one',async t=>{
  await refusedOn(t,{},'strale_execute',run(),{names:DRY,says:/Use dry_run\./});
  await refusedOn(t,{},'strale_execute',run(),{names:LIMIT,says:/Use max_price_cents, in EUR cents\./});
});
test('a batch refuses them too, and a limit per call',async t=>{
  const batch={slug:'dear-tool',inputs:[{q:'x'}],max_total_price_cents:500};
  await refusedOn(t,{},'strale_execute_batch',batch,{names:DRY,says:/Use dry_run\./});
  await refusedOn(t,{},'strale_execute_batch',batch,{names:[...LIMIT,['max_price_cents',1]],says:/Use max_total_price_cents, in EUR cents\./});
});
test('a narrow server refuses them, also dry_run itself, which it does not have',async t=>{
  await refusedOn(t,{entry:'web-reader'},'web-extract',{q:'x'},{names:[...DRY,['dry_run',true]],says:/has no dry run/});
  await refusedOn(t,{entry:'web-reader'},'web-extract',{q:'x'},{names:LIMIT,says:/Use max_price_cents, in EUR cents\./});
});
test("a tool's own input is never taken for a misspelling",async t=>{
  const {call,sent}=await connect(t,{entry:'web-reader'});
  const own={q:'x',max_price:9,budget_cents:9,dryRun:true};
  assert.notEqual((await call('link-extract',own)).isError,true);
  assert.deepEqual(sent[0].body.inputs,own);
  const broad=await connect(t);
  await broad.call('strale_execute',{slug:'link-extract',inputs:own});
  assert.deepEqual(broad.sent[0].body.inputs,own);
});
test('other unknown arguments, and a misspelling that asks for nothing, still run as before',async t=>{
  const {call,sent}=await connect(t);
  for(const extra of [{min_sqs:50},{timeout_seconds:20},{task:'x'},{price:3},{max_pages:2},{max_results:5},{max:1},{dryRun:false},{maxPriceCents:null},{dry_run:null}]){
    assert.notEqual((await call('strale_execute',run(extra))).isError,true,JSON.stringify(extra));
    assert.deepEqual(sent.at(-1).body,{capability_slug:'dear-tool',inputs:{q:'x'},max_price_cents:15});
  }
});
test('a free tool that can never cost anything has no limit to misspell',async t=>{
  const {call,sent}=await connect(t,{entry:'web-reader',accountLimitOff:true});
  assert.notEqual((await call('url-to-markdown',{q:'x',maxPriceCents:1})).isError,true);
  assert.deepEqual(sent[0].body.inputs,{q:'x'});
});
test('the listed schemas stay closed objects with their arguments',async t=>{
  const {client}=await connect(t);
  const tools=Object.fromEntries((await client.listTools()).tools.map(x=>[x.name,x.inputSchema]));
  assert.deepEqual(Object.keys(tools.strale_execute.properties),['slug','inputs','max_price_cents','idempotency_key','dry_run']);
  assert.deepEqual(tools.strale_execute.required,['slug','inputs']);
  assert.equal(tools.strale_execute.additionalProperties,false);
  assert.equal(tools.strale_execute_batch.additionalProperties,false);
});

test('every JSON error has error_code and message, and keeps error',async t=>{
  const json=async(options,name,args)=>{const {call}=await connect(t,options);const res=await call(name,args);assert.equal(res.isError,true);return JSON.parse(text(res));};
  const cases=[
    ['unauthorized',{apiKey:''},'strale_execute',run()],
    ['unauthorized',{apiKey:'',connector:true},'strale_execute',run()],
    ['unauthorized',{apiKey:''},'strale_execute_batch',{slug:'dear-tool',inputs:[{}],max_total_price_cents:5}],
    ['unauthorized',{apiKey:'a\nb'},'strale_execute',run()],
    ['not_found',{apiKey:''},'strale_execute',run({slug:'dear-tol'})],
    ['not_found',{connector:true},'strale_execute',run({slug:'crypto-price'})],
    ['invalid_request',{},'strale_execute',run({idempotency_key:' '})],
    ['invalid_request',{maxPriceCents:NaN},'strale_execute',run()],
  ];
  for(const [code,options,name,args] of cases){
    const body=await json(options,name,args);
    assert.equal(body.error_code,code);
    assert.ok(body.message.length>10);
    assert.equal(body.error,body.message);
  }
});
