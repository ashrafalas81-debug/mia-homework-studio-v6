import type { SlidePlan } from './types';
import { planetPortrait, curatedVisuals } from './curatedVisuals';

// Titles and teaching intent are scored separately. A passing mention can't
// displace a slide specifically devoted to the structure.
const anatomy='Anatomography · CC BY-SA 2.1 JP';
const openStax='OpenStax College · CC BY 3.0';
const illustrations:[RegExp,string,string][]=[
 [/supraspinatus|فوق الشوكة/i,'Supraspinatus_muscle_back4.png',anatomy],
 [/infraspinatus|تحت الشوكة/i,'Infraspinatus_muscle_back.png',anatomy],
 [/subscapularis|العضلة تحت الكتف/i,'Subscapularis_muscle_frontal.png',anatomy],
 [/deltoid|الدالية/i,'Deltoid_muscle_top10.png',anatomy],
 [/serratus anterior|المنشارية الأمامية/i,'SerratusMagnus.jpg','Leo Testut · Public domain'],
 [/pectoralis major|الصدرية الكبرى/i,'1119_Muscles_that_Move_the_Humerus_a.png',openStax],
 [/latissimus dorsi|الظهرية العريضة/i,'1119_Muscles_that_Move_the_Humerus_b.png',openStax],
 [/teres major|المدورة الكبرى/i,'1119_Muscles_that_Move_the_Humerus_c.png',openStax],
 [/glenohumeral joint|shoulder joint structure|المفصل الحقاني العضدي/i,'Blausen_0797_ShoulderJoint.png','BruceBlaus · Blausen.com · CC BY 3.0'],
 [/subacromial (space|bursa)|shoulder bursae|الجراب تحت الأخرم/i,'Bursae_shoulder_joint_normal.jpg','Zameer Hirji · CC BY 3.0'],
 [/glenoid labrum|الشفا الحقاني/i,'Glenoid_labrum._Schematic_drawing_of_the_transverse_section..jpg','RSatUSZ · CC BY-SA 3.0'],
];
export function imageSource(path:string) {
  const original=illustrations.find(([,file])=>path==='/medical-visuals/'+file+'.webp');
  if(!original)return '';
  const [,file,credit]=original;
  const licence=credit===anatomy?'by-sa/2.1/jp':credit.includes('BY-SA')?'by-sa/3.0':credit.includes('CC BY')?'by/3.0':'';
  return credit+' · WebP thumbnail\nhttps://commons.wikimedia.org/wiki/File:'+file+(licence?'\nhttps://creativecommons.org/licenses/'+licence+'/':'');
}

