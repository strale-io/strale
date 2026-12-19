import {test} from 'node:test';
import assert from 'node:assert/strict';
import {registerStraleTools,stralePost,readPackageVersion,mentionsSignupUrl,closestSlugs,STRALE_MCP_INSTRUCTIONS} from '../dist/tools.js';
import {readFileSync} from 'node:fs';
test('every shared tool has a title and complete safety annotations',()=>{
  const tools=[];
  registerStraleTools({registerTool:(name,config)=>tools.push({name,...config})},[],[],{baseUrl:'https://example.test',apiKey:'',maxPriceCents:100});
  assert.equal(tools.length,9);
  for(const tool of tools){assert.ok(tool.title);assert.equal(tool.annotations.readOnlyHint,tool.name!=='strale_execute');assert.equal(Object.keys(tool.annotations).length,4);}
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
