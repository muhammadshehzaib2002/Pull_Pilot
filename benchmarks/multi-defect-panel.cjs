'use strict';
const {diffFor}=require('./build-corpus.cjs');

const tenantBefore=`exports.removeDraft = (db, actor, id) => db.deleteMany({where: {id, ownerId: actor.id}});
exports.removeOrder = (db, actor, id) => db.deleteMany({where: {id, ownerId: actor.id}});
`;
const tenantBug=`exports.removeDraft = (db, actor, id) => db.deleteMany({where: {id}});
exports.removeOrder = (db, actor, id) => db.deleteMany({where: {id}});
`;
const tenantClean=`const owned = (actor, id) => ({id, ownerId: actor.id});
exports.removeDraft = (db, actor, id) => db.deleteMany({where: owned(actor, id)});
exports.removeOrder = (db, actor, id) => db.deleteMany({where: owned(actor, id)});
`;
const stockBefore=`exports.reserveNorth = (stock, qty) => stock >= qty;
exports.reserveSouth = (stock, qty) => stock >= qty;
`;
const stockBug=`exports.reserveNorth = (stock, qty) => stock > qty;
exports.reserveSouth = (stock, qty) => stock > qty;
`;
const stockClean=`const sufficient = (stock, qty) => qty <= stock;
exports.reserveNorth = (stock, qty) => sufficient(stock, qty);
exports.reserveSouth = (stock, qty) => sufficient(stock, qty);
`;
const fresh=[{
 id:'multi-tenant',path:'src/owned-records.js',before:tenantBefore,bug:tenantBug,clean:tenantClean,
 contract:'Actors are authenticated and actor.id is their stable account ID. Draft and order IDs are globally unique and may be supplied by the caller, including another owner\'s ID. Both removals must delete only a row whose id and ownerId match. db.deleteMany accepts the shown where predicates and returns the count deleted. A foreign owner\'s row must remain unchanged.',
 bugs:[['multi-draft-owner','removeDraft no longer constrains deletion to the actor owner.'],['multi-order-owner','removeOrder no longer constrains deletion to the actor owner.']],
},{
 id:'multi-stock',path:'src/warehouse.js',before:stockBefore,bug:stockBug,clean:stockClean,
 contract:'Both warehouse functions decide whether a request can reserve inventory. Callers supply integer stock >= 0 and integer qty > 0. A request is permitted exactly when stock is at least qty, including reserving all remaining stock. The functions return a boolean and do not mutate inventory.',
 bugs:[['multi-north-boundary','reserveNorth rejects a supported reservation equal to stock.'],['multi-south-boundary','reserveSouth rejects a supported reservation equal to stock.']],
}];

function buildPanel(){
 const cases=structuredClone(require('./corpora/multi-defect-20261027.json').cases);
 for(const item of fresh)for(const variant of ['bug','clean']){
  const after=item[variant];
  cases.push({id:item.id+'-'+variant,pairId:item.id,family:'seeded',variant,category:'correctness',contract:item.contract,
   diff:diffFor(item.path,item.before,after),files:[{path:item.path,before:item.before,after}],context:[],
   expectedBugs:variant==='bug'?item.bugs.map(([id,description])=>({id,description,filePath:item.path,terms:[]})):[],
   provenance:{kind:'authored',license:'AGPL-3.0-only'}});
 }
 return {schemaVersion:1,version:'multi-defect-expanded-20261028',
  description:'Ten authored development changes: five two-defect introductions and five controls. Six previously inspected examples plus four new authored tenant/boundary cases. Not a holdout or production sample.',cases};
}
module.exports={buildPanel,fresh};
