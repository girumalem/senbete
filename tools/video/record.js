/* Makes a YouTube video (1920x1080 MP4) of one lesson from the lesson player and its recorded narration.
   Usage (from the repo root, with the site served, e.g. python3 -m http.server 8765):
     node tools/video/record.js http://localhost:8765 L1-oct4 /path/to/out-dir
   Writes <id>.mp4, <id>.srt (captions), <id>-thumb.jpg (1280x720) and <id>.txt (title and description for YouTube).
   Nothing is synthesized: narration is the existing audio/lines clips; the small sound effects are the app's own tones. */
const {chromium}=require('playwright');
const fs=require('fs'), path=require('path'), {execFileSync}=require('child_process');
const [,,BASE,ID,OUT='videos']=process.argv;
const ROOT=path.resolve(__dirname,'../..');
const TMP=fs.mkdtempSync(path.join(require('os').tmpdir(),'vid-'+ID+'-'));
fs.mkdirSync(OUT,{recursive:true});
const sh=(cmd,args)=>execFileSync(cmd,args,{encoding:'utf8',stdio:['ignore','pipe','pipe'],maxBuffer:1<<28});
const probe=f=>+sh('ffprobe',['-v','error','-show_entries','format=duration','-of','csv=p=0',f]).trim();

/* durations of every clip this lesson can use */
const lines=JSON.parse(fs.readFileSync(path.join(ROOT,'audio/lines.json'),'utf8'));
const mine=lines.filter(l=>l.lesson===ID||l.lesson==='shared');
const dur={}, trim={};
for(const l of mine){ const f=path.join(ROOT,'audio/lines',l.id+'.mp3'); if(fs.existsSync(f)) dur[l.id]=probe(f); }
/* the end line says "Tap Play again, or go back to pick another lesson": stop the clip at the pause before it */
const fin=mine.find(l=>l.id===ID+'.finish');
if(fin&&dur[fin.id]&&/Tap Play again/.test(fin.text)){
  const f=path.join(ROOT,'audio/lines',fin.id+'.mp3');
  let starts=[]; try{ starts=[...execFileSync('bash',['-c',`ffmpeg -i "${f}" -af silencedetect=n=-35dB:d=0.18 -f null - 2>&1`]).toString().matchAll(/silence_start: ([\d.]+)/g)].map(m=>+m[1]); }catch(e){}
  const keep=fin.text.split(/\s*Tap Play again/)[0];
  const frac=keep.length/fin.text.length; const guess=dur[fin.id]*frac;
  const cut=starts.filter(s=>s>0.5).sort((a,b)=>Math.abs(a-guess)-Math.abs(b-guess))[0];
  if(cut) trim[fin.id]={sec:cut+0.15,text:keep};
}

