/* Grand Line Brawl: Crew & Frontier Expansion
   Keeps the original offline save model. All expansion progress uses glb_ keys. */
(function(){
'use strict';
const CREW_KEY='glb_crew_team', BOND_KEY='glb_crew_bonds', EXP_KEY='glb_frontier_progress';
const FRONTIER=[
 {name:'Sunken Crown Atoll',sky:['#164e63','#8bd3c7'],sea:['#075985','#082f49'],deck:['#b6a46a','#e9d8a6'],deco:2,bosses:['Coral Dreadlord','The Trench Maw','Abyssal Crown']},
 {name:'Stormglass Highlands',sky:['#263b75','#a5c9ff'],sea:['#244a75','#101c3a'],deck:['#8296b8','#d6e3ff'],deco:5,bosses:['Tempest Behemoth','Stormglass Hydra','Thunder Sovereign']},
 {name:'Eclipse Citadel',sky:['#170d35','#673b82'],sea:['#180d32','#080718'],deck:['#51416d','#b29acb'],deco:8,bosses:['Umbral Sentinel','Eclipse Devourer','The Astral Tyrant']}
];
const FRONTIER_BOSSES=[
 ['Coral Dreadlord','The Trench Maw','Abyssal Crown'],
 ['Tempest Behemoth','Stormglass Hydra','Thunder Sovereign'],
 ['Umbral Sentinel','Eclipse Devourer','The Astral Tyrant']
];
const FRONTIER_COLORS=[['#008c95','#006064','#58e6d2'],['#607dca','#3949ab','#9db5ff'],['#673ab7','#311b92','#d9a7ff']];
let crew=loadCrew(), bonds=loadBonds(), frontier=loadFrontier();
let crewActive=false, frontierIndex=-1, frontierBoss=0, challengeKind='', challengeRewarded=false;
function loadCrew(){let q;try{q=JSON.parse(localStorage.getItem(CREW_KEY)||'null')}catch(e){}if(!q||typeof q!=='object')q={slots:[],relic:'none'};q.slots=Array.isArray(q.slots)?q.slots.slice(0,3):[];q.relic=q.relic||'none';return q}
function saveCrew(){try{localStorage.setItem(CREW_KEY,JSON.stringify(crew))}catch(e){}}
function loadBonds(){try{return JSON.parse(localStorage.getItem(BOND_KEY)||'{}')||{}}catch(e){return{}}}
function saveBonds(){try{localStorage.setItem(BOND_KEY,JSON.stringify(bonds))}catch(e){}}
function loadFrontier(){try{return JSON.parse(localStorage.getItem(EXP_KEY)||'null')||{unlocked:0,clears:[0,0,0],relics:[]}}catch(e){return{unlocked:0,clears:[0,0,0],relics:[]}}}
function saveFrontier(){try{localStorage.setItem(EXP_KEY,JSON.stringify(frontier))}catch(e){}}
function bondOf(id){return bonds[id]||(bonds[id]={xp:0,level:1})}
function bondNeed(level){return 18+Math.max(1,level)*12}
function addBond(id,n){const b=bondOf(id);b.xp=(b.xp||0)+n;while(b.level<20&&b.xp>=bondNeed(b.level)){b.xp-=bondNeed(b.level);b.level++;if(typeof toasts!=='undefined')toasts.push({n:'Crew bond increased',d:CH[id].n+' reached Bond Lv '+b.level,l:180,ic:'💠'});}saveBonds()}
function ownedHeroes(){const out=[];for(let i=0;i<CH.length;i++)if(heroOwned(i))out.push(i);return out}
function cleanSlots(){const own=ownedHeroes();crew.slots=crew.slots.filter((v,i,a)=>Number.isInteger(v)&&own.includes(v)&&a.indexOf(v)===i).slice(0,3);for(const id of own){if(crew.slots.length>=3)break;if(id!==ch&&!crew.slots.includes(id))crew.slots.push(id)}saveCrew()}
cleanSlots();
function crewRelicBonus(){return crew.relic==='vanguard'?1.12:1}
function crewInit(){
 cleanSlots();allies=[];
 crew.slots.forEach((id,k)=>{const b=bondOf(id),C=CH[id],lv=Math.min(100,1+(b.level-1)*2);
  allies.push({id,pl:{id,name:C.n,hero:id,lv,pers:'friendly'},hero:id,x:Math.max(30,Math.min(W-30,p.x+(k-1)*110)),y:G,face:1,hp:300+lv*4,max:300+lv*4,cd:32+k*9,down:0,say:260+k*120,flash:0,tr:null,k});
 });
 if(typeof texts!=='undefined')allies.forEach(a=>texts.push({x:a.x,y:a.y-100,s:a.pl.name.slice(0,12)+' joins your crew!',l:80,z:14,col:'#9be79b'}));
}
const baseNewGame=newGame;
newGame=function(i,mode){const r=baseNewGame(i,mode);crewActive=state==='play'&&mode!=='rank'&&!rankMode;challengeRewarded=false;if(crew.relic==='tideheart'&&p){p.maxhp=Math.round(p.maxhp*1.1);p.hp=p.maxhp}if(crew.relic==='compass'&&p)p.bb=(p.bb||1)*1.08;if(crewActive)crewInit();return r};
const baseMkAllies=mkAllies;
mkAllies=function(){crewInit()};
const basePotStep=potStep;
potStep=function(){basePotStep();if(crewActive&&!raidMode&&state==='play'&&!paused)allyStep()};
const baseDrawAllies=drawAllies;
drawAllies=function(){if(crewActive&&!raidMode){const old=raidMode;raidMode=true;try{baseDrawAllies()}finally{raidMode=old}}else baseDrawAllies()};
const baseAllyStep=allyStep;
allyStep=function(){const before=allies.map(a=>a.cb||0);baseAllyStep();allies.forEach((a,i)=>{const delta=Math.max(0,(a.cb||0)-before[i]);if(delta)addBond(a.hero,delta)})};
const baseDmgAlly=dmgAlly;
dmgAlly=function(e,d,dir){return baseDmgAlly(e,d*crewRelicBonus(),dir)};
const baseIsI=isI;
isI=function(){if(crewActive&&frontierIndex>=0)return ISL.length-FRONTIER.length+frontierIndex;return baseIsI()};
FRONTIER.forEach(q=>ISL.push({n:q.name,sky:q.sky,sea:q.sea,deck:q.deck,deco:q.deco}));
const baseSpawn=spawn;
spawn=function(fty){baseSpawn(fty);if((frontierIndex>=0||challengeKind==='raid')&&en.length){const e=en[en.length-1];if(e&&e.ty==='boss'&&!e._frontierNamed){const idx=frontierIndex>=0?frontierIndex:((p&&p.bossKills||0)%3),stage=frontierIndex>=0?Math.min(2,p&&p.bossKills||0):Math.min(2,p&&p.bossKills||0);e.name=frontierIndex>=0?FRONTIER_BOSSES[idx][stage]:['Ironclad Ravager','Voidstorm Leviathan','The Grandline Annihilator'][stage];e.col=frontierIndex>=0?FRONTIER_COLORS[idx][stage]:['#b26a35','#4b3c91','#b33d67'][stage];e._frontierNamed=1;e.s= Math.max(e.s||1,1.45);e.hp*=1.12;e.max=e.hp;}}};
const baseUpdate=update;
update=function(){baseUpdate();if(challengeKind&&state==='shop'&&p&&p.bossKills>=3&&!challengeRewarded)finishChallenge()};
function finishChallenge(){
 challengeRewarded=true;crewActive=false;allies=[];raidMode=false;ctl.style.display='none';
 const isFront=frontierIndex>=0;
 if(isFront){frontier.clears[frontierIndex]=Math.max(frontier.clears[frontierIndex]||0,1);frontier.unlocked=Math.min(2,Math.max(frontier.unlocked,frontierIndex+1));const relic=['vanguard','tideheart','compass'][frontierIndex];if(!frontier.relics.includes(relic))frontier.relics.push(relic);saveFrontier();BANK+=60000;SOC.pearls=(SOC.pearls||0)+40;localStorage.setItem('glb_bank',String(BANK));socSave();challengeRewarded=true;state='glbfrontierresult';}
 else{BANK+=100000;SOC.pearls=(SOC.pearls||0)+75;localStorage.setItem('glb_bank',String(BANK));socSave();state='glbraidresult'}
}
function beginFrontier(i){if(i>frontier.unlocked)return;frontierIndex=i;challengeKind='frontier';frontierBoss=0;challengeRewarded=false;newGame(ch,'bossrush');}
function beginRaid(){frontierIndex=-1;challengeKind='raid';challengeRewarded=false;newGame(ch,'bossrush');}
function beginEndless(){frontierIndex=-1;challengeKind='';crewActive=true;newGame(ch,'endless')}
function exitExpansion(){crewActive=false;frontierIndex=-1;challengeKind='';allies=[];state='title';ctl.style.display='none';}
let crewPage=0,crewSlot=0;
function drawCrew(){
 x.fillStyle='#071426';x.fillRect(0,0,W,H);const g=x.createLinearGradient(0,0,W,H);g.addColorStop(0,'#143b5b');g.addColorStop(1,'#080f20');x.fillStyle=g;x.fillRect(0,0,W,H);
 tx('CAPTAIN’S CREW',W/2,34,32,'#ffd23f');tx('Choose up to 3 owned heroes to fight beside you · bonds grow in battle',W/2,60,13,'#c5d8ea');
 cleanSlots();
 for(let k=0;k<3;k++){const X=42+k*342,Y=82,id=crew.slots[k];rr(X,Y,310,112,14,'#10243f',crewSlot===k?'#ffd23f':'#ffffff44',crewSlot===k?3:2);tx('SLOT '+(k+1),X+16,Y+20,13,'#9be7ff','left');if(id!==undefined){fig(X+55,Y+73,{s:.7,f:1,col:CH[id].col,hat:HATS[id],mv:0});tx(CH[id].n,X+105,Y+52,17,'#fff','left');const b=bondOf(id);tx('Bond Lv '+b.level+' · '+b.xp+'/'+bondNeed(b.level),X+105,Y+76,12,'#9be79b','left')}else tx('EMPTY',X+155,Y+65,18,'#9aa');btn(X+220,Y+68,78,30,'SELECT',()=>{crewSlot=k},crewSlot===k?'#b8860b':'#455a8c',11)}
 const own=ownedHeroes(),pages=Math.max(1,Math.ceil(own.length/12));if(crewPage>=pages)crewPage=pages-1;
 tx('OWNED HEROES  '+own.length+'/'+CH.length,W/2,226,17,'#ffd23f');
 own.slice(crewPage*12,crewPage*12+12).forEach((id,k)=>{const X=18+(k%6)*180,Y=242+Math.floor(k/6)*92,b=bondOf(id),active=crew.slots.includes(id);rr(X,Y,166,80,10,'#10243f',active?'#4caf50':'#ffffff35',2);fig(X+27,Y+41,{s:.42,f:1,col:CH[id].col,hat:HATS[id],mv:0});tx(CH[id].n.slice(0,17),X+52,Y+22,11,'#fff','left');tx('Bond '+b.level,X+52,Y+39,10,'#9be79b','left');btn(X+52,Y+46,104,20,active?'REMOVE':'ADD TO SLOT',()=>{if(active){crew.slots=crew.slots.filter(v=>v!==id)}else if(!crew.slots.includes(id)&&crew.slots.length<3){crew.slots[crewSlot]=id;crew.slots=crew.slots.filter(v=>v!==undefined)}saveCrew()},active?'#8e3b3b':crew.slots.length<3?'#2e9e4f':'#455a64',9)});
 btn(18,430,70,38,'◀',()=>crewPage=(crewPage+pages-1)%pages,'#455a8c',18);tx((crewPage+1)+' / '+pages,W/2,450,12,'#dfe9f5');btn(W-88,430,70,38,'▶',()=>crewPage=(crewPage+1)%pages,'#455a8c',18);
 const relics=[['none','No Relic'],['vanguard','Vanguard Crest'],['tideheart','Tideheart Charm'],['compass','Navigator Compass']];const available=relics.filter(r=>r[0]==='none'||frontier.relics.includes(r[0]));const cur=available.findIndex(r=>r[0]===crew.relic);btn(W/2-160,394,320,28,'CREW RELIC: '+(available[Math.max(0,cur)][1])+'  ⇄',()=>{crew.relic=available[(Math.max(0,cur)+1)%available.length][0];saveCrew()},'#5b3d8b',12);
 btn(W/2-105,462,210,32,'BACK TO MENU',exitExpansion,'#37474f',15);
}
function drawFrontier(){
 x.fillStyle='#071426';x.fillRect(0,0,W,H);const g=x.createLinearGradient(0,0,0,H);g.addColorStop(0,'#183c62');g.addColorStop(1,'#080d1c');x.fillStyle=g;x.fillRect(0,0,W,H);tx('FRONTIER EXPLORATION',W/2,38,31,'#ffd23f');tx('Three new islands · three bosses each · permanent crew relics',W/2,65,14,'#b8d7ee');
 FRONTIER.forEach((q,i)=>{const X=48+i*340,Y=102,open=i<=frontier.unlocked;rr(X,Y,300,280,18,open?'#102b47':'#101725',open?'#80deea':'#555',3);const grad=x.createLinearGradient(X,Y,X+300,Y+160);grad.addColorStop(0,q.sky[0]);grad.addColorStop(1,q.sky[1]);rr(X+12,Y+12,276,100,12,grad);tx(['🌊','⚡','🌘'][i],X+150,Y+58,46,'#fff');tx(q.name,X+150,Y+142,17,'#fff');tx(open?'UNLOCKED':'CLEAR PREVIOUS ISLAND',X+150,Y+170,11,open?'#9be79b':'#9aa');q.bosses.forEach((b,k)=>tx((k+1)+'. '+b,X+24,Y+202+k*20,11,'#c9d9e8','left'));btn(X+35,Y+244,230,30,open?'START EXPEDITION':'LOCKED',()=>beginFrontier(i),open?'#168bba':'#45505e',13);if(frontier.clears[i])tx('✔ CLEARED',X+150,Y+232,10,'#9be79b')});
 btn(W/2-110,420,220,46,'BACK TO MENU',exitExpansion,'#37474f',18);
}
function drawResult(kind){
 x.fillStyle='#071426';x.fillRect(0,0,W,H);const g=x.createRadialGradient(W/2,180,10,W/2,180,350);g.addColorStop(0,kind==='frontier'?'#17566b':'#512b79');g.addColorStop(1,'#070b18');x.fillStyle=g;x.fillRect(0,0,W,H);
 tx(kind==='frontier'?'FRONTIER CONQUERED!':'RAID CLEAR!',W/2,86,40,'#ffd23f');tx(kind==='frontier'?FRONTIER[frontierIndex].name:'Three phase bosses defeated',W/2,130,22,'#fff');tx(kind==='frontier'?'+60,000 Berries   +40 Pearls':'+100,000 Berries   +75 Pearls',W/2,190,24,'#9be79b');tx(kind==='frontier'?'New island progress saved · crew relic unlocked':'Raid rewards saved to your captain account',W/2,230,15,'#b8d7ee');btn(W/2-220,310,200,56,'EXPLORE MORE',()=>{challengeKind='';frontierIndex=-1;state='glbfrontier'},'#168bba',18);btn(W/2+20,310,200,56,'MENU',exitExpansion,'#37474f',20);
}
const baseDraw=draw;
draw=function(){
 const custom=['glbcrew','glbfrontier','glbfrontierresult','glbraidresult'].includes(state),saved=state;
 if(custom)state='title';
 baseDraw();
 if(saved==='title'){
  btn(10,422,118,34,'👥 CREW',()=>{cleanSlots();crewPage=0;state='glbcrew';ctl.style.display='none'},'#176b83',13);
  btn(138,422,132,34,'🗺 EXPLORE',()=>{state='glbfrontier';ctl.style.display='none'},'#087e8b',13);
  btn(280,422,112,34,'👑 RAID',beginRaid,'#8e44ad',13);
  btn(402,422,130,34,'♾ ENDLESS',beginEndless,'#455a8c',12);
 }
 state=saved;
 if(saved==='glbcrew'){bt=[];drawCrew()}
 else if(saved==='glbfrontier'){bt=[];drawFrontier()}
 else if(saved==='glbfrontierresult'){bt=[];drawResult('frontier')}
 else if(saved==='glbraidresult'){bt=[];drawResult('raid')}
};
const baseCashOut=cashOut;
cashOut=function(){crewActive=false;frontierIndex=-1;challengeKind='';allies=[];baseCashOut()};
window.glbExpansionStatus=function(){return{crew:crew.slots.map(i=>CH[i]?.n),bonds:Object.keys(bonds).length,frontier:frontier.unlocked,relics:frontier.relics.slice()}};
})();


