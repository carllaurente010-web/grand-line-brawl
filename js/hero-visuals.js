/* Grand Line Brawl — Hero Visual Overhaul
   Lightweight procedural character detailing and per-hero combat animation.
   No external images or network assets; keeps the game fully offline. */
(function(){
'use strict';
if(typeof drawPlayer!=='function'||typeof drawAllies!=='function'||typeof CH==='undefined')return;
const baseDrawPlayer=drawPlayer,baseDrawAllies=drawAllies;
const ACCENT=['#f2c94c','#ff5722','#b3e5fc','#ffeb3b','#ffcc80','#e1bee7','#cfd8dc','#b0bec5','#aed581','#80deea'];
function heroDetail(id,X,Y,scale,face,action,ultimate){
 const C=CH[id];if(!C)return;
 const col=C.col||'#78909c',acc=C.acc||ACCENT[id%ACCENT.length],h=HATS[id]||'';
 const bob=Math.sin(t*.11+id*.7)*(action?1.2:2.2),run=action?Math.sin(t*.42+id)*3:Math.sin(t*.08+id)*.7;
 const pulse=.5+.5*Math.sin(t*.16+id);
 x.save();x.translate(X,Y+bob);x.scale(scale*(face<0?-1:1),scale);
 // Layered coat, shoulder armor and chest emblem
 x.fillStyle='rgba(0,0,0,.22)';x.fillRect(-10,-29,20,3);
 x.fillStyle=col;x.beginPath();x.moveTo(-10,-45);x.lineTo(10,-45);x.lineTo(13,-17);x.lineTo(0,-12);x.lineTo(-13,-17);x.closePath();x.fill();
 x.fillStyle=acc;x.globalAlpha=.92;x.beginPath();x.moveTo(-9,-43);x.lineTo(-3,-39);x.lineTo(-5,-20);x.lineTo(-12,-18);x.closePath();x.fill();
 x.beginPath();x.moveTo(9,-43);x.lineTo(3,-39);x.lineTo(5,-20);x.lineTo(12,-18);x.closePath();x.fill();x.globalAlpha=1;
 x.strokeStyle='#ffffff99';x.lineWidth=1.5;x.beginPath();x.moveTo(0,-41);x.lineTo(0,-17);x.stroke();
 // Individual emblem per hero
 x.fillStyle=acc;x.strokeStyle='#fff';x.lineWidth=1;
 const emblem=id%8;
 if(emblem===0){x.beginPath();x.arc(0,-32,4,0,Math.PI*2);x.fill();x.stroke()}
 else if(emblem===1){x.beginPath();x.moveTo(0,-39);x.lineTo(5,-31);x.lineTo(0,-23);x.lineTo(-5,-31);x.closePath();x.fill()}
 else if(emblem===2){x.fillRect(-4,-34,8,5);x.fillRect(-2,-38,4,13)}
 else if(emblem===3){x.beginPath();x.moveTo(-5,-36);x.lineTo(5,-36);x.lineTo(0,-25);x.closePath();x.fill()}
 else if(emblem===4){x.beginPath();x.arc(0,-31,5,0,Math.PI*2);x.stroke();x.beginPath();x.arc(0,-31,2,0,Math.PI*2);x.fill()}
 else if(emblem===5){x.fillRect(-5,-34,10,2);x.fillRect(-3,-38,2,10);x.fillRect(2,-38,2,10)}
 else if(emblem===6){x.beginPath();x.moveTo(-5,-35);x.lineTo(5,-35);x.lineTo(4,-27);x.lineTo(-4,-27);x.closePath();x.fill()}
 else{x.beginPath();x.moveTo(0,-39);x.lineTo(4,-31);x.lineTo(0,-23);x.lineTo(-4,-31);x.closePath();x.stroke()}
 // Shoulder pads and forearm wraps
 x.fillStyle=acc;x.globalAlpha=.85;x.beginPath();x.ellipse(-12,-42,5,4,-.25,0,Math.PI*2);x.fill();x.beginPath();x.ellipse(12,-42,5,4,.25,0,Math.PI*2);x.fill();x.globalAlpha=1;
 x.fillStyle='#171b2a';x.fillRect(-14+run*.25,-32,4,8);x.fillRect(10-run*.25,-32,4,8);
 x.fillStyle=acc;x.fillRect(-14+run*.25,-26,5,2);x.fillRect(9-run*.25,-26,5,2);
 // Belt, buckle, boots and moving coat tails
 x.fillStyle='#241c24';x.fillRect(-11,-19,22,3);x.fillStyle=acc;x.fillRect(-2,-20,4,5);
 x.fillStyle=col;x.beginPath();x.moveTo(-8,-16);x.lineTo(-15,-4+run);x.lineTo(-5,-9);x.closePath();x.fill();
 x.beginPath();x.moveTo(8,-16);x.lineTo(15,-4-run);x.lineTo(5,-9);x.closePath();x.fill();
 x.fillStyle='#202536';x.fillRect(-10,-5,8,5);x.fillRect(2,-5,8,5);
 x.fillStyle=acc;x.fillRect(-10,-2,8,2);x.fillRect(2,-2,8,2);
 // Hero-class silhouette upgrades: armor, robes and fighting wraps are not shared flat coats.
 const style=C.type||'proj';
 if(style==='smash'){
  x.fillStyle='#263238';x.beginPath();x.moveTo(-10,-44);x.lineTo(-17,-49);x.lineTo(-22,-39);x.lineTo(-17,-31);x.lineTo(-10,-34);x.closePath();x.fill();
  x.beginPath();x.moveTo(10,-44);x.lineTo(17,-49);x.lineTo(22,-39);x.lineTo(17,-31);x.lineTo(10,-34);x.closePath();x.fill();
  x.fillStyle=acc;x.strokeStyle='#eceff1';x.lineWidth=1.2;x.fillRect(-17,-45,7,12);x.strokeRect(-17,-45,7,12);x.fillRect(10,-45,7,12);x.strokeRect(10,-45,7,12);
  x.fillStyle='#455a64';x.fillRect(-9,-15,18,5);x.fillStyle=acc;x.fillRect(-8,-14,16,1);
 }else if(style==='slash'){
  x.strokeStyle='#302b35';x.lineWidth=4;x.beginPath();x.moveTo(-9,-43);x.lineTo(9,-20);x.stroke();
  x.strokeStyle=acc;x.lineWidth=1.5;x.beginPath();x.moveTo(-9,-43);x.lineTo(9,-20);x.stroke();
  x.fillStyle='#263238';x.fillRect(-15,-13,5,9);x.fillRect(10,-13,5,9);
  x.fillStyle=acc;x.fillRect(-15,-13,5,2);x.fillRect(10,-13,5,2);
 }else if(style==='proj'){
  x.fillStyle=col;x.beginPath();x.moveTo(-10,-44);x.lineTo(-15,-51);x.lineTo(-3,-47);x.lineTo(0,-39);x.lineTo(3,-47);x.lineTo(15,-51);x.lineTo(10,-44);x.closePath();x.fill();
  x.strokeStyle=acc;x.lineWidth=1.5;x.beginPath();x.moveTo(-7,-42);x.lineTo(0,-34);x.lineTo(7,-42);x.stroke();
  x.fillStyle=acc;x.globalAlpha=.8;x.beginPath();x.arc(0,-27,2.3+ pulse,0,Math.PI*2);x.fill();x.globalAlpha=1;
 }else{
  x.strokeStyle=acc;x.lineWidth=3;x.beginPath();x.moveTo(-12,-40);x.lineTo(-17,-27);x.moveTo(12,-40);x.lineTo(17,-27);x.stroke();
  x.fillStyle='#263238';x.fillRect(-8,-13,16,3);
 }
 // Distinct head silhouettes and small costume hardware for the full roster.
 const hair=id%6;
 x.fillStyle=acc;
 if(hair===0){for(let k=-1;k<=1;k++){x.beginPath();x.moveTo(k*5-3,-59);x.lineTo(k*5,-68-(k===0?5:0));x.lineTo(k*5+4,-59);x.closePath();x.fill()}}
 else if(hair===1){x.beginPath();x.moveTo(-7,-57);x.lineTo(-11,-66);x.lineTo(-2,-62);x.lineTo(3,-69);x.lineTo(5,-59);x.closePath();x.fill()}
 else if(hair===2){x.beginPath();x.moveTo(-6,-58);x.lineTo(-10,-65);x.lineTo(-2,-62);x.lineTo(5,-66);x.lineTo(7,-57);x.closePath();x.fill();x.fillRect(-8,-56,2,7)}
 else if(hair===3){x.beginPath();x.moveTo(-7,-57);x.lineTo(-8,-65);x.lineTo(0,-61);x.lineTo(8,-67);x.lineTo(7,-57);x.closePath();x.fill()}
 else if(hair===4){x.beginPath();x.ellipse(0,-61,8,4,0,Math.PI,Math.PI*2);x.fill();x.fillRect(-8,-61,3,5);x.fillRect(5,-61,3,5)}
 else{x.beginPath();x.moveTo(-7,-58);x.lineTo(-12,-64);x.lineTo(-4,-63);x.lineTo(1,-70);x.lineTo(4,-62);x.lineTo(10,-65);x.lineTo(7,-57);x.closePath();x.fill()}
 // Engraved seams, rivets, knee guards and moving scarf/cape accents.
 x.strokeStyle='#ffffff88';x.lineWidth=.8;x.beginPath();x.moveTo(-8,-17);x.lineTo(-5,-8);x.moveTo(8,-17);x.lineTo(5,-8);x.stroke();
 x.fillStyle=acc;for(const side of[-1,1]){x.beginPath();x.arc(side*13,-40,1.5,0,Math.PI*2);x.fill();x.beginPath();x.arc(side*6,-3,1.4,0,Math.PI*2);x.fill()}
 if(id%4===1||id%4===3){x.fillStyle=acc;x.globalAlpha=.8;x.beginPath();x.moveTo(-8,-18);x.quadraticCurveTo(-22,-10-run,-25,-1-run);x.lineTo(-13,-8);x.closePath();x.fill();x.globalAlpha=1}
 // Face details, eye glow and unique head silhouette accents
 x.fillStyle='#fff1d6';x.fillRect(-5,-59,10,9);x.fillStyle='#20202b';x.fillRect(1,-56,2,2);
 x.fillStyle=acc;x.fillRect(-6,-51,12,2);
 if(h==='horns'||id%11===7){x.fillStyle=acc;x.beginPath();x.moveTo(-7,-62);x.lineTo(-12,-72-pulse*2);x.lineTo(-3,-64);x.fill();x.beginPath();x.moveTo(7,-62);x.lineTo(12,-72-pulse*2);x.lineTo(3,-64);x.fill()}
 if(h==='halo'||id%13===5){x.strokeStyle=acc;x.lineWidth=2;x.beginPath();x.ellipse(0,-72,12,3,Math.sin(t*.03)*.12,0,Math.PI*2);x.stroke()}
 if(h==='witch'||id%9===8){x.fillStyle=col;x.beginPath();x.moveTo(-10,-62);x.lineTo(0,-82);x.lineTo(10,-62);x.closePath();x.fill();x.strokeStyle=acc;x.lineWidth=2;x.stroke()}
 // Pick a real held weapon from each hero's identity and combat description.
 const identity=((C.n||'')+' '+(C.tag||'')+' '+(C.desc||'')).toLowerCase();
 let weapon='fist';
 // Gum Captain is a punch-only rubber fighter, never equip a spear or bow.
 if(id===0)weapon='fist';
 if(/archer|bow|ranger/.test(identity))weapon='bow';
 else if(/gun|rifle|sharpshoot|pistol|sniper|dead eye/.test(identity))weapon='gun';
 else if(/spear|lance|trident|polearm|halberd/.test(identity)||id===16||id===18)weapon='spear';
 else if(/hammer|bulwark|smash|maul/.test(identity)||C.type==='smash')weapon='hammer';
 else if(/twin blade|dual blade|blade dancer|sword|ronin|assassin|katana|blade/.test(identity)||C.type==='slash')weapon='sword';
 else if(/mage|witch|sage|wizard|caster|cosmo|chrono|gravity|star wanderer|venom|tide caller/.test(identity))weapon='staff';
 else if(C.type==='proj')weapon='focus';
 else if(C.type==='stretch')weapon='fist';

 // Luminous weapon tint is tied to each hero's own accent, not a shared sprite.
 const swing=action?Math.sin(t*.42+id*.37):0,wind=ultimate?1:action?1:0;
 x.save();x.translate(13,-36);x.rotate(action?-.72+Math.sin(t*.4+id)*.16:Math.sin(t*.06+id)*.06);
 x.lineCap='round';x.lineJoin='round';
 if(weapon==='sword'){
  x.strokeStyle='#5d4037';x.lineWidth=4;x.beginPath();x.moveTo(0,2);x.lineTo(0,-12);x.stroke();
  x.fillStyle=acc;x.fillRect(-5,-15,10,3);x.strokeStyle='#f5f5f5';x.lineWidth=3;x.beginPath();x.moveTo(0,-15);x.lineTo(3,-48);x.stroke();x.strokeStyle=acc;x.lineWidth=1.5;x.beginPath();x.moveTo(2,-17);x.lineTo(5,-47);x.stroke();
 }else if(weapon==='bow'){
  x.strokeStyle='#8d6e63';x.lineWidth=3;x.beginPath();x.moveTo(0,-3);x.quadraticCurveTo(19,-25+wind*3,0,-51);x.stroke();
  x.strokeStyle='#fff';x.lineWidth=1.2;x.beginPath();x.moveTo(0,-3);x.lineTo(0,-51);x.stroke();
  if(action||ultimate){x.strokeStyle=acc;x.lineWidth=2;x.beginPath();x.moveTo(0,-27);x.lineTo(-13,-27);x.stroke();x.fillStyle=acc;x.beginPath();x.moveTo(-18,-27);x.lineTo(-10,-31);x.lineTo(-10,-23);x.closePath();x.fill()}
 }else if(weapon==='gun'){
  x.fillStyle='#303744';x.fillRect(-2,-29,8,22);x.fillRect(2,-40,17,10);x.fillStyle=acc;x.fillRect(15,-38,8,5);
  if(action||ultimate){x.globalAlpha=.65;x.fillStyle=acc;x.beginPath();x.moveTo(23,-38);x.lineTo(35,-44);x.lineTo(32,-34);x.closePath();x.fill();x.globalAlpha=1}
 }else if(weapon==='spear'){
  x.strokeStyle='#6d4c41';x.lineWidth=4;x.beginPath();x.moveTo(0,5);x.lineTo(4,-53);x.stroke();
  x.fillStyle=acc;x.beginPath();x.moveTo(4,-66);x.lineTo(-3,-51);x.lineTo(10,-53);x.closePath();x.fill();x.strokeStyle='#fff';x.lineWidth=1;x.stroke();
  if(action||ultimate){x.strokeStyle=acc;x.globalAlpha=.55;x.lineWidth=5;x.beginPath();x.moveTo(4,-48);x.lineTo(4,-73);x.stroke();x.globalAlpha=1}
 }else if(weapon==='hammer'){
  x.strokeStyle='#795548';x.lineWidth=5;x.beginPath();x.moveTo(0,0);x.lineTo(5,-38);x.stroke();x.fillStyle='#90a4ae';x.fillRect(-5,-49,23,17);x.strokeStyle=acc;x.lineWidth=2;x.strokeRect(-5,-49,23,17);
 }else if(weapon==='staff'||weapon==='focus'){
  x.strokeStyle='#795548';x.lineWidth=4;x.beginPath();x.moveTo(0,3);x.lineTo(3,-48);x.stroke();x.shadowColor=acc;x.shadowBlur=9;x.fillStyle=acc;x.beginPath();x.arc(4,-53,7+(action?2:0),0,Math.PI*2);x.fill();x.shadowBlur=0;
  if(action||ultimate){x.strokeStyle='#fff';x.lineWidth=1.5;x.beginPath();x.arc(4,-53,12+pulse*3,0,Math.PI*2);x.stroke()}
 }else{
  // Fist fighters still visibly use their signature power as an extended striking weapon.
  x.strokeStyle=acc;x.lineWidth=9;x.beginPath();x.moveTo(0,-4);x.lineTo(action?28:13,-22);x.stroke();x.fillStyle='#ffe0bd';x.beginPath();x.arc(action?28:13,-22,6,0,Math.PI*2);x.fill();
 }
 x.restore();
 // Weapon-specific skill choreography for every hero: swing, thrust, draw/release or cast.
 if(action||ultimate){
  x.save();x.translate(0,-34);
  const reach=ultimate?1.55:1;
  x.globalAlpha=ultimate?.9:.65+pulse*.2;x.strokeStyle=acc;x.lineWidth=ultimate?4:2.5;
  if(weapon==='sword'){for(let k=0;k<(ultimate?3:1);k++){x.beginPath();x.arc(0,0,(27+k*8)*reach,-1.2+k*.35,1.05+k*.35);x.stroke()}}
  else if(weapon==='bow'){x.beginPath();x.ellipse(19,-3,12*reach,25*reach,-.15, -1.25,1.25);x.stroke();if(ultimate){x.strokeStyle='#fff';x.beginPath();x.moveTo(2,-3);x.lineTo(75,-3);x.stroke()}}
  else if(weapon==='gun'){for(let k=0;k<(ultimate?5:2);k++){x.beginPath();x.moveTo(15,-4+k*3);x.lineTo((ultimate?85:42),-4+k*3);x.stroke()}}
  else if(weapon==='spear'){x.beginPath();x.moveTo(8,-2);x.lineTo((ultimate?88:52),-12);x.stroke();x.beginPath();x.moveTo((ultimate?88:52),-12);x.lineTo((ultimate?70:40),-20);x.lineTo((ultimate?70:40),-4);x.stroke()}
  else if(weapon==='hammer'){x.beginPath();x.arc(0,-5,35*reach,.15,Math.PI-.15);x.stroke();x.beginPath();x.moveTo(-20,8);x.lineTo(20,8);x.stroke()}
  else{x.beginPath();x.arc(0,0,24*reach,-Math.PI,Math.PI);x.stroke();x.beginPath();x.moveTo(0,-5);x.lineTo(0,-65*reach);x.stroke()}
  if(ultimate){x.strokeStyle='#fff';x.lineWidth=2;x.beginPath();x.arc(0,0,42+pulse*7,0,Math.PI*2);x.stroke()}
  x.restore();
 }
 x.restore();
}
drawPlayer=function(){
 baseDrawPlayer();
 if(typeof p==='undefined'||!p)return;
 const moving=!!(keys['a']||keys['d']||keys['arrowleft']||keys['arrowright']);
 if(ch!==0)heroDetail(ch,p.x,p.y-2,1,p.face,moving||p.atk>0,p.ult>0);
};
drawAllies=function(){
 baseDrawAllies();
 if(!Array.isArray(allies))return;
 allies.forEach(a=>{if(a&&Number.isInteger(a.hero))heroDetail(a.hero,a.x,a.y-2,.92,a.face,a.cd<8||a.swing>0,false)});
};
window.glbHeroVisualsReady=true;
})();