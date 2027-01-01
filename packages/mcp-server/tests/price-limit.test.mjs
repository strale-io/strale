import {test} from 'node:test';
import assert from 'node:assert/strict';
import {operatorMaxPrice,registerStraleTools} from '../dist/tools.js';

// What a call may cost when nobody, the server's operator or the caller set a
// limit. The stand-in API refuses a price above max_price_cents as the real one does.
const prices={'dear-tool':300,'dear-bundle':450,'repriced-tool':350,'late-tool':300};
const caps=[['dear-tool',300],['repriced-tool',300]].map(([slug,price_cents])=>({slug,name:slug,description:'d',category:'validation',price_cents,is_free_tier:false,input_schema:null,output_schema:null}));
const sols=[{slug:'dear-bundle',name:'b',description:'d',category:'compliance',price_cents:450,geography:'eu',step_count:2,capabilities:[],transparency_tag:null}];

function setup(t,options={},solutions=sols){
  const sent=[];
  let charged=0;
  t.mock.method(globalThis,'fetch',async(url,init)=>{
    const body=JSON.parse(init.body);
    const slug=body.capability_slug??new URL(url).pathname.split('/')[3];
    const price=prices[slug];
    sent.push(body.max_price_cents);
    if(typeof body.max_price_cents!=='number'||price>body.max_price_cents)
      return Response.json({error_code:'budget_exceeded',message:`'${slug}' exceeds your max_price_cents of ${body.max_price_cents}.`,details:{actual_price_cents:price,max_price_cents:body.max_price_cents,fix:'Raise it.'}},{status:402});
    charged+=price;
    return Response.json({result:{transaction_id:'t',status:'completed',price_cents:price,output:{ok:true}},meta:{}});
  });
  const tools={};
  registerStraleTools({registerTool:(name,_c,h)=>{tools[name]=h;}},caps,solutions,{baseUrl:'https://example.test',apiKey:'k',...options});
  const run=async(slug,args={})=>{const res=await tools.strale_execute({slug,inputs:{},...args});return {error:res.isError===true,text:res.content[0].text};};
  return {run,sent,charged:()=>charged};
}

test('no maximum: a tool and a bundle above EUR 2 run at their listed price, and the answer shows it',async t=>{
  const {run,sent,charged}=setup(t);
  assert.equal(JSON.parse((await run('dear-tool')).text).price_cents,300);
  assert.equal(JSON.parse((await run('dear-bundle')).text).price_cents,450);
  assert.deepEqual(sent,[300,450]);
  assert.equal(charged(),750);
});
test("the caller's maximum wins, over the list and over the operator's limit",async t=>{
  const a=setup(t);
  const refused=await a.run('dear-tool',{max_price_cents:299});
  assert.ok(refused.error);
  assert.match(refused.text,/exceeds your max_price_cents of 299/);
  assert.equal(a.charged(),0);
  const b=setup(t,{maxPriceCents:200});
  assert.equal((await b.run('dear-tool',{max_price_cents:300})).error,false);
  assert.equal((await b.run('dear-tool',{max_price_cents:100})).error,true);
  assert.deepEqual(b.sent,[300,100]);
});
test("the operator's limit refuses a dearer tool, with both amounts and whose limit it is",async t=>{
  const {run,sent,charged}=setup(t,{maxPriceCents:200});
  const res=await run('dear-bundle');
  assert.ok(res.error);
  assert.match(res.text,/'dear-bundle' costs €4\.50 \(450 cents\), more than the limit of €2\.00 \(200 cents\) per call set by whoever runs this server/);
  assert.match(res.text,/This call was not charged/);
  assert.doesNotMatch(res.text,/your max_price_cents|Raise it/);
  assert.deepEqual([sent,charged()],[[200],0]);
});
test('a price that rose after the list was loaded is refused, with both amounts',async t=>{
  const {run,charged}=setup(t);
  const res=await run('repriced-tool');
  assert.ok(res.error);
  assert.match(res.text,/costs €3\.50 \(350 cents\) now, more than the €3\.00 \(300 cents\) in the price list/);
  assert.match(res.text,/send max_price_cents 350/);
  assert.equal(charged(),0);
  assert.equal((await run('repriced-tool',{max_price_cents:350})).error,false);
});
test('without a known price nothing is bought, and the answer names the price',async t=>{
  const noPrice=[{...sols[0],price_cents:undefined}];
  const {run,sent,charged}=setup(t,{},noPrice);
  for(const slug of ['late-tool','dear-bundle']){
    const res=await run(slug);
    assert.ok(res.error);
    assert.match(res.text,new RegExp(`costs €${(prices[slug]/100).toFixed(2)} .*had no price for it`));
  }
  assert.deepEqual([sent,charged()],[[1,1],0]);
});
test('an operator limit that is not a price buys nothing and sends nothing',async t=>{
  for(const value of ['none','0','-5']){
    const {run,sent}=setup(t,{maxPriceCents:operatorMaxPrice(value)});
    const res=await run('dear-tool');
    assert.ok(res.error);
    assert.match(res.text,/STRALE_MAX_PRICE_CENTS, is not a whole number of cents above 0\. Nothing was charged/);
    assert.deepEqual(sent,[]);
  }
  assert.deepEqual([undefined,'',' ','200',' 50 '].map(operatorMaxPrice),[undefined,undefined,undefined,200,50]);
});
test('a slow paid tool shows its price while it runs',async t=>{
  const {run}=setup(t);
  t.mock.method(globalThis,'fetch',async()=>Response.json({result:{transaction_id:'t',status:'executing',price_cents:300}},{status:202}));
  const body=JSON.parse((await run('dear-tool')).text);
  assert.deepEqual([body.status,body.price_cents],['executing',300]);
});
test('the texts tell the agent to read the price, and to tell its user a high one',()=>{
  for(const connector of [false,true]){
    const tools={};
    registerStraleTools({registerTool:(name,c)=>{tools[name]=c;}},caps,sols,{baseUrl:'https://example.test',apiKey:'',connector});
    assert.match(tools.strale_execute.description,/price_cents\).*€1\.00 or more, tell (the|your) user the price/);
    const text=tools.strale_execute.inputSchema.shape.max_price_cents.description;
    assert.match(text,/Left out, the limit is the tool's listed price\./);
    assert.doesNotMatch(text,/200|€2/);
  }
});
