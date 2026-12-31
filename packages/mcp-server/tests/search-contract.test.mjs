import {test} from 'node:test';
import assert from 'node:assert/strict';
import {registerStraleTools} from '../dist/tools.js';

const capabilities = [
  {slug:'fixture-free',name:'Fixture free',description:'Fixture',category:'fixture',price_cents:5,is_free_tier:true,input_schema:null},
  {slug:'fixture-paid',name:'Fixture paid',description:'Fixture',category:'fixture',price_cents:7,is_free_tier:false,input_schema:null},
];
const solutions = [
  {slug:'fixture-bundle',name:'Fixture bundle',description:'Fixture',category:'fixture',price_cents:150,geography:'global',step_count:2,capabilities:[]},
  {slug:'fixture-zero',name:'Fixture zero',description:'Fixture',category:'fixture',price_cents:0,geography:'global',step_count:1,capabilities:[]},
];
const upstream = [
  ...capabilities.map(c=>({...c,type:'capability',price_cents:null})),
  ...solutions.map(s=>({...s,type:'solution'})),
];
function tools(connector) {
  const result = new Map();
  registerStraleTools({registerTool:(name,config,call)=>result.set(name,{config,call})},capabilities,solutions,
    {baseUrl:'https://fixture.invalid',apiKey:'',maxPriceCents:200,connector});
  return result;
}
const parsed = result => JSON.parse(result.content[0].text);
const prices = rows => Object.fromEntries(rows.map(r=>[r.slug, {
  price_cents:r.price_cents,price_formatted:r.price_formatted,price:r.price,
  ...(r.type==='capability'?{is_free_tier:r.is_free_tier}:{}),
}]));
// Every MCP search shows single-tool catalogue prices (DEC-20261219-A,
// extended to all entry points 2026-12-19), a free tool's too: an account pays
// it once its free calls this month are used up (DEC-20261224-A).
const expected = {
  'fixture-free':{price_cents:5,price_formatted:'€0.05',price:'€0.05',is_free_tier:true},
  'fixture-paid':{price_cents:7,price_formatted:'€0.07',price:'€0.07',is_free_tier:false},
  'fixture-bundle':{price_cents:150,price_formatted:'€1.50',price:'€1.50'},
  'fixture-zero':{price_cents:0,price_formatted:'€0.00',price:'€0.00'},
};

for (const connector of [false,true]) {
  test(`search pricing agrees across typeahead, category and outage paths (connector=${connector})`,async t=>{
    let outage=false;
    t.mock.method(globalThis,'fetch',async url=>{
      assert.equal(new URL(url).pathname,'/v1/suggest/typeahead');
      if(outage)throw new Error('fixture outage');
      return Response.json({results:upstream,total:upstream.length});
    });
    const search=tools(connector).get('strale_search').call;
    assert.deepEqual(prices(parsed(await search({query:'fixture'})).results),expected);
    assert.deepEqual(prices(parsed(await search({query:'fixture',category:'fixture'})).results),expected);
    outage=true;
    assert.deepEqual(prices(parsed(await search({query:'fixture'})).results),expected);
  });
  test(`search recovers a missing free flag from the catalogue and preserves unknown bundle price (connector=${connector})`,async t=>{
    t.mock.method(globalThis,'fetch',async()=>Response.json({total:2,results:[
      {...upstream[0],is_free_tier:undefined},
      {...upstream[2],price_cents:null},
    ]}));
    const rows=parsed(await tools(connector).get('strale_search').call({query:'fixture'})).results;
    assert.equal(rows[0].is_free_tier,true);
    assert.equal(rows[1].price_cents,null);
    assert.equal(rows[1].price_formatted,null);
    assert.equal(rows[1].price,null);
  });
  test(`search leaves the price unknown for a tool missing from the catalogue (connector=${connector})`,async t=>{
    t.mock.method(globalThis,'fetch',async()=>Response.json({total:1,results:[
      {type:'capability',slug:'fixture-unknown',name:'Unknown',description:'Fixture',category:'fixture',price_cents:null},
    ]}));
    const [row]=parsed(await tools(connector).get('strale_search').call({query:'fixture'})).results;
    assert.equal(row.slug,'fixture-unknown');
    assert.equal(row.price_cents,null);
    assert.equal(row.price_formatted,null);
    assert.equal(row.price,null);
  });
  test(`transaction and search descriptions state access and pricing limits (connector=${connector})`,()=>{
    const registered=tools(connector);
    const transaction=registered.get('strale_transaction').config.description;
    assert.match(transaction,/Without authentication.*redacted metadata/);
    assert.match(transaction,/authenticated.*own/i);
    const search=registered.get('strale_search').config.description;
    assert.match(search,/price_cents/);
    assert.match(search,/null.*not.*free/i);
    assert.match(search,/is_free_tier/);
    assert.match(search,/monthly.*allowance/);
  });
}

