import {test} from "node:test";
import assert from "node:assert/strict";
import {lookupLabel,lookupValue} from "../assets/workshop-lookup-model.js";
import {validateFamilyValues,specificationInput,workshopUnitPrice} from '../assets/family-model.js';
test("lookup preserves exact units, types and engineering limits",()=>{
 const number={type:"number",unit:"V",numeric_only:1};
 assert.equal(lookupValue(number,{value:"60",unit:"V"}),60);
 for(const value of ["<60","10–60","60 max","", "Infinity"])assert.equal(lookupValue(number,{value,unit:"V"}),undefined);
 assert.equal(lookupValue(number,{value:"60000",unit:"mV"}),undefined);
 assert.equal(lookupValue({...number,unit:"A"},{value:"60",unit:"V"}),undefined);
 assert.equal(lookupValue({type:"boolean",unit:""},{value:"false"}),false);
 assert.equal(lookupValue({type:"choice",unit:"",choices:["TO-92"]},{value:"to-92"}),"TO-92");
 assert.equal(lookupValue({type:"choice",unit:"",choices:["TO-92"]},{value:"SOT-23"}),undefined);
 assert.equal(lookupValue({type:"choice",unit:"",choices:[]},{value:"TO-92"}),"TO-92");
 assert.equal(lookupValue({type:"text",unit:""},{value:"5",unit:"Ω",conditions:"Vgs = 10 V"}),"5 Ω · Vgs = 10 V");
 assert.equal(lookupValue({type:"text",unit:""},{value:"60 max",conditions:"25°C"}),"60 max · 25°C");
 assert.equal(lookupLabel(" Power   rating "),"power rating");
});
test('flexible numeric fields preserve numbers and qualified text; calculations remain strict',()=>{
 const field={id:'amps',label:'Current',type:'number',unit:'A'};
 for(const value of [0,2.5,'3–5','10 A with heatsink'])assert.doesNotThrow(()=>validateFamilyValues([field],{amps:value}));
 assert.equal(specificationInput(field,'0'),0);assert.equal(specificationInput(field,'3–5'),'3–5');assert.equal(specificationInput(field,''),null);
 assert.equal(lookupValue(field,{value:'3–5',unit:'A',conditions:'with cooling'}),'3–5 · with cooling');assert.equal(lookupValue(field,{value:'2',unit:'A'}),2);assert.equal(lookupValue(field,{value:'2000',unit:'mA'}),undefined);
 assert.throws(()=>validateFamilyValues([{...field,numeric_only:1}],{amps:'3–5'}),/finite number/);assert.doesNotThrow(()=>validateFamilyValues([{...field,numeric_only:1}],{amps:0}));
 assert.equal(workshopUnitPrice(0),0);for(const value of [NaN,Infinity,-1,'2'])assert.throws(()=>workshopUnitPrice(value));
});
