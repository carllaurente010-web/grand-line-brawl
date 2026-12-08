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
 // Face details, eye glow and unique head silhouette accents
 x.fillStyle='#fff1d6';x.fillRect(-5,-59,10,9);x.fillStyle='#20202b';x.fillRect(1,-56,2,2);
 x.fillStyle=acc;x.fillRect(-6,-51,12,2);
 if(h==='horns'||id%11===7){x.fillStyle=acc;x.beginPath();x.moveTo(-7,-62);x.lineTo(-12,-72-pulse*2);x.lineTo(-3,-64);x.fill();x.beginPath();x.moveTo(7,-62);x.lineTo(12,-72-pulse*2);x.lineTo(3,-64);x.fill()}
 if(h==='halo'||id%13===5){x.strokeStyle=acc;x.lineWidth=2;x.beginPath();x.ellipse(0,-72,12,3,Math.sin(t*.03)*.12,0,Math.PI*2);x.stroke()}
 if(h==='witch'||id%9===8){x.fillStyle=col;x.beginPath();x.moveTo(-10,-62);x.lineTo(0,-82);x.lineTo(10,-62);x.closePath();x.fill();x.strokeStyle=acc;x.lineWidth=2;x.stroke()}
 // Signature weapon/energy silhouette based on combat class and hero index
 const weapon=C.type||'slash';x.save();x.translate(13,-36);x.rotate(action?-.65+Math.sin(t*.4+id)*.12:Math.sin(t*.06+id)*.08);
 if(weapon==='slash'||weapon==='smash'||id%5===0){
  x.strokeStyle='#493b37';x.lineWidth=3;x.beginPath();x.moveTo(0,0);x.lineTo(2,-19);x.stroke();
  x.fillStyle=acc;x.beginPath();x.moveTo(-1,-18);x.lineTo(5,-39);x.lineTo(8,-17);x.closePath();x.fill();x.strokeStyle='#fff';x.lineWidth=1;x.stroke();
 }else if(weapon==='proj'){
  x.fillStyle=acc;x.beginPath();x.arc(3,-12,4+pulse*1.2,0,Math.PI*2);x.fill();x.strokeStyle='#fff';x.lineWidth=1;x.beginPath();x.arc(3,-12,7+pulse*2,0,Math.PI*2);x.stroke();
 }else{
  x.strokeStyle=acc;x.lineWidth=3;x.beginPath();x.moveTo(0,-2);x.lineTo(4,-24);x.stroke();x.fillStyle=acc;x.fillRect(0,-27,8,5);
 }
 x.restore();
 // Per-hero combat motion accents, throttled to simple canvas strokes
 if(action||ultimate){
  x.globalAlpha=ultimate?.8:.45+pulse*.25;x.strokeStyle=acc;x.lineWidth=ultimate?3:2;
  x.beginPath();x.ellipse(0,-34,20+(ultimate?10:0),30+(ultimate?10:0),0,-1.1,1.1);x.stroke();
  if(ultimate){x.strokeStyle='#fff';x.lineWidth=2;x.beginPath();x.arc(0,-36,34+pulse*5,-t*.12,t*.12+Math.PI*2);x.stroke()}
 }
 x.restore();
}
drawPlayer=function(){
 baseDrawPlayer();
 if(typeof p==='undefined'||!p)return;
 const moving=!!(keys['a']||keys['d']||keys['arrowleft']||keys['arrowright']);
 heroDetail(ch,p.x,p.y-2,1,p.face,moving||p.atk>0,p.ult>0);
};
drawAllies=function(){
 baseDrawAllies();
 if(!Array.isArray(allies))return;
 allies.forEach(a=>{if(a&&Number.isInteger(a.hero))heroDetail(a.hero,a.x,a.y-2,.92,a.face,a.cd<8||a.swing>0,false)});
};
window.glbHeroVisualsReady=true;
})();