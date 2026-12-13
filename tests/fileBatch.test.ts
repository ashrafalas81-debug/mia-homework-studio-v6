import {expect,it,vi} from 'vitest';
import {applyBatch} from '../src/edit/batch';
import {readDocument,manualPlan} from '../src/edit/workspace';
vi.mock('idb',()=>({openDB:()=>Promise.resolve({})}));

const signal=new AbortController().signal;
const progress=()=>{};
const load=()=>readDocument(new File(['A\nB\nC'],'demo.txt'),signal,progress);
const insert={...manualPlan('add',1,1),text:'new'};
const replace={...manualPlan('replace',1,3,'C'),text:'updated'};
it('uses original paragraph positions for a batch',async()=>{
  const d=await load();
  const result=await applyBatch(d,[insert,replace],signal,progress);
  expect(await result.text()).toBe('A\nnew\nB\nupdated');
});
it('leaves input intact on a failed second edit',async()=>{
  const d=await load();
  await expect(applyBatch(d,[replace,{...replace,paragraph:1}],signal,progress)).rejects.toThrow();
  expect(await d.file.text()).toBe('A\nB\nC');
});
