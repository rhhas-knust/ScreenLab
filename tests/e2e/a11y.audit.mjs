// Accessibility audit: names, labels, alt text, duplicate ids, heading order and WCAG AA colour contrast
// on every main page. Usage: npm run audit:a11y -- <email> <projectId> <referenceId>   (password Correct-horse-9,
// as created by the e2e suite). Exits non-zero when anything is found.
import { chromium } from 'playwright-core';
import fs from 'node:fs';
const APP='http://localhost:5173';
const EXE=process.env.CHROMIUM||'';
const [email, pid, rid, fid] = process.argv.slice(2);
const b = await chromium.launch({ executablePath: EXE&&fs.existsSync(EXE)?EXE:undefined });
const ctx = await b.newContext({ viewport:{width:+(process.env.W||1366),height:800} });
const page = await ctx.newPage();
let total=0;
const audit = () => page.evaluate(() => {
  const out=[]; const vis=e=>{const r=e.getBoundingClientRect();const s=getComputedStyle(e);return r.width>0&&r.height>0&&s.visibility!=='hidden'&&s.display!=='none'};
  const desc=e=>{let s=e.tagName.toLowerCase();if(e.id)s+='#'+e.id;const t=(e.textContent||'').trim().slice(0,40);return s+(e.className&&typeof e.className==='string'?'.'+e.className.split(' ').slice(0,3).join('.'):'')+(t?` "${t}"`:'')};
  const name=e=>{const l=e.getAttribute('aria-label');if(l)return l;const lb=e.getAttribute('aria-labelledby');if(lb)return lb.split(' ').map(i=>document.getElementById(i)?.textContent||'').join(' ').trim();
    if(e.labels&&e.labels.length)return [...e.labels].map(x=>x.textContent).join(' ').trim();
    const txt=(e.innerText||'').trim()||[...e.querySelectorAll('img[alt],svg[aria-label]')].map(x=>x.getAttribute('alt')||x.getAttribute('aria-label')).join(' ');return txt||e.getAttribute('title')||e.getAttribute('placeholder')||e.value&&e.type==='submit'&&e.value||''};
  for(const e of document.querySelectorAll('button,a[href],[role=button],[role=tab],[role=menuitem],[role=checkbox],[role=switch]')) if(vis(e)&&!e.closest('details:not([open])')&&!name(e)) out.push(['no-name',desc(e)+' '+e.outerHTML.slice(0,140)]);
  for(const e of document.querySelectorAll('input:not([type=hidden]),select,textarea')) if(vis(e)&&!(e.getAttribute('aria-label')||e.getAttribute('aria-labelledby')||(e.labels&&e.labels.length)||e.getAttribute('title'))) out.push(['no-label',desc(e)+' '+e.outerHTML.slice(0,140)]);
  for(const e of document.querySelectorAll('img')) if(!e.hasAttribute('alt')) out.push(['img-alt',e.outerHTML.slice(0,100)]);
  const ids={};for(const e of document.querySelectorAll('[id]'))ids[e.id]=(ids[e.id]||0)+1;for(const[k,v] of Object.entries(ids))if(v>1)out.push(['dup-id',k]);
  if(!document.querySelector('h1'))out.push(['no-h1','']);
  let prev=0;for(const h of document.querySelectorAll('h1,h2,h3,h4,h5,h6')){if(!vis(h))continue;const l=+h.tagName[1];if(prev&&l>prev+1)out.push(['heading-skip',`h${prev}→h${l} ${h.textContent.trim().slice(0,40)}`]);prev=l}
  // contrast
  const cv=document.createElement('canvas');cv.width=cv.height=1;const cx=cv.getContext('2d',{willReadFrequently:true});const cache={};const parse=c=>{if(cache[c])return cache[c];cx.clearRect(0,0,1,1);cx.fillStyle='#000';cx.fillStyle=c;cx.fillRect(0,0,1,1);const d=cx.getImageData(0,0,1,1).data;return cache[c]=[d[0],d[1],d[2],d[3]/255]};
  const lum=([r,g,b])=>{const f=v=>{v/=255;return v<=.03928?v/12.92:((v+.055)/1.055)**2.4};return .2126*f(r)+.7152*f(g)+.0722*f(b)};
  const bg=e=>{let x=e;const layers=[];while(x&&x.nodeType===1){const c=parse(getComputedStyle(x).backgroundColor);if(c.length<4?true:c[3]>0){layers.push(c);if((c[3]??1)>=1)break}x=x.parentElement}
    let base=[255,255,255];for(const l of layers.reverse()){const a=l[3]??1;base=base.map((v,i)=>l[i]*a+v*(1-a))}return base};
  const seen=new Set();
  const walker=document.createTreeWalker(document.body,NodeFilter.SHOW_TEXT);let n;
  while(n=walker.nextNode()){const t=n.textContent.trim();if(!t)continue;const e=n.parentElement;if(!e||seen.has(e)||!vis(e))continue;seen.add(e);
    const s=getComputedStyle(e);if(s.backgroundImage!=='none')continue;const fg=parse(s.color);const op=parseFloat(s.opacity);const B=bg(e);const a=fg[3]??1;const F=fg.slice(0,3).map((v,i)=>v*a+B[i]*(1-a));
    const L1=lum(F),L2=lum(B);const ratio=(Math.max(L1,L2)+.05)/(Math.min(L1,L2)+.05);const size=parseFloat(s.fontSize);const bold=+s.fontWeight>=700;const large=size>=24||(bold&&size>=18.66);
    if(e.closest('[disabled],[aria-disabled=true]'))continue;
    if(ratio<(large?3:4.5))out.push(['contrast',`${ratio.toFixed(2)} ${s.color} on rgb(${B.map(Math.round)}) ${desc(e)}`]);}
  return out;});
async function go(url,label,prep){await page.goto(APP+url);await page.waitForLoadState('networkidle').catch(()=>{});await page.waitForTimeout(800);if(prep)await prep();const r=await audit();
  total+=r.length;
  console.log(`\n=== ${label} (${url}) — ${r.length}`);const g={};for(const[k,v] of r){(g[k]??=[]).push(v)}for(const[k,v] of Object.entries(g)){console.log(` ${k}: ${v.length}`);for(const x of [...new Set(v)].slice(0,8))console.log('   - '+x)}}
await go('/login','login');await go('/signup','signup');await go('/forgot-password','forgot');
await page.goto(APP+'/login');await page.getByLabel('Email').fill(email);await page.getByLabel('Password').fill('Correct-horse-9');await page.getByRole('button',{name:'Sign in'}).click();await page.waitForURL(/projects/);
const P='/p/'+pid;
for(const [u,l] of [['/projects','projects'],['/projects/new','new'],['/account','account'],[P,'dashboard'],[P+'/import','import'],[P+'/duplicates','duplicates'],[P+'/screening','screening'],[P+'/references','references'],[P+'/extraction','extraction'],[P+'/extraction/'+rid,'extraction-form'],[P+'/risk-of-bias','rob'],[P+'/risk-of-bias/'+rid,'rob-form'],[P+'/synthesis','synthesis'],[P+'/methods','methods'],[P+'/statistics','statistics'],[P+'/activity','activity'],[P+'/settings','settings'],['/research','research'],...(fid?[['/research/'+fid,'form-editor'],['/research/'+fid+'/responses','responses'],['/f/'+fid,'public-form']]:[])]) await go(u,l);
await b.close();
console.log(`\n${total} issue(s)`);
process.exit(total?1:0);