// Round-2 report: strale_search asked the typeahead for 10 and sliced by offset,
// so any offset >= 10 returned []. Later pages now continue the typeahead's own
// first page with the catalogue's remaining matches: no repeat, no skip, even
// when the two rankings disagree.
test('search pages continue the typeahead page without repeating or skipping', async t => {
  const many = Array.from({length: 25}, (_, i) => ({
    slug: `fixture-many-${i}`, name: `Fixture many ${i}`, description: 'Fixture many',
    category: 'fixture', price_cents: 5, is_free_tier: false, input_schema: null,
  }));
  // The typeahead ranks from the far end of the catalogue, unlike the local order.
  const ranked = [...many].reverse().slice(0, 10);
  const calls = [];
  t.mock.method(globalThis, 'fetch', async url => {
    calls.push(String(url));
    return Response.json({results: ranked.map(c => ({...c, type: 'capability', price_cents: null})), total: 25});
  });
  const result = new Map();
  registerStraleTools({registerTool: (name, config, call) => result.set(name, {config, call})}, many, [],
    {baseUrl: 'https://fixture.invalid', apiKey: '', maxPriceCents: 200, connector: false});
  const search = result.get('strale_search').call;
  const first = parsed(await search({query: 'fixture many'}));
  assert.equal(first.results.length, 10);
  assert.equal(first.has_more, true);
  const second = parsed(await search({query: 'fixture many', offset: 10}));
  assert.equal(second.offset, 10);
  assert.equal(second.results.length, 15);
  assert.equal(second.has_more, false);
  const all = [...first.results, ...second.results].map(r => r.slug);
  assert.equal(new Set(all).size, 25, 'no repeats');
  assert.deepEqual([...all].sort(), many.map(c => c.slug).sort(), 'nothing skipped');
});

test('search reads the first 200 characters of a query on both paths and echoes the query as sent',async t=>{
  let asked='';
  t.mock.method(globalThis,'fetch',async url=>{asked=new URL(url).searchParams.get('q');return Response.json({results:upstream,total:upstream.length});});
  const search=tools(false).get('strale_search').call;
  const query=`fixture ${'zz '.repeat(200)}bundle`;
  assert.equal(parsed(await search({query})).query,query);
  assert.equal(asked,query.slice(0,200));
  // 'zero' stands past the limit, so only the words before it count.
  const late=`free ${'zz '.repeat(200)}zero`;
  assert.deepEqual(parsed(await search({query:late,category:'fixture'})).results.map(r=>r.slug),['fixture-free']);
});

test('search never cuts an emoji in half and trims before it cuts',async t=>{
  const asked=[];
  t.mock.method(globalThis,'fetch',async url=>{asked.push(new URL(url).searchParams.get('q'));return Response.json({results:upstream,total:upstream.length});});
  const search=tools(false).get('strale_search').call;
  const text='f'.repeat(199);
  await search({query:`${text}😀 more`});
  await search({query:`${' '.repeat(300)}${text}`});
  await search({query:`half \ud83d of one, a whole 😀`});
  assert.deepEqual(asked,[text,text,'half  of one, a whole 😀']);
});
