/* Grand Line Brawl — New World 2.0
   Offline-first expansion. No item drops or equipment loot are added. */
(function(){
'use strict';
const KEY='glb_new_world_v1', MAST='glb_hero_mastery_v1';
const ISLANDS=[
 {name:'Stormbreaker Isle',tag:'TEMPEST FRONTIER',sky:['#102b50','#4b7290'],color:'#8de7ff',weather:'storm',rep:1,bosses:['Galejaw the Breaker','Tempest Behemoth','Storm Sovereign']},
 {name:'Frozen Abyss',tag:'THE FROSTBOUND SEA',sky:['#163c62','#9ac9df'],color:'#c9f4ff',weather:'snow',rep:1.2,bosses:['Glacier Warden','Whiteout Leviathan','Frost King Veyr']},
 {name:"Dragon's Graveyard",tag:'ANCIENT CALAMITY',sky:['#3c1d24','#b35d3f'],color:'#ffad7a',weather:'ash',rep:1.45,bosses:['Ashen Drake','Bonefire Colossus','Elder Dragon Khar']},
 {name:'Celestial Kingdom',tag:'ABOVE THE CLOUDS',sky:['#3a3273','#e0b8ff'],color:'#e6c9ff',weather:'stars',rep:1.75,bosses:['Cloudbreaker Saint','Astral Seraph','Heavenfall Regent']},
 {name:"World's End",tag:'THE LAST HORIZON',sky:['#090e2c','#543b78'],color:'#ffdf8b',weather:'void',rep:2.15,bosses:['The Drowned Admiral','Void-Eater Nox','World Ender']},
 {name:'The Lost Throne',tag:'SECRET ENDGAME',sky:['#160d26','#8b315e'],color:'#ff9fcf',weather:'eclipse',rep:2.6,bosses:['The Nameless King','Abyssal Sovereign','The Last Captain']}
];
let prog=load(KEY,{unlocked:0,clears:[0,0,0,0,0,0],rep:0,secret:false,weekly:{week:'',clear:0},titles:[],bestBoss:0});
let mastery=load(MAST,{});
let page=0,activeIsland=-1,inBattle=false,battleKind='island',resultText='',hazardTick=0;
const save=()=>{try{localStorage.setItem(KEY,JSON.stringify(prog));localStorage.setItem(MAST,JSON.stringify(mastery))}catch(e){}};
function load(k,d){try{const q=JSON.parse(localStorage.getItem(k)||'null');return q&&typeof q==='object'?q:d}catch(e){return d}}
function weekKey(){const d=new Date(),u=new Date(Date.UTC(d.getFullYear(),d.getMonth(),d.getDate()));u.setUTCDate(u.getUTCDate()+4-(u.getUTCDay()||7));const y=u.getUTCFullYear(),start=new Date(Date.UTC(y,0,1));return y+'-'+String(Math.ceil((((u-start)/86400000)+1)/7)).padStart(2,'0')}
function heroMastery(id){const k=String(id);if(!mastery[k])mastery[k]={xp:0,level:1};return mastery[k]}
function addHeroMastery(id,xp){const m=heroMastery(id);m.xp+=xp;while(m.level<50&&m.xp>=m.level*100){m.xp-=m.level*100;m.level++;if(typeof toasts!=='undefined')toasts.push({n:'HERO MASTERY UP',d:(CH[id]?.n||'Hero')+' reached Mastery '+m.level,l:220,ic:'✦'})}save()}
function addRep(n){prog.rep=Math.max(0,(Number(prog.rep)||0)+n);save()}
function currentLevel(){return typeof glbPlayerLevel==='function'?glbPlayerLevel():1}
function openWorld(){page=0;state='glbnewworld';ctl.style.display='none'}
function startIsland(i,kind='island'){
 if(i<0||i>=ISLANDS.length||i>prog.unlocked)return;
 if(i===5&&!prog.secret)return;
 activeIsland=i;battleKind=kind;inBattle=true;resultText='';
 newGame(ch,'bossrush');
}
function finishWorld(won){
 if(!inBattle)return;
 inBattle=false;ctl.style.display='none';
 if(won){
  const q=ISLANDS[activeIsland],gain=Math.round(30000*q.rep),pearls=Math.max(8,Math.round(8*q.rep));
  prog.clears[activeIsland]=Math.max(1,prog.clears[activeIsland]||0);
  if(activeIsland<5)prog.unlocked=Math.max(prog.unlocked,Math.min(4,activeIsland+1));
  if(prog.clears.slice(0,5).every(Boolean))prog.secret=true;
  addRep(Math.round(100*q.rep));
  if(typeof BANK==='number'){BANK+=gain;localStorage.setItem('glb_bank',String(BANK))}
  if(typeof SOC!=='undefined'){SOC.pearls=(SOC.pearls||0)+pearls;if(typeof socSave==='function')socSave()}
  addHeroMastery(ch,180+activeIsland*45);
  if(typeof toasts!=='undefined')toasts.push({n:'NEW WORLD CONQUERED',d:'+'+gain.toLocaleString()+' Berries · +'+pearls+' Pearls · Hero mastery increased',l:280,ic:'✦'});
  resultText='ISLAND CLEARED · +'+gain.toLocaleString()+' BERRIES · +'+pearls+' PEARLS';
  prog.titles=Array.isArray(prog.titles)?prog.titles:[];
  const title=['Stormbreaker','Frostbound','Dragonbane','Sky Sovereign','Worldwalker','Last Captain'][activeIsland];
  if(!prog.titles.includes(title))prog.titles.push(title);
 }else resultText='EXPEDITION FAILED · YOUR PROGRESS IS SAFE';
 if(battleKind==='weekly'&&won){prog.weekly={week:weekKey(),clear:1}}
 save();state='glbnewworldresult';
}
function startWeekly(){
 const wk=weekKey();if(prog.weekly?.week===wk&&prog.weekly.clear)return;
 activeIsland=4;battleKind='weekly';inBattle=true;resultText='';newGame(ch,'bossrush');
}
function txSafe(s,xp,yp,size,col,align='center'){tx(s,xp,yp,size,col,align)}
function card(X,Y,W0,H0,fill,stroke){rr(X,Y,W0,H0,12,fill,stroke||'#ffffff30',2)}
function drawHub(){
 x.fillStyle='#050d1b';x.fillRect(0,0,W,H);
 const bg=x.createLinearGradient(0,0,W,H);bg.addColorStop(0,'#14345a');bg.addColorStop(.55,'#10172f');bg.addColorStop(1,'#080b18');x.fillStyle=bg;x.fillRect(0,0,W,H);
 txSafe('THE NEW WORLD',W/2,35,34,'#ffd56a');txSafe('Six frontiers · evolving bosses · hero mastery · secret endgame',W/2,59,13,'#b9d9f5');
 txSafe('REPUTATION  '+prog.rep.toLocaleString(),120,91,12,'#9be7ff','left');txSafe('HERO MASTERY  Lv '+heroMastery(ch).level+'/50',W/2,91,12,'#e6c9ff');txSafe('CAPTAIN LEVEL  '+currentLevel(),W-120,91,12,'#ffd56a','right');
 const start=page*3,shown=ISLANDS.slice(start,start+3);
 shown.forEach((q,k)=>{const i=start+k,X=28+k*356,Y=110,open=i<=prog.unlocked||(i===5&&prog.secret);
  card(X,Y,330,270,open?'#102641':'#111827',open?q.color:'#45505e');
  const gr=x.createLinearGradient(X,Y,X+330,Y+116);gr.addColorStop(0,q.sky[0]);gr.addColorStop(1,q.sky[1]);rr(X+10,Y+10,310,105,10,gr);
  x.save();x.globalAlpha=.22;x.fillStyle=q.color;for(let n=0;n<8;n++){x.beginPath();x.arc(X+35+n*42,Y+38+(n%3)*16,8+n%4*4,0,Math.PI*2);x.fill()}x.restore();
  txSafe(q.tag,X+165,Y+32,11,'#fff');txSafe(q.name,X+165,Y+72,21,'#fff');
  txSafe(open?(prog.clears[i]?'CONQUERED':'AVAILABLE'):(i===5?'CLEAR ALL FIVE ISLANDS':'CLEAR PREVIOUS ISLAND'),X+165,Y+139,11,open?'#9be79b':'#9aa');
  q.bosses.forEach((b,n)=>txSafe((n+1)+'. '+b,X+24,Y+169+n*22,12,'#d6e5f4','left'));
  const label=i===5?'SECRET EXPEDITION':(open?'START EXPEDITION':'LOCKED');
  btn(X+32,Y+230,266,30,label,()=>startIsland(i),open?'#167e9b':'#45505e',12);
  if(prog.clears[i])txSafe('✓',X+302,Y+22,18,'#9be79b');
 });
 btn(18,414,92,34,'◀ PAGE',()=>page=Math.max(0,page-1),'#455a8c',11);
 txSafe((page+1)+' / 2',W/2,436,12,'#dfe9f5');
 btn(W-110,414,92,34,'PAGE ▶',()=>page=Math.min(1,page+1),'#455a8c',11);
 const wk=weekKey(),done=prog.weekly?.week===wk&&prog.weekly?.clear;
 btn(W/2-160,452,320,34,done?'WEEKLY RAID CLEARED':'WEEKLY RAID · 3 BOSS PHASES',startWeekly,done?'#45505e':'#8054a5',12);
 btn(18,12,82,30,'BACK',()=>{state='glbfrontier'},'#37474f',12);
}
function drawResult(){
 x.fillStyle='#050914';x.fillRect(0,0,W,H);
 const g=x.createRadialGradient(W/2,180,8,W/2,180,360);g.addColorStop(0,'#254c75');g.addColorStop(1,'#070b18');x.fillStyle=g;x.fillRect(0,0,W,H);
 txSafe(resultText.startsWith('ISLAND')?'NEW WORLD VICTORY':'EXPEDITION ENDED',W/2,105,35,'#ffd56a');
 txSafe(ISLANDS[activeIsland]?.name||'Weekly Raid',W/2,151,23,'#fff');
 txSafe(resultText,W/2,215,15,resultText.startsWith('ISLAND')?'#9be79b':'#ffb0a8');
 txSafe('Hero mastery · reputation · island titles saved locally',W/2,252,13,'#b9d9f5');
 btn(W/2-220,330,200,52,'NEW WORLD MAP',()=>{state='glbnewworld';page=Math.min(1,Math.floor(Math.max(0,activeIsland)/3))},'#167e9b',16);
 btn(W/2+20,330,200,52,'BACK TO MODES',()=>{state='select';inBattle=false},'#37474f',16);
}
function drawWeather(){
 if(state!=='play'||activeIsland<0)return;
 const q=ISLANDS[activeIsland];if(!q)return;
 x.save();x.globalAlpha=.18;
 if(q.weather==='storm'||q.weather==='snow'||q.weather==='ash'){
  for(let i=0;i<26;i++){const xx=(i*79+t*(q.weather==='snow'?.25:1.8))%W,yy=(i*47+t*(q.weather==='snow'?.45:2.5))%H;x.strokeStyle=q.color;x.lineWidth=q.weather==='snow'?2:1;x.beginPath();x.moveTo(xx,yy);x.lineTo(xx+(q.weather==='snow'?2:-9),yy+(q.weather==='snow'?5:13));x.stroke()}
 }else{
  for(let i=0;i<18;i++){const xx=(i*113+t*.12)%W,yy=(i*67+t*.08)%H;x.fillStyle=q.color;x.fillRect(xx,yy,2,2)}
 }
 x.restore();
}
const baseDmg=dmg;
dmg=function(e,value,dir,slow,opts){const m=heroMastery(ch),before=e&&e.hp,boost=1+Math.min(.12,(m.level-1)*.0025);const out=baseDmg(e,value*boost,dir,slow,opts);if(e&&before>0&&e.hp<before&&m.level<50){m.xp+=.15;while(m.level<50&&m.xp>=m.level*100){m.xp-=m.level*100;m.level++;if(typeof toasts!=='undefined')toasts.push({n:'HERO MASTERY UP',d:(CH[ch]?.n||'Hero')+' reached Mastery '+m.level,l:220,ic:'✦'})}save()}return out};
const baseSpawn=spawn;
spawn=function(fty){
 baseSpawn(fty);
 if(!inBattle||!en.length)return;
 const e=en[en.length-1],q=ISLANDS[activeIsland];if(!e||e.ty!=='boss'||!q)return;
 const phase=Math.min(2,Number(p?.bossKills)||0),scale=q.rep*(battleKind==='weekly'?1.4:1);
 e.name=q.bosses[phase];e.col=q.color;e.s=Math.max(e.s||1,1.75+phase*.12);
 e.hp*=scale*(1.22+phase*.18);e.max=e.hp;e.dmg*=1.2+phase*.16;e.sp*=1.08+phase*.08;
 e._newWorldBoss=1;e._nwPhase=phase;
};
const baseUpdate=update;
update=function(){
 if(state==='glbnewworld'||state==='glbnewworldresult')return;
 if(inBattle&&state==='play'&&!paused){
  hazardTick++;
  en.forEach(e=>{
   if(!e||e.hp<=0)return;
   if(e._nwBaseSp===undefined)e._nwBaseSp=e.sp||1;
   const boss=e.ty==='boss',low=e.hp/Math.max(1,e.max)<.35;
   const role=e.ty==='ninja'?1.22:e.ty==='gunner'?1.1:e.ty==='brute'?.88:1;
   e.sp=e._nwBaseSp*role*(boss?(low?1.42:1.12):1);
   if(boss&&low)e.dmg=Math.max(e.dmg||0,(e._nwBaseDmg??(e._nwBaseDmg=e.dmg||0))*1.3);
  });
 }
 baseUpdate();
 if(inBattle&&p&&Number(p.bossKills)>=3&&state!=='play'&&state!=='glbnewworldresult'){
  finishWorld(true);
 }else if(inBattle&&state==='over'){
  finishWorld(false);
 }
};
const baseDraw=draw;
draw=function(){
 if(state==='glbnewworld'){bt=[];drawHub();return}
 if(state==='glbnewworldresult'){bt=[];drawResult();return}
 baseDraw();
 if(state==='glbfrontier'){
  btn(W-270,10,245,34,'⚔ THE NEW WORLD 2.0',openWorld,'#8054a5',13);
 }
 if(state==='play'&&inBattle)drawWeather();
};
const baseCashOut=cashOut;
cashOut=function(){if(inBattle){inBattle=false;activeIsland=-1}baseCashOut()};
window.glbNewWorldStatus=()=>({unlocked:prog.unlocked,clears:prog.clears.slice(),reputation:prog.rep,secretUnlocked:prog.secret,heroMastery:Object.keys(mastery).length,titles:prog.titles.slice()});
})();