const catalog: [number, RegExp, string][] = [
  [200,/clavicle|clavicular anatomy|الترقوة/i,'Clavicle, superior view'],
  [201,/inferior.*clavicle|clavicle.*inferior|السطح السفلي للترقوة/i,'Clavicle, inferior view'],
  [202,/scapula.*(borders|fossae)|anterior scapula|subscapular fossa|costal surface|الحفرة تحت الكتف/i,'Scapula, costal surface'],
  [203,/scapula\b|scapular (surfaces|borders|spine|anatomy)|لوح الكتف/i,'Scapula, posterior view'],
  [204,/shoulder girdle|scapulothoracic|scapular position|حزام الكتف|الكتفي الصدري/i,'Shoulder girdle and thorax'],
  [206,/scapula.*(development|ossification)|ossification.*scapula|تعظم لوح الكتف/i,'Scapular ossification'],
  [207,/humerus|proximal humeral|عظم العضد/i,'Humerus, anterior view'],
  [208,/humerus.*(shaft|distal)|posterior humerus|humerus.*posterior|radial groove|الثلم الكعبري/i,'Humerus, posterior view'],
  [325,/sternoclavicular|القصي الترقوي/i,'Sternoclavicular joint'],
  [326,/acromioclavicular|glenohumeral joint anatomy|shoulder joint anatomy|الأخرمي الترقوي|تشريح مفصل الكتف/i,'Shoulder and AC joint'],
  [327,/shoulder.*capsule|glenohumeral.*(capsule|ligament)|محفظة.*الكتف|أربطة مفصل الكتف/i,'Shoulder capsule'],
  [328,/glenoid|coracoacromial|labrum.*shoulder|الحقاني|شفا الكتف/i,'Glenoid cavity and labrum'],
  [409,/trapezius|rhomboids|superficial back muscles|شبه المنحرفة|عضلات الظهر السطحية/i,'Back muscles'],
  [412,/posterior shoulder muscles|infraspinatus|teres minor|المدورة الصغرى|تحت الشوكة/i,'Posterior shoulder muscles'],
  [414,/anterior forearm|forearm flexors|عضلات الساعد الأمامية/i,'Anterior forearm muscles'],
  [492,/coronary (arteries|circulation)|التروية التاجية|الشرايين التاجية/i,'Coronary vessels'],
  [493,/right atrium|الأذين الأيمن/i,'Right atrium'],
];
const legacy:Record<number,string>={326:'shoulder-gray326',327:'shoulder-capsule-gray327',412:'shoulder-muscles-gray412'};
export function assignIllustrations(slides: SlidePlan[], reserved: string[] = []) {
  const used=new Set(reserved);
  const candidates=slides.flatMap((s,i)=>{
    if(s.imageIndex!==undefined || s.art || !['cards','checklist','steps','image_points','image_full','agenda'].includes(s.layout) || s.custom)return [];
    const title=s.title.replace(/[أإآ]/g,'ا').replace(/[ً-ْ]/g,'');
    const topic=title+' '+s.keyMessage;
    const planet=planetPortrait(s.title);
    const special=planet || (/brain anatomy|cerebral lobes|تشريح الدماغ/i.test(title)?curatedVisuals(title)[0]:undefined);
    if(special)return [{i,score:100,art:{src:special.full,credit:special.credit}}];
    if(/fracture|tear\b|injur|surg|diagnos|exercise|pain|case study|treatment|تمرين|تمارين|علاج|اصابة|كسر|تمزق|الم\s|hip |knee |ankle |\bcase\b|patient|diagnosis|تقرير|المريض/i.test(title))return [];
    const focused=illustrations.filter(([re])=>re.test(s.title)).map(([re,file,credit])=>({
      i,score:70+(re.test(s.keyMessage)?6:0)-title.length/20,
      art:{src:'/medical-visuals/'+file+'.webp',credit}
    }));
    return [...focused,...catalog.flatMap(([n,pattern,label])=>{
      if(!pattern.test(s.title)&&!pattern.test(title))return [];
      const specific=[201,202,206,208,328,325].includes(n);
      const score=30+(specific?20:0)+(pattern.test(s.keyMessage)?6:0)-(topic.length>280?2:0)-Math.min(8,title.length/10);
      return [{i,score,art:{src:'/medical-visuals/'+(legacy[n]||'gray'+n)+'.png',credit:label+' · Gray’s Anatomy '+n+' · Public domain'}}];
    })];
  });
  for(const {i,art} of candidates.sort((a,b)=>b.score-a.score)){
    if(used.has(art.src)||slides[i].art)continue;
    slides[i].art=art;
    used.add(art.src);
  }
}

// Opt-in web searches use title keywords only. Reject digits, URLs and long strings.
export function publicQuery(title:string){
  const terms=title.replace(/[-:]/g,' ').trim().split(/\s+/).filter(w=>! /^(the|an?|in|of|to|and|how|overview|introduction|anatomy|function|structure|diagram|understanding|تعريف|مقدمة|تشريح|تركيب)$/i.test(w));
  return terms.length>0 && terms.length<=5 && terms.every(w=>/^[\p{L}]{3,25}$/u.test(w))?terms.join(' '):'';
}
export function matchesTitle(query:string,title:string){
  const words=title.toLowerCase().normalize('NFKC').split(/[^\p{L}]+/u);
  return !!query && query.toLowerCase().split(' ').every(w=>words.includes(w))&&!/logo|poster|conference|stamp|advert|pathology|fracture|tear\b/i.test(title);
}
