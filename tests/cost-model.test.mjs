import {test} from 'node:test';
import assert from 'node:assert/strict';
import {normalizeCost, workshopCost, workshopCostFields, unitCost, recordedPrice} from '../assets/cost-model.js';
import {projectCosts} from '../assets/project-summary-cost.js';
import {normalizeCustomItem} from '../assets/project-item-model.js';

test('standard costs distinguish package purchase, used parts, zero and unknown without mutating legacy prices',()=>{
 const cost=normalizeCost({price:12,basis:'per_package',packageQuantity:5,currency:'USD'});
 assert.equal(unitCost(cost),2.4);
 assert.deepEqual(workshopCostFields(cost),{cost_basis:'per_package',unit_price:2.4,bulk_cost:12,package_quantity:5});
 assert.deepEqual(workshopCost(workshopCostFields(cost)),cost);
 const item={id:'part',fields:{cost}};
 assert.deepEqual(projectCosts([{item,quantity:8}],{prices:{}}),{individual:19.2,bulk:24,priced:1,total:1});
 item.fields.individual_cost=99;assert.equal(recordedPrice(item).price,12);
 item.fields.cost={...cost,price:null};assert.equal(recordedPrice(item),null);
 assert.equal(projectCosts([{item,quantity:8}],{prices:{}}).priced,0);
 item.fields.cost={...cost,price:0};assert.equal(projectCosts([{item,quantity:8}],{prices:{}}).priced,1);
 assert.equal(workshopCost({unit_price:3}).price,3);assert.deepEqual(workshopCost({unit_price:null,bulk_cost:null,cost_basis:'per_package',package_quantity:5}),{price:null,basis:'per_package',packageQuantity:5,currency:'USD'});
 for(const patch of [{price:-1},{price:'12'},{price:Infinity},{price:1e10},{packageQuantity:0},{packageQuantity:1.5},{packageQuantity:null},{basis:'other'},{currency:'EUR'}]) assert.throws(()=>normalizeCost({...cost,...patch}));
 const draft={name:'Bearing',short_name:'Bearing',part_number:'BE100',fields:{cost}};
 assert.deepEqual(normalizeCustomItem(draft).fields.cost,cost);
 assert.throws(()=>normalizeCustomItem({...draft,fields:{cost:{...cost,packageQuantity:0}}}));
});