(async()=>{
  const b=await chromium.launch({args:['--autoplay-policy=no-user-gesture-required']});
  const ctx=await b.newContext({viewport:{width:960,height:540},deviceScaleFactor:2});
  await ctx.addInitScript({content:`window.__VID=${JSON.stringify({dur,trim})};`});
  await ctx.addInitScript({path:path.join(__dirname,'inject.js')});
  const p=await ctx.newPage(); const errs=[]; p.on('pageerror',e=>errs.push(e.message));
  await p.goto(`${BASE}/lesson.html?id=${ID}`); await p.waitForFunction(()=>window.__setupDone,null,{timeout:20000}); await p.waitForTimeout(1200);

  /* thumbnail: the cover scene at 1280x720 */
  const cdp=await ctx.newCDPSession(p);
  const frames=[]; let fi=0;
  cdp.on('Page.screencastFrame',async f=>{ const fn=path.join(TMP,`f${String(fi++).padStart(6,'0')}.jpg`); fs.writeFileSync(fn,Buffer.from(f.data,'base64')); frames.push({fn,t:f.metadata.timestamp}); try{ await cdp.send('Page.screencastFrameAck',{sessionId:f.sessionId}); }catch(e){} });
  await cdp.send('Page.startScreencast',{format:'jpeg',quality:92,maxWidth:1920,maxHeight:1080,everyNthFrame:1});
  const run=p.evaluate(()=>window.__startVideo());
  await p.waitForFunction(()=>document.getElementById('startBtn')&&document.getElementById('vcard').className==='',null,{timeout:30000});
  await p.waitForTimeout(400);
  await p.screenshot({path:path.join(TMP,'cover.png')});
  await run; await p.waitForFunction(()=>window.__videoDone,null,{timeout:900000});
  await p.waitForTimeout(300);
  await cdp.send('Page.stopScreencast');
  const ev=await p.evaluate(()=>window.__ev);
  const meta=await p.evaluate(id=>({...(window.BK_CURR||[]).find(c=>c.id===id),title:window.BKVoice.plain(window.__lesson.title),am:window.__lesson.am,pages:window.__lesson.pages.map(p=>p.game)}),ID);

  /* sound effects: the app's tones rendered offline */
  const T0=ev.find(e=>e.type==='start').t, T1=ev.find(e=>e.type==='stop').t, LEN=T1-T0;
  const sfx=ev.filter(e=>e.type==='sfx').map(e=>({...e,t:e.t-T0}));
  const wav=await p.evaluate(async({sfx,LEN})=>{
    const SR=48000, ac=new OfflineAudioContext(2,Math.ceil(SR*(LEN+2)),SR);
    const tone=(at,f,t0,dur,type='triangle',vol=.15)=>{ const t=at+t0, o=ac.createOscillator(), g=ac.createGain(); o.type=type; o.frequency.setValueAtTime(f,t); g.gain.setValueAtTime(0,t); g.gain.linearRampToValueAtTime(vol,t+.02); g.gain.exponentialRampToValueAtTime(.001,t+dur); o.connect(g).connect(ac.destination); o.start(t); o.stop(t+dur+.05); return o; };
    const PENTA=[523.25,587.33,659.25,783.99,880,1046.5,1174.66]; let seed=7; const rnd=(a,b)=>{ seed=(seed*9301+49297)%233280; return a+seed/233280*(b-a); };
    for(const {kind,n,t:at} of sfx){
      if(kind==='pop') tone(at,300+n*80,0,.18,'sine',.2);
      if(kind==='note') tone(at,PENTA[n%PENTA.length],0,.7,'triangle',.18);
      if(kind==='sparkle') [0,1,2].forEach(i=>tone(at,1400+i*300+rnd(0,200),i*.05,.25,'sine',.07));
      if(kind==='glory') [523.25,659.25,783.99,1046.5].forEach((f,i)=>tone(at,f,i*.12,1.2,'triangle',.14));
      if(kind==='rumble'){ const o=tone(at,70,0,.6,'sawtooth',.12); o.frequency.exponentialRampToValueAtTime(140,at+.5); }
      if(kind==='whoosh'){ const o=tone(at,200,0,.4,'sine',.12); o.frequency.exponentialRampToValueAtTime(900,at+.35); }
      if(kind==='boing'){ const o=tone(at,180,0,.35,'square',.06); o.frequency.exponentialRampToValueAtTime(520,at+.25); }
      if(kind==='no') [311,247].forEach((f,i)=>tone(at,f,i*.12,.3,'sine',.12));
      if(kind==='win') [523.25,659.25,783.99,1046.5,783.99,1046.5].forEach((f,i)=>tone(at,f,i*.1,.4,'triangle',.13));
      if(kind==='drum'){ const o=tone(at,n%2?140:95,0,.35,'sine',.5); o.frequency.exponentialRampToValueAtTime(50,at+.3); }
      if(kind==='thunder'){ const o=tone(at,55,0,1.2,'sawtooth',.14); o.frequency.exponentialRampToValueAtTime(30,at+1.1); }
      if(kind==='tick') tone(at,n===1?1174.66:880,0,.16,'sine',.09);
    }
    const buf=await ac.startRendering(); const L=buf.getChannelData(0), R=buf.getChannelData(1), N=L.length;
    const ab=new ArrayBuffer(44+N*4), v=new DataView(ab); const w=(o,s)=>[...s].forEach((c,i)=>v.setUint8(o+i,c.charCodeAt(0)));
    w(0,'RIFF'); v.setUint32(4,36+N*4,true); w(8,'WAVE'); w(12,'fmt '); v.setUint32(16,16,true); v.setUint16(20,1,true); v.setUint16(22,2,true); v.setUint32(24,SR,true); v.setUint32(28,SR*4,true); v.setUint16(32,4,true); v.setUint16(34,16,true); w(36,'data'); v.setUint32(40,N*4,true);
    for(let i=0;i<N;i++){ v.setInt16(44+i*4,Math.max(-1,Math.min(1,L[i]))*32767,true); v.setInt16(46+i*4,Math.max(-1,Math.min(1,R[i]))*32767,true); }
    let s=''; const u=new Uint8Array(ab); for(let i=0;i<u.length;i+=32768) s+=String.fromCharCode.apply(null,u.subarray(i,i+32768)); return btoa(s);
  },{sfx,LEN});
  fs.writeFileSync(path.join(TMP,'sfx.wav'),Buffer.from(wav,'base64'));
  await b.close();

  /* narration placements */
  const says=[]; for(let i=0;i<ev.length;i++){ const e=ev[i]; if(e.type!=='say') continue;
    const endEv=ev.slice(i+1).find(x=>(x.type==='end'||x.type==='cut')&&x.id===e.id&&x.t>=e.t) || ev.slice(i+1).find(x=>x.type==='say');
    const start=e.t-T0, stop=(endEv?endEv.t:T1)-T0;
    says.push({id:e.id,rec:e.rec,start,stop,show:e.show}); }
  const clips=says.filter(s=>s.rec);
  /* audio mix */
  const inputs=['-i',path.join(TMP,'sfx.wav')]; const fl=[];
  clips.forEach((c,i)=>{ inputs.push('-i',path.join(ROOT,'audio/lines',c.id+'.mp3')); const d=Math.max(.1,Math.min(c.stop-c.start,(trim[c.id]||{}).sec||99)); const ms=Math.round(c.start*1000);
    fl.push(`[${i+1}:a]aresample=48000,aformat=channel_layouts=stereo,atrim=0:${d.toFixed(3)},afade=t=out:st=${Math.max(0,d-0.06).toFixed(3)}:d=0.06,adelay=${ms}|${ms}[a${i}]`); });
  fl.push(`[0:a]volume=0.8[fx]`);
  fl.push(`[fx]${clips.map((c,i)=>`[a${i}]`).join('')}amix=inputs=${clips.length+1}:normalize=0:duration=longest,atrim=0:${LEN.toFixed(3)},alimiter=limit=0.95[out]`);
  fs.writeFileSync(path.join(TMP,'filter.txt'),fl.join(';\n'));
  sh('ffmpeg',['-y','-v','error',...inputs,'-filter_complex_script',path.join(TMP,'filter.txt'),'-map','[out]','-c:a','pcm_s16le',path.join(TMP,'mix.wav')]);

  /* video from the captured frames (constant 30 fps) */
  const fr=frames.filter(f=>f.t<=T1).sort((a,b)=>a.t-b.t); let first=fr.findIndex(f=>f.t>=T0); if(first>0) first--; const use=fr.slice(Math.max(0,first));
  let list='';
  use.forEach((f,i)=>{ const st=Math.max(f.t,T0), en=i+1<use.length?use[i+1].t:T1; const d=Math.max(0.001,en-st); list+=`file '${f.fn}'\nduration ${d.toFixed(4)}\n`; });
  list+=`file '${use[use.length-1].fn}'\n`;
  fs.writeFileSync(path.join(TMP,'frames.txt'),list);
  const mp4=path.join(OUT,ID+'.mp4');
  sh('ffmpeg',['-y','-v','error','-f','concat','-safe','0','-i',path.join(TMP,'frames.txt'),'-i',path.join(TMP,'mix.wav'),
    '-vf','fps=30,scale=1920:1080:flags=lanczos,format=yuv420p','-c:v','libx264','-preset','medium','-crf','18','-profile:v','high','-movflags','+faststart',
    '-c:a','aac','-b:a','192k','-ar','48000','-t',LEN.toFixed(3),mp4]);

  /* captions */
  const ts=s=>{ const ms=Math.max(0,Math.round(s*1000)); const h=Math.floor(ms/3600000), m=Math.floor(ms/60000)%60, se=Math.floor(ms/1000)%60; return `${String(h).padStart(2,'0')}:${String(m).padStart(2,'0')}:${String(se).padStart(2,'0')},${String(ms%1000).padStart(3,'0')}`; };
  fs.writeFileSync(path.join(OUT,ID+'.srt'),says.filter(s=>s.show&&s.stop-s.start>.3).map((s,i)=>`${i+1}\n${ts(s.start)} --> ${ts(s.stop)}\n${s.show.replace(/\s+/g,' ').trim()}\n`).join('\n'));

  /* thumbnail */
  sh('ffmpeg',['-y','-v','error','-i',path.join(TMP,'cover.png'),'-vf','crop=1536:864:192:20,scale=1280:720:flags=lanczos','-q:v','2',path.join(OUT,ID+'-thumb.jpg')]);

  /* YouTube title and description */
  const lv=['Pre-K and KG','Grades 1 to 3','Grades 4 to 6','Grades 7 and up'][(meta.level||1)-1];
  const mmss=t=>`${Math.floor(t/60)}:${String(Math.floor(t%60)).padStart(2,'0')}`;
  const NAME={cover:'Welcome',quiz:'Pause and answer quiz',song:'Mezmur',finish:'Well done!',cross:'The sign of the cross'};
  const chapters=['0:00 Title'].concat(ev.filter(e=>e.type==='page').map(e=>`${mmss(e.t-T0)} ${(e.chip||NAME[e.game]||e.game).replace(/\*/g,'').replace(/^./,c=>c.toUpperCase())}`));
  const desc=[
`TITLE: ${meta.title} | Ethiopian Orthodox Sunday School for Kids (Level ${meta.level})`,
``,
`DESCRIPTION:`,
`${meta.title}${meta.am?` (${meta.am})`:''}. A Sunday school lesson for children (${lv}) from the Ethiopian Orthodox Tewahedo Church, ${meta.month||''}${meta.week?', week '+meta.week:''}.`,
`Watch and listen with Selam, then answer the questions out loud when the video says "Pause and answer!".`,
meta.objective?`\nIn this lesson: ${meta.objective}`:null,
meta.refs?`Bible reading: ${meta.refs}`:null,
``,
`\nChapters:\n${chapters.join('\n')}`,
`Parents and teachers: talk about the lesson together afterwards, and sing the mezmur with your Sunday school class.`,
``,
`Adapted from the EOTC English Sunday school lessons compiled by Kesis Solomon Mulugeta for Bole Debre Salem Medhanealem Church.`,
``,
`TAGS: Ethiopian Orthodox, Tewahedo, Sunday school, kids Bible story, ${meta.title}, Selam, Amharic, EOTC kids`,
``,
`Made for kids: YES (choose "Yes, it's made for kids" when uploading).`,
`Captions file: ${ID}.srt  Thumbnail: ${ID}-thumb.jpg`].filter(x=>x!==null).join('\n').replace(/\n{3,}/g,'\n\n');
  fs.writeFileSync(path.join(OUT,ID+'.txt'),desc+'\n');
  const missing=says.filter(s=>!s.rec).map(s=>s.id);
  console.log(JSON.stringify({id:ID,seconds:+LEN.toFixed(1),frames:use.length,clips:clips.length,silentLines:missing,errors:errs}));
  fs.rmSync(TMP,{recursive:true,force:true});
})().catch(e=>{ console.error(e); process.exit(1); });
