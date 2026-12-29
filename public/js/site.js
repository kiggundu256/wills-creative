const $ = (s, root=document) => root.querySelector(s);
const $$ = (s, root=document) => [...root.querySelectorAll(s)];
const toggle = $('.menu-toggle');
if (toggle) toggle.addEventListener('click', () => { const nav=$('.nav-links'); const open=nav.classList.toggle('open'); toggle.setAttribute('aria-expanded',String(open)); });

const demoProjects = [
 {title:'Stories in Motion',category:'Film Production',summary:'A cinematic brand story.',cover_url:'https://images.unsplash.com/photo-1485846234645-a62644f84728?auto=format&fit=crop&w=1000&q=85'},
 {title:'The Celebration',category:'Event Coverage',summary:'Moments worth remembering.',cover_url:'https://images.unsplash.com/photo-1511795409834-ef04bbd61622?auto=format&fit=crop&w=1000&q=85'},
 {title:'Portraits & Presence',category:'Photography',summary:'Character through the lens.',cover_url:'https://images.unsplash.com/photo-1534528741775-53994a69daeb?auto=format&fit=crop&w=1000&q=85'}
];
async function loadPortfolio(){
 const grid=$('[data-project-grid]'); if(!grid)return;
 let projects=demoProjects;
 try{const r=await fetch('/api/site');if(r.ok){const d=await r.json();if(d.projects?.length)projects=d.projects;}}catch{}
 grid.innerHTML=projects.map(p=>{const image=safeMediaUrl(p.cover_url)||'https://images.unsplash.com/photo-1492684223066-81342ee5ff30?auto=format&fit=crop&w=1000&q=80';return `<article class="project-card" data-category="${escapeHtml(p.category)}"><img src="${escapeHtml(image)}" alt="${escapeHtml(p.title)}" loading="lazy"><div class="project-info"><span>${escapeHtml(p.category)}</span><h3>${escapeHtml(p.title)}</h3><p>${escapeHtml(p.summary||'')}</p></div></article>`;}).join('');
}
function safeMediaUrl(value){try{const u=new URL(String(value||''),location.origin);return ['https:','http:'].includes(u.protocol)?u.href:'';}catch{return '';}}
function escapeHtml(value){return String(value??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));}
loadPortfolio();
$$('[data-filter]').forEach(btn=>btn.addEventListener('click',()=>{
 $$('[data-filter]').forEach(b=>b.classList.remove('active'));btn.classList.add('active');
 const selected=btn.dataset.filter;$$('[data-project-grid] .project-card').forEach(card=>card.hidden=selected!=='All'&&!card.dataset.category.toLowerCase().includes(selected.toLowerCase()));
}));
const form=$('[data-enquiry-form]');
if(form)form.addEventListener('submit',async e=>{
 e.preventDefault();const data=Object.fromEntries(new FormData(form).entries());const notice=$('[data-form-notice]');
 try{const r=await fetch('/api/enquiries',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(data)});const result=await r.json().catch(()=>({}));if(!r.ok)throw new Error(result.error||'Submission failed. Please try again.');notice.textContent=result.message;form.reset();}
 catch(err){notice.textContent=`${err.message} You can also contact us directly on WhatsApp.`;}
});

async function applySiteSettings(){try{const r=await fetch('/api/site');if(!r.ok)return;const d=await r.json();const s=d.settings||{};document.querySelectorAll('[data-setting]').forEach(el=>{const key=el.dataset.setting;if(s[key]){if(el.tagName==='A'){if(key==='email')el.href=`mailto:${s[key]}`;else{const safe=safeMediaUrl(s[key]);if(safe)el.href=safe;}}el.textContent=s[key];}});if(s.whatsapp){const link=document.createElement('a');link.className='whatsapp-float';link.href=`https://wa.me/${s.whatsapp.replace(/[^0-9]/g,'')}`;link.target='_blank';link.rel='noopener noreferrer';link.textContent='WhatsApp';link.setAttribute('aria-label','Chat with Wills Creative on WhatsApp');document.body.append(link);}}catch{}}
applySiteSettings();