/* UI hotfix: keep every playable mode inside the existing hero/mode selection screen. */
(function(){
'use strict';
let selectedMode='story';
const priorDraw=draw;
function modeStart(mode){
 selectedMode=mode;
 if(mode==='crew'){crewPage=0;cleanSlots();state='glbcrew';ctl.style.display='none';return}
 if(mode==='frontier'){state='glbfrontier';ctl.style.display='none';return}
 if(mode==='rank'){newGame(ch,'rank');return}
 if(mode==='raid'){beginRaid();return}
 if(mode==='endless'){beginEndless();return}
 if(mode==='bounty'){newGame(ch,'bounty');return}
 if(mode==='xmas'){if(typeof xmasActive==='function'&&xmasActive())newGame(ch,'xmas');else{state='xmas';ctl.style.display='none'}return}
 newGame(ch);
}
drawCrew=function(){
 x.fillStyle='#071426';x.fillRect(0,0,W,H);
 const g=x.createLinearGradient(0,0,W,H);g.addColorStop(0,'#143b5b');g.addColorStop(1,'#080f20');x.fillStyle=g;x.fillRect(0,0,W,H);
 tx('CAPTAIN’S CREW',W/2,28,29,'#ffd23f');
 tx('Choose up to 3 owned heroes · companions fight beside you and gain bond levels',W/2,51,12,'#c5d8ea');
 cleanSlots();
 for(let k=0;k<3;k++){
  const X=22+k*346,Y=66,id=crew.slots[k];
  rr(X,Y,330,92,12,'#10243f',crewSlot===k?'#ffd23f':'#ffffff44',crewSlot===k?3:2);
  tx('SLOT '+(k+1),X+14,Y+18,11,'#9be7ff','left');
  if(id!==undefined){fig(X+48,Y+63,{s:.55,f:1,col:CH[id].col,hat:HATS[id],mv:0});tx(CH[id].n,X+86,Y+42,14,'#fff','left');const b=bondOf(id);tx('Bond Lv '+b.level+' · '+b.xp+'/'+bondNeed(b.level),X+86,Y+65,11,'#9be79b','left')}
  else tx('EMPTY',X+165,Y+55,15,'#9aa');
  btn(X+238,Y+52,78,26,'SELECT',()=>crewSlot=k,crewSlot===k?'#b8860b':'#455a8c',10);
 }
 const own=ownedHeroes(),pages=Math.max(1,Math.ceil(own.length/12));crewPage=Math.max(0,Math.min(pages-1,crewPage));
 tx('OWNED HEROES  '+own.length+'/'+CH.length,W/2,184,15,'#ffd23f');
 own.slice(crewPage*12,crewPage*12+12).forEach((id,k)=>{
  const X=14+(k%6)*178,Y=198+Math.floor(k/6)*78,b=bondOf(id),active=crew.slots.includes(id);
  rr(X,Y,166,70,9,'#10243f',active?'#4caf50':'#ffffff35',2);
  fig(X+24,Y+39,{s:.36,f:1,col:CH[id].col,hat:HATS[id],mv:0});
  tx(CH[id].n.slice(0,16),X+45,Y+20,10,'#fff','left');
  tx('Bond '+b.level,X+45,Y+36,9,'#9be79b','left');
  btn(X+45,Y+42,110,20,active?'REMOVE':'ADD TO CREW',()=>{if(active)crew.slots=crew.slots.filter(v=>v!==id);else if(!crew.slots.includes(id)&&crew.slots.length<3){crew.slots[crewSlot]=id;crew.slots=crew.slots.filter(v=>v!==undefined)}saveCrew()},active?'#8e3b3b':crew.slots.length<3?'#2e9e4f':'#455a64',8);
 });
 btn(18,365,70,30,'◀',()=>crewPage=(crewPage+pages-1)%pages,'#455a8c',16);
 tx((crewPage+1)+' / '+pages,W/2,385,11,'#dfe9f5');
 btn(W-88,365,70,30,'▶',()=>crewPage=(crewPage+1)%pages,'#455a8c',16);
 const relics=[['none','No Relic'],['vanguard','Vanguard Crest'],['tideheart','Tideheart Charm'],['compass','Navigator Compass']].filter(r=>r[0]==='none'||frontier.relics.includes(r[0]));
 let cur=relics.findIndex(r=>r[0]===crew.relic);if(cur<0)cur=0;
 btn(W/2-165,408,330,30,'CREW RELIC: '+relics[cur][1]+'  ⇄',()=>{crew.relic=relics[(cur+1)%relics.length][0];saveCrew()},'#5b3d8b',12);
 btn(W/2-100,456,200,38,'BACK TO MODES',()=>{state='select'},'#37474f',15);
};
drawFrontier=function(){
 x.fillStyle='#071426';x.fillRect(0,0,W,H);
 const g=x.createLinearGradient(0,0,0,H);g.addColorStop(0,'#183c62');g.addColorStop(1,'#080d1c');x.fillStyle=g;x.fillRect(0,0,W,H);
 tx('FRONTIER EXPEDITIONS',W/2,32,28,'#ffd23f');
 tx('Choose an island. Each expedition has its own three named boss stages.',W/2,55,12,'#b8d7ee');
 FRONTIER.forEach((q,i)=>{
  const X=22+i*350,Y=82,open=i<=frontier.unlocked;
  rr(X,Y,326,300,16,open?'#102b47':'#101725',open?'#80deea':'#555',3);
  const grad=x.createLinearGradient(X,Y,X+326,Y+145);grad.addColorStop(0,q.sky[0]);grad.addColorStop(1,q.sky[1]);rr(X+12,Y+12,302,104,10,grad);
  tx(['SUN','STORM','ECLIPSE'][i],X+163,Y+72,22,'#fff');
  tx(q.name,X+163,Y+144,16,'#fff');
  tx(open?'UNLOCKED':'CLEAR THE PREVIOUS ISLAND',X+163,Y+170,10,open?'#9be79b':'#9aa');
  q.bosses.forEach((b,k)=>tx((k+1)+'. '+b,X+22,Y+205+k*22,11,'#c9d9e8','left'));
  btn(X+34,Y+252,258,34,open?'START EXPEDITION':'LOCKED',()=>beginFrontier(i),open?'#168bba':'#45505e',13);
  if(frontier.clears[i])tx('CLEARED',X+163,Y+240,9,'#9be79b');
 });
 btn(W/2-105,430,210,42,'BACK TO MODES',()=>state='select','#37474f',16);
};
draw=function(){
 const saved=state;
 if(saved==='glbcrew'||saved==='glbfrontier'||saved==='glbfrontierresult'||saved==='glbraidresult'){
  state='title';priorDraw();state=saved;bt=[];
  if(saved==='glbcrew')drawCrew();
  else if(saved==='glbfrontier')drawFrontier();
  else drawResult(saved==='glbfrontierresult'?'frontier':'raid');
  return;
 }
 priorDraw();
 if(saved==='select'){
  // Replace the old scattered mode controls with one consistent mode panel.
  x.fillStyle='#071426';x.fillRect(0,392,W,148);
  tx('CHOOSE GAME MODE',W/2,407,13,'#ffd23f');
  const modes=[
   ['STORY', 'story','#247a45'],['BOUNTY HUNT','bounty','#087e8b'],['RAID CHALLENGE','raid','#8e44ad'],['EXPLORE ISLANDS','frontier','#087e8b'],
   ['ENDLESS','endless','#455a8c'],['RANKED','rank','#b8860b'],['CHRISTMAS','xmas','#168bba'],['MY CREW','crew','#176b83']
  ];
  modes.forEach((m,i)=>{const col=i%4,row=Math.floor(i/4),X=12+col*267,Y=416+row*55;btn(X,Y,255,46,m[0],()=>modeStart(m[1]),m[2],13)});
 }
};
})();
