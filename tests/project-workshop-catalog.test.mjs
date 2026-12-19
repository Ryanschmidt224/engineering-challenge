import {test} from 'node:test';
import assert from 'node:assert/strict';
import {workshopCatalog} from '../assets/project-workshop-catalog.js';
test('in-memory Workshop browsing searches all active rows, specifications and descendants without changing its snapshot',()=>{
 const data={categories:[{id:'top',parent_id:null,name:'Power'},{id:'sub',parent_id:'top',name:'Converters'}],families:[{id:'f',category_id:'sub',name:'Buck converter',description:''},{id:'old',name:'Archived',archived:1}],products:[{id:'p',family_id:'f',name:'Board',manufacturer:'Acme',field_values:{v:'24 V'}},{id:'removed',family_id:'f',name:'Board',archived:1},{id:'bad',family_id:'old',name:'Board'}],fields:[{id:'v',family_id:'f'}]};const original=structuredClone(data);
 assert.deepEqual(workshopCatalog(data,{category:'top',q:'24 V'}).products.map(p=>p.id),['p']);
 assert.equal(workshopCatalog(data,{category:'sub',q:'absent'}).products.length,0);
 assert.equal(workshopCatalog(data,{family:'f',product:'p'}).fields.length,1);
 assert.equal(workshopCatalog(data).more,false);assert.deepEqual(data,original);
});

test("Workshop searches the exact original number and omits unlisted products without changing legacy data", () => {
  const snapshot = {
    categories: [],
    families: [{ id: "family", name: "Spacers" }],
    products: [
      { id: "linked", family_id: "family", name: "Short", library_project_id: "main", library_item_id: "same" },
      { id: "off", family_id: "family", name: "Unlisted", listed: 0 },
      { id: "old", family_id: "family", name: "Legacy" },
    ],
    fields: [],
  };
  const item = {
    itemId: "same", projectId: "main", name: "Spacer, short", part_number: "SS23",
    kind: "part", occurrenceId: "original"
  };
  const libraryItems = [item, { ...item, projectId:"backup", part_number:"OLD" }];
  const prior = structuredClone(snapshot);
  const results = (q) => workshopCatalog(snapshot, { q, libraryItems }).products;
  assert.deepEqual(results("").map(product => product.id), ["old", "linked"]);
  assert.equal(results("ss23")[0].original, item);
  assert.equal(results("old").length, 0);
  assert.equal(results("unlisted").length, 0);
  item.archived = true;
  assert.equal(results("short")[0].original, undefined);
  assert.deepEqual(snapshot, prior);
});
