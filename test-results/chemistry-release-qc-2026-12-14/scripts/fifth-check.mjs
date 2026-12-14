// The fifth counted check (the §C82 battery's output tier, R1–R5) run on every chemistry module.
// The battery's CLI runs none of its tier-3 checks, because the step that builds each check's context was never
// built; this helper builds that context and calls each check's run() directly. Read-only: it writes only <out dir>.
// usage: node fifth-check.mjs <efni tree> <out dir holding rel/<chapter>.json from audit-render-output> <tree with the schema instrument>
// Exit 0 only if every module rebuilds equal to its committed 03-translated file and none fails to build.
process.exitCode = 3;
import fs from 'node:fs'; import path from 'node:path';
const [D,S,INSTR]=process.argv.slice(2).map(p=>p&&path.resolve(p)); if(!D||!S||!INSTR) throw new Error('usage: fifth-check.mjs <efni tree> <out dir> <instrument tree>'); process.chdir(D);
const O=await import(D+'/tools/lib/remt-checks-output.js');
const A=await import(D+'/tools/lib/fidelity-allowlist.js');
const I=await import(D+'/tools/cnxml-inject.js');
const B=await import(D+'/tools/lib/remt-battery.js');
const ML=await import(D+'/tools/lib/math-label-substitute.js');
const {loadImageMapping}=await import(D+'/tools/lib/image-mapping.js').catch(()=>({}));
const book='efnafraedi-2e', bd='books/'+book;
const allow=A.loadAllowlistOrNull(bd);
const args=I.parseCliArgs(['--book',book,'--chapter','1']);
const srcd=I.resolveInjectSource({book}); console.log('inject source',JSON.stringify(srcd),'annotateEn',args.annotateEn);
const ibm=I.loadImageBasenameMap(bd);
const dirs=fs.readdirSync(bd+'/01-source').filter(d=>/^(ch\d\d|appendices)$/.test(d));
const files=[]; const rows=[];
for(const d of dirs) for(const f of fs.readdirSync(`${bd}/01-source/${d}`).filter(f=>f.endsWith('.cnxml'))) files.push([d,f.slice(0,-6)]);
const warn=console.error; console.error=()=>{}; const w2=console.warn; console.warn=()=>{};
const schema=await O.spawnSchemaCheck(files.map(([d,m])=>path.join(D,bd,'03-translated/mt-preview',d,m+'.cnxml')),{repoRoot:INSTR});
const schemaDefault=await O.spawnSchemaCheck(files.slice(0,20).map(([d,m])=>path.join(D,bd,'03-translated/mt-preview',d,m+'.cnxml')),{repoRoot:INSTR,allowlist:path.join(INSTR,'experiments/cnxml-validation-gate/allowlist.json')});
let same=0, differ=[], buildErr=[];
for(const [d,m] of files){
  const ch=d==='appendices'?d:String(+d.slice(2));
  const cnxml=fs.readFileSync(`${bd}/01-source/${d}/${m}.cnxml`,'utf8');
  const tr=fs.readFileSync(`${bd}/03-translated/mt-preview/${d}/${m}.cnxml`,'utf8');
  const auditResults=JSON.parse(fs.readFileSync(`${S}/rel/${ch}.json`,'utf8'));
  const ctx={book,chapter:ch,module:m,track:'mt-preview',cnxml,translatedCnxml:tr,fidelityAllowlist:allow,auditResults,schemaVerdict:schema};
  try{
    const rj=(p,x)=>fs.existsSync(p)?JSON.parse(fs.readFileSync(p,'utf8')):x;
    const structure=rj(`${bd}/02-structure/${d}/${m}-structure.json`);
    const segs=I.parseSegments(fs.readFileSync(`${bd}/${srcd.sourceDir}/${d}/${m}-segments.is.md`,'utf8'));
    const en=I.parseSegments(fs.readFileSync(`${bd}/02-for-mt/${d}/${m}-segments.en.md`,'utf8'));
    const eqs=rj(`${bd}/02-structure/${d}/${m}-equations.json`,{}); const ia=rj(`${bd}/02-structure/${d}/${m}-inline-attrs.json`,{});
    const {resolve}=I.getMathLabelResolver(bd); I.applyMathLabelSubstitution(eqs,resolve);
    I.restoreTermMarkers(segs,en); I.restoreMathMarkers(segs,en); if(args.annotateEn && !['m68700','m68733','m68747','m68844'].includes(m)) I.annotateInlineTerms(segs,en,eqs);
    const r=I.buildCnxml(structure,segs,eqs,ML.substituteMathLabels(cnxml,resolve),{enSegments:en,annotateEn:args.annotateEn && !['m68700','m68733','m68747','m68844'].includes(m),imageMapping:new Map(),checkResidue:false,isAllowlisted:()=>true},ia);
    ctx.injectReport=r.report; ctx.inlineAttrs=ia;
    const out=I.applyImageBasenameSwaps(r.cnxml,ibm); const nd=s=>s.replace(/<!--[\s\S]*?-->/g,'').trim();
    if(nd(out)===nd(tr)) same++; else differ.push(d+'/'+m);
  }catch(e){buildErr.push([d+'/'+m,e.message.slice(0,150)]);}
  for(const c of O.OUTPUT_CHECKS){ const r=c.run(ctx); rows.push({id:c.id,blocking:c.blocking,ch,m,verdict:r.verdict,examined:r.examined,n:r.findings.length,findings:r.findings,message:r.message}); }
}
fs.writeFileSync(S+'/fifth-check.json',JSON.stringify(rows,null,1));
console.error=warn;
console.log('modules',files.length,'rebuilt = committed',same,'differ',differ.length,differ.slice(0,20),'buildErr',buildErr.length,buildErr.slice(0,5));
for(const id of ['R1','R2','R3','R4','R5']){ const rs=rows.filter(r=>r.id===id); const t={}; rs.forEach(r=>t[r.verdict]=(t[r.verdict]||0)+1); console.log(id,'blocking',rs[0].blocking,JSON.stringify(t),'findings',rs.reduce((a,r)=>a+r.n,0),'examined',rs.reduce((a,r)=>a+r.examined,0),'modules',rs.length); }
console.log('schema payload',JSON.stringify({filesChecked:schema.filesChecked,errors:schema.errors?.length,suppressed:schema.suppressed?.length,missing:schema.instrumentMissing,reason:schema.reason}),'control (default allowlist, 20 files) errors',schemaDefault.errors?.length);
if(buildErr.length===0 && differ.length===0 && same===files.length) process.exitCode=0; else { console.log('FAILED: not every module rebuilt equal to its committed file'); process.exitCode=1; }
