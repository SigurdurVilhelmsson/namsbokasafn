import fs from 'node:fs';
const D=process.argv[2]; process.chdir(D);
const F=await import(D+'/tools/cnxml-render-fidelity-check.js'); console.log(Object.keys(F).join(' '));
const b=JSON.parse(fs.readFileSync('books/efnafraedi-2e/render-fidelity-baseline.json'));
const inp=F.readChapterFromDisk('books/efnafraedi-2e','15','mt-preview');
const cfg={knownIntentionalImageDrops:0};
console.log('as is',F.checkChapter(inp,b.chapters['15'],cfg).length);
const h=inp.html.slice(); const i=h.findIndex(x=>/<img /.test(x)); h[i]=h[i].replace(/<img [^>]*>/,'');
console.log('one picture removed',JSON.stringify(F.checkChapter({...inp,html:h},b.chapters['15'],cfg)));
