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
mkAllies=function(){if(crewActive&&!raidMode){crewInit();return}baseMkAllies()};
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
update=function(){if(state==='glbcrew'||state==='glbfrontier'||state==='glbfrontierresult'||state==='glbraidresult')return;baseUpdate();if(challengeKind&&state==='shop'&&p&&p.bossKills>=3&&!challengeRewarded)finishChallenge()};
function finishChallenge(){
 challengeRewarded=true;crewActive=false;allies=[];raidMode=false;ctl.style.display='none';
 const isFront=frontierIndex>=0;
 if(isFront){frontier.clears[frontierIndex]=Math.max(frontier.clears[frontierIndex]||0,1);frontier.unlocked=Math.min(2,Math.max(frontier.unlocked,frontierIndex+1));const relic=['vanguard','tideheart','compass'][frontierIndex];if(!frontier.relics.includes(relic))frontier.relics.push(relic);saveFrontier();BANK+=60000;SOC.pearls=(SOC.pearls||0)+40;localStorage.setItem('glb_bank',String(BANK));socSave();challengeRewarded=true;state='glbfrontierresult';}
 else{BANK+=100000;SOC.pearls=(SOC.pearls||0)+75;localStorage.setItem('glb_bank',String(BANK));socSave();state='glbraidresult'}
}
function beginFrontier(i){if(i>frontier.unlocked)return;frontierIndex=i;challengeKind='frontier';frontierBoss=0;challengeRewarded=false;newGame(ch,'bossrush');}
function beginRaid(){frontierIndex=-1;challengeKind='raid';challengeRewarded=false;newGame(ch,'bossrush');}
function beginEndless(){frontierIndex=-1;challengeKind='';crewActive=true;newGame(ch,'endless')}
function exitExpansion(){crewActive=false;frontierIndex=-1;challengeKind='';allies=[];state='select';ctl.style.display='none';}
let crewPage=0,crewSlot=0;
function drawCrew(){
 x.fillStyle='#071426';x.fillRect(0,0,W,H);
 const g=x.createLinearGradient(0,0,W,H);g.addColorStop(0,'#143b5b');g.addColorStop(1,'#080f20');x.fillStyle=g;x.fillRect(0,0,W,H);
 tx('CAPTAIN’S CREW',W/2,28,29,'#ffd23f');
 tx('Choose up to 3 owned heroes · companions fight beside you and gain bond levels',W/2,51,12,'#c5d8ea');
 cleanSlots();
 for(let k=0;k<3;k++){
  const X=22+k*346,Y=66,id=crew.slots[k];
  rr(X,Y,330,82,12,'#10243f',crewSlot===k?'#ffd23f':'#ffffff44',crewSlot===k?3:2);
  tx('SLOT '+(k+1),X+14,Y+18,11,'#9be7ff','left');
  if(id!==undefined&&CH[id]){fig(X+48,Y+57,{s:.48,f:1,col:CH[id].col,hat:HATS[id],mv:0});tx(CH[id].n,X+86,Y+38,13,'#fff','left');const b=bondOf(id);tx('Bond Lv '+b.level+' · '+b.xp+'/'+bondNeed(b.level),X+86,Y+59,10,'#9be79b','left')}
  else tx('EMPTY',X+165,Y+49,15,'#9aa');
  btn(X+238,Y+46,78,25,'SELECT',()=>crewSlot=k,crewSlot===k?'#b8860b':'#455a8c',10);
 }
 const own=ownedHeroes(),pages=Math.max(1,Math.ceil(own.length/12));crewPage=Math.max(0,Math.min(pages-1,crewPage));
 tx('OWNED HEROES  '+own.length+'/'+CH.length,W/2,166,14,'#ffd23f');
 own.slice(crewPage*12,crewPage*12+12).forEach((id,k)=>{
  const X=14+(k%6)*178,Y=178+Math.floor(k/6)*68,b=bondOf(id),active=crew.slots.includes(id);
  rr(X,Y,166,62,8,'#10243f',active?'#4caf50':'#ffffff35',2);
  fig(X+22,Y+34,{s:.32,f:1,col:CH[id].col,hat:HATS[id],mv:0});
  tx(CH[id].n.slice(0,15),X+42,Y+17,9,'#fff','left');
  tx('Bond '+b.level,X+42,Y+31,9,'#9be79b','left');
  btn(X+42,Y+37,114,19,active?'REMOVE':'ADD TO CREW',()=>{if(active)crew.slots=crew.slots.filter(v=>v!==id);else if(!crew.slots.includes(id)&&crew.slots.length<3){crew.slots[crewSlot]=id;crew.slots=crew.slots.filter(v=>v!==undefined)}saveCrew()},active?'#8e3b3b':crew.slots.length<3?'#2e9e4f':'#455a64',8);
 });
 btn(18,324,70,30,'◀',()=>crewPage=(crewPage+pages-1)%pages,'#455a8c',16);
 tx((crewPage+1)+' / '+pages,W/2,344,11,'#dfe9f5');
 btn(W-88,324,70,30,'▶',()=>crewPage=(crewPage+1)%pages,'#455a8c',16);
 const relics=[['none','No Relic'],['vanguard','Vanguard Crest'],['tideheart','Tideheart Charm'],['compass','Navigator Compass']].filter(r=>r[0]==='none'||frontier.relics.includes(r[0]));
 let cur=relics.findIndex(r=>r[0]===crew.relic);if(cur<0)cur=0;
 btn(W/2-165,370,330,32,'CREW RELIC: '+relics[cur][1]+'  ⇄',()=>{crew.relic=relics[(cur+1)%relics.length][0];saveCrew()},'#5b3d8b',12);
 btn(W/2-100,424,200,42,'BACK TO MODES',()=>{state='select'},'#37474f',15);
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
function modeStart(mode){
 if(mode==='crew'){crewPage=0;cleanSlots();state='glbcrew';ctl.style.display='none';return}
 if(mode==='frontier'){state='glbfrontier';ctl.style.display='none';return}
 if(mode==='rank'){newGame(ch,'rank');return}
 if(mode==='raid'){beginRaid();return}
 if(mode==='endless'){beginEndless();return}
 if(mode==='bounty'){newGame(ch,'bounty');return}
 if(mode==='xmas'){if(typeof xmasActive==='function'&&xmasActive())newGame(ch,'xmas');else{state='xmas';ctl.style.display='none'}return}
 newGame(ch);
}
const baseDraw=draw;
draw=function(){
 const saved=state;
 const custom=['glbcrew','glbfrontier','glbfrontierresult','glbraidresult'].includes(saved);
 if(custom)state='title';
 baseDraw();
 state=saved;
 if(saved==='glbcrew'){bt=[];drawCrew()}
 else if(saved==='glbfrontier'){bt=[];drawFrontier()}
 else if(saved==='glbfrontierresult'){bt=[];drawResult('frontier')}
 else if(saved==='glbraidresult'){bt=[];drawResult('raid')}
 else if(saved==='select'){
  bt=bt.filter(q=>q.Y<392);
  x.fillStyle='#071426';x.fillRect(0,392,W,108);
  tx('CHOOSE GAME MODE',W/2,402,12,'#ffd23f');
  const modes=[['STORY','story','#247a45'],['BOUNTY HUNT','bounty','#087e8b'],['RAID CHALLENGE','raid','#8e44ad'],['EXPLORE ISLANDS','frontier','#087e8b'],['ENDLESS','endless','#455a8c'],['RANKED','rank','#b8860b'],['CHRISTMAS','xmas','#168bba'],['MY CREW','crew','#176b83']];
  modes.forEach((m,i)=>{const col=i%4,row=Math.floor(i/4),X=12+col*272,Y=410+row*42;btn(X,Y,260,36,m[0],()=>modeStart(m[1]),m[2],12)});
 }
};
const baseCashOut=cashOut;
cashOut=function(){crewActive=false;frontierIndex=-1;challengeKind='';allies=[];baseCashOut()};
window.glbExpansionStatus=function(){return{crew:crew.slots.map(i=>CH[i]?.n),bonds:Object.keys(bonds).length,frontier:frontier.unlocked,relics:frontier.relics.slice()}};
})();

