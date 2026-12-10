const anatomy = [
  { pattern: /capsule|محفظة/i, file: 'shoulder-capsule-gray327.png', plate: 327, title: 'Shoulder joint capsule' },
  { pattern: /rotator cuff|supraspinatus|infraspinatus|عضلات الكتف/i, file: 'shoulder-muscles-gray412.png', plate: 412, title: 'Shoulder muscles, Gray’s Anatomy' },
  { pattern: /glenoid|glenohumeral|shoulder (?:joint|instability|anatomy)|مفصل الكتف/i, file: 'shoulder-gray326.png', plate: 326, title: 'Left shoulder and acromioclavicular joints' },
];

export function curatedVisuals(query: string) {
  if (/brain anatomy|cerebral lobes|تشريح الدماغ/i.test(query)) return [{
    thumb: '/medical-visuals/servier/brain.png', full: '/medical-visuals/servier/brain.png',
    title: 'Brain overview', credit: 'Servier Medical Art · CC BY 4.0', license: 'CC BY 4.0',
    source: 'Servier Medical Art', page: 'https://smart.servier.com/smart_image/smart-brain-overview/',
  }];
  return anatomy.filter(item => item.pattern.test(query)).map(item => ({
    thumb: '/medical-visuals/' + item.file, full: '/medical-visuals/' + item.file,
    title: item.title, credit: 'Henry Vandyke Carter · Gray’s Anatomy plate ' + item.plate + ' · Public domain',
    license: 'Public domain', source: 'Gray’s Anatomy', page: 'https://commons.wikimedia.org/wiki/File:Gray' + item.plate + '.png',
  }));
}

const embedded = new Map<string, Promise<string>>();
export function embedCuratedImage(path: string) {
  let pending = embedded.get(path);
  if (!pending) {
    pending = fetch(path).then(async response => {
      if (!response.ok || !response.headers.get('Content-Type')?.startsWith('image/')) throw Error('Image unavailable');
      const image = await response.blob();
      return new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result));
        reader.onerror = reject;
        reader.readAsDataURL(image);
      });
    }).catch(error => { embedded.delete(path); throw error; });
    embedded.set(path, pending);
  }
  return pending;
}

export const planetNames = ['Mercury', 'Venus', 'Earth', 'Mars', 'Jupiter', 'Saturn', 'Uranus', 'Neptune'] as const;

const missionCredits: Record<(typeof planetNames)[number], string> = {
  Mercury: 'NASA / JHU APL / Carnegie Institution of Washington',
  Venus: 'NASA / JPL-Caltech', Earth: 'NASA / University of California, Berkeley',
  Mars: 'NASA / JPL-Caltech / Malin Space Science Systems',
  Jupiter: 'NASA / JPL-Caltech / SwRI / MSSS', Saturn: 'NASA / JPL-Caltech / Space Science Institute',
  Uranus: 'NASA / JPL-Caltech', Neptune: 'NASA / JPL-Caltech',
};

export function planetPortrait(title: string) {
  const subject = planetNames.find(name => title.trim().toLowerCase() === (name + ': Planet Portrait').toLowerCase());
  if (!subject) return undefined;
  const path = '/medical-visuals/nasa/' + subject.toLowerCase() + '.jpg';
  return { subject, full: path, thumb: path, title: subject + ' — spacecraft image',
    credit: missionCredits[subject], license: 'NASA media usage guidelines', source: 'NASA Science',
    page: 'https://science.nasa.gov/gallery/our-solar-system-images/' };
}
