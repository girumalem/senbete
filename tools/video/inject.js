/* Video mode for the lesson player. Loaded with Playwright's addInitScript before the page's own scripts.
   It (1) records every spoken line and sound effect with its time instead of playing it, so the recorder can mix the
   real clips back in afterwards, (2) lays the player out as a 16:9 frame (see video.css), and (3) plays the lesson
   by itself: a finger taps, drags and answers, and quiz questions get a "pause and answer" countdown.
   window.__VID = {dur:{lineId:seconds}, trim:{lineId:{sec,text}}} is set by record.js before this runs. */
(function(){
const VID=window.__VID||{dur:{},trim:{}};
const EV=window.__ev=[]; const now=()=>Date.now()/1000;
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
let LESSON=null, origPlay=null;
window.__talking=false;

Object.defineProperty(window,'BKLesson',{configurable:true,get(){ return d=>{ LESSON=d; window.__lesson=d; if(window.__realBKLesson) window.__realBKLesson(d); }; },set(f){ window.__realBKLesson=f; }});
Object.defineProperty(window,'BKPlay',{configurable:true,get(){ return ()=>{ window.__ready=true; }; },set(f){ origPlay=f; }});

function patchVoice(){
  const V=window.BKVoice; let tok=0;
  const talk=on=>{ window.__talking=on; V.onTalk&&V.onTalk(on); };
  V.sound=true;
  V.stop=()=>{ tok++; if(window.__cur){ EV.push({type:'cut',id:window.__cur,t:now()}); window.__cur=null; } talk(false); };
  V.say=async(id,text)=>{
    V.stop(); const my=tok;
    const tr=VID.trim[id]; let d=VID.dur[id];
    const rec=d!=null;
    if(tr){ d=tr.sec; const l=document.getElementById('line'); if(l) l.innerHTML=V.render(tr.text); }
    if(!rec) d=Math.max(2.2,V.plain(text).length*0.065);   // no recording (Ge'ez prayer, amen): show the caption, stay silent
    EV.push({type:'say',id,rec,t:now(),text:tr?tr.text:text,show:document.getElementById('line').textContent});
    window.__cur=rec?id:null;
    talk(true);
    await sleep(d*1000);
    if(my===tok){ window.__cur=null; talk(false); EV.push({type:'end',id,t:now()}); }
  };
  V.playSong=()=>Promise.resolve(false);
  V.songSrc=()=>null;
  V.sfx=(kind,n=0)=>{ EV.push({type:'sfx',kind,n,t:now()}); };
}

/* ---------- layout ---------- */
function setup(){
  document.documentElement.setAttribute('data-theme','light');
  const css=document.createElement('link'); css.rel='stylesheet'; css.href='tools/video/video.css'; document.head.appendChild(css);
  const app=document.querySelector('.app');
  const cr=window.BKArt.cross('#18234F','#F0B53A');
  ['l','r'].forEach(s=>{ const b=document.createElement('div'); b.className='vband '+s; b.innerHTML=[30,206,382].map(y=>`<svg viewBox="-50 -50 100 100" style="top:${y}px">${cr}</svg>`).join(''); app.appendChild(b); });
  app.insertAdjacentHTML('beforeend',`<div id="vpause"><div class="pbox"><div><div class="pt1">Pause and answer!</div><div class="pt2">Say it out loud, then watch</div></div><div class="num">5</div></div></div>`);
  document.body.insertAdjacentHTML('beforeend',`<div id="vcard"></div><div id="vfinger"><svg viewBox="-20 -36 60 80" width="46" height="56"><g transform="translate(-6 34)"><path d="M0 0 L0 -26 Q0 -32 6 -32 Q12 -32 12 -26 L12 -6 L12 -12 Q12 -18 18 -18 Q24 -18 24 -12 L24 -4 Q24 -10 30 -10 Q36 -10 36 -4 L36 16 Q36 34 18 34 L8 34 Q-2 34 -8 22 L-16 6 Q-19 0 -13 -2 Q-7 -4 -4 2Z" fill="#FFF" stroke="#18234F" stroke-width="3" stroke-linejoin="round"/></g></svg></div>`);
  // keep long captions inside the bubble
  const line=document.getElementById('line');
  new MutationObserver(()=>{ let s=19; line.style.setProperty('--capsize',s+'px'); while(line.scrollHeight>62&&s>13){ s-=1; line.style.setProperty('--capsize',s+'px'); } }).observe(line,{childList:true,subtree:true,characterData:true});
}

/* ---------- the finger ---------- */
const F=()=>document.getElementById('vfinger');
let fx=480,fy=600;
async function moveTo(x,y,ms=700){ const f=F(); f.style.opacity=1; f.style.transitionDuration=ms+'ms'; f.style.transform=`translate(${x-8}px,${y-4}px)`; fx=x; fy=y; await sleep(ms+60); }
async function press(){ const f=F(); f.classList.add('press'); await sleep(130); f.classList.remove('press'); }
function hideFinger(){ F().style.opacity=0; }
const ctr=el=>{ const r=el.getBoundingClientRect(); return [r.left+r.width/2,r.top+r.height/2]; };
function pdown(target,x,y,type='pointerdown'){ target.dispatchEvent(new PointerEvent(type,{bubbles:true,cancelable:true,clientX:x,clientY:y,pointerId:1,pointerType:'touch',isPrimary:true})); }
async function tapAt(x,y,el){ await moveTo(x,y); await press(); const t=el||document.elementFromPoint(x,y); if(t){ pdown(t,x,y); pdown(t,x,y,'pointerup'); } }
async function clickEl(el){ const [x,y]=ctr(el); await moveTo(x,y); await press(); el.click(); }
async function dragEl(el,x2,y2){ const [x,y]=ctr(el); await moveTo(x,y); await press(); pdown(el,x,y);
  const N=22; for(let i=1;i<=N;i++){ const k=i/N, e=k<.5?2*k*k:1-Math.pow(-2*k+2,2)/2; const cx=x+(x2-x)*e, cy=y+(y2-y)*e-Math.sin(k*Math.PI)*40;
    const f=F(); f.style.transitionDuration='0ms'; f.style.transform=`translate(${cx-8}px,${cy-4}px)`; pdown(el,cx,cy,'pointermove'); await sleep(32); }
  pdown(el,x2,y2,'pointerup'); fx=x2; fy=y2; await sleep(200); }
async function quiet(extra=500){ while(window.__talking) await sleep(80); await sleep(extra); }

/* ---------- cards ---------- */
function card(html,ms){ const c=document.getElementById('vcard'); c.innerHTML=`<div class="band t"></div>${html}<div class="band b"></div>`; c.className='on fadein'; return sleep(ms); }
function hideCard(){ document.getElementById('vcard').className=''; }
const GEEZ=['፩','፪','፫','፬'];
async function pauseAnswer(sec=5){ const p=document.getElementById('vpause'), n=p.querySelector('.num'); p.classList.add('on'); EV.push({type:'pause',t:now(),sec});
  for(let i=sec;i>0;i--){ n.textContent=i; n.style.animation='none'; void n.offsetWidth; n.style.animation=''; EV.push({type:'sfx',kind:'tick',n:i,t:now()}); await sleep(1000); }
  p.classList.remove('on'); }

/* ---------- play one page ---------- */
const $=s=>document.querySelector(s);
const curPage=()=>[...document.querySelectorAll('#dots i')].findIndex(x=>x.classList.contains('on'));
const isReady=()=>$('#nextBtn').classList.contains('ready');
async function playPage(i){
  const pg=LESSON.pages[i]; const t0=Date.now();
  while(Date.now()-t0<240000){
    if(curPage()!==i) return;
    if(pg.game==='finish'){ await quiet(1200); return; }
    if(isReady()){ await quiet(1100); return; }
    await quiet(450); if(curPage()!==i||isReady()) continue;
    const sc=$('#scene');
    const start=$('#startBtn'); if(start){ await clickEl(start); await sleep(300); continue; }
    if(window.__solveStep&&!sc.querySelector('.card,.ring,.pt')){ await solveReading(pg); continue; }
    const ring=sc.querySelector('.ring circle'); if(ring){ const [x,y]=ctr(ring); await tapAt(x,y); continue; }
    if(pg.game==='quiz'){ const m=($('.chip')||{}).textContent.match(/Question (\d+)/); const q=pg.questions[(m?+m[1]:1)-1];
      if(!sc.querySelector('.card.right')){ await pauseAnswer(5); const b=sc.querySelector(`.card[data-i="${q.c}"]`); if(b) await clickEl(b); await sleep(400); while(curPage()===i&&sc.querySelector('.card.right')) await sleep(100); } continue; }
    if(pg.game==='order'){ const n=sc.querySelectorAll('.card.right').length; const b=sc.querySelector(`.card[data-i="${n}"]`); if(b){ await clickEl(b); continue; } }
    const pt=[...sc.querySelectorAll('.pt.show')].find(x=>x.querySelector('.glow').style.display!=='none'); if(pt){ const [x,y]=ctr(pt); await tapAt(x,y,pt); await sleep(1200); continue; }
    const item=[...sc.querySelectorAll('.items .prop')].find(e=>e.style.pointerEvents!=='none'); const zone=sc.querySelector('.zone');
    if(item&&pg.zone){ const svg=sc.querySelector('svg'); const r=svg.getBoundingClientRect(); const z=pg.zone; const k=r.width/800;
      const tx=r.left+(z.x+z.w/2+(Math.random()-.5)*z.w*.4)*k, ty=r.top+(z.y+z.h*.55)*k; await dragEl(item,tx,ty); await sleep(500); continue; }
    const spot=[...sc.querySelectorAll('.spot')].find(s=>!s.querySelector('.hid.show')); if(spot){ const c=spot.querySelector('.cov'); const r=c.getBoundingClientRect(); await tapAt(r.left+r.width/2,r.top+r.height*.6,spot); await sleep(300); continue; }
    const drum=sc.querySelector('.prop[data-id="drum"]'); if(drum){ const [x,y]=ctr(drum); await moveTo(x,y); for(let k=0;k<(pg.beats||8)&&!isReady();k++){ await press(); pdown(drum,x,y); await sleep(520); } continue; }
    if(pg.game==='tapmany'){ const svg=sc.querySelector('svg'); const r=svg.getBoundingClientRect(); const a=pg.area||{x0:0,y0:0,x1:800,y1:450}; const k=r.width/800;
      const spots=[[.22,.45],[.5,.3],[.78,.5],[.35,.7],[.65,.72],[.5,.5],[.15,.75],[.85,.3],[.4,.2],[.6,.85]];
      for(const [px,py] of spots){ if(isReady()||curPage()!==i) break; const x=r.left+(a.x0+(a.x1-a.x0)*px)*k, y=r.top+(a.y0+(a.y1-a.y0)*py)*k; await tapAt(x,y,svg); await sleep(350); if(window.__talking) await quiet(300); }
      continue; }
    if(window.__solveStep){ await solveReading(pg); continue; }
    // games-more pages: tap any tappable thing
    const tap=[...sc.querySelectorAll('.tap,[role=button]:not([disabled]),button:not([disabled])')].find(e=>e.offsetParent!==null||e.getBoundingClientRect().width);
    if(tap){ const [x,y]=ctr(tap); await tapAt(x,y,tap); tap.click&&tap.click(); continue; }
    await sleep(500);
  }
}
async function solveReading(pg){
  if(['blanks','truefalse'].includes(pg.game)) await pauseAnswer(5);
  hideFinger(); window.__solveStep(); await sleep(700);
}

/* ---------- the whole video ---------- */
window.__startVideo=async()=>{
  const meta=(window.BK_CURR||[]).find(c=>c.id===LESSON.id)||{};
  const V=window.BKVoice; const lvl=meta.level||+LESSON.id[1];
  const cr=`<svg class="crossbig" viewBox="-50 -50 100 100">${window.BKArt.cross('#FFF6D2','#E2A62B')}</svg>`;
  EV.push({type:'start',t:now()});
  await card(`${cr}<div class="k">Sunday School · Level ${GEEZ[lvl-1]} · ${meta.month||''}${meta.week?' · week '+meta.week:''}</div><h1>${V.render(LESSON.title)}</h1>${LESSON.am?`<div class="am">${LESSON.am}</div>`:''}<div class="s">Watch, listen and answer out loud with Selam!</div>`,3600);
  origPlay(); await sleep(50); hideCard();
  const n=LESSON.pages.length;
  for(let i=0;i<n;i++){
    EV.push({type:'page',i,game:LESSON.pages[i].game,chip:LESSON.pages[i].chip||'',t:now()});
    if(curPage()!==i){ $('#scene').style.transition='opacity .35s'; $('#scene').style.opacity=0; await sleep(380); window.BKgo(i); $('#scene').style.opacity=1; }
    await playPage(i); hideFinger();
  }
  await quiet(900);
  const st=LESSON.sticker||'adeyAbeba';
  await card(`<div class="stk">${window.BKArt.icon(st)}</div><h1>Well done!</h1><div class="am">${LESSON.am||''}</div><div class="s">Talk about today's lesson with your family, and sing the mezmur with your Sunday school teacher.</div><div class="s" style="font-size:13px;margin-top:22px;color:#8F98C2">Adapted from the EOTC English Sunday school lessons compiled by Kesis Solomon Mulugeta, Bole Debre Salem Medhanealem Church.</div>`,5500);
  EV.push({type:'stop',t:now()});
  window.__videoDone=true;
};

/* run hooks once the player scripts are in */
const iv=setInterval(()=>{ if(window.__ready&&window.BKVoice&&window.BKArt&&origPlay&&document.getElementById('line')){ clearInterval(iv); patchVoice(); setup(); window.__setupDone=true; } },30);
})();
