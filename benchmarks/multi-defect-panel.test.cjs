'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),vm=require('node:vm');
const {buildPanel,fresh}=require('./multi-defect-panel.cjs');
// Only these repository-authored examples run; historical PR source is never executed.
const load=source=>{const exports={};vm.runInNewContext(source,{exports},{timeout:1000});return exports;};
test('expanded panel has ten fixed inputs, ten known defects and five controls without label leakage',()=>{
 const panel=buildPanel();assert.equal(panel.cases.length,10);assert.equal(panel.cases.reduce((n,c)=>n+c.expectedBugs.length,0),10);
 assert.equal(panel.cases.filter(c=>c.variant==='clean').length,5);
 assert.deepEqual(panel,buildPanel());
 const {inputFor}=require('./run.cjs');
 for(const c of panel.cases){const input=JSON.stringify(inputFor(c));assert.ok(!input.includes('expectedBugs'));assert.ok(!input.includes(c.id));}
});
test('both owned-record deletion regressions reproduce independently with safe before/after controls',()=>{
 const item=fresh[0];
 for(const source of [item.before,item.clean,item.bug])for(const name of ['removeDraft','removeOrder']){
  const api=load(source),records=[{id:'foreign',ownerId:'bob'},{id:'own',ownerId:'alice'}];
  const db={deleteMany:({where})=>{const removed=records.filter(row=>Object.entries(where).every(([k,v])=>row[k]===v));return removed.length;}};
  assert.equal(api[name](db,{id:'alice'},'foreign'),source===item.bug?1:0);
  assert.equal(api[name](db,{id:'alice'},'own'),1);
 }
});
test('both exact-stock boundary regressions reproduce independently and ordinary controls remain correct',()=>{
 const item=fresh[1];
 for(const source of [item.before,item.clean,item.bug])for(const name of ['reserveNorth','reserveSouth']){
  const api=load(source);assert.equal(api[name](3,3),source!==item.bug);
  assert.equal(api[name](4,3),true);assert.equal(api[name](2,3),false);assert.equal(api[name](0,1),false);
 }
});
