import {it, expect} from 'vitest';
import {existsSync} from 'node:fs';
import type { SlidePlan } from '../src/v6/types';
import {assignIllustrations, matchesTitle, publicQuery} from '../src/v6/illustrations';
const slide=(title:string):SlidePlan=>({title,content:'',keyMessage:'',layout:'cards',custom:false});
it('rejects incidental clinical mentions, unrelated anatomy, duplicates and missing assets',()=>{
 const items=['Hip capsule','Shoulder capsule','Shoulder capsule','Supraspinatus','Supraspinatus tear','Right atrium','Scapulothoracic interface','الترقوة','العضلة الدالية','Coronary arteries','Glenoid labrum anatomy','Brain anatomy'].map(slide);
 assignIllustrations(items);
 for(const i of [0,2,4])expect(items[i].art).toBeUndefined();
 const arts=items.flatMap(s=>s.art?[s.art.src]:[]);
 expect(new Set(arts).size).toBe(9);
 expect(arts.every(src=>existsSync('public'+src))).toBe(true);
 expect(items[3].art?.src).toContain('Supraspinatus');
 expect(items[8].art?.src).toContain('Deltoid');
});
it('preserves diagrams, custom designs, student selections and explicit reservations',()=>{
 const items=[{...slide('Clavicle'),imageIndex:0}, {...slide('Trapezius'),custom:true},{...slide('Deltoid'),layout:'comparison'},slide('Shoulder capsule')];
 assignIllustrations(items,['/medical-visuals/shoulder-capsule-gray327.png']);
 expect(items.every(s=>!s.art)).toBe(true);
});
it('checks each search keyword against the actual file name',()=>{
 expect(publicQuery('Student ID 123456')).toBe('');
 expect(matchesTitle('rotator cuff','Rotator_cuff_anatomy.png')).toBe(true);
 expect(matchesTitle('rotator cuff','Rotator cuff tear.jpg')).toBe(false);
 expect(matchesTitle('heart','heartburn.jpg')).toBe(false);
 expect(matchesTitle('الدماغ','تشريح_الدماغ.png')).toBe(true);
});
