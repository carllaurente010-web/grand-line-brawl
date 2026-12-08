/* Global mastery bridge: queues XP until the mastery module loads. */
window.__glbMasteryQueue=window.__glbMasteryQueue||[];
var addHeroMastery = window.addHeroMastery || function(id,xp){window.__glbMasteryQueue.push([id,Number(xp)||0]);};
window.addHeroMastery=addHeroMastery;

let lastTs=0,accT=0,lastDr=0,drAvg=16.7,lowCnt=0,lowFx=false,sfxN=0,lastRender=0;
/* Embedded from js/game.js */
/* Optional account login + isolated per-account local profiles and owner-only cloud saves. */
let glbAuthClient=null,glbAuthUser=null,glbSyncTimer=0,glbSyncBusy=false,glbAccountReady=false,glbSyncApproved=false,glbProfileSwitchBusy=false;
const glbAccountPanel=()=>document.getElementById('accountPanel');
function glbAccountStatus(msg){const n=document.getElementById('accountStatus');if(n)n.textContent=msg}
function glbAccountOpen(){const n=glbAccountPanel();if(n)n.style.display='flex';glbRefreshAccount()}
function glbAccountClose(){const n=glbAccountPanel();if(n)n.style.display='none'}
function glbIsGameSaveKey(k){return typeof k==='string'&&k.startsWith('glb_')&&k!=='glb_backup'&&k!=='glb_active_profile'&&!k.startsWith('glb_profile_data_')&&!k.startsWith('glb_cloud_seen_')}
function glbLocalSaveSnapshot(){const storage={};try{for(let i=0;i<localStorage.length;i++){const k=localStorage.key(i);if(glbIsGameSaveKey(k))storage[k]=localStorage.getItem(k)}}catch(e){}return {version:1,updatedAt:new Date().toISOString(),storage}}
function glbApplyLocalSnapshot(snapshot){const st=snapshot&&snapshot.storage&&typeof snapshot.storage==='object'?snapshot.storage:{};Object.keys(st).forEach(k=>{if(glbIsGameSaveKey(k))localStorage.setItem(k,String(st[k]))});}
function glbSwitchProfile(nextProfile){
 if(!nextProfile||glbProfileSwitchBusy)return false;
 const current=localStorage.getItem('glb_active_profile')||'guest';
 if(current===nextProfile)return true;
 glbProfileSwitchBusy=true;
 try{
  const currentSnapshot=glbLocalSaveSnapshot();
  const currentProfileKey='glb_profile_data_'+current;
  const nextProfileKey='glb_profile_data_'+nextProfile;
  localStorage.setItem(currentProfileKey,JSON.stringify(currentSnapshot));
  let nextSnapshot=null;try{nextSnapshot=JSON.parse(localStorage.getItem(nextProfileKey)||'null')}catch(e){}
  // One-time migration: if this device has never had a save for the account,
  // move the legacy guest save into that account instead of leaving a duplicate
  // that would make the same heroes/pets appear again after logout.
  if(current==='guest'&&nextProfile.startsWith('user_')&&!nextSnapshot&&currentSnapshot&&currentSnapshot.storage&&Object.keys(currentSnapshot.storage).length){
   nextSnapshot=currentSnapshot;
   localStorage.setItem(nextProfileKey,JSON.stringify(nextSnapshot));
   localStorage.removeItem(currentProfileKey);
  }
  const remove=[];for(let i=0;i<localStorage.length;i++){const k=localStorage.key(i);if(glbIsGameSaveKey(k))remove.push(k)}
  remove.forEach(k=>localStorage.removeItem(k));
  if(nextSnapshot)glbApplyLocalSnapshot(nextSnapshot);
  localStorage.setItem('glb_active_profile',nextProfile);
  if(typeof saveGameBackup==='function')saveGameBackup();
  glbSyncApproved=false;
  return true;
 }catch(e){glbAccountStatus('Could not switch save profile: '+(e.message||'storage error'));return false}
 finally{glbProfileSwitchBusy=false}
}
function glbHandleAuthSession(session){
 const nextUser=session?.user||null;
 const nextProfile=nextUser?'user_'+nextUser.id:'guest';
 const previousProfile=localStorage.getItem('glb_active_profile')||'guest';
 if(!glbSwitchProfile(nextProfile))return;
 glbAuthUser=nextUser;
 glbRefreshAccount();
 if(previousProfile!==nextProfile){
  glbAccountStatus('Save profile switched. Reloading game data…');
  setTimeout(()=>location.reload(),0);
  return;
 }
 if(glbAuthUser)glbAccountStatus('Signed in as '+glbAuthUser.email+'. This account has its own save. Upload or restore to sync cloud progress.');
 else glbAccountStatus('Logged out. Guest progress loaded. Your account save stays separate.');
}
function glbCloudMarkerKey(){return 'glb_cloud_seen_'+(glbAuthUser?.id||'guest')}
function glbReadCloudMarker(){try{return JSON.parse(localStorage.getItem(glbCloudMarkerKey())||'null')}catch(e){return null}}
function glbRememberCloudVersion(row){if(!row)return;try{localStorage.setItem(glbCloudMarkerKey(),JSON.stringify({version:Number(row.save_version),updatedAt:row.updated_at||null}))}catch(e){}}
function glbFormatCloudTime(value){if(!value)return 'unknown time';const d=new Date(value);return Number.isNaN(d.getTime())?'unknown time':d.toLocaleString()}
function glbReplaceLocalWithCloudSnapshot(snapshot){const remove=[];for(let i=0;i<localStorage.length;i++){const k=localStorage.key(i);if(glbIsGameSaveKey(k))remove.push(k)}remove.forEach(k=>localStorage.removeItem(k));glbApplyLocalSnapshot(snapshot);if(typeof saveGameBackup==='function')saveGameBackup()}
async function glbUploadCloudSave(){
 if(!glbAuthClient||!glbAuthUser||glbSyncBusy)return false;
 glbSyncBusy=true;
 try{
  const save_data=glbLocalSaveSnapshot();
  const table=glbAuthClient.from('player_saves');
  const {data:cloud,error:readError}=await table.select('save_version,updated_at').eq('user_id',glbAuthUser.id).maybeSingle();
  if(readError)throw readError;
  let saved;
  if(cloud){
   const marker=glbReadCloudMarker();
   if(!marker||Number(marker.version)!==Number(cloud.save_version)){
    glbAccountStatus('Cloud save changed or is new on this device. Restore it first to avoid overwriting newer progress.');
    return false;
   }
   const {data,error}=await table.update({save_data}).eq('user_id',glbAuthUser.id).eq('save_version',cloud.save_version).select('save_version,updated_at').maybeSingle();
   if(error)throw error;
   if(!data){glbAccountStatus('Save conflict detected. Another device updated the cloud save. Restore the latest save before uploading.');return false}
   saved=data;
  }else{
   const {data,error}=await table.insert({user_id:glbAuthUser.id,save_data}).select('save_version,updated_at').single();
   if(error){if(error.code==='23505'){glbAccountStatus('A cloud save was created on another device. Restore it before uploading.');return false}throw error}
   saved=data;
  }
  glbRememberCloudVersion(saved);
  glbSyncApproved=true;
  glbAccountStatus('Cloud save complete ✓ Last saved '+glbFormatCloudTime(saved.updated_at));
  return true;
 }catch(e){glbAccountStatus('Cloud save failed. Will retry when connection is available. '+(e.message||''));return false}
 finally{glbSyncBusy=false}
}
async function glbRestoreCloudSave(){
 if(!glbAuthClient||!glbAuthUser)return;
 glbAccountStatus('Checking this account cloud save…');
 try{
  const {data,error}=await glbAuthClient.from('player_saves').select('save_data,updated_at,save_version').eq('user_id',glbAuthUser.id).maybeSingle();
  if(error)throw error;
  if(!data||!data.save_data||!data.save_data.storage){glbAccountStatus('No cloud save found for this account. Upload this device first.');return}
  if(!confirm('Restore the cloud save from '+glbFormatCloudTime(data.updated_at)+'? This replaces only this account progress on this device.'))return;
  glbReplaceLocalWithCloudSnapshot(data.save_data);
  glbRememberCloudVersion(data);
  glbSyncApproved=true;
  glbAccountStatus('Cloud save restored ✓ Last cloud save '+glbFormatCloudTime(data.updated_at)+'. Reloading…');
  setTimeout(()=>location.reload(),500);
 }catch(e){glbAccountStatus('Restore failed: '+(e.message||'Check database setup'))}
}
async function glbRestoreCloudBackup(){
 if(!glbAuthClient||!glbAuthUser)return;
 try{
  glbAccountStatus('Loading recent cloud backups…');
  const {data:rows,error}=await glbAuthClient.from('player_save_versions').select('id,save_version,created_at').eq('user_id',glbAuthUser.id).order('created_at',{ascending:false}).limit(10);
  if(error)throw error;
  if(!rows||!rows.length){glbAccountStatus('No older cloud backups yet. Backups appear after a cloud save is updated.');return}
  const choices=rows.map(r=>'Backup #'+r.save_version+' • '+glbFormatCloudTime(r.created_at)+' (ID '+r.id+')').join('\n');
  const selected=prompt('Recent cloud backups (enter the ID to restore):\n'+choices,String(rows[0].id));
  if(selected===null)return;
  const backup=rows.find(r=>String(r.id)===selected.trim());
  if(!backup){glbAccountStatus('That backup ID was not in the list.');return}
  if(!confirm('Restore backup #'+backup.save_version+' to this device? Your current cloud save will remain unchanged.'))return;
  const [{data:version,error:backupError},{data:current,error:currentError}]=await Promise.all([
   glbAuthClient.from('player_save_versions').select('save_data').eq('id',backup.id).eq('user_id',glbAuthUser.id).single(),
   glbAuthClient.from('player_saves').select('save_version,updated_at').eq('user_id',glbAuthUser.id).maybeSingle()
  ]);
  if(backupError)throw backupError;if(currentError)throw currentError;
  if(!version||!version.save_data)throw new Error('Backup data is unavailable');
  glbReplaceLocalWithCloudSnapshot(version.save_data);
  glbRememberCloudVersion(current);
  glbSyncApproved=false;
  glbAccountStatus('Older backup restored locally. Cloud remains unchanged. Upload manually if you want to replace the current cloud save. Reloading…');
  setTimeout(()=>location.reload(),500);
 }catch(e){glbAccountStatus('Backup restore failed: '+(e.message||'Check database setup'))}
}
function glbRefreshAccount(){
 const signOut=document.getElementById('accountSignOut'),cloud=document.getElementById('cloudActions'),signIn=document.getElementById('accountSignIn'),signUp=document.getElementById('accountSignUp');
 if(signOut)signOut.style.display=glbAuthUser?'inline-block':'none';if(cloud)cloud.style.display=glbAuthUser?'block':'none';
 if(signIn)signIn.style.display=glbAuthUser?'none':'inline-block';if(signUp)signUp.style.display=glbAuthUser?'none':'inline-block';
}
async function glbInitAccount(){
 try{
  if(!/^https?:$/.test(location.protocol)){glbAccountStatus('Offline local mode · cloud sign-in is available on the hosted version');return}
  const cfgRes=await fetch('/api/account-config',{cache:'no-store'});if(!cfgRes.ok)throw new Error('Account service is not configured yet');
  const cfg=await cfgRes.json();if(!cfg.supabaseUrl||!cfg.supabaseAnonKey||!window.supabase)throw new Error('Missing Supabase settings');
  glbAuthClient=window.supabase.createClient(cfg.supabaseUrl,cfg.supabaseAnonKey);
  const {data}=await glbAuthClient.auth.getSession();
  glbHandleAuthSession(data.session);
  glbAuthClient.auth.onAuthStateChange((_event,session)=>{setTimeout(()=>glbHandleAuthSession(session),0)});
  glbAccountReady=true;
  if(!glbSyncTimer)glbSyncTimer=setInterval(()=>{if(glbAuthUser&&glbSyncApproved&&!document.hidden&&navigator.onLine)glbUploadCloudSave()},20000);
  window.addEventListener('online',()=>{if(glbAuthUser){glbAccountStatus('Connection restored. Checking cloud save…');if(glbSyncApproved)glbUploadCloudSave()}});
  document.addEventListener('visibilitychange',()=>{if(!document.hidden&&glbAuthUser&&glbSyncApproved&&navigator.onLine)glbUploadCloudSave()});
 }catch(e){glbAccountStatus('Account setup needed: check Supabase URL, publishable key and database SQL. Offline mode still works.')}
}
async function glbAccountAction(kind){
 const email=(document.getElementById('accountEmail').value||'').trim(),password=document.getElementById('accountPassword').value||'';
 if(!glbAuthClient){glbAccountStatus('Account service is not configured yet.');return}
 if(!email){glbAccountStatus('Enter your email address.');return}
 try{
  glbAccountStatus('Please wait…');let result;
  if(kind==='signup'){if(password.length<10||!/[a-z]/.test(password)||!/[A-Z]/.test(password)||!/[0-9]/.test(password)){glbAccountStatus('Use at least 10 characters with uppercase, lowercase and a number.');return}result=await glbAuthClient.auth.signUp({email,password})}
  else if(kind==='signin'){result=await glbAuthClient.auth.signInWithPassword({email,password})}
  else {result=await glbAuthClient.auth.resetPasswordForEmail(email,{redirectTo:location.origin});}
  if(result.error)throw result.error;
  if(kind==='reset'){glbAccountStatus('Password reset email sent if that address has an account.');return}
  if(kind==='signup'&&!result.data?.session){glbAccountStatus('Check your email to confirm your account, then log in.');return}
  if(result.data?.session)glbHandleAuthSession(result.data.session);
 }catch(e){glbAccountStatus(e.message||'Account action failed')}
}
document.getElementById('accountSignIn').addEventListener('click',()=>glbAccountAction('signin'));
document.getElementById('accountSignUp').addEventListener('click',()=>glbAccountAction('signup'));
document.getElementById('accountReset').addEventListener('click',()=>glbAccountAction('reset'));
document.getElementById('accountSignOut').addEventListener('click',async()=>{if(glbAuthClient){const {error}=await glbAuthClient.auth.signOut();if(error)glbAccountStatus(error.message)}});
document.getElementById('accountUpload').addEventListener('click',glbUploadCloudSave);
document.getElementById('accountRestore').addEventListener('click',glbRestoreCloudSave);
document.getElementById('accountBackups').addEventListener('click',glbRestoreCloudBackup);
document.getElementById('accountClose').addEventListener('click',glbAccountClose);
document.getElementById('accountPanel').addEventListener('click',e=>{if(e.target.id==='accountPanel')glbAccountClose()});
glbInitAccount();

function closeWhatsNew(){const n=document.getElementById('news');if(n)n.style.display='none';try{localStorage.setItem('glb_whats_new_v6','1')}catch(e){}}try{if(localStorage.getItem('glb_whats_new_v5')==='1')document.getElementById('news').style.display='none'}catch(e){}var TXC=new Map(),TXM=document.createElement('canvas').getContext('2d');
(function(){try{localStorage.setItem('_t','1');localStorage.removeItem('_t')}catch(e){const m={};try{Object.defineProperty(window,'localStorage',{value:{getItem:k=>(k in m?m[k]:null),setItem:(k,v)=>{m[k]=String(v)},removeItem:k=>{delete m[k]}}})}catch(e2){}}})();
function jpar(k,d){try{const v=JSON.parse(localStorage.getItem(k));return v==null?d:v}catch(e){return d}}
function restoreGameBackup(){try{const b=JSON.parse(localStorage.getItem('glb_backup')||'{}');for(const k in b){if(glbIsGameSaveKey(k)&&localStorage.getItem(k)===null)localStorage.setItem(k,String(b[k]))}}catch(e){}}
function saveGameBackup(){try{const b={};for(let i=0;i<localStorage.length;i++){const k=localStorage.key(i);if(glbIsGameSaveKey(k))b[k]=localStorage.getItem(k)}localStorage.setItem('glb_backup',JSON.stringify(b))}catch(e){}}
restoreGameBackup();
const c=document.getElementById('c'),x=c.getContext('2d'),ctl=document.getElementById('ctl');
/* Guard Canvas arc calls: invalid or negative radii are ignored instead of crashing the render loop. */
(function(){const nativeArc=CanvasRenderingContext2D.prototype.arc;CanvasRenderingContext2D.prototype.arc=function(a,b,r,start,end,ccw){if(![a,b,r,start,end].every(Number.isFinite)||r<0)return this;return nativeArc.call(this,a,b,r,start,end,ccw)}})();
const W=1100,H=500,G=420,OX=(1100-900)/2;
const QS=[{n:'ECO',res:.75,glow:0,weather:0,vig:0,rays:0,trail:0,shim:0,st:0},{n:'LOW',res:.9,glow:0,weather:0,vig:0,rays:0,trail:0,shim:0,st:0},{n:'MEDIUM',res:1.2,glow:1,weather:24,vig:1,rays:0,trail:0,shim:0,st:1},{n:'HIGH',res:1.65,glow:1,weather:60,vig:1,rays:1,trail:1,shim:0,st:1},{n:'ULTRA',res:2.2,glow:1,weather:110,vig:1,rays:1,trail:1,shim:1,st:1}];
const isWeakDev=(navigator.hardwareConcurrency||8)<=4||(navigator.deviceMemory||4)<=2||(/Android|iPhone|iPad|Mobile/i.test(navigator.userAgent||'')&&(navigator.deviceMemory||4)<=4);
let QI=(()=>{const v=parseInt(localStorage.getItem('glb_q'));if(v>=0&&v<QS.length)return v;return isWeakDev?1:2})(),QL=QS[QI],RK=1,BGC=null,bgKey='';
let FPS_CAP=(()=>{const v=localStorage.getItem('glb_fps');if(v==='30'||v==='60'||v==='auto')return v;return isWeakDev?'30':'auto'})(),auto30=false,SHOW_FPS=localStorage.getItem('glb_sfps')!=='0';
let BATTLE_SPEED=(()=>{const v=+localStorage.getItem('glb_battle_speed');return Number.isInteger(v)&&v>=1&&v<=20?v:1})();
const BATTLE_SPEED_STEPS=[1,2,3,4,5,8,10,12,15,20];
function toggleBattleSpeed(){const i=BATTLE_SPEED_STEPS.indexOf(BATTLE_SPEED);BATTLE_SPEED=BATTLE_SPEED_STEPS[(i+1)%BATTLE_SPEED_STEPS.length];try{localStorage.setItem('glb_battle_speed',String(BATTLE_SPEED))}catch(e){}toasts.push({n:BATTLE_SPEED+'X BATTLE SPEED',d:BATTLE_SPEED===1?'Normal battle speed':BATTLE_SPEED+' times faster battle simulation',l:150,ic:'⚡'})}
function is30FPS(){return FPS_CAP==='30'||(FPS_CAP==='auto'&&(QI<=1||auto30))}
function cycleFPS(){const o=['30','60','auto'];FPS_CAP=o[(o.indexOf(FPS_CAP)+1)%o.length];if(FPS_CAP!=='auto')auto30=false;try{localStorage.setItem('glb_fps',FPS_CAP)}catch(e){}if(mTimer){clearInterval(mTimer);mTimer=setInterval(musTick,is30FPS()?65:40)}}
function fpsLabel(){return FPS_CAP==='auto'?(is30FPS()?'AUTO (30)':'AUTO (60)'):FPS_CAP+' FPS'}
function applyRes(){document.body.classList.toggle('low-gfx',QI<=1);const s0=Math.min(innerWidth/W,innerHeight/H),dpr=window.devicePixelRatio||1;let k=Math.max(QL.res<=1?QL.res:0.85,Math.min(dpr*s0,QL.res));k=Math.round(k*20)/20;const nw=Math.max(440,Math.round(W*k)),nh=Math.max(200,Math.round(H*k));if(c.width!==nw||c.height!==nh){c.width=nw;c.height=nh}RK=c.width/W;bgKey='';TXC.clear()}
function setQ(i){QI=((i%QS.length)+QS.length)%QS.length;QL=QS[QI];try{localStorage.setItem('glb_q',QI)}catch(e){}applyRes()}
if(!CanvasRenderingContext2D.prototype.roundRect)CanvasRenderingContext2D.prototype.roundRect=function(X,Y,w,h,r){r=Math.min(r,w/2,h/2);this.moveTo(X+r,Y);this.arcTo(X+w,Y,X+w,Y+h,r);this.arcTo(X+w,Y+h,X,Y+h,r);this.arcTo(X,Y+h,X,Y,r);this.arcTo(X,Y,X+w,Y,r);this.closePath()};
function fit(){const s=Math.min(innerWidth/W,innerHeight/H);c.style.width=W*s+'px';c.style.height=H*s+'px';applyRes()}
addEventListener('resize',fit,{passive:true});addEventListener('orientationchange',fit,{passive:true});if(window.visualViewport)window.visualViewport.addEventListener('resize',fit,{passive:true});fit();
const keys={};
// Mobile hero selector navigation: swipe anywhere across the roster to change pages.
let heroSwipeStart=null,heroSwipeUsed=false;
c.style.touchAction='pan-y';
c.addEventListener('pointerdown',e=>{if(state!=='select'||e.pointerType==='mouse')return;heroSwipeStart={x:e.clientX,y:e.clientY};heroSwipeUsed=false},{passive:true});
c.addEventListener('pointerup',e=>{if(state!=='select'||!heroSwipeStart)return;const dx=e.clientX-heroSwipeStart.x,dy=e.clientY-heroSwipeStart.y;heroSwipeStart=null;if(Math.abs(dx)>45&&Math.abs(dx)>Math.abs(dy)*1.2){const total=Math.max(1,Math.ceil(CH.filter((h,i)=>!selOwn||heroOwned(i)).length/6));selPage=(selPage+(dx<0?1:total-1))%total;heroSwipeUsed=true;e.preventDefault()}},{passive:false});
c.addEventListener('pointercancel',()=>{heroSwipeStart=null},{passive:true});
function clearKeys(){Object.keys(keys).forEach(k=>keys[k]=false);document.querySelectorAll('.b').forEach(b=>b.classList.remove('on'))}
addEventListener('keydown',e=>{if(e.target&&e.target.tagName==='INPUT')return;const k=e.key.toLowerCase();keys[k]=true;if(k==='p'||k==='escape')togglePause();if(k==='m'){MUTE=!MUTE;localStorage.setItem('glb_mute',MUTE?'1':'0')}if(k>='1'&&k<='5'){BATTLE_SPEED=+k;try{localStorage.setItem('glb_battle_speed',String(BATTLE_SPEED))}catch(e){}toasts.push({n:BATTLE_SPEED+'X BATTLE SPEED',d:'Battle speed set to '+BATTLE_SPEED+'x',l:120,ic:'⚡'})}if(k==='q'&&state==='play'&&!paused)nextPot();if(k==='r'&&state==='play'&&!paused)keys['h']=true;if(k==='enter'&&state!=='play')kbEnter();if([' ','arrowup','arrowdown'].includes(k))e.preventDefault()});
addEventListener('keyup',e=>{if(e.target&&e.target.tagName==='INPUT')return;const k=e.key.toLowerCase();keys[k]=false;if(k==='r')keys['h']=false});
document.querySelectorAll('.b').forEach(b=>{const k=b.dataset.k;
 const on=e=>{e.preventDefault();keys[k]=true;b.classList.add('on');try{b.setPointerCapture(e.pointerId)}catch(_){}if(VIB&&navigator.vibrate&&'jkwlh'.includes(k))navigator.vibrate(8)};
 const off=e=>{e.preventDefault();keys[k]=false;b.classList.remove('on');if(k==='a'||k==='d'){keys.a=false;keys.d=false;document.getElementById('l').classList.remove('on');document.getElementById('r').classList.remove('on')}};
 ['pointerup','pointercancel','lostpointercapture'].forEach(v=>b.addEventListener(v,off));b.addEventListener('pointerdown',on);b.addEventListener('contextmenu',e=>e.preventDefault());
 if(k==='a'||k==='d')b.addEventListener('pointermove',e=>{const lb=document.getElementById('l'),rb=document.getElementById('r'),hit=el=>{const r=el.getBoundingClientRect();return e.clientX>=r.left-6&&e.clientX<=r.right+6&&e.clientY>=r.top-30&&e.clientY<=r.bottom+30};const L=hit(lb),R2=hit(rb);keys.a=L&&(!R2||b===lb);keys.d=R2&&(!L||b===rb);lb.classList.toggle('on',!!keys.a);rb.classList.toggle('on',!!keys.d)})});
addEventListener('pagehide',()=>{try{socSave()}catch(e){}});addEventListener('blur',()=>{clearKeys();if(state==='play')paused=true},{passive:true});document.addEventListener('visibilitychange',()=>{if(document.hidden){try{socSave()}catch(e){};clearKeys();accT=0;lastTs=0}if(document.hidden&&state==='play')paused=true});
let AC;function sfx(f,d,ty='square',v=.05,s=0){if(MUTE||sfxN++>12)return;try{AC=AC||new (window.AudioContext||window.webkitAudioContext)();const o=AC.createOscillator(),g=AC.createGain();o.type=ty;o.frequency.value=f;if(s)o.frequency.exponentialRampToValueAtTime(Math.max(30,f+s),AC.currentTime+d);g.gain.value=v;g.gain.exponentialRampToValueAtTime(.0001,AC.currentTime+d);o.connect(g);g.connect(AC.destination);o.start();o.stop(AC.currentTime+d)}catch(e){}}
let mDuck=0,endF=false,lastPS=-99,MUSIC=localStorage.getItem('glb_music')!=='0',mGain=null,mBus=null,mNext=0,mStep=0,mTimer=null,noiseBuf=null,mMode='menu';
const MUS=[
{r:62,sc:[0,2,4,7,9],pr:[0,3,4,2],bpm:96},
{r:65,sc:[0,2,4,6,7,9,11],pr:[0,4,5,3],bpm:92},
{r:64,sc:[0,1,4,5,7,8,10],pr:[0,1,0,5],bpm:100},
{r:57,sc:[0,2,3,5,7,8,10],pr:[0,5,3,4],bpm:88},
{r:61,sc:[0,1,3,5,7,8,10],pr:[0,1,0,4],bpm:108},
{r:55,sc:[0,2,4,5,7,9,10],pr:[0,6,3,0],bpm:96},
{r:58,sc:[0,2,4,6,7,9,11],pr:[0,2,5,4],bpm:84},
{r:62,sc:[0,2,3,5,7,9,10],pr:[0,3,0,4],bpm:92},
{r:54,sc:[0,1,3,5,6,8,10],pr:[0,5,0,6],bpm:80}];
function deg2m(M,d){const n=M.sc.length,o=Math.floor(d/n),i=((d%n)+n)%n;return M.r+M.sc[i]+12*o}
function mf(m){return 440*Math.pow(2,(m-69)/12)}
function setMusic(v){MUSIC=v;localStorage.setItem('glb_music',v?'1':'0');if(v)musInit()}
function musInit(){if(mGain||!MUSIC)return;const a=getAC();if(!a)return;try{mGain=a.createGain();mGain.gain.value=0;mGain.connect(a.destination);mBus=a.createGain();mBus.gain.value=.5;mBus.connect(mGain);const d=a.createDelay(1);d.delayTime.value=.3;const fb=a.createGain();fb.gain.value=.35;const lp=a.createBiquadFilter();lp.type='lowpass';lp.frequency.value=2200;const wet=a.createGain();wet.gain.value=.4;mBus.connect(d);d.connect(lp);lp.connect(fb);fb.connect(d);lp.connect(wet);wet.connect(mGain);mNext=a.currentTime+.1;mStep=0;mTimer=setInterval(musTick,is30FPS()?65:40)}catch(e){mGain=null}}
function mNote(f,t0,dur,type,vol,att){const a=AC,o=a.createOscillator(),g=a.createGain();o.type=type;o.frequency.value=f;g.gain.setValueAtTime(.0001,t0);g.gain.linearRampToValueAtTime(vol,t0+(att||.01));g.gain.exponentialRampToValueAtTime(.0001,t0+dur);o.connect(g);g.connect(mBus);o.start(t0);o.stop(t0+dur+.05)}
function mKick(t0,v){const a=AC,o=a.createOscillator(),g=a.createGain();o.type='sine';o.frequency.setValueAtTime(140,t0);o.frequency.exponentialRampToValueAtTime(40,t0+.12);g.gain.setValueAtTime(v,t0);g.gain.exponentialRampToValueAtTime(.0001,t0+.18);o.connect(g);g.connect(mGain);o.start(t0);o.stop(t0+.2)}
function mNoise(t0,dur,v,hp){const a=AC;if(!noiseBuf){const len=a.sampleRate;noiseBuf=a.createBuffer(1,len,a.sampleRate);const d=noiseBuf.getChannelData(0);for(let i=0;i<len;i++)d[i]=Math.random()*2-1}const sr=a.createBufferSource();sr.buffer=noiseBuf;const fl=a.createBiquadFilter();fl.type='highpass';fl.frequency.value=hp;const g=a.createGain();g.gain.setValueAtTime(v,t0);g.gain.exponentialRampToValueAtTime(.0001,t0+dur);sr.connect(fl);fl.connect(g);g.connect(mGain);sr.start(t0);sr.stop(t0+dur+.02)}
function musMode(){if(state==='play'&&!paused)return(p&&p.ult>0)?'calm':(boss?'boss':'wave');if(state==='shop'||state==='relic'||state==='mshop')return'shop';if(state==='victory'||state==='ending')return'calm';if(state==='over')return'low';return'menu'}
function musTick(){const a=AC;if(!a||!mGain)return;const on=MUSIC&&!MUTE;mGain.gain.setTargetAtTime(on?(a.currentTime<mDuck?.1:.55):0,a.currentTime,.2);if(!on||a.state!=='running'){mNext=Math.max(mNext,a.currentTime);return}
 const mode=musMode();mMode=mode;const M=MUS[((state==='play'||state==='shop'||state==='relic')?isI():0)%MUS.length];
 const bpm=mode==='boss'?M.bpm+34:mode==='wave'?M.bpm:mode==='shop'?72:mode==='low'?60:70,sd=60/bpm/4;
 if(mNext<a.currentTime-.1)mNext=a.currentTime+.05;
 while(mNext<a.currentTime+.18){musStep(M,mode,mStep,mNext,sd);mNext+=sd;mStep++}}
function musStep(M,mode,st,t0,sd){const s16=st%16,bar=Math.floor(st/16)%4,root=M.pr[bar],bl=sd*16,inten=Math.min(1,(typeof wave==='number'?wave:1)/40);
 if(mode==='low'){if(s16===0)mNote(mf(deg2m(M,root)-24),t0,bl,'sine',.15,.4);return}
 if(s16===0)[0,2,4].forEach(k=>{const fq=mf(deg2m(M,root+k));mNote(fq,t0,bl*1.02,'triangle',mode==='boss'?.05:.06,.35);mNote(fq*1.005,t0,bl*1.02,'sine',.04,.5)});
 const sparse=(mode==='shop'||mode==='calm'||mode==='menu'),every=sparse?4:2;
 if(s16%every===0){const offs=[0,2,4,6,4,2,5,3][(s16/every)%8];mNote(mf(deg2m(M,root+offs)+12),t0,sd*every*1.8,sparse?'sine':'triangle',sparse?.035:(mode==='boss'?.05:.04),.005)}
 if(sparse){if(s16===0)mNote(mf(deg2m(M,root)-24),t0,bl*.9,'sine',.09,.2)}
 else if(mode==='boss'){if(s16%2===0)mNote(mf(deg2m(M,root)-24),t0,sd*1.8,'triangle',.13,.01)}
 else{if(s16===0||s16===6||s16===10)mNote(mf(deg2m(M,root)-24),t0,sd*4,'triangle',.12,.01)}
 if(mode==='wave'){if(s16===0||s16===8)mKick(t0,.2+inten*.08);if(s16%4===2)mNoise(t0,.05,.025+inten*.015,7000);if(inten>.5&&s16===14)mNoise(t0,.04,.03,7000)}
 else if(mode==='boss'){if(s16%4===0)mKick(t0,.3);if(s16===4||s16===12)mNoise(t0,.12,.09,1500);if(s16%2===1)mNoise(t0,.04,.035,7000)}
 if((mode==='wave'||mode==='boss'||mode==='calm')&&s16===0&&(bar===1||bar===3)&&Math.random()<.55){const d=[0,2,4,5][Math.floor(Math.random()*4)];mNote(mf(deg2m(M,root+d)+12),t0+sd*2*Math.floor(Math.random()*4),sd*6,'sine',.05,.05)}}
window.addEventListener('pointerdown',()=>{if(MUSIC)musInit()});window.addEventListener('keydown',()=>{if(MUSIC)musInit()});
function getAC(){try{AC=AC||new (window.AudioContext||window.webkitAudioContext)();if(AC.state==='suspended')AC.resume();return AC}catch(e){return null}}
function panNode(a,g,pan){if(a.createStereoPanner){const pn=a.createStereoPanner();pn.pan.value=pan||0;g.connect(pn);pn.connect(a.destination)}else g.connect(a.destination)}
function tone(f0,f1,dur,type,vol,pan,delay){if(MUTE)return;const a=getAC();if(!a)return;try{const o=a.createOscillator(),g=a.createGain(),t0=a.currentTime+(delay||0);o.type=type;o.frequency.setValueAtTime(f0,t0);o.frequency.exponentialRampToValueAtTime(Math.max(30,f1),t0+dur);g.gain.setValueAtTime(.0001,t0);g.gain.exponentialRampToValueAtTime(vol,t0+dur*.25);g.gain.exponentialRampToValueAtTime(.0001,t0+dur);o.connect(g);panNode(a,g,pan);o.start(t0);o.stop(t0+dur+.05)}catch(e){}}
function whooshN(f0,f1,dur,vol,pan,delay){if(MUTE)return;const a=getAC();if(!a)return;try{const len=Math.floor(a.sampleRate*dur),buf=a.createBuffer(1,len,a.sampleRate),d=buf.getChannelData(0);for(let i=0;i<len;i++)d[i]=Math.random()*2-1;const src=a.createBufferSource();src.buffer=buf;const bp=a.createBiquadFilter();bp.type='bandpass';bp.Q.value=4;const t0=a.currentTime+(delay||0);bp.frequency.setValueAtTime(f0,t0);bp.frequency.exponentialRampToValueAtTime(f1,t0+dur);const g=a.createGain();g.gain.setValueAtTime(.0001,t0);g.gain.exponentialRampToValueAtTime(vol,t0+dur*.4);g.gain.exponentialRampToValueAtTime(.0001,t0+dur);src.connect(bp);bp.connect(g);panNode(a,g,pan);src.start(t0)}catch(e){}}
function brass(fq,t0,dur,vol){const a=getAC();if(!a||MUTE)return;try{const o1=a.createOscillator(),o2=a.createOscillator(),fl=a.createBiquadFilter(),g=a.createGain();o1.type='sawtooth';o2.type='square';o1.frequency.value=fq;o2.frequency.value=fq*1.004;fl.type='lowpass';fl.Q.value=2;fl.frequency.setValueAtTime(fq*1.5,t0);fl.frequency.exponentialRampToValueAtTime(Math.min(9000,fq*7),t0+.08);fl.frequency.exponentialRampToValueAtTime(fq*3,t0+dur);g.gain.setValueAtTime(.0001,t0);g.gain.exponentialRampToValueAtTime(vol,t0+.04);g.gain.setValueAtTime(vol,t0+dur*.7);g.gain.exponentialRampToValueAtTime(.0001,t0+dur);o1.connect(fl);o2.connect(fl);fl.connect(g);g.connect(a.destination);o1.start(t0);o2.start(t0);o1.stop(t0+dur+.05);o2.stop(t0+dur+.05)}catch(e){}}
function timp(t0,v){const a=getAC();if(!a||MUTE)return;try{const o=a.createOscillator(),g=a.createGain();o.type='sine';o.frequency.setValueAtTime(115,t0);o.frequency.exponentialRampToValueAtTime(55,t0+.3);g.gain.setValueAtTime(v,t0);g.gain.exponentialRampToValueAtTime(.0001,t0+.45);o.connect(g);g.connect(a.destination);o.start(t0);o.stop(t0+.5)}catch(e){}}
function crash(t0,dur,v){const a=getAC();if(!a||MUTE)return;try{const len=Math.floor(a.sampleRate*dur),buf=a.createBuffer(1,len,a.sampleRate),d=buf.getChannelData(0);for(let i=0;i<len;i++)d[i]=Math.random()*2-1;const sr=a.createBufferSource();sr.buffer=buf;const fl=a.createBiquadFilter();fl.type='highpass';fl.frequency.value=3500;const g=a.createGain();g.gain.setValueAtTime(v,t0);g.gain.exponentialRampToValueAtTime(.0001,t0+dur);sr.connect(fl);fl.connect(g);g.connect(a.destination);sr.start(t0)}catch(e){}}
function fanfare(kind){if(MUTE)return;const a=getAC();if(!a)return;const t0=a.currentTime+.05,mt=m=>440*Math.pow(2,(m-69)/12),tr=kind==='ending'?2:kind==='true'?4:0;
 mDuck=a.currentTime+(kind==='clear'?1.8:kind==='boss'?3.2:kind==='true'?9:6.5);
 if(kind==='clear'){[[67,0,.14],[72,.14,.14],[76,.28,.14],[79,.42,.6]].forEach(n=>brass(mt(n[0]),t0+n[1],n[2]+.05,.05));brass(mt(76),t0+.42,.6,.035);timp(t0+.42,.18);return}
 const seq=kind==='boss'?[[67,0,.16],[67,.2,.16],[72,.4,.6],[76,1.1,.7]]:[[67,0,.16],[67,.2,.16],[67,.4,.16],[72,.6,.55],[71,1.2,.18],[72,1.45,.18],[74,1.7,.18],[76,1.95,.9]];
 seq.forEach(n=>{const fq=n[0]+tr;brass(mt(fq),t0+n[1],n[2]+.06,.055);brass(mt(fq-5),t0+n[1],n[2]+.06,.035);brass(mt(fq-12),t0+n[1],n[2]+.06,.03);timp(t0+n[1],.12)});
 const fin=kind==='boss'?1.9:3;[60,64,67,72,76].forEach(m=>brass(mt(m+tr),t0+fin,kind==='boss'?1.2:1.8,.05));
 if(kind!=='boss'){for(let i=0;i<8;i++)timp(t0+2.4+i*.075,.08+i*.02)}
 timp(t0+fin,.3);crash(t0+fin,kind==='boss'?1.2:2.2,.18);
 if(kind==='ending'||kind==='true'){[84,88,91,96,100,103,108].forEach((m,i)=>{const fq=mt(m+tr);tone(fq,fq*1.01,.5,'sine',.04,0,3.35+i*.12)})}
 if(kind==='true'){[62,66,69,74,78].forEach(m=>brass(mt(m+tr),t0+4.6,2.2,.05));timp(t0+4.6,.3);crash(t0+4.6,2.6,.2)}}
function portalSfx(kind,px,e){if(MUTE)return;const pan=Math.max(-1,Math.min(1,(px/W-.5)*1.6));
 if(kind==='open'){const big=e&&e.ty==='boss';whooshN(250,big?1400:2200,big?.9:.55,.07,pan);tone(big?60:110,big?220:420,big?.9:.55,'sine',.09,pan);tone(900,1800,.4,'triangle',.025,pan,.15);tone(1350,2700,.35,'sine',.02,pan,.25);if(e&&e.elite)tone(1568,2093,.3,'sine',.04,pan,.3);if(big)tone(45,30,1,'sawtooth',.06,pan,.1)}
 else if(kind==='emerge'){tone(160,50,.22,'sine',.12,pan);whooshN(1800,300,.25,.05,pan);tone(700,1400,.18,'triangle',.03,pan,.04)}
 else if(kind==='close'){whooshN(1800,200,.3,.05,pan);tone(500,90,.3,'sine',.05,pan)}}
const CH=[
{n:'Gum Captain',tag:'Rubber body',desc:'Rubber stretch punches. Special: GEAR 5 awakening (Sun God form, red haki lightning), then BAJRANG GUN.',col:'#d33',acc:'#f2c94c',type:'stretch',dmg:20,rate:16,sp:'GEAR 5'},
{n:'Flame Fist',tag:'Fire power',desc:'Fires fireballs. Special: Inferno Burst blasts all nearby.',col:'#e67e22',acc:'#ff5722',type:'proj',dmg:17,rate:20,sp:'INFERNO'},
{n:'Frost Ronin',tag:'Ice power',desc:'Rapid ice shards that slow foes. Special: Absolute Zero freezes all.',col:'#3d8fd1',acc:'#e1f5fe',type:'proj',dmg:11,rate:11,sp:'ZERO'},
{n:'Thunder Blade',tag:'Lightning swordsman',desc:'Wide sword slash. Special: Thunder Strike zaps everyone.',col:'#7e57c2',acc:'#ffeb3b',type:'slash',dmg:24,rate:18,sp:'THUNDER'},
{n:'Dead Eye',tag:'Sharpshooter',desc:'Rapid piercing bullets. Special: Bullet Storm locks on and rains shots.',col:'#6d4c41',acc:'#ffcc80',type:'proj',dmg:9,rate:8,sp:'STORM'},
{n:'Cosmo',tag:'Star Wanderer',desc:'Homing star bolts. Special: Supernova hits everything on screen.',col:'#5e35b1',acc:'#e1bee7',type:'proj',dmg:13,rate:14,sp:'SUPERNOVA',lk:'victory',lkt:'Beat the Sky Emperor (wave 18)'},
{n:'Iron Bulwark',tag:'Armored knight',desc:'Hammer slams hit a wide area. Special: Quake. +40 HP.',col:'#78909c',acc:'#cfd8dc',type:'smash',dmg:26,rate:26,sp:'QUAKE',spk:['quake'],fin:'ring',hp:40,pd:100,mel:1},
{n:'Shadow Fang',tag:'Assassin',desc:'Lightning-fast slashes, high crit. Special: Sever dashes through all.',col:'#37474f',acc:'#b0bec5',type:'slash',dmg:12,rate:8,sp:'SEVER',spk:['shadow'],fin:'slash',spd:1.25,crit:.2,pd:80,mel:1},
{n:'Venom Witch',tag:'Poison caster',desc:'Poison bolts burn over time. Special: Plague poisons everything.',col:'#6a1b9a',acc:'#aed581',type:'proj',dmg:7,rate:16,sp:'PLAGUE',spk:['toxic'],fin:'rain',sh:{v:12,pois:1}},
{n:'Tide Caller',tag:'Water mage',desc:'Water orbs knock enemies far back. Special: Tsunami Roar.',col:'#0277bd',acc:'#81d4fa',type:'proj',dmg:12,rate:18,sp:'TSUNAMI',spk:['sonic'],fin:'ring',sh:{v:12,kb:1.8}},
{n:'Blade Dancer',tag:'Twin blades',desc:'Throws a fan of 3 blades. Special: Blade Tempest.',col:'#c62828',acc:'#ffcdd2',type:'proj',dmg:8,rate:15,sp:'TEMPEST',spk:['blades'],fin:'slash',sh:{n:3,spr:1.6,v:13,pierce:1,l:55}},
{n:'Chrono Sage',tag:'Time mage',desc:'Slowing bolts. Special: Chrono Lock freezes time.',col:'#00838f',acc:'#b2ebf2',type:'proj',dmg:10,rate:16,sp:'CHRONO',spk:['time'],fin:'aura',sh:{v:12,slow:1}},
{n:'Meteor Knight',tag:'Heavy swordsman',desc:'Slow, devastating cleaves. Special: Star Fall rains meteors.',col:'#e65100',acc:'#ffcc80',type:'slash',dmg:32,rate:28,sp:'STAR FALL',spk:['meteor'],fin:'rain',hp:20,pd:95,mel:1},
{n:'Gale Archer',tag:'Ranger',desc:'Fast piercing arrows. Special: Volley beams across the screen.',col:'#2e7d32',acc:'#c8e6c9',type:'proj',dmg:11,rate:10,sp:'VOLLEY',spk:['beam'],fin:'beam',sh:{v:22,pierce:1,l:50},crit:.1},
{n:'Gravity Lord',tag:'Singularity',desc:'Orbs pull enemies in. Special: Event Horizon crushes everyone.',col:'#4527a0',acc:'#b39ddb',type:'proj',dmg:12,rate:17,sp:'HORIZON',spk:['gravity'],fin:'ring',sh:{v:11,pull:1},lk:'ending',lkt:'Beat the Cosmic Overlord (wave 27)'},
{n:'Celestial Dragon',tag:'Legend',desc:'Huge reach, +80 HP. Special: Ascent quakes and heals.',col:'#f9a825',acc:'#fff59d',type:'stretch',dmg:24,rate:15,sp:'ASCENT',spk:['quake','heal'],fin:'beam',hp:80,dmgm:1.15,lk:'true',lkt:'Beat the Void God (wave 50)'}];
CH.push(
{n:'Abyss Warden',tag:'Abyssal pressure',desc:'Void-tide bolts pierce enemies. Special: Blackwater Lance.',col:'#164e78',acc:'#58e6d2',type:'proj',dmg:16,rate:13,sp:'BLACKWATER LANCE',spk:['beam'],fin:'beam',sh:{v:17,pierce:1,l:62},price:3200},
{n:'Rift Dancer',tag:'Dimensional blades',desc:'Fast rift cuts and short-range bursts. Special: Fracture Waltz.',col:'#7136a8',acc:'#d9a7ff',type:'slash',dmg:18,rate:11,sp:'FRACTURE WALTZ',spk:['shadow'],fin:'slash',spd:1.12,crit:.12,price:3600},
{n:'Tidebreaker',tag:'Abyssal guardian',desc:'Heavy tidal strikes with a crashing shockwave. Special: Deepsea Rupture.',col:'#087e8b',acc:'#8ff5e7',type:'smash',dmg:30,rate:24,sp:'DEEPSEA RUPTURE',spk:['quake'],fin:'ring',hp:35,sh:{kb:1.4},price:4000}
);
const SHOP=[
{n:'Vitality',d:'+25 max HP and heal',base:100,fn:()=>{p.maxhp+=25;p.hp=Math.min(p.maxhp,p.hp+25)}},
{n:'Power',d:'+20% damage',base:150,fn:()=>p.dm*=1.2},
{n:'Special Training',d:'+8% special ability damage',base:120,fn:()=>p.specialDmg=(p.specialDmg||1)*1.08},

{n:'Removed Speed Upgrade',d:'',base:100,hidden:true,fn:()=>{}},
{n:'Gold Rush',d:'+10% wave berries',base:90,fn:()=>p.bb=(p.bb||1)+.1},
{n:'Pet Power',d:'Small pet damage boost',base:110,fn:()=>{if(pet){pet.pw=Math.min(1.6,(pet.pw||.9)*1.12);pet.max=110+8*(pet.lvl-1);pet.hp=Math.min(pet.max,pet.hp)}}},
{n:'Armor',d:'-10% damage taken',base:130,fn:()=>p.armor=Math.min(.5,(p.armor||0)+.1)},
{n:'Crit Chance',d:'+6% crit chance',base:120,fn:()=>p.critb=(p.critb||0)+.06},
{n:'Crit Power',d:'Crits deal +25% more',base:140,fn:()=>p.critm=(p.critm||1.8)+.25},
{n:'Lifesteal',d:'Heal 2% of damage dealt',base:160,fn:()=>p.ls=(p.ls||0)+.02},
{n:'Dash Master',d:'Dash recharges 15% faster',base:100,fn:()=>p.dashm=(p.dashm||1)*.85},
{n:'Reflexes',d:'Longer parry window',base:130,fn:()=>p.parryb=(p.parryb||0)+2},
{n:'Sharp Eye',d:'+4% crit chance',base:110,fn:()=>p.critb=(p.critb||0)+.04},
{n:'Pet Level',d:'+1 pet level now',base:180,fn:()=>{if(pet&&pet.lvl<10){pet.lvl++;pet.max+=8;pet.hp=Math.min(pet.max,pet.hp+8)}}},
{n:'Berry Bonus',d:'+15% berries',base:100,fn:()=>p.bb=(p.bb||1)+.15},
{n:'Attack Speed',d:'+12% attack speed',base:140,fn:()=>p.as=Math.min(2.4,(p.as||1)*1.12)},
{n:'Thorns',d:'Reflect +12 dmg on hit',base:110,fn:()=>p.thornb=(p.thornb||0)+12},
{n:'Wave Heal',d:'+15 HP on wave clear',base:105,fn:()=>p.wheal=(p.wheal||0)+15},
{n:'Boss Bane',d:'+12% vs Boss & Elite',base:145,fn:()=>p.bossm=(p.bossm||1)+.12},
{n:'Rations',d:'Full heal',base:60,flat:1,fn:()=>{p.hp=p.maxhp;if(pet){pet.hp=pet.max;pet.down=0}}},
{n:'Special Focus',d:'+10% special ability damage',base:125,fn:()=>p.specialDmg=(p.specialDmg||1)*1.1},
{n:'Boss Breaker',d:'+15% damage against bosses',base:175,fn:()=>p.bossm=(p.bossm||1)+.15},
{n:'Pet Bond',d:'+15% pet power',base:145,fn:()=>{if(pet)pet.pw=Math.min(2,(pet.pw||.9)*1.15)}},
{n:'Parry Window',d:'+3 frames to your parry window',base:155,fn:()=>p.parryb=(p.parryb||0)+3},
{n:'Dash Tuning',d:'Dash cooldown reduced by 12%',base:135,fn:()=>p.dashm=(p.dashm||1)*.88},
{n:'Battle Focus',d:'+10% attack speed',base:165,fn:()=>p.as=Math.min(2.8,(p.as||1)*1.1)},
{n:'Treasure Sense',d:'+20% berries earned',base:130,fn:()=>p.bb=(p.bb||1)+.2},
{n:'Second Wind',d:'+12 HP restored after each wave',base:150,fn:()=>p.wheal=(p.wheal||0)+12},
{n:'Guard Master',d:'+8% damage reduction',base:160,fn:()=>p.armor=Math.min(.65,(p.armor||0)+.08)},
{n:'Precision',d:'+5% critical chance',base:150,fn:()=>p.critb=(p.critb||0)+.05}];
const RANKS=['Warrior','Elite','Master','Grandmaster','Epic','Legend','Mythic','Mythical Honor'];
let rankData=jpar('glb_rank',{tier:0,stars:0,wins:0,losses:0}),rankMode=false,rankResolved=false,rankWon=false;
function saveRank(){try{localStorage.setItem('glb_rank',JSON.stringify(rankData))}catch(e){}}
function rankEnemyScale(){return 1+rankData.tier*.28+rankData.stars*.05}
function rankLabel(){return RANKS[Math.max(0,Math.min(7,rankData.tier))]}
rankData.points=Math.max(0,Number(rankData.points)||0);rankData.streak=Math.max(0,Number(rankData.streak)||0);rankData.bestStreak=Math.max(0,Number(rankData.bestStreak)||0);rankData.season=rankData.season||'Winter 2026';
function glbContractDate(){const d=new Date();return d.getFullYear()+'-'+String(d.getMonth()+1).padStart(2,'0')+'-'+String(d.getDate()).padStart(2,'0')}
function glbLoadContracts(){let q=null;try{q=JSON.parse(localStorage.getItem('glb_voyage_contracts')||'null')}catch(e){}if(!q||q.date!==glbContractDate())q={date:glbContractDate(),kills:0,waves:0,bosses:0,claimed:{}};q.claimed=q.claimed||{};return q}
let glbContracts=glbLoadContracts();
function glbSaveContracts(){try{localStorage.setItem('glb_voyage_contracts',JSON.stringify(glbContracts))}catch(e){}}
function glbContractProgress(key,amount){if(!glbContracts||glbContracts.date!==glbContractDate())glbContracts=glbLoadContracts();glbContracts[key]=Math.min(({kills:25,waves:3,bosses:2}[key]||999),Math.max(0,Number(glbContracts[key])||0)+amount);glbSaveContracts()}
function glbClaimContract(key){const goals={kills:25,waves:3,bosses:2},q=glbContracts;if(!goals[key]||q.claimed[key]||(q[key]||0)<goals[key])return;q.claimed[key]=1;glbMasteryAdd('contracts',1);BANK+=10000;localStorage.setItem('glb_bank',String(BANK));SOC.pearls=(SOC.pearls||0)+10;socSave();glbSaveContracts();toasts.push({n:'Contract completed',d:'+10,000 Berries and +10 Pearls',l:240,ic:'📜'})}
function drawContracts(){glbContracts=glbLoadContracts();x.fillStyle='#071426';x.fillRect(0,0,W,H);const gr=x.createLinearGradient(0,0,W,H);gr.addColorStop(0,'#123c5c');gr.addColorStop(1,'#091426');x.fillStyle=gr;x.fillRect(0,0,W,H);tx('DAILY VOYAGE CONTRACTS',W/2,48,30,'#ffd23f');tx('Resets each local day · rewards are saved',W/2,74,13,'#b8cce2');const rows=[['kills','Defeat 25 enemies',25],['waves','Clear 3 waves',3],['bosses','Defeat 2 bosses',2]];rows.forEach((r,i)=>{const X=190,Y=112+i*104,prog=Math.min(r[2],glbContracts[r[0]]||0),done=prog>=r[2],claimed=!!glbContracts.claimed[r[0]];rr(X,Y,720,86,14,'#10243f',done?'#80deea':'#ffffff35',2);tx(r[1],X+24,Y+27,19,'#fff','left');tx(prog+'/'+r[2],X+24,Y+56,14,'#9be7ff','left');rr(X+220,Y+36,290,14,7,'#071426');rr(X+220,Y+36,290*prog/r[2],14,7,'#29b6f6');btn(X+545,Y+20,150,48,claimed?'CLAIMED':done?'CLAIM REWARD':'10K + 10 🦪',()=>glbClaimContract(r[0]),claimed?'#455a64':done?'#2e9e4f':'#455a64',13)});btn(W/2-100,444,200,40,'BACK TO MENU',()=>state='title','#37474f',16)}

// ===== GRAND LINE MASTERY: 500 persistent voyage milestones =====
const GLB_MASTERY_TRACKS=[
 ['kills','DECK CLEARER','⚔','Enemy defeats','kills',10],
 ['waves','WAVE BREAKER','🌊','Waves cleared','waves',2],
 ['bosses','BOSS HUNTER','👑','Bosses defeated','bosses',1],
 ['ultimates','ULTIMATE ACE','✨','Ultimates used','ultimates',2],
 ['combo','COMBO LEGEND','🔥','Best combo','combo',1],
 ['rankwins','RANK CLIMBER','🏆','Ranked wins','rankwins',1],
 ['relics','RELIC SEEKER','💎','Relics collected','relics',1],
 ['contracts','CONTRACT PRO','📜','Daily contracts claimed','contracts',1],
 ['heroes','CREW COLLECTOR','🏴‍☠️','Heroes unlocked','heroes',1],
 ['pets','PET CAPTAIN','🐾','Pets adopted','pets',1]
];
function glbMasteryLoad(){let q=null;try{q=JSON.parse(localStorage.getItem('glb_mastery')||'null')}catch(e){}if(!q||typeof q!=='object')q={stats:{},claimed:{}};q.stats=q.stats||{};q.claimed=q.claimed||{};return q}
let glbMastery=glbMasteryLoad(),glbMasteryTrack=0,glbMasteryPage=0;
function glbMasterySave(){try{localStorage.setItem('glb_mastery',JSON.stringify(glbMastery))}catch(e){}}
function glbMasteryAdd(key,n=1){if(!glbMastery)return;glbMastery.stats[key]=Math.max(0,Number(glbMastery.stats[key])||0)+n;glbMasterySave()}
function glbMasterySet(key,n){if(!glbMastery)return;glbMastery.stats[key]=Math.max(Number(glbMastery.stats[key])||0,n);glbMasterySave()}
function glbMasteryGoal(track,level){const q=GLB_MASTERY_TRACKS[track];return q[5]*level}
function glbMasteryClaim(track,level){const id=track+':'+level,q=GLB_MASTERY_TRACKS[track],goal=glbMasteryGoal(track,level);if(glbMastery.claimed[id]||(Number(glbMastery.stats[q[4]])||0)<goal)return;glbMastery.claimed[id]=1;const berries=500*level;BANK+=berries;localStorage.setItem('glb_bank',String(BANK));if(level%5===0){SOC.pearls=(SOC.pearls||0)+3;socSave()}glbMasterySave();toasts.push({n:'Milestone claimed',d:'+'+berries.toLocaleString()+' Berries'+(level%5===0?' · +3 Pearls':''),l:220,ic:'🏅'})}
function drawMastery(){glbMastery=glbMasteryLoad();x.fillStyle='#071426';x.fillRect(0,0,W,H);const g=x.createLinearGradient(0,0,W,H);g.addColorStop(0,'#163b60');g.addColorStop(1,'#080f20');x.fillStyle=g;x.fillRect(0,0,W,H);tx('GRAND LINE MASTERY',W/2,27,28,'#ffd23f');tx('500 persistent milestones · progress saves locally and joins cloud snapshots',W/2,49,12,'#c6d8ea');
 GLB_MASTERY_TRACKS.forEach((q,i)=>{const col=i%5,row=Math.floor(i/5),X=12+col*214,Y=62+row*36;btn(X,Y,204,30,q[2]+' '+q[1],()=>{glbMasteryTrack=i;glbMasteryPage=0},glbMasteryTrack===i?'#087e8b':'#263c56',11)});
 const q=GLB_MASTERY_TRACKS[glbMasteryTrack],stat=Number(glbMastery.stats[q[4]])||0,claimed=Object.keys(glbMastery.claimed).filter(k=>k.startsWith(glbMasteryTrack+':')).length;
 tx(q[2]+' '+q[1]+'  ·  '+q[3]+': '+stat.toLocaleString()+'  ·  Claimed '+claimed+'/50',W/2,143,15,'#9be7ff');
 for(let j=0;j<10;j++){const level=glbMasteryPage*10+j+1,goal=glbMasteryGoal(glbMasteryTrack,level),done=stat>=goal,id=glbMasteryTrack+':'+level,got=!!glbMastery.claimed[id],Y=157+j*28;rr(38,Y,1004,25,7,got?'#173c2b':'#10243f',done?'#80deea':'#ffffff30',1);tx('#'+String(level).padStart(2,'0')+'  '+q[3]+' '+goal.toLocaleString(),52,Y+16,12,'#fff','left');const pct=Math.min(1,stat/goal);rr(490,Y+8,300,9,5,'#071426');rr(490,Y+8,300*pct,9,5,'#29b6f6');tx(Math.min(stat,goal).toLocaleString()+'/'+goal.toLocaleString(),800,Y+16,10,'#b8cce2','left');btn(866,Y+2,164,21,got?'CLAIMED':done?'CLAIM · '+(500*level).toLocaleString()+' ฿':'LOCKED',()=>glbMasteryClaim(glbMasteryTrack,level),got?'#455a64':done?'#2e9e4f':'#303b4a',10)}
 btn(250,457,120,34,'◀ PREV',()=>glbMasteryPage=Math.max(0,glbMasteryPage-1),'#37474f',13);tx('PAGE '+(glbMasteryPage+1)+'/5',W/2,478,13,'#dfe9f5');btn(710,457,120,34,'NEXT ▶',()=>glbMasteryPage=Math.min(4,glbMasteryPage+1),'#37474f',13);btn(W-145,457,120,34,'BACK',()=>state='title','#455a64',14)
}

function resolveRank(){if(!rankMode||rankResolved)return;rankResolved=true;const won=!!rankWon;if(won){rankData.wins++;glbMasteryAdd('rankwins',1);rankData.streak++;rankData.bestStreak=Math.max(rankData.bestStreak,rankData.streak);rankData.points+=25+Math.min(15,rankData.streak*2);rankData.stars++;if(rankData.stars>=5){rankData.stars=0;if(rankData.tier<7)rankData.tier++;}toasts.push({n:'RANKED WIN',d:'Star earned · '+rankLabel(),l:240,ic:'🏆'});}else{rankData.losses++;rankData.streak=0;rankData.points=Math.max(0,rankData.points-10);rankData.stars=Math.max(0,rankData.stars-1);toasts.push({n:'RANKED LOSS',d:'One star lost · '+rankLabel(),l:240,ic:'⚔️'});}saveRank();window.addHeroMastery(ch,won?60:12);glbEvoAdd(ch,won?20:5);if(pet&&pet.down===0)petXP(won?35:10)}
function exportLocalSave(){const data={version:1,exportedAt:new Date().toISOString(),storage:{}};for(let i=0;i<localStorage.length;i++){const k=localStorage.key(i);if(k&&k.startsWith('glb_'))data.storage[k]=localStorage.getItem(k);}const blob=new Blob([JSON.stringify(data,null,2)],{type:'application/json'}),url=URL.createObjectURL(blob),a=document.createElement('a');a.href=url;a.download='grand-line-brawl-save.json';a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);}
function importLocalSave(){const input=document.createElement('input');input.type='file';input.accept='.json,application/json';input.onchange=()=>{const file=input.files&&input.files[0];if(!file)return;const reader=new FileReader();reader.onload=()=>{try{const data=JSON.parse(reader.result);if(!data.storage||typeof data.storage!=='object')throw new Error('Invalid save file');Object.keys(data.storage).forEach(k=>{if(k.startsWith('glb_'))localStorage.setItem(k,String(data.storage[k]))});alert('Save imported. The game will reload now.');location.reload()}catch(e){alert('Could not import this save file.')}};reader.readAsText(file)};input.click();}
let state='title',paused=false,ch=0,p,en=[],coins=[],parts=[],bul=[],shots=[],texts=[],wave=1,score=0,spawnLeft,boss,shake,flash,flashC,t=0,combo=0,comboT=0,clearT=0,best=+localStorage.getItem('glb_best')||0,newBest=false,bt=[],lv=new Array(40).fill(0),bossSpawned=false;
let xmasCoins=Math.max(0,+localStorage.getItem('glb_xmas_coins')||0),xmasClaims=(()=>{try{return JSON.parse(localStorage.getItem('glb_xmas_claims')||'{}')}catch(e){return {}}})(),xmasBest=Math.max(0,+localStorage.getItem('glb_xmas_best')||0);function xmasActive(){const d=new Date(),n=d.getFullYear()*10000+(d.getMonth()+1)*100+d.getDate();return n>=20261208&&n<=20261226}function xmasSave(){localStorage.setItem('glb_xmas_coins',String(xmasCoins));localStorage.setItem('glb_xmas_claims',JSON.stringify(xmasClaims));localStorage.setItem('glb_xmas_best',String(xmasBest))}function xmasDailyReady(){return localStorage.getItem('glb_xmas_daily')!==glbContractDate()}function xmasDailyClaim(){if(!xmasActive()||!xmasDailyReady())return;xmasCoins+=150;localStorage.setItem('glb_xmas_daily',glbContractDate());xmasSave();toasts.push({n:'Winter Login Gift',d:'+150 Christmas Coins',l:220,ic:'🎁'})}function xmasBuy(id,cost,grant){if(!xmasActive()||xmasClaims[id]||xmasCoins<cost)return;xmasCoins-=cost;xmasClaims[id]=1;grant();xmasSave();sfx(850,.2,'sine',.07,450);toasts.push({n:'Reward unlocked!',d:'Your Christmas reward is permanent',l:220,ic:'🎁'})}let pups=[],buff=0,hs=0,zm=1,fx=[],gMode='story',bestEnd=+localStorage.getItem('glb_endbest')||0,bestBR=+localStorage.getItem('glb_brbest')||0,codexTab=0,codexPage=0;
let MUTE=localStorage.getItem('glb_mute')==='1',ev=null,evT=0,hz=[],AS=jpar('glb_ach',{}),toasts=[];
const EVN={"berry":"💰 Berry Storm","frenzy":"😡 Frenzy","breeze":"🍃 Healing Breeze","cannon":"💣 Cannon Barrage","lowgrav":"🌙 Low Gravity","meteor":"☄️ Meteor Shower","gravwell":"🕳️ Gravity Well","squall":"⚡ Thunder Squall","whirl":"🌀 Whirlpool","fury":"🔥 Blood Fury","gale":"🌬️ Gale Winds","tide":"🌊 Rising Tide","frost":"❄️ Frostfall","ember":"🔥 Emberfall","treasure":"🧭 Treasure Rush","ambush":"🏴‍☠️ Ambush","mirror":"🪞 Mirror Seas","quake":"🌋 Seafloor Quake","static":"⚡ Static Charge","crosswind":"🍃 Crosswind","undertow":"🌀 Undertow","fogbank":"🌫️ Fogbank","starlight":"✨ Starlight","wildfire":"☄️ Wildfire","echo":"🔊 Echoing Halls","supply":"📦 Supply Drop","phantom":"👻 Phantom Fleet","rush":"⏱️ Rush Hour","bounty":"💎 Bounty Hunt","maelstrom":"🌪️ Maelstrom"} ,EVD={"berry":"Berries rain from the sky!","frenzy":"Enemies are faster — berries are doubled!","breeze":"You and your pet slowly heal.","cannon":"Dodge the red circles — they hurt enemies too!","lowgrav":"Floaty jumps — fly over everything!","meteor":"Meteors fall fast — keep moving!","gravwell":"A black hole drags everyone to the middle.","squall":"Lightning strikes random enemies!","whirl":"Strong currents pull enemies to center!","fury":"Everyone deals +30% damage, +50% Haki gain!","gale":"Strong gusts push everyone sideways.","tide":"A rolling wave sweeps across the deck.","frost":"Enemies periodically freeze in place.","ember":"Hot sparks mark danger zones on deck.","treasure":"Bonus berry caches appear during the wave.","ambush":"Extra enemies arrive in surprise groups.","mirror":"A phantom copy appears to confuse the fight.","quake":"The deck shakes and creates impact zones.","static":"Lightning chains between nearby enemies.","crosswind":"Air currents alter jump movement.","undertow":"A current pulls fighters toward the edge.","fogbank":"Visibility pulses as thick fog rolls in.","starlight":"Falling stars create temporary safe zones.","wildfire":"A moving line of fire crosses the arena.","echo":"Enemy attacks trigger delayed shockwaves.","supply":"A supply crate lands during the wave.","phantom":"Ghostly raiders appear between enemy groups.","rush":"Enemy groups arrive in shorter intervals.","bounty":"A marked elite carries bonus rewards.","maelstrom":"A spinning current shifts positions around the arena."};
const ACH=[['first','First Blood','Defeat an enemy'],['combo20','Chain Master','Reach a 20-hit combo'],['crit','Lucky Strike','Land a critical hit'],['boss','Boss Slayer','Defeat a boss'],['wave5','Seasoned Sailor','Reach wave 5'],['ult','Showstopper','Use a combo move'],['revive','Loyal Friend','Revive your pet'],['rich','Treasure Hunter','Hold 500 berries'],['clean','Untouchable','Clear a wave without damage'],['king','Pirate King','Reach 9000 bounty'],['chest','Treasure Chest','Open a boss chest'],['pet5','Best Friends','Raise a pet to level 5'],['parry','Perfect Parry','Parry an attack at the last moment'],['elite','Elite Hunter','Defeat an elite enemy'],['relic','Relic Hunter','Collect a relic'],['island','Island Hopper','Sail to the second island'],['victory','Sky Conqueror','Beat the Sky Emperor (wave 18)'],['gal','Galaxy Traveler','Reach the Nebula Reef (wave 19)'],['ending','Cosmic Legend','Beat the Cosmic Overlord (wave 27)'],['true','Void Slayer','Beat the Void God (wave 50)'],['w40','Unstoppable','Reach wave 40'],['nm','Nightmare Fuel','Reach wave 10 on Nightmare or Hell'],['slammer','Meteor Slammer','Hit 3+ foes with one Air Slam'],['shatter','Elemental Burst','Trigger Shatter or Overload'],['fever','Fever Pitch','Reach 30-hit Fever Mode'],['bossrush','Boss Rusher','Beat 5 bosses in Boss Rush'],['w60','Endless Legend','Reach wave 60'],['barrel','Powder Keg','Detonate a barrel bomb on deck']];
function ach(id){if(AS[id])return;AS[id]=1;localStorage.setItem('glb_ach',JSON.stringify(AS));const a=ACH.find(q=>q[0]===id);if(a){toasts.push({n:a[1],d:a[2],l:200});sfx(900,.2,'sine',.06,600)}}
let kills=0,bestC=0,totB=0,AUTO=localStorage.getItem('glb_auto')==='1',AIM_ASSIST=localStorage.getItem('glb_aim_assist')!=='0',DIF=(v=>v===null?1:+v)(localStorage.getItem('glb_dif'));const DN=['Easy','Normal','Hard','Nightmare','Hell'],DM=[.75,1,1.4,1.9,2.6],DS=[.9,1,1.05,1.15,1.25],DSP=[.85,1,1.15,1.3,1.5];
const DIFF_BERRY=[1,1,1.15,1.30,1.50];
function difficultyBerryMult(){return DIFF_BERRY[Math.max(0,Math.min(4,DIF|0))]||1}
const CU=w=>({spd:w>=10?1.15:1,hp:w>=20?1.25:1,elite:w>=30?.15:0,rain:w>=40});
const GAME_STAT_CAP=1e12;
function fmtCombat(n){const v=Math.abs(Number(n)||0);if(v>=1e12)return (v/1e12).toFixed(2).replace(/\.?0+$/,'')+'T';if(v>=1e9)return (v/1e9).toFixed(2).replace(/\.?0+$/,'')+'B';if(v>=1e6)return (v/1e6).toFixed(2).replace(/\.?0+$/,'')+'M';if(v>=1e3)return (v/1e3).toFixed(1).replace(/\.?0+$/,'')+'K';return Math.round(v).toLocaleString()}
function capEnemyStats(e){if(!e)return e;e.hp=Math.min(GAME_STAT_CAP,Math.max(1,Number(e.hp)||1));e.max=e.hp;e.dmg=Math.min(GAME_STAT_CAP,Math.max(0,Number(e.dmg)||0));return e}
function HS(){const w=Math.max(1,wave),base=Math.pow(1.075,Math.min(w,180)),late=1+Math.max(0,w-180)*.008,deepSea=1+Math.max(0,w-1000)*.006;return base*late*(1+w*.027)*CU(w).hp*(w>=35?1.22:1)*(w>=25?1.12:1)*deepSea*(rankMode?rankEnemyScale():1)*1.18}
function DMG_W(){const w=Math.max(1,Math.min(2000,wave)),base=1+Math.min(w,180)*.038+Math.pow(Math.min(w,180)/20,2)*.82,deepSea=1+Math.max(0,w-1000)*.004,wavePressure=1+Math.pow(w/2000,.86)*9,progress=Math.max(0,Math.min(1,(w-1000)/1000)),trillionRamp=Math.pow(500000,Math.pow(progress,8));return base*(1+Math.max(0,w-180)*.006)*deepSea*wavePressure*trillionRamp*(rankMode?rankEnemyScale():1)*1.2}
const CN=['⚠ Hastened Seas: enemies +15% speed','⚠ Armored Tides: enemies +25% HP','⚠ Blood Moon: more elite enemies','⚠ Void Rain: meteors never stop'];
let BOT=localStorage.getItem('glb_bot')==='1',ACB=localStorage.getItem('glb_acb')==='1',ASH=localStorage.getItem('glb_ash')==='1',APT=localStorage.getItem('glb_apt')==='1',shopT=0,overT=0,shopLog='';
const upPrice=(it,i)=>Math.round(it.base*(it.flat?1:1+.4*lv[i])*Math.pow(1.1,Math.min(80,Math.max(0,wave-1)))*Math.pow(1.012,Math.max(0,wave-81)));
const waveReward=w=>Math.min(1e12,Math.round(200*Math.pow(1.13,Math.min(180,Math.max(0,w-1)))*Math.pow(1.005,Math.min(819,Math.max(0,w-181)))*Math.pow(1.0025,Math.max(0,w-1000))));
let BANK=+localStorage.getItem('glb_bank')||0,PLV=jpar('glb_plv',[]),OWNG=jpar('glb_gown',[]),EQG=jpar('glb_geq',{}),INV=jpar('glb_inv',{hp1:3}),msTab='up',msSlot=0,msTheme=0,msPT=1;
const PLV_MAX=30000,fmtN=n=>n>=10000?(Math.round(n/100)/10)+'k':String(n),svM=()=>{try{localStorage.setItem('glb_bank',BANK);localStorage.setItem('glb_plv',JSON.stringify(PLV));localStorage.setItem('glb_gown',JSON.stringify(OWNG));localStorage.setItem('glb_geq',JSON.stringify(EQG));localStorage.setItem('glb_inv',JSON.stringify(INV));localStorage.setItem('glb_perm',JSON.stringify(PERM))}catch(e){}};
let PERM=jpar('glb_perm',[0,0,0,0,0,0]);while(PERM.length<6)PERM.push(0);PERM=PERM.slice(0,6);
const PERM_DAMAGE_CAP=1e12,permDamageMult=l=>Math.pow(PERM_DAMAGE_CAP,Math.pow(Math.max(0,Math.min(PERM_MAX,Number(l)||0))/PERM_MAX,.65));
const PERMD=[['⚔️','Damage','Damage scaling up to 1T per hit',.05],['🛡️','Defense','+1.2% damage reduction per level',.012],['❤️','Health','+6% max health per level',.06],['⚡','Attack Speed','+1% attack speed per level',.01],['🎯','Critical Chance','+0.25% critical chance per level',.0025],['💰','Berry Bonus','+1% berry rewards per level',.01]],PERM_MAX=30000,permCost=l=>Math.round(150*Math.pow(1.006,l));
let SHK=localStorage.getItem('glb_shk')==='1',VIB=localStorage.getItem('glb_vib')==='1',ksT=-999,ksN=0;
const TG=[['AUTO-POTION',()=>APT,v=>{APT=v;localStorage.setItem('glb_apt',v?'1':'0')}],['AUTO-ATTACK',()=>AUTO,v=>{AUTO=v;localStorage.setItem('glb_auto',v?'1':'0')}],['AUTO-PLAY',()=>BOT,v=>{BOT=v;if(!v)clearKeys();localStorage.setItem('glb_bot',v?'1':'0')}],['AUTO-COMBO',()=>ACB,v=>{ACB=v;localStorage.setItem('glb_acb',v?'1':'0')}]];
function togRow(x0,y,w,h,sz,gap){TG.forEach((g,i)=>{const on=g[1]();btn(x0+i*(w+gap),y,w,h,g[0]+(on?': ON':': OFF'),()=>g[2](!g[1]()),on?'#2e9e4f':'#455a64',sz)})}
function smartBuy(){return;const bought={};let guard=0;autoStock(bought);while(guard++<14){let best=-1,bs=0,bp=0;SHOP.forEach((it,i)=>{const pr=upPrice(it,i);if(p.ber<pr)return;const mh=1-p.hp/p.maxhp;let v=0;switch(it.n){case 'Vitality':v=2.2+(p.maxhp<150?1:0)+mh*2-lv[i]*.3;break;case 'Power':v=3-lv[i]*.25;break;case 'Haki Flow':v=1.6-lv[i]*.2+((ch===0||ch===4)?.3:0);break;case 'Gold Rush':v=.8-lv[i]*.2+(BOT?.5:0);break;case 'Pet Power':v=pet?1.8-lv[i]*.25:-9;break;case 'Armor':v=(p.armor||0)>=.5?-9:2.4-lv[i]*.35+(DIF===2?.8:0);break;case 'Crit Chance':v=1.5-lv[i]*.25;break;case 'Crit Power':v=1.2-lv[i]*.25;break;case 'Lifesteal':v=1-lv[i]*.3+(mh>.4?.6:0);break;case 'Dash Master':v=.6-lv[i]*.15;break;case 'Reflexes':v=.7-lv[i]*.2;break;case 'Sharp Eye':v=.8-lv[i]*.2;break;case 'Pet Level':v=pet?1.4-lv[i]*.3:-9;break;case 'Berry Bonus':v=.9-lv[i]*.25;break;case 'Attack Speed':v=2.3-lv[i]*.3;break;case 'Thorns':v=1.1-lv[i]*.25;break;case 'Wave Heal':v=1.4-lv[i]*.3+(mh>.3?.5:0);break;case 'Boss Bane':v=2.0-lv[i]*.25+(gMode==='bossrush'?.8:0);break;case 'Rations':v=mh*5+(pet&&pet.down>0?3:pet?(1-pet.hp/pet.max)*2:0)-1;break}if(v<.4)return;const sc=v/pr;if(sc>bs){bs=sc;best=i;bp=pr}});if(best<0)break;const it=SHOP[best];p.ber-=bp;lv[best]++;it.fn();bought[it.n]=(bought[it.n]||0)+1}
 const names=Object.keys(bought);shopLog=names.length?'Smart buy: '+names.map(n=>n+(bought[n]>1?' ×'+bought[n]:'')).join(', '):'Nothing worth buying right now';sfx(700,.15,'sine',.06,400)}
function botThink(C){['a','d','w','l','k','u','e'].forEach(k=>keys[k]=false);if(p.ult>0||state!=='play')return;
 const alive=en.filter(e=>e.hp>0&&!(e.em>0));let ne=null;alive.forEach(e=>{if(!ne||Math.abs(e.x-p.x)<Math.abs(ne.x-p.x))ne=e});
 const pd=CH[ch].pd||(ch===0?150:ch===3?85:ch===1?270:ch===2?240:320);let mv=0,jump=false;
 hz.forEach(h=>{if(Math.abs(h.x-p.x)<85&&h.t<45)mv=Math.sign(p.x-h.x)||1});
 bul.forEach(b=>{const dx=b.x-p.x;if(b.g){if(Math.abs(dx)<100&&b.y>G-260&&!mv)mv=Math.sign(p.x-b.x)||1;return}if(Math.abs(dx)<(b.w?120:140)&&Math.sign(b.vx)===-Math.sign(dx)&&(b.w||Math.abs(b.y-(p.y-35))<45))jump=true});
 if(jump&&p.y>=G)keys['w']=true;
 if(!mv&&pet&&pet.down>0&&!alive.some(e=>Math.abs(e.x-pet.x)<260)){const dx=pet.x-p.x;if(Math.abs(dx)>70)mv=Math.sign(dx);else keys['e']=true}
 else if(!mv&&ne){const dx=ne.x-p.x,ad=Math.abs(dx),low=p.hp<p.maxhp*.35;
  const pu=pups.find(u=>Math.abs(u.x-p.x)<220&&(u.ty!=='meat'||p.hp<p.maxhp*.9));
  if(pu&&Math.abs(pu.x-p.x)>18)mv=Math.sign(pu.x-p.x);
  else{if(ad>pd+25)mv=Math.sign(dx);else if(ad<pd-45&&((!(ch===0||ch===3||CH[ch].mel))||low))mv=-Math.sign(dx);if(ad<45&&low&&p.dashcd===0)keys['l']=true}
  if((mv<0&&p.x<50)||(mv>0&&p.x>W-50))mv=0}
 else if(!mv&&!ne){let tg=null;coins.forEach(k=>{if(!tg||Math.abs(k.x-p.x)<Math.abs(tg.x-p.x))tg=k});pups.forEach(u=>{if(!tg||Math.abs(u.x-p.x)<Math.abs(tg.x-p.x))tg=u});
  if(tg&&Math.abs(tg.x-p.x)>20)mv=Math.sign(tg.x-p.x);else if(!tg&&Math.abs(W/2-p.x)>160)mv=Math.sign(W/2-p.x)}
 if(mv<0)keys['a']=true;else if(mv>0)keys['d']=true;
 const bossOn=alive.some(e=>e.ty==='boss');
 if(p.specialCd<=0&&alive.some(e=>Math.abs(e.x-p.x)<(ch===0?230:ch===1?280:400))&&(alive.length>=3||bossOn||(alive.length>=2&&p.hp<p.maxhp*.5)))keys['k']=true;
 if(combo>=cmb()&&alive.length)keys['u']=true}
const FIN={18:'Sky Emperor Zephyros',27:'Cosmic Overlord Nyx',50:'Void God Omega',54:'Magma Warden',57:'Abyss Warden Kharos',58:'Rift Matriarch Nymera',59:'Tidebreaker Dreadmaw',60:'Cinder Dragon',66:'Abyssal Leviathan',72:'Tempest Queen Veyra',78:'Iron Colossus',84:'The Drowned King',90:'Solar Phoenix',96:'Frostfang Tyrant',102:'Clockwork Behemoth',108:'Crimson Ronin',114:'Thunder Roc',120:'Sandstorm Sovereign',126:'Phantom Corsair',132:'Coral Titan',138:'Eclipse Seraph',144:'Inferno Hydra',150:'Void Reaver',156:'Storm Kraken',162:'Obsidian Monarch',168:'Astral Devourer',174:'The Last Admiral',180:'Worldbreaker Atlas'}; for(let fw=186;fw<=2000;fw+=6){FIN[fw]=['Celestial Dreadnought','Abyss Crown','Eternal Tempest','Crimson World Eater','Fallen Sun Emperor','The Final Sovereign','Void Emperor','Astral Leviathan','Worldroot Behemoth','Eclipse Sovereign'][Math.floor(fw/6)%10]+' · '+fw;}FIN[1000]='The Last Horizon Titan · Wave 1000';FIN[2000]='The Final Grand Line Sovereign · Wave 2000';
const ISL=[
{n:'Dawn Harbor',sky:['#4aa3e8','#bde7ff'],sea:['#2a82c9','#14507f'],deck:['#8b5a2b','#a8713a'],deco:0},
{n:'Palm Cove',sky:['#ffb347','#ffe9a8'],sea:['#1fa3b5','#0e6577'],deck:['#9a7b4f','#c2a36b'],deco:1},
{n:'Dune Port',sky:['#f6b26b','#fde5b0'],sea:['#c98a3f','#8a5a1c'],deck:['#a07a48','#d2aa6e'],deco:2},
{n:'Frostbite Bay',sky:['#8ec5ff','#e8f4ff'],sea:['#3f7fb0','#1d4e75'],deck:['#6b7f94','#9fb4c8'],deco:3},
{n:'Magma Isle',sky:['#4a1414','#d2602f'],sea:['#7a2b16','#3d120a'],deck:['#4a3a35','#6b5650'],deco:4},
{n:'Sky Fortress',sky:['#3a2b7a','#9d7be0'],sea:['#4a3aa0','#241a5e'],deck:['#6f7490','#a6abc2'],deco:5},
{n:'Nebula Reef',sky:['#2a0845','#c2479f'],sea:['#5b2a86','#2a0f4a'],deck:['#5a4a7a','#8b79b3'],deco:6},
{n:'Star Bridge',sky:['#0b1a4a','#4a6fd0'],sea:['#16306e','#0a1a45'],deck:['#8a7a3a','#d8c35a'],deco:7},
{n:'Black Hole Abyss',sky:['#000010','#2a1040'],sea:['#150a30','#05020f'],deck:['#2a2a3a','#4a4a62'],deco:8},
{n:'Coral Maze',sky:['#00a8a8','#c8ffe9'],sea:['#00897b','#004d40'],deck:['#8d6e63','#d7a97c'],deco:1},
{n:'Ember Desert',sky:['#e65100','#ffcc80'],sea:['#bf360c','#6d1b00'],deck:['#8d5a2b','#c68642'],deco:2},
{n:'Glacier Maw',sky:['#4fc3f7','#f1fbff'],sea:['#1e6fa8','#0b3a63'],deck:['#7e97ad','#c5d9e8'],deco:3},
{n:'Obsidian Forge',sky:['#1b0a0a','#9c2a14'],sea:['#5c1a0e','#240a05'],deck:['#2d2523','#554540'],deco:4},
{n:'Storm Citadel',sky:['#1a1a4e','#6a5acd'],sea:['#2a2a78','#101040'],deck:['#5a5f78','#8d93b0'],deco:5},
{n:'Crimson Nebula',sky:['#3a0420','#e0407a'],sea:['#7a1f4d','#33081f'],deck:['#6a3a56','#a8658c'],deco:6},
{n:'Aurora Bridge',sky:['#031a3a','#2de2b0'],sea:['#0f4a6a','#04162b'],deck:['#4a7a6a','#8fe0c0'],deco:7},
{n:'Event Horizon',sky:['#000000','#4a1a6e'],sea:['#0a0518','#000000'],deck:['#1f1f2e','#3a3a55'],deco:8},
{n:'Emberfall Island',sky:['#240b08','#d84315'],sea:['#7f1d0b','#260704'],deck:['#33201b','#74402b'],deco:9},
{n:'Whispering Mangroves',sky:['#123047','#4ca3c7'],sea:['#14506f','#0a293f'],deck:['#5d7f8e','#a8c9d4'],deco:0},
{n:'Bloodmoon Atoll',sky:['#5b1d32','#e56b83'],sea:['#8f2347','#3b1026'],deck:['#70404d','#bd8291'],deco:4},
{n:'Verdant Ruins',sky:['#1b3d2f','#9acb79'],sea:['#28634a','#103525'],deck:['#527d4c','#91b47d'],deco:2},
{n:'Moonfall Sanctuary',sky:['#30204f','#b18cff'],sea:['#563c87','#24143e'],deck:['#5e527a','#a69ac4'],deco:6},
{n:'Golden Furnace',sky:['#49321c','#e7b45c'],sea:['#a56a2c','#5d3518'],deck:['#82613e','#c29a65'],deco:2},
{n:'Sapphire Current',sky:['#153b45','#66d9c7'],sea:['#187d80','#0b3940'],deck:['#3b7776','#81b4a9'],deco:1},
{n:'Dreaming Expanse',sky:['#321b55','#e49ad9'],sea:['#713e92','#28113f'],deck:['#624b75','#aa8fb5'],deco:6},
{n:'Ashen Crown',sky:['#3d2630','#d48b62'],sea:['#8b4937','#45221c'],deck:['#765145','#b78c70'],deco:4},
{n:'Thunderhead Reach',sky:['#18365e','#79a9f5'],sea:['#315eaa','#122a55'],deck:['#4e638b','#8ca5cf'],deco:7},
{n:'Mossback Wilds',sky:['#3b3b22','#c7d16b'],sea:['#687b32','#334019'],deck:['#68704a','#a5ad72'],deco:2},
{n:'Scorchglass Basin',sky:['#4b1e16','#ff8a4c'],sea:['#a83a20','#4d160d'],deck:['#805044','#c58b6b'],deco:4},
{n:'Pearlwind Shelf',sky:['#1d3040','#a4d7ec'],sea:['#416c91','#1a334b'],deck:['#597c95','#a3c0d0'],deco:3},
{n:'Shattered Observatory',sky:['#241b32','#a58cbd'],sea:['#51416b','#1a1428'],deck:['#51495f','#9c91aa'],deco:8},
{n:'Sunken Coliseum',sky:['#402b14','#e6c56a'],sea:['#a87b32','#4a2b14'],deck:['#7e6740','#c3a46a'],deco:2},
{n:'Tempest Gardens',sky:['#122c38','#60b7d5'],sea:['#226b91','#0d2735'],deck:['#456d7f','#8cb8c7'],deco:5},
{n:'Rosefire Caldera',sky:['#421a2d','#e85c91'],sea:['#8d2d57','#3c1027'],deck:['#77405a','#c27d9d'],deco:6},
{n:'Emerald Drift',sky:['#152c45','#75d5b5'],sea:['#237d76','#0b2638'],deck:['#477d74','#8ac4a8'],deco:7},
{n:'Lunar Graveyard',sky:['#2c1b4a','#a18bff'],sea:['#5544a1','#21143c'],deck:['#5e5485','#a29ac8'],deco:8},
{n:'Redwake Strait',sky:['#4b2520','#df795e'],sea:['#8e382b','#401a18'],deck:['#7d5148','#bd897c'],deco:4},
{n:'Ancient Worldroot',sky:['#183a35','#89c9a0'],sea:['#34785b','#12352d'],deck:['#4f8066','#9ac2a4'],deco:1}
];
ISL.push({n:'Abyssal Island',sky:['#020817','#153c58'],sea:['#061b35','#020812'],deck:['#102c3a','#1b5260'],deco:8});
const ISLAND_PREFIXES=['Whispering','Shattered','Golden','Forgotten','Crimson','Verdant','Silent','Radiant','Sunken','Wandering','Stormbound','Moonlit','Emerald','Ashen','Frozen','Sapphire','Haunted','Celestial','Obsidian','Ancient'];const ISLAND_SUFFIXES=['Atoll','Citadel','Sanctuary','Reach','Archipelago','Basin','Frontier','Hollow','Crown','Expanse'];
while(ISL.length<200){const i=ISL.length-1,h=(i*137.508)%360,n=ISLAND_PREFIXES[Math.floor(i/10)%20]+' '+ISLAND_SUFFIXES[i%10]+' '+String(i+1).padStart(3,'0');ISL.push({n,sky:[`hsl(${h} 58% 17%)`,`hsl(${(h+34)%360} 76% 68%)`],sea:[`hsl(${(h+185)%360} 64% 38%)`,`hsl(${(h+195)%360} 72% 16%)`],deck:[`hsl(${(h+22)%360} 30% 32%)`,`hsl(${(h+42)%360} 42% 57%)`],deco:i%10,biome:i%10});}
function isI(){return Math.max(0,Math.min(199,Math.floor((wave-1)/10)))}
function decor(k){x.save();
 if(k===0){x.fillStyle='#2e5b7a';x.beginPath();x.moveTo(60,300);x.lineTo(150,230);x.lineTo(210,260);x.lineTo(280,300);x.fill()}
 else if(k===1){x.fillStyle='#e6c86e';x.beginPath();x.ellipse(160,302,140,26,0,0,7);x.fill();for(const px of [90,160,230]){x.strokeStyle='#6d4c2e';x.lineWidth=6;x.beginPath();x.moveTo(px,300);x.quadraticCurveTo(px+8,270,px+14,236);x.stroke();x.strokeStyle='#2e7d32';x.lineWidth=5;for(let i=0;i<5;i++){const a=-2.6+i*.55+Math.sin(t*.03+px)*.08;x.beginPath();x.moveTo(px+14,236);x.lineTo(px+14+Math.cos(a)*34,236+Math.sin(a)*18+8);x.stroke()}}}
 else if(k===2){x.fillStyle='#e0b56a';x.beginPath();x.moveTo(0,300);x.quadraticCurveTo(140,215,300,300);x.fill();x.beginPath();x.moveTo(520,300);x.quadraticCurveTo(700,230,880,300);x.fill();x.fillStyle='#4e8a3e';for(const cx of [190,640,720]){x.fillRect(cx,262,9,38);x.fillRect(cx-12,274,12,5);x.fillRect(cx-12,262,5,16);x.fillRect(cx+9,268,12,5);x.fillRect(cx+16,256,5,16)}}
 else if(k===3){for(const b of [[90,150,230,220],[580,660,760,235],[300,350,420,255]]){x.fillStyle='#eaf6ff';x.beginPath();x.moveTo(b[0],300);x.lineTo(b[1],b[3]);x.lineTo(b[2],300);x.fill();x.fillStyle='#b9d7ee';x.beginPath();x.moveTo(b[1],b[3]);x.lineTo(b[2],300);x.lineTo(b[1]+8,300);x.fill()}x.fillStyle='#fff';for(let i=0;i<30;i++){x.beginPath();x.arc((i*97+t*(.6+i%3*.3))%W,(i*53+t*1.2)%300,2,0,7);x.fill()}}
 else if(k===4){x.fillStyle='#2e1e1a';x.beginPath();x.moveTo(60,300);x.lineTo(210,165);x.lineTo(360,300);x.fill();const lg=x.createRadialGradient(210,168,2,210,168,70);lg.addColorStop(0,'#ffe082');lg.addColorStop(1,'#ff572200');x.fillStyle=lg;x.beginPath();x.arc(210,168,70,0,7);x.fill();x.strokeStyle='#ff7043';x.lineWidth=4;x.beginPath();x.moveTo(205,175);x.lineTo(190,240);x.lineTo(176,300);x.stroke();x.fillStyle='#ff9800';for(let i=0;i<10;i++){x.beginPath();x.arc(210+Math.sin(t*.03+i)*34,168-((t*.7+i*30)%130),2.5,0,7);x.fill()}}
 else if(k>=6){x.fillStyle='#fff';for(let i=0;i<70;i++){x.globalAlpha=.4+.6*Math.abs(Math.sin(t*.02+i));x.fillRect((i*131)%W,(i*71)%280,2,2)}x.globalAlpha=1;
  if(k===6){for(const c of [[160,120,150,'#ff6ec7'],[520,80,170,'#7e57ff'],[760,160,130,'#ff9ecb']]){const g=x.createRadialGradient(c[0],c[1],5,c[0],c[1],c[2]);g.addColorStop(0,c[3]+'99');g.addColorStop(1,c[3]+'00');x.fillStyle=g;x.beginPath();x.arc(c[0],c[1],c[2],0,7);x.fill()}x.fillStyle='#6a5acd';x.beginPath();x.arc(690,170,46,0,7);x.fill();x.strokeStyle='#e1bee7';x.lineWidth=5;x.beginPath();x.ellipse(690,170,82,16,-.3,0,7);x.stroke();x.fillStyle='#4527a0';x.beginPath();x.arc(120,250,24,0,7);x.fill()}
  else if(k===7){const cols=['#ff5252','#ffb74d','#fff176','#81c784','#64b5f6','#ba68c8'];x.lineWidth=8;for(let i=0;i<6;i++){x.strokeStyle=cols[i];x.beginPath();x.arc(450,330,250-i*9,Math.PI,0);x.stroke()}x.fillStyle='#fff8e1';x.beginPath();x.arc(120,110,36,0,7);x.fill();x.fillStyle='#e0d6b8';x.beginPath();x.arc(108,102,7,0,7);x.arc(132,122,5,0,7);x.fill()}
  else if(k===9){x.fillStyle='#24100d';x.beginPath();x.moveTo(0,300);x.lineTo(130,205);x.lineTo(235,270);x.lineTo(370,150);x.lineTo(510,278);x.lineTo(650,190);x.lineTo(820,300);x.fill();x.fillStyle='#4a1710';x.beginPath();x.moveTo(300,300);x.lineTo(430,118);x.lineTo(565,300);x.fill();x.strokeStyle='#ff6d00';x.lineWidth=8;x.beginPath();x.moveTo(430,145);x.lineTo(415,215);x.lineTo(445,255);x.stroke();for(let i=0;i<24;i++){const px=(i*83+t*.7)%(W+20)-10,py=265-((t*.9+i*29)%180);x.fillStyle=i%3?'#ff8f00':'#ffd54f';x.globalAlpha=.55+.35*Math.sin(t*.03+i);x.beginPath();x.arc(px,py,2+i%3,0,7);x.fill()}x.globalAlpha=1}
  else{const cx=450,cy=190;for(let i=0;i<7;i++){x.strokeStyle='rgba('+(255-i*12)+','+(170+i*10)+','+(60+i*25)+','+(.75-i*.08)+')';x.lineWidth=5;x.beginPath();x.ellipse(cx,cy,190-i*20,46-i*5,Math.sin(t*.004)*.1,0,7);x.stroke()}const hg=x.createRadialGradient(cx,cy,30,cx,cy,70);hg.addColorStop(0,'#000');hg.addColorStop(1,'#ffffff55');x.fillStyle=hg;x.beginPath();x.arc(cx,cy,64,0,7);x.fill();x.fillStyle='#000';x.beginPath();x.arc(cx,cy,46,0,7);x.fill();x.fillStyle='#ffd54f';for(let i=0;i<24;i++){const a=t*.03+i*.9,r=60+((t*.5+i*13)%120);x.fillRect(cx+Math.cos(a)*r,cy+Math.sin(a)*r*.3,2,2)}}}
 else{x.fillStyle='#1b1450';for(const c of [[120,70,90],[400,50,110],[700,90,100]]){x.beginPath();x.ellipse(c[0],c[1],c[2],26,0,0,7);x.fill()}x.fillStyle='#585d7a';for(const r of [[200,235,50],[560,215,64],[760,255,44]]){const bob=Math.sin(t*.02+r[0])*5;x.beginPath();x.moveTo(r[0]-r[2],r[1]+bob);x.lineTo(r[0],r[1]-30+bob);x.lineTo(r[0]+r[2],r[1]+bob);x.lineTo(r[0]+r[2]*.4,r[1]+34+bob);x.lineTo(r[0]-r[2]*.4,r[1]+34+bob);x.fill()}if(t%240<5){x.strokeStyle='#fff';x.lineWidth=4;x.beginPath();x.moveTo(300,0);x.lineTo(280,90);x.lineTo(310,100);x.lineTo(285,200);x.stroke()}}
 x.restore()}
function cmb(){return has('echo')?8:12}
function has(id){return !!(p&&p.rel&&p.rel.includes(id))}
let cb=null,inTh=false,inAllyDmg=false,relOpts=[],relT=0,ib=null,relRR=0,barrels=[],dummyDmg=0,dummyT=0;
function compact(arr,fn){let w=0;for(let i=0;i<arr.length;i++){if(fn(arr[i]))arr[w++]=arr[i]}arr.length=w}
const REL=[
{id:'vamp',n:'Vampire Fang',e:'🦷',d:'Heal 4% of the damage you deal'},
{id:'thunder',n:'Storm Charm',e:'⚡',d:'12% chance to call lightning on hit'},
{id:'pouch',n:'Berry Pouch',e:'👛',d:'+50% berries from every pickup'},
{id:'dice',n:'Lucky Dice',e:'🎲',d:'Critical hit chance doubled'},
{id:'phoenix',n:'Phoenix Feather',e:'🪶',d:'Revive once at 50% HP when defeated'},
{id:'fist',n:'Titan Gauntlet',e:'🥊',d:'+15% damage and stronger knockback',fn:()=>p.dm*=1.15},
{id:'haste',n:'Focus Crystal',e:'💎',d:'+12% special ability damage',fn:()=>p.specialDmg=(p.specialDmg||1)*1.12},
{id:'pethelp',n:'Beast Whistle',e:'🐾',d:'Your pet deals +40% damage'},
{id:'guardian',n:'Bulwark Shield',e:'🛡️',d:'Longer parry window, guard blocks 85%'},
{id:'berserk',n:'Berserker Mask',e:'😈',d:'+35% damage while below 40% HP'},
{id:'ironskin',n:'Iron Skin',e:'🪨',d:'Take 15% less damage'},
{id:'magnetx',n:'Gold Magnet',e:'🧲',d:'Huge berry pickup range',fn:()=>p.mag=(p.mag||0)+120},
{id:'echo',n:'Echo Shell',e:'🐚',d:'Combo move charges at 8 hits instead of 12'},
{id:'lastlight',n:'Last Light',e:'🕯️',d:'Survive one lethal hit per wave with 1 HP'},
{id:'comet',n:'Comet Boots',e:'☄️',d:'Dash recharges twice as fast'},
{id:'heart',n:'Heart of the Sea',e:'❤️',d:'+40 max HP and a full heal',fn:()=>{p.maxhp+=40;p.hp=p.maxhp}},
{id:'compass',n:'War Compass',e:'🧭',d:'+20% damage to bosses and elites'},
{id:'stormjar',n:'Storm Bottle',e:'⛈️',d:'Every 8th hit calls down lightning'},
{id:'seascale',n:'Sea King Scale',e:'🐉',d:'+30 max HP and reflect 12% damage',fn:()=>{p.maxhp+=30;p.hp=Math.min(p.maxhp,p.hp+30)}},
{id:'chrono',n:'Chronometer',e:'⏱️',d:'Enemy projectiles move 25% slower'},
{id:'poster',n:'Wanted Poster',e:'📜',d:'+25% berries and +15% score'},
{id:'glass',n:'Glass Cannon',e:'🔮',d:'+30% damage, -15% max HP',fn:()=>{p.dm*=1.3;p.maxhp=Math.max(40,Math.round(p.maxhp*.85));p.hp=Math.min(p.hp,p.maxhp)}},
{id:'trident',n:'Twin Trident',e:'🔱',d:'20% chance for attacks to strike twice'},
{id:'anchor',n:'Anchor Boots',e:'⚓',d:'Air Slam deals 2x damage & wider shockwave'}];
function afterBoss(){startWave()}
let vT=0,endT=0,endV=1;
function cashOut(){const l0=mlv(ch);MAST[ch]=(MAST[ch]||0)+score;localStorage.setItem('glb_mast',JSON.stringify(MAST));if(score>best){best=score;localStorage.setItem('glb_best',best)}state='title'}
const ENDLEN=1450;
function drawEnding(){const T=endT,cl=v=>Math.max(0,Math.min(1,v)),sc=T<250?0:T<520?1:T<820?2:3;
 const cap=(s0,a,b)=>{if(T>=a&&T<=b){x.globalAlpha=Math.min(1,(T-a)/25,(b-T)/25);tx(s0,W/2,415,22,'#fff');x.globalAlpha=1}};
 const space=()=>{const g=x.createLinearGradient(0,0,0,H);g.addColorStop(0,'#05000f');g.addColorStop(1,'#1a0838');x.fillStyle=g;x.fillRect(0,0,W,H)};
 const stars=a=>{x.fillStyle='#fff';for(let i=0;i<90;i++){x.globalAlpha=a*(.3+.7*Math.abs(Math.sin(t*.02+i)));x.fillRect((i*131)%W,(i*71)%H,2,2)}x.globalAlpha=1};
 if(sc===0){space();stars(1);const k=cl(T/230),cx=W/2,cy=210;
  for(let i=0;i<7;i++){x.strokeStyle='rgba('+(255-i*12)+','+(170+i*10)+','+(60+i*25)+','+((.75-i*.08)*(1-k*.8))+')';x.lineWidth=5;x.beginPath();x.ellipse(cx,cy,(190-i*20)*(1-k*.9),(46-i*5)*(1-k*.9),t*.004,0,7);x.stroke()}
  x.fillStyle='#000';x.beginPath();x.arc(cx,cy,Math.max(1,50*(1-k)),0,7);x.fill();
  if(T<60){const bs=1-T/60;x.globalAlpha=bs;x.fillStyle='#7e57c2';x.beginPath();x.arc(cx,cy,70*bs+10,0,7);x.fill();x.strokeStyle='#e1bee7';x.lineWidth=4;x.beginPath();x.ellipse(cx,cy,110*bs+10,26*bs+4,-.4,0,7);x.stroke();x.fillStyle='#fff';x.fillRect(cx-24,cy-10,14,8);x.fillRect(cx+10,cy-10,14,8);x.globalAlpha=1}
  if(T>15){for(let i=0;i<100;i++){const an=i*2.4,sp=1+(i%7)*.5,r=(T-15)*sp*1.5;x.globalAlpha=Math.max(0,1-T/250);x.fillStyle=['#e1bee7','#fff','#ffd54f','#80d8ff'][i%4];x.beginPath();x.arc(cx+Math.cos(an)*r,cy+Math.sin(an)*r*.8,3,0,7);x.fill()}x.globalAlpha=1}
  if(T<22){x.fillStyle='rgba(255,255,255,'+(1-T/22)+')';x.fillRect(0,0,W,H)}
  if(T>205&&T<250){x.fillStyle='rgba(255,255,255,'+Math.sin((T-205)/45*Math.PI)+')';x.fillRect(0,0,W,H)}
  cap(endV===2?'The Void God shatters into a thousand stars…':'The Cosmic Overlord crumbles into stardust…',40,225)}
 else if(sc===1){const g=x.createLinearGradient(0,0,0,330);g.addColorStop(0,'#120428');g.addColorStop(.6,'#7b3fa0');g.addColorStop(.88,'#ff8fb1');g.addColorStop(1,'#ffd180');x.fillStyle=g;x.fillRect(0,0,W,H);stars(1-cl((T-250)/200));
  const sy=360-cl((T-250)/270)*95,sg=x.createRadialGradient(W/2,sy,10,W/2,sy,170);sg.addColorStop(0,'#fff4c2');sg.addColorStop(1,'#ffd18000');x.fillStyle=sg;x.beginPath();x.arc(W/2,sy,170,0,7);x.fill();x.fillStyle='#fff1b8';x.beginPath();x.arc(W/2,sy,52,0,7);x.fill();
  const sea=x.createLinearGradient(0,330,0,H);sea.addColorStop(0,'#5a3a8e');sea.addColorStop(1,'#12082e');x.fillStyle=sea;x.fillRect(0,330,W,H-330);x.fillStyle='#fff1b866';for(let i=0;i<10;i++){x.fillRect(W/2-60+Math.sin(t*.05+i)*10+i*2,335+i*9,120-i*10,3)}
  x.fillStyle='#0a0614';x.fillRect(0,G,W,H-G);x.fillRect(0,G-24,W,4);for(let i=10;i<W;i+=90)x.fillRect(i,G-24,5,24);
  x.save();x.translate(OX,0);fig(300,G,{s:1.5,f:1,col:'#0a0a18',col2:'#0000',hat:HATS[ch],mv:0});
  x.fillStyle='#0a0a18';x.beginPath();x.ellipse(385,G-14,22,12,0,0,7);x.fill();x.beginPath();x.arc(406,G-26,10,0,7);x.fill();x.beginPath();x.moveTo(400,G-34);x.lineTo(402,G-48);x.lineTo(408,G-35);x.fill();x.restore();
  cap(endV===2?'Fifty waves. Seventeen islands. One legend.':'Beyond the Grand Line, the galaxy is finally calm.',270,390);cap(endV===2?'The sea itself will remember your name.':'Your legend will echo among the stars.',400,510)}
 else if(sc===2){space();stars(1);tx('YOUR VOYAGE',W/2,70,38,'#ffd23f');
  ISL.slice(endV===2?8:0,endV===2?17:9).forEach((is,i0)=>{const i=i0,X=40+OX+(i%3)*285,Y=110+Math.floor(i/3)*100,a=cl((T-540-i*22)/20);if(a<=0)return;x.globalAlpha=a;const g=x.createLinearGradient(X,Y,X+260,Y+80);g.addColorStop(0,is.sky[0]);g.addColorStop(1,is.sky[1]);rr(X,Y+(1-a)*20,260,80,14,g,'#fff',3);tx((i+1+(endV===2?8:0))+'. '+is.n,X+130,Y+30+(1-a)*20,20);tx('✔ conquered',X+130,Y+58+(1-a)*20,14,'#b9f6ca');x.globalAlpha=1})}
 else{const g=x.createLinearGradient(0,0,0,H);g.addColorStop(0,'#0b0420');g.addColorStop(1,'#2a0f50');x.fillStyle=g;x.fillRect(0,0,W,H);stars(1);
  if(T<ENDLEN){const L=[['GRAND LINE BRAWL',44,'#ffd23f'],['✦ GALAXY EDITION ✦',22,'#e1bee7'],['',20,'#fff'],['Pirate King',16,'#9be79b'],[CH[ch].n,28,'#fff'],['',20,'#fff'],['Total bounty',16,'#9be79b'],[(score*1000).toLocaleString()+' ฿',28,'#ffd23f'],['',20,'#fff'],['Enemies defeated: '+kills,20,'#fff'],['Best combo: '+bestC,20,'#fff'],['Berries collected: '+totB,20,'#fff'],['Relics: '+(p.rel.length?p.rel.map(id=>REL.find(r=>r.id===id).e).join(' '):'none'),20,'#fff'],pet?['Companion: '+PN[pet.ty]+'  Lv'+pet.lvl,20,'#fff']:['',20,'#fff'],['',20,'#fff'],['Every island conquered.',20,'#e1bee7'],['Every star remembered.',20,'#e1bee7'],['',30,'#fff'],['Thank you for sailing!',34,'#ffd23f'],['',30,'#fff'],[endV===2?'— TRUE ENDING —':'— THE END —',40,'#fff']];
   let y=H-(T-820)*1.6;L.forEach(l=>{if(y>-30&&y<H+30)tx(l[0],W/2,y,l[1],l[2]);y+=l[1]+16})}
  else{tx(endV===2?'TRUE END':'THE END',W/2,120,76,'#ffd23f');tx('You conquered the galaxy, Pirate King!',W/2,190,24,'#fff');tx('Bounty '+(score*1000).toLocaleString()+' ฿  ·  Wave '+wave,W/2,235,18,'#dfe9f5');btn(W/2-250,300,230,64,'KEEP SAILING ▶',afterBoss,'#2e9e4f',22);btn(W/2+20,300,230,64,'CASH OUT',cashOut,'#c0392b',24);if(BOT)tx('Auto-continuing…',W/2,400,15,'#9be79b')}}
 [250,520,820].forEach(b=>{const a=1-cl(Math.abs(T-b)/18);if(a>0){x.fillStyle='rgba(0,0,0,'+a+')';x.fillRect(0,0,W,H)}});
 x.fillStyle='#000';x.fillRect(0,0,W,36);x.fillRect(0,H-36,W,36);
 if(T<ENDLEN)btn(W-130,44,110,34,'SKIP ▶',()=>{endT=ENDLEN},'#37474f',14)}
REL.push(
{id:'abysscore',n:'Abyssal Core',e:'🌑',d:'+18% damage against bosses',fn:()=>p.bossm=(p.bossm||1)*1.18},
{id:'riftglass',n:'Riftglass Lens',e:'🔮',d:'+12% critical chance',fn:()=>p.critb=(p.critb||0)+.12},
{id:'deepheart',n:'Deepsea Heart',e:'🫀',d:'+65 max HP and restore it',fn:()=>{p.maxhp+=65;p.hp=p.maxhp}},

);
function offerRelics(){const pool=REL.filter(r=>!p.rel.includes(r.id));relOpts=pool.sort(()=>Math.random()-.5).slice(0,3);relT=0;relRR=0;state='relic'}
function rerollRelics(){if(relRR||p.ber<100)return;const pool=REL.filter(r=>!p.rel.includes(r.id)&&!relOpts.includes(r));if(!pool.length)return;p.ber-=100;relRR=1;relOpts=pool.sort(()=>Math.random()-.5).slice(0,3);sfx(500,.12,'sine',.05,250)}
function pickRelic(r){if(!r)return;p.rel.push(r.id);glbMasteryAdd('relics',1);if(r.fn)r.fn();toasts.push({n:r.n,d:r.d,l:200});ach('relic');sfx(800,.3,'sine',.07,500);state='shop';shopT=0;shopLog=''}
let bb=null,MAST=jpar('glb_mast',[0,0,0,0,0]),mInfo=null;function mlv(i){return Math.floor(Math.sqrt((MAST[i]||0)/150))}
let pet=null,petSel=0;
const GLB_PET_EVO_KEY='glb_pet_evolution_v1';
let GLB_PET_EVO=(()=>{try{return JSON.parse(localStorage.getItem(GLB_PET_EVO_KEY)||'{}')}catch(e){return {}}})();
function glbPetEvo(id){const q=GLB_PET_EVO[id]||{};return{xp:Math.max(0,Number(q.xp)||0),level:Math.max(0,Math.min(3,Number(q.level)||0))}}
function petXP(n){
 const P=pet;if(!P)return;
 if(P.lvl>=10){
  const E=glbPetEvo(P.ty),before=E.level;E.xp+=Math.max(0,Number(n)||0);
  const thresholds=[150,450,900];while(E.level<3&&E.xp>=thresholds[E.level])E.level++;
  GLB_PET_EVO[P.ty]=E;try{localStorage.setItem(GLB_PET_EVO_KEY,JSON.stringify(GLB_PET_EVO))}catch(e){}
  if(E.level>before){P.evo=E.level;P.pw=.9*(1+E.level*.12);P.max=110+E.level*20;P.hp=P.max;texts.push({x:P.x,y:P.y-86,s:'PET EVOLUTION TIER '+E.level+'!',l:110,z:22,col:'#80deea'});fx.push({x:P.x,y:P.y-20,l:28,ty:'ring',col:'#80deea',big:2});sfx(980,.35,'sine',.08,650)}
  return;
 }
 P.xp+=n;const need=20+P.lvl*15;if(P.xp>=need){P.xp-=need;P.lvl++;P.max+=8;P.hp=P.max;texts.push({x:P.x,y:P.y-80,s:'LEVEL UP! Lv'+P.lvl,l:70,z:20,col:'#ffd23f'});fx.push({x:P.x,y:P.y-20,l:20,ty:'ring',col:'#ffd23f'});sfx(800,.3,'sine',.07,500);if(P.lvl>=5)ach('pet5')}
}const PN=['🐺 Fang','🦅 Gale','🐉 Ember','🌟 Nova'],PD=['Fast melee biter','Dives from above, grabs berries','Spits fireballs from range','Heals you + homing stars (unlocked)'];
const BN=['Vice Admiral Ironjaw','Captain Blackpowder','Admiral Crimson Tide','Warlord Stormbreaker','Fleet Admiral Kuroshio'];
const NEW_ENEMY_TYPES=["reefstalker","ashmarauder","frostsentinel","stormcaller","duneprowler","voidling","coralbreaker","skyraider","ironbound","mirewitch","emberhound","glacierbrute","thunderclaw","phantomarcher","rootwarden","tidehunter","crystalgolem","nightblade","sunscorcher","riftbeast"];
const NEW_ENEMY_NAMES={"reefstalker":"Reef Stalker","ashmarauder":"Ash Marauder","frostsentinel":"Frost Sentinel","stormcaller":"Storm Caller","duneprowler":"Dune Prowler","voidling":"Voidling","coralbreaker":"Coral Breaker","skyraider":"Sky Raider","ironbound":"Ironbound Guard","mirewitch":"Mire Witch","emberhound":"Ember Hound","glacierbrute":"Glacier Brute","thunderclaw":"Thunderclaw","phantomarcher":"Phantom Archer","rootwarden":"Root Warden","tidehunter":"Tide Hunter","crystalgolem":"Crystal Golem","nightblade":"Nightblade","sunscorcher":"Sunscorcher","riftbeast":"Rift Beast"};
const ISLAND_BOSSES=["Abyssal Crownlord","Tempest Devourer","Frostbound Tyrant","Emberstorm Dragon","The Hollow Admiral","Coralbone Leviathan","Starfall Executioner","Worldroot Colossus","Crimson Tidebreaker","The Silent Emperor","Obsidian Behemoth","Moonlit Reaper","Thunder Maw","The Dread Corsair","Solaris Warlord","Voidglass Hydra","The Iron Oracle","Ashen Worldeater","Glacier Queen","Rift Monarch","The Deep Sea Judge","Skyfire Seraph","Bloodreef Titan","Eclipse Marauder","The Storm King","Cinderfang Overlord","The Lost Navigator","Astral Dreadnought","Blackwater Sovereign","The Shattered Saint","Venomwake Kraken","The Last Ronin","Sunken God-King","The Pale Tempest","Doomtide Colossus","The Eternal Corsair","Prism Dragon","Nightfall Regent","The Burning Leviathan","Gravestone Admiral","The Celestial Maw","Redmoon Behemoth","The Abyss Walker","Worldbreaker Seraph","The Forgotten Emperor","Star-Eater Monarch","The Final Tempest","Drowned Sun Titan","The Rift Sovereign","Grand Line Devourer"];
function rankOf(v){return v<300?'Rookie Pirate':v<1000?'Rising Star':v<2500?'Notorious Rogue':v<5000?'Supernova':v<9000?'Warlord':'Pirate King'}
function vaultConv(){try{if(!SOC||SOC.vconv)return;SOC.vconv=1;let v=0;const vt=SOC.vault||{};for(const k in vt){const it=ITM[k];if(it)v+=Math.round((it.price||0)*.25)*(vt[k]||0)}if(v>0){BANK+=v;svM();toasts.push({n:'Vault closed',d:'+'+v+' berries for your old items',l:260,ic:'🪙'})}SOC.vault={};SOC.load={};SOC.pack=[];socSave()}catch(e){}}
function newGame(i,mode){vaultConv();if(!heroOwned(i))i=0;if(!petOwned(petSel))petSel=0;if(mode)gMode=mode;rankMode=mode==='rank';rankResolved=false;rankWon=false;ch=i;const C=CH[i];p={x:W/2,y:G,vy:0,vx:0,face:1,hp:100,maxhp:100,haki:0,specialCd:0,specialDmg:1,cd:0,atk:0,pd:1,gat:0,inv:0,dash:0,dashcd:0,ult:0,pw:1,rev:0,sto:0,guardT:0,rel:[],dm:1,hg:1,spd:1,ber:BANK,sp:0,jumps:0,slamming:0,hitCount:0,wheal:0,thornb:0,bossm:1,oc:0,bossKills:0,dmgDealt:0};
 en=[];coins=[];parts=[];bul=[];shots=[];texts=[];barrels=[];ib={n:gMode==='arena'?'Training Arena':ISL[0].n,l:170};cb=null;pups=[];p.dm*=3.25*(1+.05*mlv(i))*(C.dmgm||1);p.maxhp=Math.round((p.maxhp+5*mlv(i)+(C.hp||0))*1.8);p.hp=p.maxhp;p.as=1.35;p.critb=(p.critb||0)+.12;p.spd=Math.min(1,p.spd*(C.spd||1));p.critb=C.crit||0;corpses=[];p.G={arm:0,hp:0,spd:0,dm:0,thorn:0,regen:0,guard:0,luck:0,crit:0,ls:0};p.gear={};p.bf={};p.pot={hp1:2};p.sel='hp1';p.pcd=0;p.rp=0;p.pacc=0;allies=[];raidAlly=0;dummyDmg=0;dummyT=0;{const st=SOC.stars[i]||1;p.dm*=1+.08*(st-1);p.maxhp=Math.round(p.maxhp*(1+.06*(st-1)));p.hp=p.maxhp;if(SOC.awk[i]){p.dm*=1.15;p.maxhp=Math.round(p.maxhp*1.15);p.hp=p.maxhp;p.specialDmg=(p.specialDmg||1)*1.08;p.as=1.1;p.shield=true;p.haki=0;if(C.type==='stretch')p.dm*=1.05;else if(C.type==='slash')p.as*=1.05;else if(C.type==='smash')p.armor=(p.armor||0)+.03;else{p.specialDmg=(p.specialDmg||1)*1.05;p.critb=(p.critb||0)+.03}p.awkForm=1}}p.ls=(p.ls||0)+(C.ls||0);p.armor=(p.armor||0)+(C.arm||0);p.luck=(p.luck||0)+(C.luck||0);/* legacy Haki gain passives retired */p.bb=(p.bb||1)+(C.bbm||0);p.pw*=C.pw||1;{const cl_=SOC&&SOC.clan?SOC.cLv:0;p.dm*=1+cl_*.01;p.maxhp+=cl_*3;p.hp=p.maxhp;p.ber+=cl_*10;if(!warMode&&!raidMode&&gMode!=='arena'&&SOC&&SOC.bonusBer){p.ber+=SOC.bonusBer;toasts.push({n:'War chest opened',d:'+'+SOC.bonusBer+' berries',l:200,ic:'🎁'});SOC.bonusBer=0;socSave()}}try{for(let i=0;i<SHOP.length;i++){if(SHOP[i].flat)continue;for(let k=0;k<(PLV[i]||0);k++)SHOP[i].fn()}p.gear={};for(const sl in EQG){const it=ITM[EQG[sl]];if(it&&it.type==='gear')p.gear[sl]=it}gearRecalc();p.pot=INV}catch(e){logErr('loadout',e.message)}p.dm*=permDamageMult(PERM[0]);p.armor=(p.armor||0)+.012*PERM[1];p.maxhp=Math.round(p.maxhp*(1+.06*PERM[2]));p.hp=p.maxhp;p.as=(p.as||1)*(1+.01*PERM[3]);p.critb=(p.critb||0)+.0025*PERM[4];p.bb=(p.bb||1)*(1+.01*PERM[5]);bb=null;kills=0;bestC=0;totB=0;ev=null;evT=0;hz=[];buff=0;fx=[];hs=0;zm=1;pet={x:390,y:petSel===0?G:G-130,face:1,ty:petSel,cd:24,dive:0,tx:0,hp:110,max:110,pw:.9,inv:0,flash:0,down:0,rt:0,lvl:1,xp:0};{const PE=glbPetEvo(petSel);pet.evo=PE.level;pet.pw=.9*(1+PE.level*.12);pet.max=110+PE.level*20;pet.hp=pet.max}wave=1;score=0;boss=false;bossSpawned=false;spawnLeft=6;shake=0;flash=0;combo=0;lv=new Array(24).fill(0);t=1;newBest=false;
 if(gMode==='bossrush'&&!warMode&&!raidMode){wave=3;boss=true;spawnLeft=2;p.ber+=waveReward(10)*3;ib={n:'Boss Rush: '+ISL[isI()].n,l:170}}
 else if(gMode==='bounty'&&!warMode&&!raidMode){wave=57;boss=true;spawnLeft=1;p.bountyStage=1;ib={n:'BOUNTY HUNT · STAGE 1/3 · ABYSSAL ISLAND',l:220}}else if(gMode==='xmas'&&!warMode&&!raidMode){wave=1;boss=true;spawnLeft=1;ib={n:'WINTERFRONT · CHRISTMAS EVENT',l:220};ev=null}
 else if(gMode==='arena'&&!warMode&&!raidMode){p.haki=0;p.ber+=200000;spawnLeft=0;spawn('dummy')}
 if(rankMode){wave=rankData.tier+1;boss=true;spawnLeft=0;clearT=0;bossSpawned=true;ev=null;spawn('boss');if(en[0]){en[0].name=['Rookie Challenger','Elite Duelist','Master Enforcer','Grandmaster Captain','Epic Warlord','Legendary Admiral','Mythic Emperor','Honor Champion'][rankData.tier];const rs=1.55+rankData.tier*.72+rankData.stars*.2;en[0].hp*=rs;en[0].max=en[0].hp;en[0].dmg*=1+rankData.tier*.28+rankData.stars*.07;en[0].sp*=1+rankData.tier*.07+rankData.stars*.02;capEnemyStats(en[0]);bb={n:en[0].name,l:160};} }
 state='play';paused=false;ctl.style.display='block'}
function startWave(){p.wHit=0;if(gMode==='arena'){spawnLeft=0;if(!en.some(e=>e.ty==='dummy'))spawn('dummy');state='play';ctl.style.display='block';return}
 if(p.wheal>0&&p.hp>0)healP(p.wheal);
 if(wave>=1&&(wave+1)%5===0)toasts.push({n:'Threat rising!',d:'Wave '+(wave+1)+': enemies are tougher, faster and hit harder',l:200,ic:'☠️'});if(pet){if(pet.down>0){pet.down=0;pet.hp=Math.round(pet.max*.4)}else pet.hp=Math.min(pet.max,pet.hp+pet.max*.3)}
 wave+=(gMode==='bossrush'?3:1);if(gMode==='bossrush'&&wave===51)wave=50;boss=gMode==='xmas'||gMode==='bossrush'||gMode==='bounty'||wave%10===0||wave===2000;p.ll=false;if(wave%10===0&&wave<=40)cb={n:CN[wave/10-1],l:210};if(wave===40)ach('w40');if(wave===60)ach('w60');if(wave===10&&DIF>=3)ach('nm');if((wave-1)%10===0||gMode==='bossrush')ib={n:ISL[isI()].n,l:170};if(wave===4)ach('island');if(wave===19)ach('gal');
 const evKeys=Object.keys(EVN);ev=(!boss&&wave>=2&&Math.random()<(gMode==='endless'?.72:.62))?evKeys[Math.floor(Math.random()*evKeys.length)]:null;evT=170;hz=[];barrels=[];p.dmgW=false;if(wave===5)ach('wave5');bossSpawned=false;spawnLeft=(gMode==='bounty'||gMode==='xmas')?1:(boss?Math.min(18,4+Math.floor(DIF/2)+Math.floor(wave/80)):Math.min(64,Math.round((6+Math.min(wave,45)*2.55)*DSP[DIF])));t=1;state='play';ctl.style.display='block'}
function spawn(fty){let side=0;for(let k=0;k<10;k++){side=60+Math.random()*(W-120);if(Math.abs(side-p.x)>260)break}let ty=fty||'grunt';
 if(fty){}else if(boss&&!bossSpawned){ty='boss';bossSpawned=true}else{const r=Math.random();if(wave>=20&&r>.9)ty='wraith';else if(wave>=15&&r>.82&&r<=.9)ty='golem';else if(wave>=3&&r>.6&&r<=.7)ty='shield';else if(wave>=6&&r>.72&&r<=.8)ty='ninja';else if(wave>=5&&r>.8&&r<=.88)ty='bomber';else if(wave>=4&&r>.88)ty='brute';else if(wave>=3&&r<.3)ty='gunner';else if(wave>=2&&r<.6)ty='sword';if(wave>=21&&Math.random()<.34)ty=NEW_ENEMY_TYPES[Math.floor(Math.random()*NEW_ENEMY_TYPES.length)]}
 const w=wave;let B={grunt:{hp:20+w*4,sp:1+Math.random()*.6+w*.05,s:1,dmg:6,col:'#2a4d9c'},sword:{hp:28+w*4,sp:1.5+w*.06,s:1,dmg:9,col:'#2e8b57'},gunner:{hp:16+w*3,sp:1.2,s:1,dmg:0,col:'#6d4c41'},boss:{hp:420+w*60,sp:1.1,s:1.8,dmg:22,col:'#7a1f1f'},brute:{hp:70+w*8,sp:.7,s:1.35,dmg:12,col:'#455a64'},bomber:{hp:22+w*3,sp:1.1,s:1,dmg:0,col:'#b71c1c'},ninja:{hp:24+w*3,sp:2.1,s:1,dmg:8,col:'#37474f'},shield:{hp:30+w*4,sp:1,s:1,dmg:7,col:'#546e7a'},golem:{hp:150+w*14,sp:.55,s:1.8,dmg:18,col:'#6d4c41'},wraith:{hp:30+w*3,sp:1.3,s:1,dmg:6,col:'#4a148c'},dummy:{hp:1e6,sp:0,s:1.2,dmg:0,col:'#8d6e63'}}[ty];
 if(NEW_ENEMY_TYPES.includes(ty)){const ei=NEW_ENEMY_TYPES.indexOf(ty),h=(ei*47+12)%360;B={hp:38+ei*8+w*(3+ei*.16),sp:.72+(ei%6)*.19,s:1+(ei%4)*.13,dmg:7+ei*1.15,col:`hsl(${h} 72% 52%)`}}
 const hm=ty==='boss'?Math.pow(HS(),.55):ty==='dummy'?1:HS();const modePressure=raidMode?1.16:gMode==='rank'?1.18:gMode==='bossrush'?1.16:gMode==='endless'?1.12:gMode==='bounty'?1.14:gMode==='xmas'?1.10:(window.crewActive===true?1.08:1);const enemyHP=Math.min(GAME_STAT_CAP,B.hp*DM[DIF]*hm*2.25*modePressure),enemyDMG=Math.min(GAME_STAT_CAP,65*w*DM[DIF]*modePressure);en.push({ty,x:ty==='dummy'?W*0.72:side,y:G,hp:ty==='dummy'?1e6:enemyHP,max:ty==='dummy'?1e6:enemyHP,sp:B.sp*DS[DIF]*CU(wave).spd*1.22*(1+Math.min(.7,wave*.008)),s:B.s,dmg:enemyDMG,col:B.col,name:ty==='boss'?ISLAND_BOSSES[Math.max(0,Math.floor((wave-1)/10))%ISLAND_BOSSES.length]:(ty==='dummy'?'Training Dummy':(NEW_ENEMY_NAMES[ty]||'')),rage:false,shd:ty==='shield'?40+wave*4:0,bt:ty==='boss'?(Math.floor(wave/3)-1)%3:0,cd:0,kb:0,frz:0,slow:0,t:0,lunge:0,vy:0,pcd:0,em:ty==='dummy'?0:52,shot:60+Math.random()*60,elite:false,_dead:false});const nw=en[en.length-1];if(!fty&&ty!=='boss'&&ty!=='shield'&&wave>=12&&Math.random()<.08+wave*.003)nw.shd=30+wave*3;if(ty!=='dummy'&&(t-lastPS>5||ty==='boss')){lastPS=t;portalSfx('open',side,nw)}if(ty==='boss'&&FIN[wave]&&wave%10!==0){nw.name=FIN[wave];nw.hp*=(wave>=50?3.4:2.2);nw.max=nw.hp;nw.s=2.1;if(gMode==='bounty'){nw.hp*=1.45;nw.max=nw.hp;nw.dmg*=1.25;nw.col=['#164e78','#7136a8','#087e8b'][wave-57]||nw.col;}if(gMode==='xmas'){const XMAS=[['Frostfang the Reindeer','#8ec5ff'],['Krampus Ironclaw','#b71c1c'],['Snow Queen Veyra','#80deea'],['Yule Titan Brumal','#6d4c9a'],['The Winter King','#ffd54f']][wave-1]||['Winter Champion','#8ec5ff'];nw.name=XMAS[0];nw.col=XMAS[1];nw.hp*=1.55+wave*.18;nw.max=nw.hp;nw.dmg*=1.18+wave*.04;nw.s=2.05;nw.customBoss='xmas';}if(wave===54){nw.customBoss='magma';nw.col='#c64b18'}else if(wave===60){nw.customBoss='dragon';nw.col='#8f1d16'}}if(ty==='boss'){bb={n:nw.name,l:160};sfx(70,.6,'sawtooth',.1,60)}else if(!fty&&wave>=4&&Math.random()<[.14,.16,.2,.26,.36][DIF]+CU(wave).elite+Math.min(.2,wave*.004)){nw.elite=true;nw.hp*=2.65;nw.max=nw.hp;nw.dmg*=1.38}capEnemyStats(nw)}
function burst(px,py,col,n,sp=8){if(lowFx)n=Math.max(2,Math.ceil(n/2));if(QI===0&&n>6)n=6;for(let i=0;i<n;i++)parts.push({x:px,y:py,vx:(Math.random()-.5)*sp,vy:-Math.random()*sp*.75,l:30,col})}
function dmg(e,d,dir,slow,opts){if(!e||e.em>0||e._dead)return;
 if(!(opts&&opts.raw)){d*=((p.specialHitWindow>0)?(p.specialDmg||1):1)*p.dm*(1+glbEvoLevel(ch)*.06)*(buff>0?1.5:1)*(has('berserk')&&p.hp<p.maxhp*.4?1.35:1)*(ev==='fury'?1.3:1)*(combo>=30?1.2:1);if(e.ty==='boss'||e.elite)d*=(has('compass')?1.2:1)*(p.bossm||1)}
 const crit=!(opts&&opts.raw)&&Math.random()<((has('dice')?.3:.15)+(p.critb||0));if(crit)d*=(p.critm||1.8);
 if(e.frz>0&&d>=16&&!(opts&&opts.raw)){d*=1.35;e.frz=Math.max(0,e.frz-30);texts.push({x:e.x,y:e.y-115*e.s,s:'SHATTER!',l:45,z:18,col:'#80d8ff'});burst(e.x,e.y-35,'#b3e5fc',10,10);ach('shatter')}
 if((e.pois>0||e.slow>0)&&(opts&&opts.elec)&&!inTh){inTh=true;d*=1.25;texts.push({x:e.x,y:e.y-115*e.s,s:'OVERLOAD!',l:45,z:18,col:'#ffd54f'});fx.push({x:e.x,y:e.y-35,l:16,ty:'ring',col:'#ffd54f',big:1.6});en.forEach(o=>{if(o!==e&&!o._dead&&Math.abs(o.x-e.x)<120)dmg(o,Math.max(10,d*.35),Math.sign(o.x-e.x)||1,false,{raw:true})});ach('shatter');inTh=false}
 if(e.shd>0){const ab=Math.min(e.shd,d*.65);e.shd-=ab;d*=.35;if(e.shd<=0){texts.push({x:e.x,y:e.y-100,s:'SHIELD BREAK!',l:50,z:18,col:'#4fc3f7'});fx.push({x:e.x,y:e.y-40,l:16,ty:'ring',col:'#4fc3f7'});e.frz=40;sfx(200,.2,'square',.07,200)}}
 d=Math.min(GAME_STAT_CAP,Math.max(0,Number(d)||0));e.hp-=d;
 if(e.raid){if(inAllyDmg)raidAlly+=d;else raidDmg+=d}
 if(e.ty==='dummy'){dummyDmg+=d;dummyT=180;if(e.hp<1e5)e.hp=1e6}
 if(inAllyDmg){e.hf=5;texts.push({x:e.x,y:e.y-90*e.s,s:fmtCombat(d),l:32,z:15,col:'#80deea'});return}
 p.dmgDealt=(p.dmgDealt||0)+d;
 {const lsr=(has('vamp')?.04:0)+(p.ls||0);if(lsr>0)p.hp=Math.min(p.maxhp,p.hp+d*lsr)}
 if(!(opts&&opts.raw)){p.hitCount=(p.hitCount||0)+1;if(has('stormjar')&&!inTh&&p.hitCount%8===0){inTh=true;fx.push({x:e.x,y:e.y-40,l:14,ty:'bolt',col:'#80d8ff'});dmg(e,24+wave*2,dir,false,{raw:true,elec:true});inTh=false}}
 if(has('thunder')&&!inTh&&Math.random()<.12){inTh=true;fx.push({x:e.x,y:e.y-40,l:14,ty:'bolt',col:'#fff59d'});en.forEach(o=>{if(o!==e&&!o._dead&&Math.abs(o.x-e.x)<170)dmg(o,15,Math.sign(o.x-e.x)||1,false,{elec:true})});inTh=false}
 if(has('trident')&&!(opts&&opts.twin)&&!(opts&&opts.raw)&&e.hp>0&&Math.random()<.2){dmg(e,d*.5,dir,slow,{twin:true,raw:true})}
 e.kb=dir*(e.ty==='dummy'?2:e.ty==='boss'?5:(e.ty==='brute'||e.ty==='golem')?7:14)*(has('fist')?1.4:1);if(slow)e.slow=140;e.hf=6;fx.push({x:e.x,y:e.y-40*e.s,l:8,ty:'streak',a:dir>0?0:Math.PI,col:'#fff'});burst(e.x,e.y-30,'#fff',6);shake=Math.max(shake,crit?9:5);if(crit){flash=3;flashC='#fff'}if(SHK&&!(p.ult>0))hs=Math.max(hs,e.hp<=0?7:crit?5:Math.min(6,2+Math.floor(d/15)));if(SHK&&!(p.ult>0))zm=Math.max(zm,crit?1.03:1.015);fx.push({x:e.x,y:e.y-40*e.s,l:12,ty:'star',col:crit?'#ff5252':'#fff'});if(e.ty!=='boss'&&e.ty!=='brute'&&e.ty!=='dummy')e.vy=-5;sfx(70,.15,'sine',.12,-30);
 texts.push({x:e.x,y:e.y-90*e.s,s:fmtCombat(d)+(crit?'!':''),l:40,z:crit?32:18,col:crit?'#ff5252':'#ffeb3b'});combo++;glbMasterySet('combo',combo);bestC=Math.max(bestC,combo);comboT=100;if(combo>=20)ach('combo20');if(combo>=30)ach('fever');if(crit)ach('crit');if(combo===50||combo===100||combo===200){buff=Math.max(buff,300);texts.push({x:p.x,y:p.y-140,s:'ON FIRE! x'+combo,l:80,z:30,col:'#ff7043'});fx.push({x:p.x,y:p.y-35,l:20,ty:'ring',col:'#ff7043',big:3})}if(combo%5===0){e.kb*=1.8;shake=10;if(SHK&&!(p.ult>0))hs=Math.max(hs,6);fx.push({x:e.x,y:e.y-40,l:20,ty:'ring',col:'#ffd23f'})}
 const hm2=(ev==='fury'?1.5:1)*(combo>=30?1.2:1)*(p.oc>0?1.35:1);/* Haki meter retired: special ability now uses a fixed cooldown. */sfx(180,.08,'square',.05,-80);
 if(e.hp<=0){e._dead=true;glbContractProgress('kills',1);glbMasteryAdd('kills',1);if(e.ty==='boss'){glbContractProgress('bosses',1);glbMasteryAdd('bosses',1);}ach('first');if(SOC){SOC.ek=SOC.ek||{};SOC.ek[e.ty]=(SOC.ek[e.ty]||0)+1}
  glbAddPlayerXP(e.ty==='boss'?140:e.elite?35:10+Math.min(30,Math.floor(wave*.35)));corpses.push({x:e.x,y:e.y,vx:(dir||1)*(5+Math.random()*4),vy:-8-Math.random()*3,rot:0,vr:(dir||1)*.22,l:55,col:e.col,hat:HM[e.ty],s:e.s});kills++;qp('kill',1);ksN=(t-ksT<130)?ksN+1:1;ksT=t;if(ksN>=2&&ksN<=9){const kb_=Math.max(ksN*5,Math.round(waveReward(wave)*.02*ksN*difficultyBerryMult()));texts.push({x:e.x,y:e.y-135*e.s,s:['','','DOUBLE KILL!','TRIPLE KILL!','QUAD KILL!','RAMPAGE!','UNSTOPPABLE!','LEGENDARY!','GODLIKE!','MYTHIC!'][ksN]+' +'+kb_,l:62,z:20+ksN,col:'#ff9800'});p.ber+=kb_;totB+=kb_;sfx(500+ksN*60,.15,'triangle',.06,300)}earnP(e.ty==='boss'?30:e.elite?8:.65+wave*.025);if(e.ty==='boss'||e.elite)texts.push({x:e.x,y:e.y-110,s:'+'+(e.ty==='boss'?25:6)+' 🦪',l:70,z:16,col:'#80deea'});if(e.ty==='boss'){qp('boss',1);p.bossKills=(p.bossKills||0)+1;if(gMode==='bossrush'&&p.bossKills>=5)ach('bossrush');if(gMode==='bounty'){p.bountyStage=Math.min(3,Math.max(1,wave-56));texts.push({x:e.x,y:e.y-155,s:'BOUNTY TARGET '+p.bountyStage+'/3 CLEARED',l:100,z:20,col:'#58e6d2'})}}
  if(e.elite){ach('elite');score+=100}if(pet&&pet.down===0)petXP(e.ty==='boss'?30:3);if(e.ty==='boss'){ach('boss')}fx.push({x:e.x,y:e.y-40*e.s,l:20,ty:'ring',col:'#ffd23f'});if(SHK)zm=Math.max(zm,e.ty==='boss'?1.08:1.035);const m=(1+Math.floor(combo/10)*.5)*(has('poster')?1.15:1);score+=Math.round((e.ty==='boss'?500:50)*m*[.8,1,1.2,1.5,2][DIF]);if(score>=9000)ach('king');const n=e.ty==='boss'?16:e.elite?9:e.ty==='golem'?6:3;for(let i=0;i<n;i++)0&&coins.push({x:e.x+i*8-20,y:e.y-30,vy:-5-Math.random()*3});burst(e.x,e.y-30,'#ffd23f',18);sfx(120,.2,'sawtooth',.06,-60);if(e.ty==='boss'){if(gMode==='bounty'){const bountyPay=15000+wave*250;texts.push({x:e.x,y:e.y-130,s:'BOUNTY +'+bountyPay.toLocaleString()+' ฿',l:90,z:22,col:'#58e6d2'});p.ber+=bountyPay}shake=14;for(let i=0;i<22;i++)0&&coins.push({x:60+Math.random()*(W-120),y:-20-Math.random()*260,vy:1+Math.random()*2});texts.push({x:W/2,y:120,s:'BOSS DEFEATED!',l:80,z:32,col:'#ffd23f'})}}}
function kbEnter(){if(state==='title')state='select';else if(state==='select')newGame(ch);else if(state==='over')state='select';else if(state==='shop')startWave()}
function togglePause(){if(state==='play'){paused=!paused;if(paused)clearKeys()}}
function update(){if(rankMode&&state==='over'){rankWon=false;resolveRank();state='rankresult';ctl.style.display='none'}t++;if(state==='play'&&!paused&&innerWidth<900&&innerHeight>innerWidth*1.15){paused=true;clearKeys()}chatTick();boxVis();zm=1+(zm-1)*.85;if(state==='relic'&&(ASH||BOT)){relT++;if(relT>90)pickRelic(relOpts[Math.floor(Math.random()*relOpts.length)])}if(state==='victory'&&BOT){vT++;if(vT>220){vT=0;afterBoss()}}
 if(state==='ending'){endT++;if(endT===1)sfx(50,1,'sawtooth',.12,-20);if(endT===215)sfx(1200,.8,'sine',.08,-900);if(endT===252)[523,659,784,1047].forEach((fq,i)=>setTimeout(()=>sfx(fq,.6,'sine',.06),i*180));if(endT===822)[392,523,659,784].forEach((fq,i)=>setTimeout(()=>sfx(fq,.7,'sine',.06),i*200));if(endT>=ENDLEN&&!endF){endF=true;chatEvent('ending');fanfare(endV===2?'true':'ending')}if(BOT&&endT>ENDLEN+200)afterBoss()}
 if(state==='title'||state==='select'||state==='evolution'||state==='rank'||state==='rankresult'||state==='ach'||state==='codex'||state==='log'||state==='gpt'||state==='relic'||state==='victory'||state==='ending'||state==='social'||state==='diag'||state==='mshop'||state==='xmas'||state==='xmasshop'||state==='contracts'||state==='mastery'||state==='profile')return;
 if(state==='shop'&&(ASH||BOT)){shopT++;if(shopT===45)smartBuy();if(shopT>170){shopT=0;startWave()}}
 if(state==='over'&&BOT&&!rankMode){overT++;if(overT>200){overT=0;newGame(ch)}}
 if(state==='shop'||state==='over'){for(let i=0;i<parts.length;i++){const q=parts[i];q.x+=q.vx;q.y+=q.vy;q.vy+=.3;q.l--}compact(parts,q=>q.l>0);return}
 if(paused)return;if(t%45===0&&state==='play'){try{if(!raidMode&&gMode!=='arena'&&gMode!=='bossrush'){BANK=Math.max(0,Math.floor(p.ber));localStorage.setItem('glb_bank',BANK)}localStorage.setItem('glb_inv',JSON.stringify(INV))}catch(e){}}if(hs>0){hs--;return}const C=CH[ch];
 if(BOT)botThink(C);
 potStep();if(p.oc>0)p.oc--;if(dummyT>0){dummyT--;if(dummyT===0)dummyDmg=0}
 const ub=document.getElementById('u'),rdy=combo>=cmb()&&p.ult===0;if(ub._s!==rdy){ub._s=rdy;ub.style.display=rdy?'flex':'none'}
 if(ACB&&rdy&&en.length)keys['u']=true;
 if((keys['u']||keys['c'])&&rdy&&en.length){keys['u']=false;p.ult=130;glbMasteryAdd('ultimates',1);ach('ult');p.gat=0;p.atk=0;p.dash=0;p.slamming=0;comboT=999;flash=10;flashC=CH[ch].acc;sfx(60,.6,'sawtooth',.1,300);texts.push({x:p.x,y:p.y-130,s:ULTN[ch],l:70,z:34,col:CH[ch].acc})}
 if(p.ult>0){ultStep();return}
 const vb=document.getElementById('v'),nr=!!(pet&&pet.down>0);if(vb._s!==nr){vb._s=nr;vb.style.display=nr?'flex':'none'}
 const revCh=nr&&(keys['e']||keys['v'])&&Math.abs(p.x-pet.x)<120&&p.y>=G&&p.gat===0,grd=!!keys['g']&&p.y>=G&&p.gat===0&&p.atk===0&&!revCh,chan=revCh||grd;p.guardT=grd?(p.guardT||0)+1:0;
 if(revCh){p.rev++;if(p.rev%6===0)burst(pet.x,pet.y-20,'#8f8',3,5);if(p.rev>=90){p.rev=0;pet.down=0;ach('revive');pet.hp=Math.round(pet.max*.6);pet.inv=60;pet.cd=30;fx.push({x:pet.x,y:pet.y-20,l:20,ty:'ring',col:'#88ff88',big:1.5});texts.push({x:pet.x,y:pet.y-60,s:'REVIVED!',l:50,z:20,col:'#88ff88'});sfx(700,.3,'sine',.07,500);burst(pet.x,pet.y-20,'#8f8',20,10)}}else p.rev=0;
 const L=!chan&&(keys['arrowleft']||keys['a']),R=!chan&&(keys['arrowright']||keys['d']);
 if(p.dash>0){p.dash--;p.x+=p.face*14}else if(!p.slamming){const sm=(combo>=15?1.1:1);if(L&&!R){p.x-=5*p.spd*sm;p.face=-1}if(R&&!L){p.x+=5*p.spd*sm;p.face=1}}
 p.x=Math.max(20,Math.min(W-20,p.x));if((L||R)&&p.y>=G&&p.dash===0&&t%7===0)parts.push({x:p.x-p.face*8,y:G-3,vx:-p.face*1.2,vy:-1.2,l:16,col:'rgba(210,190,160,.7)'});if(p.dash>0&&t%2===0)parts.push({x:p.x-p.face*10,y:G-4,vx:-p.face*2,vy:-.5,l:18,col:'rgba(255,255,255,.6)'});
 const jKey=!chan&&(keys['arrowup']||keys['w']||keys[' ']);
 if(jKey&&!p._j&&p.jumps<2&&!p.slamming){p._j=1;p.jumps++;p.vy=(ev==='lowgrav'?-10.5:-14)*(p.jumps===2?.9:1);if(p.jumps===2)fx.push({x:p.x,y:p.y,l:12,ty:'ring',col:'#80d8ff',big:.6});sfx(p.jumps===2?420:300,.12,'sine',.05,200)}if(!jKey)p._j=0;
 if(p.y<G-18&&!p.slamming&&p.gat===0&&(keys['s']||keys['arrowdown']||keys['g'])){p.slamming=1;p.vy=20;p.inv=Math.max(p.inv,14);sfx(180,.15,'sawtooth',.06,-100)}
 p.vy+=ev==='lowgrav'?.36:.7;p.y+=p.vy;if(p.y>=G){if(p.slamming){p.slamming=0;const sr=has('anchor')?190:130,sd=(24+wave*2)*(has('anchor')?2:1);let sh=0;fx.push({x:p.x,y:G-4,l:20,ty:'ring',col:'#ffd23f',big:has('anchor')?2.2:1.5});burst(p.x,G-6,'#ffd23f',16,12);shake=Math.max(shake,12);sfx(65,.28,'sawtooth',.09,-30);en.forEach(e=>{if(!e._dead&&!(e.em>0)&&Math.abs(e.x-p.x)<sr&&Math.abs(e.y-G)<90){sh++;e.vy=-8;dmg(e,sd,Math.sign(e.x-p.x)||1)}});if(sh>=3)ach('slammer')}else if(p.vy>6)burst(p.x,G-4,'rgba(210,190,160,.8)',8,6);p.y=G;p.vy=0;p.jumps=0}
 if(p.inv>0)p.inv--;if(p.dashcd>0)p.dashcd--;if(p.cd>0)p.cd--;if(p.sp>0)p.sp--;if(p.specialCd>0)p.specialCd--;if(p.specialHitWindow>0)p.specialHitWindow--;
 if(!chan&&(keys['l']||keys['shift'])&&p.dashcd===0&&p.dash===0){p.dash=10;p.dashcd=Math.round((has('comet')?25:50)*(p.dashm||1));p.inv=14;burst(p.x,p.y-20,'#fff8',8,5)}
 if(((AUTO||BOT)||AIM_ASSIST)&&!chan&&p.dash===0){let ne=null,score=1e9;en.forEach(e=>{if(e.hp<=0||e.em>0)return;const d=Math.abs(e.x-p.x)+Math.abs(e.y-p.y)*1.6;if(d<score){score=d;ne=e}});if(ne&&score<520)p.face=Math.sign(ne.x-p.x)||p.face}
 if(AIM_ASSIST&&!chan&&(keys['j']||keys['z'])){let target=null,score=1e9;en.forEach(e=>{if(e.hp<=0||e.em>0)return;const d=Math.abs(e.x-p.x)+Math.abs(e.y-p.y)*1.8;if(d<score){score=d;target=e}});if(target&&score<560)p.face=Math.sign(target.x-p.x)||p.face}
 const aa=(AUTO||BOT)&&en.some(e=>e.hp>0&&!(e.em>0)&&(e.x-p.x)*p.face>-40&&(e.x-p.x)*p.face<(C.type==='proj'?420:C.type==='slash'?120:C.type==='smash'?140:190*(p.g5>0?1.4:1))&&Math.abs(e.y-p.y)<80);
 if(!chan&&(keys['j']||keys['z']||aa)&&p.cd===0&&p.gat===0&&p.dash===0){p.cd=atkCD(C);p.pd=p.face;
  if(C.customKit){customHeroBasic(C)}
  else if(C.type==='smash'){p.atk=16;en.forEach(e=>e.h1=false);sfx(150,.15,'sawtooth',.07,-60)}else if(C.type==='slash'){p.atk=12;en.forEach(e=>e.h1=false);sfx(400,.1,'sawtooth',.05,-250)}else if(C.type==='stretch'){p.atk=16;en.forEach(e=>e.h1=false);sfx(240,.1,'triangle',.06,-100)}
  else if(C.sh){p.atk=8;fireHero(C)}else{p.atk=8;shots.push({x:p.x+p.face*20,y:p.y-38,vx:p.face*(ch===1?10:ch===4?20:ch===5?12:14),ice:ch===2,hom:(ch===5||AIM_ASSIST),pierce:ch===4,hit:[],l:70,d:C.dmg});sfx(ch===1?200:ch===4?900:600,.12,'sawtooth',.04,ch===1?100:-300)}}
 if(p.atk>0){p.atk--;if(!C.customKit&&C.type!=='proj'&&p.atk>6)p.x+=p.pd*(C.type==='slash'?5:3);
  if(!C.customKit&&C.type==='smash'&&p.atk===8){const cxs=p.x+p.pd*70;fx.push({x:cxs,y:G-6,l:22,ty:'ring',col:C.acc,big:1.1});burst(cxs,G-8,'#8d6e63',22,12);shake=Math.max(shake,12);zm=Math.max(zm,1.03);sfx(70,.3,'sawtooth',.1,-40);en.forEach(e=>{const d=(e.x-p.x)*p.pd;if(d>-40&&d<190&&Math.abs(e.y-p.y)<90){e.vy=-7;dmg(e,e.ty==='boss'?Math.max(14,C.dmg*.75):C.dmg,p.pd);e.kb=p.pd*16}})}
  if(!C.customKit&&C.type==='slash'){en.forEach(e=>{const d=(e.x-p.x)*p.pd;if(d>-60&&d<130+e.s*20&&Math.abs(e.y-p.y)<80&&!e.h1){e.h1=true;dmg(e,e.ty==='boss'?Math.max(14,C.dmg*.75):C.dmg,p.pd,false,{elec:ch===3})}})}
  if(!C.customKit&&C.type==='stretch'){if(p.g5>0&&p.atk===6)en.forEach(e=>e.h1=false);const len=Math.sin((16-p.atk)/16*Math.PI)*(p.g5>0?300:210),sx_=p.x+p.pd*len;
   en.forEach(e=>{const lo=Math.min(p.x,sx_)-30*e.s,hi=Math.max(p.x,sx_)+30*e.s;if(e.x>lo&&e.x<hi&&Math.abs(e.y-p.y)<70&&!e.h1){e.h1=true;dmg(e,e.ty==='boss'?Math.max(14,C.dmg*.75):C.dmg,p.pd)}})}
  barrels.forEach(b=>{if(!b.dead&&Math.abs(b.x-(p.x+p.pd*80))<95&&Math.abs(b.y-p.y)<90)detonateBarrel(b)})}
 if(!chan&&(keys['k']||keys['x'])&&p.specialCd<=0&&p.gat===0&&p.sp===0){p.specialCd=300;p.specialHitWindow=3;sfx(80,.5,'sawtooth',.08,200);
  if(ch===0){luffySpecial()}else if(SOC.awk&&SOC.awk[ch]){p.sp=72;flash=12;flashC=C.acc||'#ffd23f';shake=9;const near=en.filter(e=>e.hp>0&&!(e.em>0)&&Math.abs(e.x-p.x)<(C.type==='proj'?440:260)&&Math.abs(e.y-p.y)<150);if(C.type==='stretch'){near.forEach(e=>dmg(e,e.ty==='boss'?52:76,Math.sign(e.x-p.x)||p.face));fx.push({x:p.x,y:p.y-30,l:24,ty:'ring',col:C.acc,big:3})}else if(C.type==='slash'){near.forEach(e=>{dmg(e,e.ty==='boss'?46:66,Math.sign(e.x-p.x)||p.face);e.frz=Math.max(e.frz||0,18)});for(let q=0;q<5;q++)fx.push({x:p.x+(q-2)*42,y:p.y-45,l:18,ty:'slash',col:C.acc})}else if(C.type==='smash'){near.forEach(e=>{dmg(e,e.ty==='boss'?58:82,Math.sign(e.x-p.x)||p.face);e.kb=(e.kb||0)+p.face*8});p.shield=true;fx.push({x:p.x,y:G-8,l:28,ty:'ring',col:C.acc,big:3.8})}else{for(let q=-1;q<=1;q++)shots.push({x:p.x+p.face*22,y:p.y-38+q*13,vx:p.face*17,vy:q*1.8,ice:false,pierce:true,hit:[],l:70,d:34,hero:1,col:C.acc});}if(!SOC.awkRewards)SOC.awkRewards={};if(!SOC.awkRewards[ch]){SOC.awkRewards[ch]=1;SOC.pearls+=150;socSave();toasts.push({n:'AWAKENING MILESTONE!',d:'+150 Pearls · first awakened skill use',l:300,ic:'🦪'})}else toasts.push({n:awakeningSkillName(C.type)+'!',d:'Awakening skill unleashed',l:180,ic:'✨'});sfx(260,.35,'sawtooth',.08,500)}else if(C.customKit)customHeroSpecial(C);else if(C.spk)doSpecials(C);
  else if(ch===4)p.sto=80;
  else if(ch===5){p.sp=40;flash=24;flashC='#e1bee7';shake=20;zm=1.08;fx.push({x:p.x,y:p.y-30,l:20,ty:'ring',col:'#e1bee7',big:5});fx.push({x:p.x,y:p.y-30,l:20,ty:'ring',col:'#fff',big:3});en.forEach(e=>dmg(e,e.ty==='boss'?60:90,Math.sign(e.x-p.x)||1));for(let i=0;i<60;i++)parts.push({x:p.x,y:p.y-30,vx:(Math.random()-.5)*28,vy:(Math.random()-.5)*20,l:50,col:['#e1bee7','#fff','#ffd54f','#80d8ff'][i%4]})}
  else if(ch===1){p.sp=30;flash=14;flashC='#ff7a18';shake=16;fx.push({x:p.x,y:p.y-30,l:20,ty:'ring',col:'#ff7a18',big:3});fx.push({x:p.x,y:p.y-30,l:20,ty:'ring',col:'#ffd23f',big:2});en.forEach(e=>{if(Math.abs(e.x-p.x)<290)dmg(e,e.ty==='boss'?40:55,Math.sign(e.x-p.x)||1)});for(let i=0;i<40;i++)parts.push({x:p.x,y:p.y-30,vx:(Math.random()-.5)*20,vy:-Math.random()*10,l:40,col:'#ff9800'})}
  else if(ch===2){p.sp=30;flash=14;flashC='#8fe3ff';en.forEach(e=>{e.frz=170;dmg(e,12,0)})}else{p.sp=30;flash=16;flashC='#fff59d';shake=12;en.forEach(e=>{dmg(e,e.ty==='boss'?45:60,0,false,{elec:true});e.frz=40;fx.push({x:e.x,y:e.y-40,l:14,ty:'bolt',col:'#fff59d'});burst(e.x,e.y-40,'#fff59d',20,14)})}}
 if(p.sto>0){p.sto--;p.inv=2;if(p.sto%3===0){const tg=en.length?en[Math.floor(Math.random()*en.length)]:null,dr=tg?(Math.sign(tg.x-p.x)||1):p.face,fr=tg?Math.max(8,Math.abs(tg.x-p.x)/18):1;shots.push({x:p.x+dr*20,y:p.y-38,vx:dr*18,vy:tg?(tg.y-35-(p.y-38))/fr:0,ice:false,pierce:true,hit:[],l:60,d:14});sfx(800,.05,'square',.03,-300)}}
 if(p.gat>0){p.gat--;p.inv=2;if(p.gat%5===0)en.forEach(e=>{if(Math.abs(e.x-p.x)<240&&Math.abs(e.y-p.y)<80)dmg(e,e.ty==='boss'?5:8,Math.sign(e.x-p.x))})}
 shots.forEach(s=>{if(s.hom){let nt=null;en.forEach(e=>{if(e.hp>0&&(!nt||Math.abs(e.x-s.x)<Math.abs(nt.x-s.x)))nt=e});if(nt){s.y+=Math.max(-5,Math.min(5,((nt.y-35)-s.y)*.12));s.vx+=Math.sign(nt.x-s.x)*.5;s.vx=Math.max(-14,Math.min(14,s.vx))}}
 s.x+=s.vx;s.y+=s.vy||0;s.l--;if(!lowFx||t%2===0)parts.push({x:s.x,y:s.y+(Math.random()-.5)*10,vx:-s.vx*.15,vy:(Math.random()-.5)*2,l:14,col:s.ice?'#b3e5fc':'#ff7043'});
 barrels.forEach(b=>{if(!s.dead&&!b.dead&&Math.abs(b.x-s.x)<26&&Math.abs((b.y-20)-s.y)<36){if(!s.pierce)s.dead=true;detonateBarrel(b)}});
 en.forEach(e=>{if(!s.dead&&!(e.em>0)&&!e._dead&&!(s.hit&&s.hit.includes(e))&&Math.abs(e.x-s.x)<26*e.s&&Math.abs((e.y-35*e.s)-s.y)<45*e.s){if(s.pierce)s.hit.push(e);else s.dead=true;dmg(e,s.d,Math.sign(s.vx),s.ice,{elec:s.elec});if(s.pois)e.pois=Math.max(e.pois||0,220);if(s.slow)e.slow=130;if(s.pull)e.kb=-Math.sign(s.vx)*11;if(s.kbm)e.kb*=s.kbm;burst(s.x,s.y,s.col||(s.ice?'#8fe3ff':'#ff9800'),(s.ice||s.hero)?10:22,12);if(!s.ice&&!s.pierce&&!s.hom&&!s.hero){fx.push({x:s.x,y:s.y,l:20,ty:'ring',col:'#ff9800'});en.forEach(o=>{if(o!==e&&!o._dead&&Math.abs(o.x-s.x)<90)dmg(o,s.d*.5,Math.sign(o.x-s.x)||1)})}}})});compact(shots,s=>!s.dead&&s.l>0&&s.x>-20&&s.x<W+20);
 if(evT>0)evT--;
 if(ev==='gale'&&t%90===0){const push=Math.random()<.5?-1:1;p.x=Math.max(24,Math.min(W-24,p.x+push*32));en.forEach(e=>{if(!e._dead)e.x=Math.max(24,Math.min(W-24,e.x-push*18))})}
 if(ev==='tide'&&t%180===0){const side=Math.random()<.5?0:W;hz.push({x:side?W-70:70,t:42,r:90,pw:24,safe:true,eo:true});en.forEach(e=>{if(!e._dead)e.kb+=(side?-1:1)*5})}
 if(ev==='frost'&&t%110===0)en.forEach(e=>{if(!e._dead&&e.ty!=='boss')e.slow=Math.max(e.slow||0,75)});
 if(ev==='ember'&&t%115===0)hz.push({x:40+Math.random()*(W-80),t:45,r:58,pw:20});
 if(ev==='treasure'&&t%150===0)coins.push({x:45+Math.random()*(W-90),y:G-90,vy:-1,dead:false});
 if(ev==='ambush'&&t%210===0&&spawnLeft>0&&en.length<8){spawn();spawnLeft--}
 if(ev==='mirror'&&t%240===0&&en.length<8){const e=en.find(q=>q.ty!=='boss'&&!q._dead);if(e){const cp={...e,x:Math.max(35,Math.min(W-35,W-e.x)),hp:e.max*.35,max:e.max*.35,em:35,elite:false,name:'Mirror Shade',_dead:false};en.push(cp)}}
 if(ev==='quake'&&t%135===0)hz.push({x:50+Math.random()*(W-100),t:48,r:76,pw:28});
 if(ev==='static'&&t%95===0){const tg=en.filter(e=>!e._dead&&e.em<=0);if(tg.length){const e=tg[Math.floor(Math.random()*tg.length)];fx.push({x:e.x,y:e.y-45,l:18,ty:'bolt',col:'#ffee58'});dmg(e,20+wave,0,false,{raw:true,elec:true})}}
 if(ev==='crosswind'&&t%60===0&&p.y<G-20)p.vx+=(Math.random()<.5?-1:1)*1.5;
 if(ev==='undertow'&&t%12===0)p.x+=Math.sign(W/2-p.x)*1.3;
 if(ev==='fogbank'&&t%180===0)toasts.push({n:'FOGBANK',d:'Keep track of enemy silhouettes!',l:70,ic:'🌫️'});
 if(ev==='starlight'&&t%125===0)hz.push({x:50+Math.random()*(W-100),t:42,r:65,pw:18,safe:true});
 if(ev==='wildfire'&&t%160===0)hz.push({x:W/2,t:55,r:100,pw:32});
 if(ev==='echo'&&t%170===0){const e=en.find(q=>!q._dead&&q.ty!=='boss');if(e)hz.push({x:e.x,t:36,r:70,pw:22,safe:true})}
 if(ev==='supply'&&t%200===0){coins.push({x:W/2,y:G-110,vy:-1,dead:false});toasts.push({n:'SUPPLY DROP',d:'A bonus cache landed!',l:100,ic:'📦'})}
 if(ev==='phantom'&&t%190===0&&spawnLeft>0&&en.length<8){spawn('wraith');spawnLeft--}
 if(ev==='rush'&&t%75===0&&spawnLeft>0&&en.length<9){spawn();spawnLeft--}
 if(ev==='bounty'&&t===190){const e=en.find(q=>!q._dead&&q.ty!=='boss');if(e){e.elite=true;e.hp*=1.35;e.max=e.hp;e.name='Bounty Mark';toasts.push({n:'BOUNTY MARKED',d:'Defeat the marked raider for bonus rewards',l:120,ic:'💎'})}}
 if(ev==='maelstrom'&&t%85===0){p.x=Math.max(30,Math.min(W-30,p.x+(Math.random()-.5)*100));en.forEach(e=>{if(!e._dead)e.x=Math.max(30,Math.min(W-30,e.x+(W/2-e.x)*.12))})}
 if(ev==='berry'&&t%22===0)0&&coins.push({x:30+Math.random()*(W-60),y:-10,vy:2});if(ev==='breeze'){p.hp=Math.min(p.maxhp,p.hp+.04);if(pet&&pet.down===0)pet.hp=Math.min(pet.max,pet.hp+.03)}
 if(ev==='squall'&&t%75===0){const tg=en.filter(e=>e.hp>0&&!(e.em>0));if(tg.length){const e=tg[Math.floor(Math.random()*tg.length)];fx.push({x:e.x,y:e.y-40,l:14,ty:'bolt',col:'#80d8ff'});dmg(e,26+wave*2,0,false,{raw:true,elec:true})}}
 if(ev==='whirl'){en.forEach(e=>{if(!e._dead&&!(e.em>0)&&Math.abs(W/2-e.x)>25)e.x+=Math.sign(W/2-e.x)*1.2})}
 if(gMode!=='arena'&&!boss&&t%420===0&&barrels.length<2)barrels.push({x:100+Math.random()*(W-200),y:G,dead:false});
 compact(barrels,b=>!b.dead);
 if(CU(wave).rain&&t%150===0)hz.push({x:30+Math.random()*(W-60),t:50});if(ev==='meteor'&&t%48===0)hz.push({x:30+Math.random()*(W-60),t:45});if(ev==='gravwell'){if(Math.abs(W/2-p.x)>20)p.x+=Math.sign(W/2-p.x)*.6;en.forEach(e=>{if(Math.abs(W/2-e.x)>10)e.x+=Math.sign(W/2-e.x)*.8})}
 if(ev==='cannon'&&t%100===0)hz.push({x:Math.random()<.5?p.x+(Math.random()-.5)*160:30+Math.random()*(W-60),t:55});
 hz.forEach(h=>{h.t--;if(h.t===0){fx.push({x:h.x,y:G-10,l:20,ty:'ring',col:'#ff7043',big:1.2});burst(h.x,G-10,'#ff7043',20,14);shake=Math.max(shake,10);sfx(70,.3,'sawtooth',.1,-30);if(!h.safe&&Math.abs(h.x-p.x)<58&&p.y>G-45&&p.inv===0)hurt(14);if(!h.safe&&pet&&pet.down===0&&pet.inv<=0&&Math.abs(h.x-pet.x)<58&&pet.y>G-50)hurtPet(12);if(!h.eo)en.forEach(e=>{if(Math.abs(e.x-h.x)<(h.r||60))dmg(e,h.pw||35,Math.sign(e.x-h.x)||1)})}});compact(hz,h=>h.t>0);
 if(spawnLeft>0&&t%Math.max(14,54-Math.floor(wave*.9)-DIF*4)===0&&en.length<Math.min(64,9+Math.floor(wave/6)+DIF)){spawn();spawnLeft--}
 en.forEach(e=>{if(e.em>0){e.em--;if(e.em===30){fx.push({x:e.x,y:G-45,l:14,ty:'ring',col:'#80d8ff'});shake=Math.max(shake,3);portalSfx('emerge',e.x,e)}if(e.em===12)portalSfx('close',e.x,e);if(e.em>14&&e.em%16===0)tone(170+e.x%60,230,.22,'sine',.015,(e.x/W-.5)*1.6);return}e.t++;e.vy+=.7;e.y+=e.vy;if(e.y>G){if(e.vy>5)burst(e.x,G-4,'rgba(210,190,160,.8)',6,6);e.y=G;e.vy=0}
  if(e.pois>0){e.pois--;if(e.pois%20===0){texts.push({x:e.x,y:e.y-90*e.s,s:'☠',l:25,z:14,col:'#9ccc65'});burst(e.x,e.y-40,'#7cb342',3,4);dmg(e,4*p.dm,0,false,{raw:true})}}
  if(e.frz>0)e.frz--;if(e.slow>0)e.slow--;const sm=(e.frz>0?0:(e.slow>0?.4:1))*(ev==='frenzy'?1.3:1);e.x+=e.kb;e.kb*=.8;e.cd--;
  const targets=[{kind:'player',o:p}];if(!rankMode&&!raidMode&&!window.glbSoloRaid)allies.forEach(a=>{if(a.down<=0)targets.push({kind:'ally',o:a})});if(pet&&pet.down===0)targets.push({kind:'pet',o:pet});if(e.taT<=0||!targets.some(q=>q.kind===e.taKind&&(q.kind==='player'||q.o===e.taRef))){if(targets.length>1&&Math.random()<.85){const q=targets[1+Math.floor(Math.random()*(targets.length-1))];e.taKind=q.kind;e.taRef=q.o}else{e.taKind='player';e.taRef=p}e.taT=24+Math.random()*32}else e.taT--;const target=targets.find(q=>q.kind===e.taKind&&(q.kind==='player'||q.o===e.taRef))||targets[0];
  const dx=target.o.x-e.x,ad=Math.abs(dx),dir=Math.sign(dx)||1;
  if(e.ty==='dummy'){e.x=Math.max(60,Math.min(W-60,e.x));return}
  if(Math.abs(e.kb)<.5&&sm>0){
   if(wave>=4&&e.ty!=='boss'&&e.ty!=='golem'&&e.y>=G&&((e.dc=(e.dc||0)-1)<=0)&&shots.some(q=>Math.abs(q.x-e.x)<95&&Math.sign(q.vx)===Math.sign(e.x-q.x)&&Math.abs(q.y-(e.y-35))<55)&&Math.random()<Math.min(.82,.48+wave*.006)){e.vy=-9.5;e.dc=Math.max(48,100-Math.floor(wave*.6));e.x+=(Math.random()<.5?-1:1)*30;fx.push({x:e.x,y:e.y-20,l:10,ty:'star',col:'#b0bec5'})}
   if(e.ty==='bomber'){if(ad<260)e.x-=dir*e.sp*sm;else if(ad>360)e.x+=dir*e.sp*sm;e.shot--;if(e.shot<=0){e.shot=Math.max(80,140-Math.floor(wave*1.3));bul.push({x:e.x,y:e.y-60,vx:dir*Math.min(7,ad/57),vy:-9,g:1,l:400})}}else if(e.ty==='gunner'){if(ad<230)e.x-=dir*e.sp*sm;else if(ad>340)e.x+=dir*e.sp*sm;e.shot--;if(e.bst>0&&--e.bt2<=0){e.bst--;e.bt2=9;bul.push({x:e.x,y:e.y-40,vx:dir*5,l:200})}if(e.shot<=0){e.shot=Math.max(55,110-Math.floor(wave*1.2));bul.push({x:e.x,y:e.y-40,vx:dir*5,l:200});if(wave>=6){e.bst=wave>=16?2:1;e.bt2=9}}}
   else if(e.ty==='golem'){e.x+=dir*e.sp*sm;if(sm>0&&e.t%220===0){bul.push({x:e.x,y:G-12,vx:5,w:1,l:140});bul.push({x:e.x,y:G-12,vx:-5,w:1,l:140});shake=Math.max(shake,8);fx.push({x:e.x,y:G,l:20,ty:'ring',col:'#a1887f'})}}else if(e.ty==='wraith'){e.x+=dir*e.sp*sm*.6;if(sm>0&&e.t%150===0){fx.push({x:e.x,y:e.y-40,l:12,ty:'star',col:'#ce93d8'});e.x=Math.max(10,Math.min(W-10,p.x+(Math.random()<.5?-1:1)*(160+Math.random()*120)));fx.push({x:e.x,y:e.y-40,l:12,ty:'star',col:'#ce93d8'});bul.push({x:e.x,y:e.y-40,vx:(Math.sign(p.x-e.x)||1)*5.5,l:200})}}else if(e.ty==='ninja'){e.x+=dir*e.sp*sm;if(e.t%Math.max(75,150-Math.floor(wave*.8))===0&&ad>120&&sm>0){fx.push({x:e.x,y:e.y-40,l:12,ty:'star',col:'#90a4ae'});e.x=Math.max(10,Math.min(W-10,p.x-p.face*90));fx.push({x:e.x,y:e.y-40,l:12,ty:'star',col:'#90a4ae'});e.cd=15}}else if(e.ty==='sword'){if(e.lunge>0){e.lunge--;e.x+=dir*9;if(e.lunge===0&&e.cmb>0&&ad<190){e.cmb--;e.lunge=11;e.cd=Math.min(e.cd,4);fx.push({x:e.x,y:e.y-40,l:10,ty:'slash',col:'#ff8a80',a:Math.random()*3})}}else{e.x+=dir*e.sp*sm;if(ad<220&&ad>90&&e.t%Math.max(70,110-Math.floor(wave*.8))===0){e.lunge=14;e.cmb=wave>=15?2:wave>=8?1:0}}}
   else if(e.ty==='boss'){const hf=e.raid?1-Math.min(1,raidT/5400):e.hp/e.max,ph=hf<.33?2:hf<.66?1:0;
 if(ph>(e.ph||0)){e.ph=ph;e.shd=Math.max(e.shd||0,45+wave*6);e.dmg*=1.15;shake=18;flash=12;flashC='#ff5252';texts.push({x:e.x,y:e.y-190,s:ph===1?'PHASE 2!':'FINAL PHASE!',l:80,z:34,col:'#ff5252'});sfx(60,.6,'sawtooth',.1,100);fx.push({x:e.x,y:e.y-40,l:20,ty:'ring',col:'#ff5252',big:4});if(ph===2){e.rage=true;e.sp*=1.35}else e.sp*=1.2;for(let i=0;i<Math.min(6,2+ph+Math.floor(wave/120));i++)spawn(ph===2?'ninja':'sword')}
 if(e.customBoss==='magma'&&sm>0&&e.t%(ph===2?82:ph===1?112:148)===0){const n=ph===2?4:ph===1?3:2;for(let i=0;i<n;i++){const hx=Math.max(55,Math.min(W-55,p.x+(i-(n-1)/2)*105+(Math.random()-.5)*35));hz.push({x:hx,t:58+i*7,eo:1,ember:1})}texts.push({x:e.x,y:e.y-190,s:'MAGMA ERUPTION!',l:46,z:20,col:'#ff8a50'})}
 if(e.customBoss==='dragon'&&sm>0&&e.t%(ph===2?66:ph===1?88:116)===0){const n=ph===2?5:ph===1?4:3;for(let i=0;i<n;i++){const mx=Math.max(45,Math.min(W-45,p.x+(i-(n-1)/2)*115));bul.push({x:mx,y:-30-Math.random()*55,vx:(Math.random()-.5)*1.8,vy:1.5+Math.random()*1.2,g:1,l:190})}texts.push({x:e.x,y:e.y-190,s:'CINDER METEORS!',l:46,z:20,col:'#ff7043'})}
 if(e.frz>18)e.frz=18;if(e.slow>60)e.slow=60;
 if(e.chg>0){e.chg--;if(e.chg===0&&ph>=1&&!e.cc2&&Math.random()<(ph===2?.65:.4)){e.cc2=1;e.chg=34;e.dd=dir;texts.push({x:e.x,y:e.y-190,s:'COMBO!',l:40,z:28,col:'#ff5252'})}if(e.chg>20){if(e.chg%6===0)fx.push({x:e.x,y:e.y-60,l:8,ty:'ring',col:'#ff1744',big:.6})}else e.x+=e.dd*(16+ph*3)}else e.x+=dir*e.sp*sm;
 if(sm>0&&!(e.chg>0)){
  if(ad>150&&e.t%(ph===2?170:ph===1?230:300)===0){e.chg=44;e.cc2=0;e.dd=dir;texts.push({x:e.x,y:e.y-190,s:'!!',l:40,z:30,col:'#ff1744'})}
  if(e.bt===1&&e.t%(ph===2?100:ph===1?130:170)===0)bul.push({x:e.x,y:e.y-70,vx:dir*Math.min(7,ad/57),vy:-9,g:1,l:400});
  if(e.bt===2&&e.t%(ph===2?190:ph===1?250:320)===0){const n=2+ph;for(let i=0;i<n;i++)spawn(wave>=9?'sword':'grunt');texts.push({x:e.x,y:e.y-190,s:'REINFORCEMENTS!',l:60,z:20,col:'#ffd23f'})}
  if(e.t%(ph===2?68:ph===1?98:145)===0){bul.push({x:e.x,y:G-12,vx:6+ph,w:1,l:140});bul.push({x:e.x,y:G-12,vx:-6-ph,w:1,l:140});fx.push({x:e.x,y:G,l:20,ty:'ring',col:'#ff9800'});shake=8}
  if(e.t%(ph===2?48:ph===1?70:95)===0){bul.push({x:e.x,y:e.y-35,vx:dir*(5.5+ph),l:220});bul.push({x:e.x,y:e.y-85,vx:dir*(5.5+ph),l:220});if(ph>=1)bul.push({x:e.x,y:e.y-135,vx:dir*(5.5+ph),l:220})}
  if(ph>=1&&e.t%(ph===2?150:240)===0){const n=2+ph+Math.floor(wave/15);for(let i=0;i<n;i++)hz.push({x:Math.max(40,Math.min(W-40,p.x+(i-(n-1)/2)*95+(Math.random()-.5)*60)),t:55+i*10,eo:1})}
 }}
   else e.x+=dir*e.sp*sm}
  if(e.dmg>0&&ad<30*e.s&&Math.abs(e.y-target.o.y)<55&&e.cd<=0&&e.frz<=0){if(target.kind==='player'){if(p.inv===0)hurt(e.dmg)}else if(target.kind==='ally')hurtAlly(target.o,e.dmg);else if(target.kind==='pet'&&pet&&pet.inv<=0)hurtPet(e.dmg);e.cd=Math.max(22,42-Math.floor(wave*.45))}e.pcd--});
 const bsm=has('chrono')?.75:1;
 bul.forEach(b=>{b.x+=b.vx*bsm;b.l--;if(b.g){b.vy+=.35*bsm;b.y+=b.vy*bsm;if(b.y>=G){b.l=0;fx.push({x:b.x,y:G,l:20,ty:'ring',col:'#ff7043'});burst(b.x,G-10,'#ff7043',16,12);shake=Math.max(shake,6);sfx(90,.25,'sawtooth',.08,-40);if(Math.abs(b.x-p.x)<70&&p.y>G-40&&p.inv===0)hurt(12);if(pet&&pet.down===0&&pet.inv<=0&&Math.abs(b.x-pet.x)<70&&pet.y>G-60)hurtPet(12)}}else if(Math.abs(b.x-p.x)<(b.w?22:18)&&Math.abs(b.y-(p.y-(b.w?10:35)))<(b.w?24:30)&&p.inv===0){b.l=0;hurt(b.w?10:8)}
 if(pet&&pet.down===0&&pet.inv<=0&&!b.g){if(b.w){if(Math.abs(b.x-pet.x)<26&&pet.y>G-45)hurtPet(8)}else if(b.l>0&&Math.abs(b.x-pet.x)<24&&Math.abs(b.y-(pet.y-(pet.ty===0?20:0)))<28){b.l=0;hurtPet(6)}}if(!rankMode&&!raidMode&&!window.glbSoloRaid&&b.l>0&&!b.g)allies.forEach(a=>{if(a.down<=0&&Math.abs(b.x-a.x)<24&&Math.abs(b.y-(a.y-35))<34){b.l=0;hurtAlly(a,b.w?10:6)}});});compact(bul,b=>b.l>0);
 petUpdate();compact(en,e=>e.hp>0);
 coins.forEach(k=>{k.vy+=.4;k.y+=k.vy;if(k.y>G-6){k.y=G-6;k.vy=0}if(k.pull){k.x+=(p.x-k.x)*.18;k.y+=(p.y-25-k.y)*.18}const pl=Math.abs(k.x-p.x)<32+(p.mag||0)&&Math.abs(k.y-(p.y-20))<48,pc=!pl&&pet&&pet.down===0&&Math.abs(k.x-pet.x)<[70,230,90,150][pet.ty]&&Math.abs(k.y-(pet.y-15))<[55,240,130,160][pet.ty];if(pl||pc){if(pc){petXP(2);texts.push({x:pet.x,y:pet.y-60,s:'+'+(ev==='frenzy'?20:10),l:30,z:14,col:'#ffd23f'})}k.dead=true;const gb=Math.round((ev==='frenzy'?20:10)*(1+wave*.03)*(has('pouch')?1.5:1)*(has('poster')?1.25:1)*(p.bb||1)*difficultyBerryMult());p.ber+=gb;totB+=gb;if(p.ber>=500)ach('rich');score+=10;sfx(900,.08,'sine',.04,300)}});compact(coins,k=>!k.dead);
 for(let i=0;i<parts.length;i++){const q=parts[i];q.x+=q.vx;q.y+=q.vy;q.vy+=.3;q.l--}compact(parts,q=>q.l>0);
 pups.forEach(u=>{u.vy+=.4;u.y+=u.vy;if(u.y>G-12){u.y=G-12;u.vy=0}u.l--;if(Math.abs(u.x-p.x)<34&&Math.abs(u.y-(p.y-25))<55){u.l=0;if(u.ty==='meat'){p.hp=Math.min(p.maxhp,p.hp+30);if(pet&&pet.down===0)pet.hp=Math.min(pet.max,pet.hp+20)}else if(u.ty==='sake')p.specialDmg=(p.specialDmg||1)*1.1;else if(u.ty==='shield')p.shield=true;else if(u.ty==='clock')en.forEach(e=>e.slow=300);else if(u.ty==='magnet'){coins.forEach(k=>k.pull=1)}else if(u.ty==='overcharge'){p.oc=360;p.specialDmg=(p.specialDmg||1)*1.1}else if(u.ty==='chest'){const g=Math.round((150+wave*20)*difficultyBerryMult());p.ber+=g;totB+=g;const it=SHOP[Math.floor(Math.random()*SHOP.length)];it.fn();texts.push({x:p.x,y:p.y-120,s:'Free '+it.n+'!',l:70,z:20,col:'#ffd23f'});ach('chest')}else buff=420;texts.push({x:p.x,y:p.y-90,s:{meat:'+HP',sake:'HAKI!',rage:'RAGE!',shield:'SHIELD!',clock:'SLOW!',magnet:'MAGNET!',overcharge:'OVERCHARGE!',chest:'+'+(150+wave*20)}[u.ty],l:50,col:'#0f0'});sfx(1000,.15,'sine',.06,500)}});compact(pups,u=>u.l>0);if(buff>0)buff--;
 for(let i=0;i<corpses.length;i++){const c=corpses[i];c.x+=c.vx;c.vy+=.6;c.y+=c.vy;if(c.y>G){c.y=G;c.vy=-c.vy*.3;c.vx*=.6;c.vr*=.6}c.rot+=c.vr;c.l--}compact(corpses,c=>c.l>0);
 for(let i=0;i<texts.length;i++){texts[i].y-=1;texts[i].l--}compact(texts,s=>s.l>0);
 if(comboT>0){comboT--;if(comboT===0)combo=0}if(flash>0)flash--;for(let i=0;i<fx.length;i++)fx[i].l--;compact(fx,f=>f.l>0);
 if(gMode!=='arena'&&spawnLeft===0&&en.length===0){clearT++;if(clearT===1&&!(boss&&(wave===18||wave===27||wave===50)))fanfare(boss?'boss':'clear');if(clearT===1){glbContractProgress('waves',1);glbMasteryAdd('waves',1);glbEvoAdd(ch,boss?3:1);window.addHeroMastery(ch,boss?45:12);}if(clearT===1&&gMode==='xmas'){const xc=120+wave*35;xmasCoins+=xc;xmasBest=Math.max(xmasBest,wave);xmasSave();texts.push({x:W/2,y:120,s:'+'+xc+' CHRISTMAS COINS',l:130,z:27,col:'#80deea'});burst(W/2,150,'#80deea',24,12)}if(clearT===1&&gMode!=='arena'&&!raidMode){const wr=Math.round(waveReward(wave)*(boss?2:1)*(p.bb||1)*difficultyBerryMult());p.ber+=wr;totB+=wr;texts.push({x:p.x,y:p.y-110,s:'WAVE REWARD +'+wr+' 🪙',l:100,z:26,col:'#ffd23f'});sfx(800,.2,'sine',.06,400);if(!p.wHit&&!warMode){const pb=Math.round(wr*.25);p.ber+=pb;totB+=pb;texts.push({x:p.x,y:p.y-150,s:'PERFECT WAVE! +'+pb,l:100,z:24,col:'#69f0ae'})}}if(clearT>90){clearT=0;if(rankMode){rankWon=true;resolveRank();state='rankresult';ctl.style.display='none';return}earnP(2+Math.floor(wave/3));if(gMode==='endless'&&wave>bestEnd){bestEnd=wave;localStorage.setItem('glb_endbest',bestEnd)}if(gMode==='bossrush'&&p.bossKills>bestBR){bestBR=p.bossKills;localStorage.setItem('glb_brbest',bestBR)}socSave();if(warMode){if(wave>=warEnd){warFinish(false);return}startWave();return}if(!p.dmgW)ach('clean');if(gMode==='xmas'&&wave>=5){xmasCoins+=500;xmasSave();texts.push({x:W/2,y:150,s:'CHRISTMAS EVENT CLEARED!',l:180,z:30,col:'#80deea'});state='xmas';ctl.style.display='none';socSave();return}else if(gMode==='bounty'&&wave>=59){const prize=75000; p.ber+=prize;BANK=Math.max(BANK,Math.floor(p.ber));localStorage.setItem('glb_bank',BANK);earnP(45);texts.push({x:W/2,y:150,s:'ABYSS BOUNTIES CLEARED!',l:180,z:30,col:'#58e6d2'});state='over';ctl.style.display='none';socSave();return}else if(gMode==='story'&&wave===18&&!p.won){p.won=true;state='victory';vT=0;ach('victory');fanfare('victory');chatEvent('victory')}else if(gMode==='story'&&wave===27&&!p.ended){p.ended=true;state='ending';endT=0;endV=1;endF=false;ach('ending')}else if(gMode==='story'&&wave===2000&&!p.ended2){p.ended2=true;state='ending';endT=0;endV=2;endF=false;ach('true')}else{startWave();return}}}
 if(p.hp<=0&&has('phoenix')&&!p.phx){p.phx=true;p.hp=Math.round(p.maxhp*.5);p.inv=150;flash=20;flashC='#ffb300';fx.push({x:p.x,y:p.y-35,l:24,ty:'ring',col:'#ffb300',big:4});texts.push({x:p.x,y:p.y-100,s:'PHOENIX REBIRTH!',l:90,z:26,col:'#ffb300'});sfx(600,.5,'sine',.08,600);en.forEach(e=>{e.kb=(Math.sign(e.x-p.x)||1)*16})}
 else if(p.hp<=0&&hv('revive')){useVial()}
 else if(p.hp<=0&&raidMode){raidFinish(true)}
 else if(p.hp<=0&&warMode){warFinish(true)}
 else if(p.hp<=0){state='over';overT=0;{const pe=Math.floor(score/100)+wave*2;SOC.pearls+=pe;p.rp+=pe;if(pe>0)toasts.push({n:'+'+pe+' pearls',d:'Spend them in Social > Trade',l:200,ic:'🦪'})}chatEvent('over',wave);SOC.last={score,wave,hero:CH[ch].n};socSave();if(SOC.clan)clanXP(Math.floor(score/20));{const l0=mlv(ch);MAST[ch]=(MAST[ch]||0)+score;localStorage.setItem('glb_mast',JSON.stringify(MAST));mInfo={g:score,l0,l1:mlv(ch)}}ctl.style.display='none';if(score>best){best=score;newBest=true;localStorage.setItem('glb_best',best)}}}
function detonateBarrel(b){if(b.dead)return;b.dead=true;ach('barrel');fx.push({x:b.x,y:G-14,l:22,ty:'ring',col:'#ff5722',big:2.4});burst(b.x,G-16,'#ff9800',24,14);shake=Math.max(shake,14);sfx(65,.35,'sawtooth',.12,-30);en.forEach(e=>{if(!e._dead&&!(e.em>0)&&Math.abs(e.x-b.x)<180)dmg(e,55+wave*6,Math.sign(e.x-b.x)||1)})}
function phoenix(px,py,sc,dir){x.save();x.translate(px,py);x.scale(sc*dir,sc);const fl=Math.sin(t*.6)*.5;
 for(let j=1;j<9;j++){x.fillStyle='rgba(255,'+(160-j*12)+',40,'+(.5-j*.05)+')';x.beginPath();x.arc(-j*30,20+Math.sin(t*.3+j)*6,36-j*3.5,0,7);x.fill()}
 const g=x.createRadialGradient(0,0,10,0,0,130);g.addColorStop(0,'#ffd54f99');g.addColorStop(1,'#ff572200');x.fillStyle=g;x.beginPath();x.arc(0,0,130,0,7);x.fill();
 for(const sd of [-1,1]){x.fillStyle='#ff7a18';x.beginPath();x.moveTo(0,0);x.quadraticCurveTo(sd*70,-80+fl*70,sd*160,-40+fl*100);x.quadraticCurveTo(sd*95,-10,sd*120,25+fl*40);x.quadraticCurveTo(sd*55,10,0,28);x.fill();x.fillStyle='#ffd54f';x.beginPath();x.moveTo(0,4);x.quadraticCurveTo(sd*55,-45+fl*40,sd*110,-20+fl*60);x.quadraticCurveTo(sd*60,0,0,18);x.fill()}
 x.fillStyle='#ff5722';x.beginPath();x.ellipse(0,10,24,40,0,0,7);x.fill();x.fillStyle='#ffb300';x.beginPath();x.arc(0,-34,15,0,7);x.fill();x.fillStyle='#fff';x.beginPath();x.moveTo(14,-34);x.lineTo(40,-28);x.lineTo(14,-24);x.fill();x.fillStyle='#000';x.fillRect(4,-40,4,4);
 x.fillStyle='#ff7a18';for(let i=-1;i<=1;i++){x.beginPath();x.moveTo(i*10-8,46);x.lineTo(i*26,130+Math.sin(t*.4+i)*12);x.lineTo(i*10+8,46);x.fill()}x.restore()}
function drawFin(){if(!(p.ult>0))return;const f=130-p.ult;if(f<52)return;const cl=v=>Math.max(0,Math.min(1,v)),a=cl((f-52)/40),C=CH[ch];x.save();
 if(ch===0){const y0=-160,yG=G-70;let fy=f<92?y0+(yG-y0)*Math.pow(a,2.2):yG-cl((f-104)/22)*(yG-y0);
  if(f<95){x.strokeStyle='rgba(255,255,255,.55)';x.lineWidth=3;for(let i=0;i<12;i++){const lx=p.x-90+i*16;x.beginPath();x.moveTo(lx,fy-320);x.lineTo(lx,fy-90);x.stroke()}}
  x.strokeStyle='#ffd7a8';x.lineWidth=74;x.lineCap='round';x.beginPath();x.moveTo(p.x,-220);x.lineTo(p.x,fy);x.stroke();x.fillStyle='#ffd7a8';x.beginPath();x.arc(p.x,fy,86,0,7);x.fill();x.strokeStyle='#c99a6a';x.lineWidth=5;x.stroke();
  for(let k=-1;k<=1;k++){x.beginPath();x.arc(p.x+k*34,fy+48,18,0,Math.PI);x.stroke()}
  if(f>=92){const L=cl((f-92)/10)*420;x.strokeStyle='#3e2412';x.lineWidth=5;for(let i=0;i<8;i++){const sd=i%2?1:-1;x.beginPath();x.moveTo(p.x,G+4+(i%4)*10);for(let j=1;j<=6;j++)x.lineTo(p.x+sd*L*j/6*(.5+(i%4)*.2),G+4+(i%4)*10+(j%2?7:-5));x.stroke()}}}
 else if(ch===1){if(f<72){for(let i=0;i<22;i++){const an=t*.25+i*.29,r=40+(f-52)*5+i*2;x.fillStyle=i%2?'#ffb300':'#ff5722';x.beginPath();x.arc(p.x+Math.cos(an)*r,p.y-38+Math.sin(an)*r*.55,7-i*.15,0,7);x.fill()}}
  if(f>=60){if(f<70)phoenix(p.x,p.y-170,cl((f-60)/10),1);else if(f<=118){const u=(f-70)/48;phoenix(-120+(W+240)*u,G-90-230*Math.pow(Math.abs(2*u-1),2),1.1,1)}}
  if(f>=92&&f<112){x.fillStyle='rgba(255,140,0,'+(.35*(1-(f-92)/20))+')';x.fillRect(0,G-60,W,H)}}
 else if(ch===2){x.strokeStyle='#8fe3ff';x.lineWidth=4;x.beginPath();x.ellipse(p.x,G+6,40+(f-52)*7,14+(f-52)*1.2,0,0,7);x.stroke();
  x.fillStyle='#fff';for(let i=0;i<36;i++){x.globalAlpha=.8;x.beginPath();x.arc((i*97+t*(1+i%3))%W,(i*53+t*2*(1+i%2))%G,2+i%3,0,7);x.fill()}x.globalAlpha=1;
  if(f>=86){const fade=f>112?1-cl((f-112)/14):1;x.globalAlpha=fade;for(let i=0;i<12;i++){const bx=40+i*75+(i*37%25),h=140+(i*53%120),gr=cl((f-86-i*.6)/8);if(gr<=0)continue;const th=h*(1-Math.pow(1-gr,3));const lg=x.createLinearGradient(0,G-th,0,G);lg.addColorStop(0,'#ffffff');lg.addColorStop(1,'#4fc3f7');x.fillStyle=lg;x.strokeStyle='#e1f5fe';x.lineWidth=3;x.beginPath();x.moveTo(bx-30,G);x.lineTo(bx+(i%2?8:-8),G-th);x.lineTo(bx+30,G);x.closePath();x.fill();x.stroke();x.strokeStyle='#ffffff88';x.beginPath();x.moveTo(bx-6,G);x.lineTo(bx+(i%2?8:-8),G-th);x.stroke()}x.globalAlpha=1}}
 else if(ch>=6){heroFin(f,a,C)}
 else if(ch===5){const cx=p.x,cy=p.y-70;if(f<96){x.fillStyle='#fff';for(let i=0;i<70;i++){const an=i*.55+t*.12,r=(1-a)*240*(1-i/90)+14;x.globalAlpha=.9;x.fillStyle=['#e1bee7','#fff','#80d8ff','#ffd54f'][i%4];x.beginPath();x.arc(cx+Math.cos(an)*r,cy+Math.sin(an)*r*.6,3,0,7);x.fill()}x.globalAlpha=1;const og=x.createRadialGradient(cx,cy,2,cx,cy,40+a*50);og.addColorStop(0,'#fff');og.addColorStop(1,'#b388ff00');x.fillStyle=og;x.beginPath();x.arc(cx,cy,40+a*50,0,7);x.fill()}
  if(f>=92){const k=cl((f-92)/32);x.globalAlpha=Math.max(0,1-k)*.95;x.fillStyle='#fff';x.beginPath();x.arc(cx,cy,k*760,0,7);x.fill();x.globalAlpha=Math.max(0,1-k);for(let i=0;i<3;i++){x.strokeStyle=['#e1bee7','#80d8ff','#ffd54f'][i];x.lineWidth=10;x.beginPath();x.arc(cx,cy,k*(500+i*120),0,7);x.stroke()}x.strokeStyle='#fff';x.lineWidth=3;for(let i=0;i<48;i++){const an=i*.1309;x.beginPath();x.moveTo(cx+Math.cos(an)*k*200,cy+Math.sin(an)*k*200);x.lineTo(cx+Math.cos(an)*k*900,cy+Math.sin(an)*k*900);x.stroke()}x.globalAlpha=1}}
 else if(ch===4){const cx=W/2,cy=G-110;if(f<100){const r=200-150*a;x.strokeStyle='#ffcc80';x.lineWidth=4;x.beginPath();x.arc(cx,cy,r,0,7);x.stroke();x.beginPath();x.arc(cx,cy,r*.4,0,7);x.stroke();for(let i=0;i<4;i++){const an=t*.08+i*1.5708;x.beginPath();x.moveTo(cx+Math.cos(an)*r*.3,cy+Math.sin(an)*r*.3);x.lineTo(cx+Math.cos(an)*(r+30),cy+Math.sin(an)*(r+30));x.stroke()}x.fillStyle='#ff5252';x.beginPath();x.arc(cx,cy,5,0,7);x.fill()}
  if(f>=88&&f<122){x.globalAlpha=Math.max(0,1-cl((f-92)/30));const mx=p.x+p.face*40,my=p.y-45,mg=x.createRadialGradient(mx,my,2,mx,my,70);mg.addColorStop(0,'#fff');mg.addColorStop(1,'#ffcc8000');x.fillStyle=mg;x.beginPath();x.arc(mx,my,70,0,7);x.fill();x.strokeStyle='#fff3c4';x.lineWidth=3;for(let i=0;i<34;i++){const sx=Math.random()*W,sy=Math.random()*G*.6;x.beginPath();x.moveTo(sx,sy);x.lineTo(sx-30,sy+120);x.stroke()}x.fillStyle='#ffcc80';for(let i=0;i<12;i++){x.beginPath();x.arc(Math.random()*W,G-Math.random()*20,4+Math.random()*8,0,7);x.fill()}x.globalAlpha=1}}
 else{const yt=f<86?p.y-130+Math.sin(t*.2)*4:(f<92?p.y-130+(G-(p.y-130))*cl((f-86)/6):G),al=f>104?1-cl((f-104)/16):1;x.globalAlpha=al;
  drawGlow(p.x,yt-120,120,'#ffeb3b',.45);
  x.fillStyle='#e8eaff';x.strokeStyle='#ffeb3b';x.lineWidth=3;x.beginPath();x.moveTo(p.x,yt);x.lineTo(p.x-17,yt-45);x.lineTo(p.x-17,yt-230);x.lineTo(p.x+17,yt-230);x.lineTo(p.x+17,yt-45);x.closePath();x.fill();x.stroke();
  x.fillStyle='#7e57c2';x.fillRect(p.x-42,yt-244,84,14);x.fillStyle='#4a2c82';x.fillRect(p.x-9,yt-290,18,48);x.globalAlpha=1;
  if(f>=90&&f<114){x.globalAlpha=.9*(1-cl((f-90)/24));x.strokeStyle='#fff';x.lineWidth=8;for(let b=0;b<6;b++){const bx=p.x+(b-2.5)*140+(Math.random()-.5)*40;x.beginPath();x.moveTo(bx,0);for(let i=1;i<=9;i++)x.lineTo(bx+(Math.random()-.5)*70,i*G/9);x.stroke()}x.fillStyle='rgba(255,245,157,.6)';x.fillRect(p.x-35*(1-cl((f-92)/22)),0,70*(1-cl((f-92)/22)),G);x.globalAlpha=1}}
 x.restore();
 if(f>=84&&f<126){const k=cl((f-84)/6),fd=f>116?1-cl((f-116)/10):1;x.globalAlpha=fd;tx(ULTN[ch]+'!',W/2,130,Math.round(30+k*34),C.acc);x.globalAlpha=1}}
function hurtPet(d){const P=pet;d=Math.max(1,Math.min(GAME_STAT_CAP,Number(d)||0));P.hp-=d;P.inv=30;P.flash=10;P.rt=180;texts.push({x:P.x,y:P.y-50,s:fmtCombat(d),l:35,z:16,col:'#ff8a80'});burst(P.x,P.y-20,'#f55',8);sfx(150,.12,'sawtooth',.05,-80);if(P.hp<=0){P.hp=0;P.down=600;P.dive=0;P.cd=60;texts.push({x:P.x,y:P.y-70,s:'PET DOWN!',l:60,z:22,col:'#ff5252'})}}
function petUpdate(){const P=pet;if(!P)return;if(P.inv>0)P.inv--;if(P.flash>0)P.flash--;P.rt--;const hm=p.x-p.face*60;
 if(P.down>0){P.down--;P.x+=(hm-P.x)*.05;P.y+=((G-4)-P.y)*.1;if(P.down===0){P.hp=Math.round(P.max*.75);P.inv=90;fx.push({x:P.x,y:P.y-20,l:20,ty:'ring',col:'#88ff88'});texts.push({x:P.x,y:P.y-60,s:'PET BACK!',l:50,z:18,col:'#88ff88'})}return}
 if(P.rt<=0&&P.hp<P.max)P.hp=Math.min(P.max,P.hp+.03);P.cd--;const home=p.x-p.face*60,pw=(P.pw||p.pw)*(1+.075*(P.lvl-1))*(has('pethelp')?1.3:1),sp=Math.min(2.4,pw);let tg=null,bd=1e9;en.forEach(e=>{const d=Math.abs(e.x-P.x);if(e.hp>0&&d<bd&&d<520){bd=d;tg=e}});
 if(Math.abs(P.x-p.x)>600)P.x=home;
 if(P.ty===0){P.y=G;if(tg){const dx=tg.x-P.x;P.face=Math.sign(dx)||1;if(Math.abs(dx)>34)P.x+=Math.sign(dx)*6.5*sp;else if(P.cd<=0){dmg(tg,8*pw,P.face);P.cd=Math.round(40/sp);fx.push({x:tg.x,y:tg.y-30,l:12,ty:'slash',col:'#fff',a:.6});sfx(260,.08,'triangle',.05,-100)}}else{const cn=coins.reduce((b,k)=>(!b||Math.abs(k.x-P.x)<Math.abs(b.x-P.x))?k:b,null);if(cn&&Math.abs(cn.x-P.x)<420){P.face=Math.sign(cn.x-P.x)||1;P.x+=P.face*Math.min(Math.abs(cn.x-P.x),7*sp)}else{P.x+=(home-P.x)*.08;P.face=p.face}}}
 else if(P.ty===1){if(P.dive>0){P.dive--;P.x+=(P.tx-P.x)*.2;P.y+=((G-40)-P.y)*.25;if(P.dive===12)en.forEach(e=>{if(Math.abs(e.x-P.x)<50*e.s)dmg(e,12*pw,Math.sign(e.x-P.x)||1)})}else{const cn=!tg?coins.find(k=>Math.abs(k.x-P.x)<500):null;if(cn){P.x+=(cn.x-P.x)*.12;P.y+=((cn.y-30)-P.y)*.12}else{P.x+=(home-P.x)*.08;P.y+=((G-150+Math.sin(t*.1)*10)-P.y)*.1}P.face=tg?(Math.sign(tg.x-P.x)||1):p.face;if(tg&&P.cd<=0&&Math.abs(tg.x-P.x)<420){P.dive=24;P.tx=tg.x;P.cd=Math.round(75/sp)}}}
 else if(P.ty===2){P.x+=(home-P.x)*.06;P.y+=((G-115+Math.sin(t*.12)*8)-P.y)*.1;if(tg){P.face=Math.sign(tg.x-P.x)||1;if(P.cd<=0){const fr=Math.max(10,Math.abs(tg.x-P.x)/9);shots.push({x:P.x+P.face*22,y:P.y,vx:P.face*9,vy:(tg.y-35-P.y)/fr,ice:false,l:70,d:6*pw});P.cd=Math.round(50/sp);sfx(500,.1,'sawtooth',.03,-200)}}else P.face=p.face}
 else if(P.ty>=4){petGen(P,tg,home,pw,sp)}
 else{P.x+=(home-P.x)*.07;P.y+=((G-135+Math.sin(t*.1)*10)-P.y)*.1;P.face=p.face;if(tg){P.face=Math.sign(tg.x-P.x)||1;if(P.cd<=0){const fr=Math.max(10,Math.abs(tg.x-P.x)/10);shots.push({x:P.x+P.face*18,y:P.y,vx:P.face*10,vy:(tg.y-35-P.y)/fr,hom:true,hit:[],l:80,d:7*pw});P.cd=Math.round(70/sp);sfx(1000,.08,'sine',.03,-300)}}P.heal=(P.heal||0)+1;if(P.heal>=300){P.heal=0;if(p.hp<p.maxhp){p.hp=Math.min(p.maxhp,p.hp+4+P.lvl);texts.push({x:p.x,y:p.y-100,s:'+HP',l:40,z:16,col:'#8f8'});fx.push({x:p.x,y:p.y-35,l:14,ty:'ring',col:'#8f8'})}}}}
function drawPet(){const P=pet;if(!P||p.ult>0)return;const k=Math.sin(t*.4);
 if(P.ty!==0){x.fillStyle='rgba(0,0,0,.25)';x.beginPath();x.ellipse(P.x,G+6,18,5,0,0,7);x.fill()}
 x.save();x.translate(P.x,P.y);x.scale(P.face,1);if(P.down>0)x.globalAlpha=.4;else if(P.inv>0&&P.inv%6>=3)x.globalAlpha=.35;
 if(P.ty===0){const mv=(Math.abs(P.x-(p.x-p.face*60))>8||P.cd>0)?1:0,bob=mv*Math.abs(k)*3;x.fillStyle='#7d7d7d';x.fillRect(-15+k*4*mv,-9,5,9);x.fillRect(-7-k*4*mv,-9,5,9);x.fillRect(7+k*4*mv,-9,5,9);x.fillRect(13-k*4*mv,-9,5,9);
  x.fillStyle='#9e9e9e';x.beginPath();x.ellipse(0,-18-bob,22,12,0,0,7);x.fill();x.fillStyle='#bdbdbd';x.beginPath();x.ellipse(0,-14-bob,16,6,0,0,7);x.fill();
  x.fillStyle='#9e9e9e';x.beginPath();x.arc(22,-27-bob,10,0,7);x.fill();x.beginPath();x.moveTo(16,-33-bob);x.lineTo(18,-46-bob);x.lineTo(24,-35-bob);x.fill();x.beginPath();x.moveTo(24,-35-bob);x.lineTo(28,-46-bob);x.lineTo(30,-32-bob);x.fill();
  x.fillStyle='#616161';x.beginPath();x.ellipse(30,-25-bob,6,4,0,0,7);x.fill();x.fillStyle='#111';x.fillRect(24,-30-bob,3,3);x.fillStyle='#d33';x.fillRect(14,-24-bob,5,3);
  x.strokeStyle='#9e9e9e';x.lineWidth=6;x.lineCap='round';x.beginPath();x.moveTo(-20,-22-bob);x.quadraticCurveTo(-34,-34+k*6,-30,-44);x.stroke();
  if(P.cd>30){x.fillStyle='#fff';x.beginPath();x.moveTo(33,-22-bob);x.lineTo(42,-16);x.lineTo(33,-16);x.fill()}}
 else if(P.ty===1){x.rotate(P.dive>0?.7:0);x.fillStyle='#6d4c41';x.beginPath();x.moveTo(-12,0);x.lineTo(-30,6);x.lineTo(-30,-4);x.fill();x.beginPath();x.ellipse(0,0,17,9,0,0,7);x.fill();
  x.fillStyle='#8d6e63';x.beginPath();x.moveTo(-6,-2);x.lineTo(-26,-26*k-6);x.lineTo(8,-2);x.fill();
  x.fillStyle='#fff';x.beginPath();x.arc(15,-4,8,0,7);x.fill();x.fillStyle='#fbc02d';x.beginPath();x.moveTo(21,-5);x.lineTo(32,-1);x.lineTo(21,0);x.fill();x.fillStyle='#000';x.fillRect(16,-7,3,3)}
 else if(P.ty>=4){drawPetGen(P,k)}
  else if(P.ty===2){x.fillStyle='#8e24aa';x.beginPath();x.moveTo(-4,-6);x.lineTo(-20,-28-12*k);x.lineTo(4,-8);x.fill();
  x.strokeStyle='#43a047';x.lineWidth=7;x.lineCap='round';x.beginPath();x.moveTo(-14,4);x.quadraticCurveTo(-30,10+k*6,-34,-2);x.stroke();
  x.fillStyle='#43a047';x.beginPath();x.ellipse(0,0,18,12,0,0,7);x.fill();x.fillStyle='#fdd835';x.beginPath();x.ellipse(2,5,11,6,0,0,7);x.fill();
  x.fillStyle='#43a047';x.beginPath();x.arc(17,-8,9,0,7);x.fill();x.fillStyle='#2e7d32';x.beginPath();x.moveTo(14,-15);x.lineTo(17,-25);x.lineTo(20,-15);x.fill();x.fillStyle='#f44';x.fillRect(19,-11,3,3);
  if(P.cd>40){x.fillStyle='#ff9800';x.beginPath();x.arc(30,-6,6+(P.cd-40),0,7);x.fill()}}
 else{x.rotate(Math.sin(t*.05)*.2);const ng=x.createRadialGradient(0,0,2,0,0,40);ng.addColorStop(0,'#fff9c4cc');ng.addColorStop(1,'#fff9c400');x.fillStyle=ng;x.beginPath();x.arc(0,0,40,0,7);x.fill();x.fillStyle='#ffd54f';x.beginPath();for(let i=0;i<10;i++){const r=i%2?9:20,a=-Math.PI/2+i*Math.PI/5;i?x.lineTo(Math.cos(a)*r,Math.sin(a)*r):x.moveTo(Math.cos(a)*r,Math.sin(a)*r)}x.closePath();x.fill();x.strokeStyle='#fff';x.lineWidth=2;x.stroke();x.fillStyle='#333';x.fillRect(-6,-3,3,4);x.fillRect(3,-3,3,4);x.fillStyle='#fff';for(let i=0;i<4;i++)x.fillRect(-26-i*10,Math.sin(t*.2+i)*8,3,3)}
 x.restore();const bw=46,bx=P.x-bw/2,by=P.y-(P.ty===0?58:44);rr(bx,by,bw,6,3,'#0008');if(P.down>0){rr(bx,by,Math.max(1,bw*(1-P.down/600)),6,3,'#42a5f5');tx('💤',P.x,by-10,14,'#fff','center',false)}else{const r=P.hp/P.max;rr(bx,by,Math.max(1,bw*r),6,3,r>.5?'#66bb6a':r>.25?'#ffa726':'#ef5350');tx('Lv'+P.lvl,P.x,by-8,11,'#fff','center',false)}
 if(p.rev>0){x.strokeStyle='#88ff88';x.lineWidth=5;x.lineCap='round';x.beginPath();x.arc(P.x,P.y-20,34,-Math.PI/2,-Math.PI/2+p.rev/90*Math.PI*2);x.stroke();tx('REVIVING',P.x,P.y-82,12,'#88ff88')}}
const HATS=['straw','fire','ice','bolt','cow','star','helm','mask','witch','tide','goggles','halo','horns','arrow','crown','spike'];
const EMO=['🏴‍☠️','🔥','❄️','⚡','🎯','🌌','🛡️','🥷','🧪','🌊','🗡️','⏳','☄️','🏹','🪐','🐲'];
HATS.push('abyss','rift','tide');EMO.push('🌑','🌀','🌊');
const ULTN=['METEOR RUSH','PHOENIX DIVE','GLACIER STORM','HEAVEN SPLITTER','HIGH NOON','BIG BANG','FORTRESS FALL','SHADOW SEVER','PLAGUE BLOOM','TSUNAMI','BLADE TEMPEST','CHRONO LOCK','STAR FALL','ARROW STORM','EVENT HORIZON','DRAGON ASCENT'];
ULTN.push('ABYSSAL CATACLYSM','RIFT FRACTURE','TIDAL APOCALYPSE');
const HM={grunt:'navy',sword:'bandana',gunner:'hood',brute:'hood',bomber:'bandana',ninja:'bandana',shield:'navy',golem:'hood',wraith:'hood',boss:'cap'};

/* ===== HERO ROSTER EXPANSION + PET ROSTER EXPANSION + SHOPS ===== */
const SPD={quake:'ground quake',beam:'screen beam',shadow:'dash through all',heal:'heal and shield',blades:'ring of blades',toxic:'poison all',time:'time stop',meteor:'meteor rain',gravity:'gravity pull',sonic:'shockwave',chain:'chain lightning',nova:'nova burst',vortex:'vortex crush',drain:'life drain',rage:'damage boost',haste:'speed boost',barrier:'shield and iron skin',execute:'executes weak foes',barrage:'piercing barrage',frostnova:'freezing nova',inferno:'burns all',stomp:'stuns nearby',mirror:'clears bullets and blasts',gold:'showers berries',overdrive:'fills combo meter',smite:'smites random foes',lifeburst:'big heal'};
function heroDesc(C){const sh=C.sh||{};let b=C.type==='stretch'?'Long-reach punches':C.type==='slash'?'Wide sword slashes':C.type==='smash'?'Hammer slams':'Fires '+(sh.n>1?'a fan of '+sh.n+' ':'')+(sh.pierce?'piercing ':'')+(sh.pois?'poison ':'')+(sh.slow?'slowing ':'')+(sh.pull?'pulling ':'')+(sh.kb?'knockback ':'')+'shots';const pa=[];if(C.hp)pa.push('+'+C.hp+' HP');if(C.arm)pa.push('-'+Math.round(C.arm*100)+'% dmg');if(C.ls)pa.push(Math.round(C.ls*100)+'% lifesteal');if(C.luck)pa.push('+drops');if(C.hg)pa.push('fast Haki');if(C.reg)pa.push('regen');if(C.crit)pa.push('+crit');if(C.spd)pa.push('speed');if(C.bbm)pa.push('+berries');if(C.pw)pa.push('strong pet');return b+'.'+(pa.length?' Passive: '+pa.join(', ')+'.':'')}
const HROWS=[
['Gale Runner','Wind duelist','slash',16,11,['haste'],'slash',null,{spd:1.15,crit:.1,pd:80,mel:1},'#26a69a','#b2dfdb','🌪️','mask','TAILWIND','CYCLONE CUT',150],
['Ember Monk','Flame monk','stretch',17,14,['inferno'],'ring',null,{hp:20},'#ef6c00','#ffe0b2','🧘','fire','EMBER PALM','PALM OF FLAME',160],
['Coral Ranger','Reef archer','proj',8,9,['barrage'],'beam',{n:2,spr:1.2,v:16,pierce:1},{crit:.08},'#00acc1','#b2ebf2','🪸','arrow','COLONY SHOT','REEF RAIN',170],
['Rust Brawler','Scrap fighter','smash',24,24,['stomp'],'ring',null,{hp:30,pd:100,mel:1},'#8d6e63','#d7ccc8','🔧','horns','SCRAP STOMP','JUNKYARD CRASH',180],
['Mist Lancer','Fog spearman','stretch',19,15,['frostnova'],'aura',null,{arm:.05},'#78909c','#eceff1','🌫️','helm','FOG NOVA','LANCE OF MIST',190],
['Lucky Gambler','Fortune seeker','proj',10,12,['gold'],'rain',{v:14},{luck:.1,bbm:.2},'#fbc02d','#fff9c4','🎲','cow','JACKPOT','ALL IN',200],
['Spark Imp','Static trickster','proj',7,9,['chain'],'beam',{v:15,slow:1},{spd:1.1},'#ffd600','#fff59d','🧨','bolt','SHOCK CHAIN','STORM DANCE',210],
['Moss Guardian','Forest tank','smash',22,26,['barrier'],'ring',null,{hp:50,arm:.08,pd:95,mel:1},'#558b2f','#c5e1a5','🌿','spike','BARK ARMOR','GROVE FORTRESS',220],
['Salt Sailor','Deck fighter','slash',20,14,['sonic'],'slash',null,{hp:15,pd:85,mel:1},'#1e88e5','#bbdefb','⚓','straw','SEA GALE','ANCHOR STORM',230],
['Dusk Medic','Field healer','proj',8,15,['lifeburst'],'aura',{v:13},{reg:2},'#8e24aa','#e1bee7','💊','halo','DUSK MEND','LAST REMEDY',250],
['Thorn Duelist','Rose swordsman','slash',22,15,['blades','haste'],'slash',null,{crit:.12,spd:1.1,pd:85,mel:1},'#d81b60','#f8bbd0','🌹','crown','PETAL STORM','ROSE TEMPEST',300],
['Frost Tamer','Ice summoner','proj',10,14,['frostnova','heal'],'aura',{v:13,slow:1},{hp:25},'#4fc3f7','#e1f5fe','🐧','ice','POLAR BLESSING','WHITEOUT',320],
['Magma Gunner','Volcano shooter','proj',13,16,['inferno','quake'],'rain',{v:13,pois:1,kb:1.2},{},'#d84315','#ffab91','🌋','fire','LAVA BURST','ERUPTION',340],
['Sky Sniper','Cloud marksman','proj',18,22,['beam','execute'],'beam',{v:24,pierce:1,l:60},{crit:.2},'#5c6bc0','#c5cae9','🔭','goggles','HEADSHOT','ZENITH',360],
['Iron Tide','Armored sailor','smash',28,28,['stomp','barrier'],'ring',null,{hp:60,arm:.1,pd:95,mel:1},'#546e7a','#b0bec5','🚢','helm','TIDAL WALL','FLEET CRUSH',380],
['Phantom Dancer','Spirit blade','slash',14,8,['shadow','mirror'],'slash',null,{spd:1.2,crit:.15,pd:80,mel:1},'#6a1b9a','#ce93d8','👻','mask','GHOST STEP','SPECTRAL WALTZ',390],
['Hive Queen','Bee commander','proj',6,7,['toxic','nova'],'rain',{n:3,spr:1.5,v:13,pois:1},{pw:1.3},'#f9a825','#fff176','🐝','witch','SWARM BURST','HONEY STORM',400],
['Lunar Monk','Moon fighter','stretch',21,15,['time','haste'],'aura',null,{arm:.06},'#3949ab','#9fa8da','🌙','halo','MOON LOCK','NEW MOON',420],
['Storm Caller','Thunder mage','proj',11,14,['chain','smite'],'beam',{v:14,pierce:1},{},'#7b1fa2','#e1bee7','🌩️','bolt','THUNDER CALL','SKYFALL',430],
['Quartz Knight','Crystal paladin','slash',24,19,['barrier','blades'],'ring',null,{hp:35,arm:.07,pd:90,mel:1},'#26c6da','#b2ebf2','💎','crown','CRYSTAL SHIELD','PRISM EDGE',450],
['Void Walker','Rift traveler','proj',12,13,['gravity','drain'],'ring',{v:13,pull:1},{ls:.03},'#311b92','#b39ddb','🕳️','star','RIFT PULL','OBLIVION',500],
['Blood Reaver','Crimson raider','slash',26,17,['drain','rage'],'slash',null,{ls:.05,pd:85,mel:1},'#b71c1c','#ef9a9a','🩸','horns','BLOOD FEAST','CRIMSON TIDE',520],
['Aurora Mage','Light caster','proj',10,12,['beam','heal'],'beam',{n:3,spr:1.3,v:15,pierce:1},{hp:20},'#00c853','#b9f6ca','🌈','halo','AURORA RAY','PRISMATIC FLARE',540],
['Titan Breaker','Giant smasher','smash',34,32,['quake','stomp'],'ring',null,{hp:45,pd:100,mel:1},'#6d4c41','#bcaaa4','🗿','spike','TITAN QUAKE','WORLD BREAKER',560],
['Hunter Zero','Bounty hunter','proj',9,6,['barrage','execute'],'rain',{v:20,pierce:1},{crit:.18},'#455a64','#cfd8dc','🎯','goggles','DEAD ZONE','BOUNTY CLAIMED',580],
['Typhoon Lord','Cyclone master','proj',11,15,['sonic','vortex'],'ring',{v:13,kb:1.8},{spd:1.1},'#0288d1','#81d4fa','🌀','tide','TYPHOON','EYE OF THE STORM',600],
['Cinder Queen','Ash empress','proj',12,14,['inferno','meteor'],'rain',{n:2,spr:1,v:13,pois:1},{},'#ff5722','#ffccbc','👸','fire','CINDER RAIN','FIRESTORM',620],
['Glacier King','Frozen titan','smash',30,30,['frostnova','quake'],'ring',null,{hp:55,arm:.08,pd:95,mel:1},'#0097a7','#b2ebf2','🧊','ice','PERMAFROST','ICE AGE',640],
['Time Weaver','Clock sage','proj',9,12,['time','overdrive'],'aura',{v:13,slow:1},{hg:1.3},'#00838f','#80deea','⏱️','goggles','TEMPORAL LOOP','CHRONO BREAK',660],
['Shadow Monarch','Dark king','slash',22,10,['shadow','drain'],'slash',null,{ls:.04,spd:1.15,crit:.15,pd:80,mel:1},'#212121','#9e9e9e','👤','mask','SHADOW DOMAIN','MONARCH DECREE',700],
['Solar Priest','Sun cleric','proj',12,13,['heal','smite','rage'],'aura',{v:14,pierce:1},{hp:30},'#ffb300','#ffe082','☀️','halo','SOLAR BLESSING','HIGH NOON SUN',800],
['Dragon Disciple','Draconic fighter','stretch',26,14,['inferno','quake','rage'],'beam',null,{hp:40,dmgm:1.05},'#c62828','#ffcdd2','🐉','horns','DRAGON FIST','DRAGON WRATH',850],
['Comet Archer','Star ranger','proj',12,8,['barrage','nova','haste'],'rain',{n:2,spr:1.2,v:19,pierce:1},{crit:.15},'#00b0ff','#b3e5fc','☄️','arrow','COMET BARRAGE','STARFALL',900],
['Plague Doctor','Toxin master','proj',8,13,['toxic','drain','mirror'],'rain',{v:13,pois:1},{ls:.04},'#33691e','#aed581','🦠','witch','PLAGUE WAVE','PANDEMIC',950],
['Mech Admiral','Steel commander','proj',14,14,['nova','barrier','overdrive'],'ring',{n:3,spr:1.3,v:13},{arm:.08,hp:30},'#37474f','#90a4ae','🤖','helm','SALVO','FLEET SALVO',1000],
['Oni Samurai','Demon blade','slash',34,22,['execute','rage','shadow'],'slash',null,{crit:.15,pd:85,mel:1},'#880e4f','#f48fb1','👹','horns','ONI SLASH','HUNDRED DEMONS',1050],
['Tempest Empress','Storm ruler','proj',13,12,['chain','sonic','time'],'beam',{n:2,spr:1.4,v:15,kb:1.3},{spd:1.1},'#512da8','#d1c4e9','🌪','crown','EMPRESS STORM','HEAVEN FURY',1100],
['Abyss Kraken','Deep one','smash',32,26,['vortex','toxic','stomp'],'ring',null,{hp:70,pd:100,mel:1},'#004d40','#80cbc4','🦑','tide','KRAKEN GRASP','ABYSSAL TIDE',1150],
['Eclipse Blade','Twin-moon swordsman','slash',28,12,['blades','shadow','execute'],'slash',null,{crit:.2,spd:1.2,pd:80,mel:1},'#1a237e','#7986cb','🌑','star','ECLIPSE','TOTAL ECLIPSE',1200],
['Phoenix Warden','Reborn guardian','proj',14,13,['heal','inferno','barrier'],'aura',{n:2,spr:1,v:14,pois:1},{hp:50,reg:3},'#ff6f00','#ffd180','🦤','fire','REBIRTH','PHOENIX FLIGHT',1250],
['Chrono Emperor','Master of time','proj',13,10,['time','overdrive','chain'],'aura',{v:15,slow:1,pierce:1},{hg:1.5},'#006064','#80deea','⌛','crown','TIME EMPEROR','ZERO HOUR',1500],
['Cosmic Sovereign','Star lord','proj',15,11,['nova','gravity','smite'],'ring',{n:3,spr:1.5,v:14,pierce:1},{dmgm:1.1},'#4a148c','#e1bee7','🌠','star','COSMIC RULE','BIG CRUNCH',1600],
['Primordial Titan','Ancient giant','smash',42,30,['quake','stomp','barrier'],'ring',null,{hp:100,arm:.1,pd:100,mel:1},'#4e342e','#a1887f','🏔️','spike','TITAN ROAR','CONTINENT CRUSH',1700],
['Grim Reaper','Soul harvester','slash',30,13,['execute','drain','shadow'],'slash',null,{ls:.06,crit:.18,pd:85,mel:1},'#263238','#b0bec5','💀','mask','SOUL HARVEST','FINAL REAPING',1800],
['Seraph Blade','Angel knight','slash',30,14,['beam','heal','smite'],'beam',null,{hp:50,arm:.06,pd:90,mel:1},'#f9a825','#fffde7','😇','halo','HOLY BEAM','JUDGMENT',1900],
['Infinity Gunner','Endless barrage','proj',7,4,['barrage','nova','overdrive'],'rain',{n:2,spr:1.2,v:21,pierce:1},{crit:.2,hg:1.3},'#e65100','#ffe0b2','♾️','goggles','INFINITE FIRE','UNLIMITED ROUNDS',2000],
['Leviathan','Sea sovereign','stretch',30,16,['sonic','vortex','frostnova'],'ring',null,{hp:80,arm:.07},'#01579b','#81d4fa','🐋','tide','LEVIATHAN SURGE','TSUNAMI KING',2100],
['Doomsday Mage','Apocalypse caster','proj',16,15,['meteor','inferno','chain'],'rain',{n:2,spr:1.4,v:13,pois:1},{dmgm:1.15},'#b71c1c','#ffab91','☠️','witch','APOCALYPSE','END TIMES',2200],
['World Tree Druid','Nature ancient','proj',12,11,['heal','toxic','barrier','drain'],'aura',{n:2,spr:1.3,v:14,pois:1,slow:1},{hp:60,reg:4,ls:.04},'#1b5e20','#a5d6a7','🌳','spike','WORLD ROOT','GAIA WRATH',2300],
['Omni Champion','Master of all','stretch',34,12,['quake','beam','chain','rage'],'rain',null,{hp:80,arm:.08,crit:.15,dmgm:1.2,ls:.03},'#ffd600','#fffde7','🏆','crown','OMNI STRIKE','ULTIMATE FORM',2500]
,['Aether Riftblade','Riftblade of the first light','proj',14,11,['beam','overdrive'],'beam',{n:3,spr:1.2,v:17,pierce:1},{hg:1.2,crit:.08},'#00acc1','#b2ffff','🧠','goggles','RIFT LANCE','STARFALL FRACTURE',1800]
,['Crimson Ronin','Scarlet moon duelist','slash',30,12,['shadow','blades'],'slash',null,{spd:1.15,crit:.18,pd:82,mel:1},'#8e2430','#ffd6df','🗡️','mask','FIVEFOLD EXECUTION','THOUSAND MOON CUTS',1850]
,['Prism Oracle','Seer of fractured light','proj',15,13,['nova','chain'],'ring',{n:3,spr:1.35,v:15,pierce:1},{dmgm:1.08},'#7b2cbf','#f3d9ff','🌌','star','PRISM CATACLYSM','SEVENFOLD ECLIPSE',1900]
,['Bastion Prime','Aegis engine guardian','smash',32,25,['barrier','quake'],'ring',null,{hp:75,arm:.1,pd:95,mel:1},'#26a69a','#b2dfdb','🛡️','helm','AEGIS REACTOR','FORTRESS OF DAWN',1950]
,['Chrona Vale','Keeper of the final second','proj',12,10,['time','heal'],'aura',{v:15,slow:1,pierce:1},{hg:1.35,reg:2},'#006064','#a7ffeb','📜','halo','ZERO SECOND','ETERNAL PAUSE',2000]
,['Solar Vortex','Sun-core storm striker','proj',13,8,['chain','barrage'],'beam',{n:2,spr:1.1,v:21,pierce:1},{spd:1.12,crit:.12},'#ff8f00','#fff3a0','⚡','bolt','SOLAR NOVA','SUNCORE DETONATION',2050]
,['Blight Revenant','Plague-born crimson wyrm','stretch',29,13,['inferno','gravity'],'rain',null,{hp:55,dmgm:1.1},'#8e1b32','#ffb3c1','🐲','horns','PLAGUE ASCENSION','ROTTEN SUN',2100]
,['Dawn Seraph','Healer of the first sunrise','proj',11,12,['heal','smite','mirror'],'aura',{n:3,spr:1.3,v:14,pierce:1},{hp:35,arm:.05},'#4c6fff','#fff0b3','☁️','halo','HALO REBIRTH','CELESTIAL REQUIEM',2150]
,['Tempest Wyrm','Maelstrom dragon sovereign','proj',16,14,['gravity','meteor'],'rain',{n:2,spr:1.5,v:14,pierce:1},{luck:.12,crit:.12},'#512da8','#d1c4ff','🪶','crown','STORMFANG','DRAGON OF THE MAELSTROM',2200]
,['Grandline Paragon','The last horizon champion','slash',36,14,['beam','nova','heal'],'beam',null,{hp:90,arm:.08,crit:.12,dmgm:1.12,ls:.04},'#1b5e20','#ccff90','🤖','crown','WORLD EDGE','FINAL HORIZON',2500]
,
['Tempest Corsair','Stormblade captain','slash',24,12,['chain','haste'],'slash',null,{spd:1.12,crit:.1,pd:82,mel:1},'#1565c0','#80d8ff','🌪️','captain','GALE CROSS','TEMPEST ARMADA',420],
['Rift Gunner','Dimensional marksman','proj',15,14,['beam','gravity'],'beam',{v:20,pierce:1,l:58},{crit:.14},'#512da8','#ce93d8','🌀','goggles','RIFT SHOT','FRACTURE NOVA',460],
['Lotus Guardian','Sacred garden defender','smash',27,24,['barrier','heal'],'ring',null,{hp:55,arm:.08,pd:95,mel:1},'#2e7d32','#c5e1a5','🪷','halo','LOTUS WALL','BLOOM OF ETERNITY',500],
['Cinder Valkyrie','Ashen sky warrior','slash',31,18,['inferno','execute'],'slash',null,{spd:1.08,crit:.12,pd:84,mel:1},'#bf360c','#ffab91','🔥','horns','CINDER EDGE','PHOENIX DESCENT',560],
['Deep Current Sage','Abyssal tide scholar','proj',13,13,['frostnova','heal'],'aura',{v:14,slow:1},{hp:25,hg:1.15},'#006064','#80deea','🌊','helm','TIDAL SEAL','ABYSSAL MONSOON',620],
['Prism Duelist','Seven-color sword artist','slash',26,13,['blades','nova'],'slash',null,{crit:.16,spd:1.1,pd:82,mel:1},'#8e24aa','#f3e5f5','💎','crown','PRISM CUT','RAINBOW SHATTER',680],
['Ironwood Colossus','Ancient forest titan','smash',35,29,['quake','barrier'],'ring',null,{hp:100,arm:.1,pd:100,mel:1},'#4e342e','#a5d6a7','🌳','spike','ROOT CRUSH','WORLDROOT AWAKENING',740],
['Eclipse Oracle','Seer of the dark sun','proj',17,16,['gravity','nova'],'rain',{v:13,pull:1},{crit:.1,hg:1.18},'#311b92','#b39ddb','🌘','star','DARK SUN','TOTAL ECLIPSE',820],
['Phoenix Marshal','Commander of rebirth flames','stretch',23,17,['inferno','heal'],'beam',{v:16,pierce:1},{hp:45,ls:.04},'#e65100','#ffe082','🦅','fire','REBIRTH WAVE','ETERNAL FIRESTORM',900],
['Worldbreaker Ace','Last-line champion','smash',40,25,['execute','beam','quake'],'beam',{v:18,pierce:1,l:66},{hp:75,arm:.06,crit:.12,dmgm:1.08,pd:95,mel:1},'#263238','#ffca28','🌌','crown','WORLD BREAK','FINAL STARFALL',1000]

,['Tempest Admiral','Fleet commander of the storm seas','slash',29,13,['chain','haste'],'slash',null,{spd:1.1,crit:.12,arm:.025,pd:90,mel:1},'#0d47a1','#80d8ff','🌩️','captain','THUNDER WAKE','STORMFRONT DOMINION',900]
,['Oracle of Tides','A seer who bends the ocean current','proj',16,15,['frostnova','heal'],'rain',{n:2,spr:1.1,v:15,slow:1},{hp:35,hg:1.18,reg:1},'#006064','#80deea','🔮','halo','TIDAL PROPHECY','MOON TIDE CATACLYSM',920]
,['Crimson Oni','A relentless demon-mask bruiser','smash',38,27,['quake','inferno'],'ring',null,{hp:85,arm:.07,pd:100,mel:1},'#7f0000','#ff8a80','👹','horns','ONI BREAKER','CRIMSON WORLD CRUSH',940]
,['Chrono Archer','An archer who fires through frozen seconds','proj',19,12,['time','barrage'],'beam',{n:3,spr:1.15,v:19,pierce:1,l:62},{crit:.14,spd:1.05,hg:1.12},'#283593','#b3e5fc','⏳','goggles','SECOND SPLITTER','ZERO HOUR VOLLEY',960]
,['Verdant Saint','Guardian of the ancient worldroot','stretch',22,18,['barrier','lifeburst'],'ring',null,{hp:75,arm:.08,reg:2,pw:.08,pd:92,mel:1},'#1b5e20','#c5e1a5','🌿','halo','ROOT SANCTUARY','WORLDROOT REBIRTH',980]
,['Obsidian Judge','A silent executioner of the black forge','smash',34,22,['execute','guard'],'slash',null,{hp:50,arm:.12,crit:.1,pd:95,mel:1},'#263238','#b0bec5','⚖️','helm','FINAL VERDICT','OBSIDIAN SENTENCE',1000]
,['Starfall Ronin','A wandering blade beneath falling stars','slash',28,11,['meteor','nova'],'rain',null,{spd:1.16,crit:.15,pd:78,mel:1},'#4527a0','#fff59d','☄️','mask','COMET DRAW','THOUSAND STARFALL',1020]
,['Phantom Surgeon','A spectral tactician who drains enemy vigor','proj',15,14,['toxic','drain'],'beam',{n:2,spr:1.2,v:16,pierce:1,pois:1},{ls:.045,crit:.08,hg:1.1},'#37474f','#ce93d8','🩺','hood','SOUL INCISION','PHANTOM TRANSFUSION',1040]
,['Solar Empress','The radiant ruler of the dawn throne','proj',21,16,['smite','rage'],'ring',{n:2,spr:.9,v:15,pierce:1},{hp:55,crit:.12,dmgm:1.08,hg:1.15},'#e65100','#fff176','☀️','crown','SUNLANCE DECREE','CORONA ASCENDANT',1060]
,['Abyss Sovereign','The final monarch beneath the grand line','smash',42,28,['gravity','vortex','overdrive'],'beam',null,{hp:100,arm:.1,crit:.1,dmgm:1.1,pd:105,mel:1},'#120b2e','#80deea','👑','crown','SINGULARITY FIST','ABYSSAL END OF DAYS',1100]
];
{const PR={2:150,3:200,4:250,6:300,7:350,8:300,9:280,10:400,11:450,12:500,13:400};for(const k in PR)CH[k].price=PR[k];
 HROWS.forEach(r=>{const [n,tag,type,dmg,rate,spk,fin,sh,ex,col,acc,e,hat,sp,ult,price]=r,C=Object.assign({n,tag,col,acc,type,dmg,rate,sp,spk,fin,price,e,hat,ult},ex||{});if(type==='proj')C.sh=Object.assign({v:14},sh||{});C.desc=heroDesc(C);CH.push(C);EMO.push(e);ULTN.push(ult);HATS.push(hat)})}
['Tempest Corsair','Rift Gunner','Lotus Guardian','Cinder Valkyrie','Deep Current Sage','Prism Duelist','Ironwood Colossus','Eclipse Oracle','Phoenix Marshal','Worldbreaker Ace'].forEach((name,i)=>{const C=CH.find(h=>h.n===name);if(C){C.customKitId=i;C.customKit=1}});
// Economy tuning is applied by the self-contained configureHeroEconomy IIFE below.
/* Original playable hero: custom silhouette, attack choreography and ultimate VFX */
const ASTRAL_WRAITH=CH.length;
CH.push({n:'Astral Wraith',tag:'Star-forged blade dancer',desc:'A twin-comet duelist who folds starlight into crescent blades. Special: EVENT HORIZON.',col:'#34205f',acc:'#6fffe9',type:'slash',dmg:27,rate:15,sp:'EVENT HORIZON',spk:['nova','gravity','shadow'],fin:'slash',price:2650,hat:'star',e:'🌌',ult:'EVENT HORIZON',spd:1.08,crit:.12,pd:82,mel:1});
EMO.push('🌌');ULTN.push('EVENT HORIZON');HATS.push('star');
/* Hero economy v2: every paid hero has a clear price tier and permanent combat passive. */
function configureHeroEconomy(){
 const paid=CH.map((C,i)=>({C,i})).filter(v=>v.i>=2&&!v.C.lk);
 const maxRank=Math.max(1,paid.length-1);
 paid.forEach(({C},rank)=>{
  const progress=rank/maxRank;
  const price=Math.round((1000*Math.pow(1200,progress))/100)*100;
  const tier=price<=10000?0:price<=60000?1:price<=250000?2:3;
  const bonuses=[
   {dmg:.04,hp:8,spd:0,crit:0,arm:0,ls:0,haki:0,berry:0},
   {dmg:.08,hp:16,spd:.025,crit:.02,arm:.015,ls:.005,haki:.03,berry:.02},
   {dmg:.12,hp:28,spd:.045,crit:.04,arm:.03,ls:.01,haki:.06,berry:.04},
   {dmg:.16,hp:42,spd:.065,crit:.07,arm:.05,ls:.015,haki:.10,berry:.06}
  ][tier];
  C.price=price;C.shopTier=tier;
  C.dmgm=(C.dmgm||1)*(1+bonuses.dmg);
  C.hp=(C.hp||0)+bonuses.hp;
  C.spd=(C.spd||1)*(1+bonuses.spd);
  C.crit=(C.crit||0)+bonuses.crit;
  C.arm=(C.arm||0)+bonuses.arm;
  C.ls=(C.ls||0)+bonuses.ls;
  C.hg=(C.hg||1)*(1+bonuses.haki);
  C.bbm=(C.bbm||0)+bonuses.berry;
 });
}
window.configureHeroEconomy=configureHeroEconomy;
configureHeroEconomy();;
function heroBuffLabel(C){
 const t=C.shopTier;
 if(!Number.isInteger(t))return 'Story unlock · no purchase passive';
 const b=[
  '+4% DMG · +8 HP',
  '+8% DMG · +16 HP · +2.5% SPD · +2% CRIT',
  '+12% DMG · +28 HP · +4.5% SPD · +4% CRIT',
  '+16% DMG · +42 HP · +6.5% SPD · +7% CRIT'
 ][t];
 return 'PASSIVE T'+(t+1)+' · '+b;
}

const PET2=[
['Moss Turtle','🐢','#66bb6a','g','m',7,50,'','guard',900,100],['Shell Crab','🦀','#ef5350','g','m',9,42,'','knock',480,110],['Spark Mouse','🐭','#ffee58','g','s',6,40,'x','bolt',420,120],['Reef Fish','🐠','#29b6f6','h','s',5,45,'s','heal',420,130],['Night Owl','🦉','#7e57c2','f','s',6,55,'h','haki',480,140],
['Honey Bee','🐝','#fdd835','f','m',5,30,'','berry',600,150],['Lantern Frog','🐸','#9ccc65','g','s',6,48,'p','luck',1500,160],['Frost Penguin','🐧','#4fc3f7','g','m',8,45,'','frost',540,170],['Ember Fox','🦊','#ff7043','g','m',9,38,'','burn',600,180],['Thunder Eel','🐍','#ffd600','h','s',7,44,'x','bolt',420,190],
['Spike Hog','🦔','#8d6e63','g','m',8,44,'','guard',800,200],['Dew Butterfly','🦋','#ce93d8','f','n',0,0,'','heal',360,210],['Golden Beetle','🪲','#fbc02d','g','m',6,40,'','mag',0,220],['Mini Shark','🦈','#546e7a','h','m',10,40,'','vamp',900,230],['Bomb Squid','🦑','#ab47bc','h','s',6,55,'','bomb',480,240],
['Ghost Cat','👻','#b0bec5','f','s',6,48,'h','slow',600,250],['Cloud Dove','🕊️','#e0e0e0','f','n',0,0,'','swift',900,260],['Spirit Deer','🦌','#a5d6a7','g','m',9,40,'','regen',900,270],['Cave Bat','🦇','#5c6bc0','f','m',7,32,'','vamp',900,280],['Sun Lizard','🦎','#ff8a65','g','s',7,46,'p','burn',600,290],
['Thunder Pony','🐎','#fff176','g','m',10,36,'','swift',900,300],['Crystal Bunny','🐇','#80deea','g','n',0,0,'','shield',700,320],['Jade Dragonling','🐲','#26a69a','f','s',8,50,'x','smite',480,340],['Lava Slug','🐌','#e64a19','g','m',7,44,'','aura',0,350],['Moon Rabbit','🐰','#cfd8dc','h','s',6,50,'h','haki',420,360],
['Rune Golem','🗿','#90a4ae','g','m',12,50,'','guard',700,380],['Pixie','🧚','#f8bbd0','f','s',5,40,'h','heal',300,400],['Gold Hen','🐔','#ffca28','g','n',0,0,'','luck',1200,420],['Ice Lynx','🐱','#b3e5fc','g','m',11,34,'','frost',480,440],['Dread Spider','🕷️','#4a148c','g','s',7,42,'p','slow',480,460],
['War Rhino','🦏','#78909c','g','m',14,52,'','knock',420,480],['Void Cat','🐈‍⬛','#311b92','f','s',8,44,'x','crit',800,500],['Star Whale','🐳','#3949ab','h','s',7,56,'h','regen',800,540],['Blaze Chick','🐥','#ff6f00','f','s',9,44,'p','burn',480,580],['Thunder Drake','🦕','#7b1fa2','f','s',10,48,'x','bolt',360,620],
['Peacock Mage','🦚','#00bfa5','f','s',8,46,'h','rage',800,660],['Titan Elephant','🐘','#9e9e9e','g','m',13,54,'','shield',600,700],['Dino Rex','🦖','#43a047','g','m',15,46,'','knock',420,740],['Kraken Pup','🐙','#6a1b9a','h','s',8,50,'p','vamp',780,780],['Celestial Koi','🐟','#ff8a80','h','s',7,44,'h','heal',300,820],
['Cosmic Panda','🐼','#eceff1','g','m',12,40,'','rage',700,880],['Crown Swan','🦢','#fff9c4','f','s',9,40,'x','smite',400,940],['Obsidian Scorpion','🦂','#212121','g','m',12,36,'','vamp',700,1000],['Aurora Unicorn','🦄','#f48fb1','f','s',9,42,'h','regen',600,1080],['Reaper Crow','🐦‍⬛','#37474f','f','m',11,30,'','smite',360,1160],
['Plasma Jelly','🪼','#00e5ff','h','s',8,38,'x','slow',420,1250],['Solar Lion','🦁','#ffa000','g','m',16,40,'','rage',600,1350],['Ancient Mammoth','🦣','#8d6e63','g','m',17,56,'','guard',600,1450],['Mythic Griffin','🪽','#fbc02d','f','m',14,34,'','crit',600,1600],['Omega Dragon','🐲','#d50000','f','s',12,36,'x','smite',300,2000]
,['GPT Byte Fox','🦊','#10a37f','f','m',12,34,'','swift',540,900]
,['GPT Cache Cub','🐻','#26a69a','g','m',13,42,'','guard',720,920]
,['GPT Pixel Sprite','🧚','#80deea','f','n',0,0,'h','heal',300,940]
,['GPT Prompt Owl','🦉','#7e57c2','f','s',11,42,'h','haki',420,960]
,['GPT Data Drake','🐉','#00acc1','f','s',14,40,'x','bolt',360,980]
,['GPT Syntax Spider','🕷️','#546e7a','g','s',10,44,'p','slow',480,1000]
,['GPT Neural Jelly','🪼','#ab47bc','h','s',11,38,'x','crit',540,1020]
,['GPT Circuit Hound','🐕','#f9a825','g','m',15,36,'','knock',420,1040]
,['GPT Cloud Manta','🪽','#42a5f5','h','s',12,46,'h','shield',600,1060]
,['GPT Omega Dragonling','🐲','#d32f2f','f','s',16,34,'x','smite',300,1200]

,['Storm Lynx','🐈','#42a5f5','f','m',13,34,'x','bolt',360,1400]
,['Coral Manta','🪽','#26c6da','h','s',11,48,'h','heal',360,1500]
,['Ashen Roc','🦅','#ef6c00','f','s',15,36,'p','burn',420,1600]
,['Glacier Wolf','🐺','#90caf9','g','m',16,38,'','frost',480,1700]
,['Rift Gecko','🦎','#7e57c2','f','s',12,42,'x','slow',420,1800]
,['Ironback Boar','🐗','#78909c','g','m',18,42,'','guard',720,1900]
,['Moon Jelly','🪼','#ce93d8','h','s',10,54,'h','shield',600,2000]
,['Solar Stag','🦌','#ffca28','g','m',17,40,'','rage',660,2200]
,['Abyss Octopus','🐙','#4527a0','h','s',14,46,'p','vamp',480,2400]
,['Astral Phoenix','🐦','#ff8a65','f','s',20,34,'x','smite',300,2800]
].map(a=>({n:a[0],e:a[1],col:a[2],mv:a[3],atk:a[4],d:a[5],r:a[6],sh:a[7],sk:a[8],sc:a[9],price:a[10]}));
const PSK={guard:'Iron Skin buff for you',knock:'Knocks enemies back',bolt:'Lightning on 3 enemies',heal:'Heals you',haki:'+Haki',berry:'Finds extra berries',luck:'Spawns power-ups',frost:'Freezes nearby enemies',burn:'Poisons all enemies',mag:'Pulls berries to you',vamp:'Lifesteal buff',bomb:'Drops bombs',slow:'Slows all enemies',swift:'Speed buff',regen:'Regen buff',shield:'Blocks one hit',aura:'Damage aura',rage:'Damage buff',crit:'Crit buff',smite:'Smites 2 enemies'};
PET2.forEach(D=>{PN.push(D.e+' '+D.n);PD.push((D.atk==='m'?'Melee':D.atk==='s'?'Ranged':'Support')+' · '+PSK[D.sk])});
function petOwned(i){return i<3||(i===3&&!!AS.victory)||!!(SOC&&SOC.pown&&SOC.pown[i])}
function heroOwned(i){const C=CH[i];return i<2||!!(SOC&&SOC.hown&&SOC.hown[i])||!!(C.lk&&AS[C.lk])}
const GLB_EVO_KEY='glb_hero_evolution_v1';let GLB_EVO=(()=>{try{return JSON.parse(localStorage.getItem(GLB_EVO_KEY)||'{}')}catch(e){return {}}})();function glbEvoXP(i){return Math.max(0,Number(GLB_EVO[i]||0))}function glbEvoLevel(i){const q=glbEvoXP(i);return q>=150?3:q>=75?2:q>=25?1:0}function glbEvoAdd(i,n){if(!heroOwned(i))return;GLB_EVO[i]=glbEvoXP(i)+n;try{localStorage.setItem(GLB_EVO_KEY,JSON.stringify(GLB_EVO))}catch(e){}}
function grantXmasHero(){SOC.hown=SOC.hown||{};let ix=CH.findIndex((h,i)=>i>=2&&!heroOwned(i));if(ix<0)return false;SOC.hown[ix]=1;SOC.xmasHeroGrant=ix;socSave();toasts.push({n:CH[ix].n+' unlocked!',d:'Find this hero in Character Select',l:320,ic:'🎄'});return true}
function grantXmasPet(){SOC.pown=SOC.pown||{};let ix=PET2.findIndex((q,i)=>q[0]==='Frost Penguin'&&!petOwned(i+4));if(ix<0)ix=PET2.findIndex((q,i)=>!petOwned(i+4));if(ix<0)return false;SOC.pown[ix+4]=1;SOC.xmasPetGrant=ix+4;socSave();toasts.push({n:PET2[ix][0]+' unlocked!',d:'Tap the PET selector in Character Select',l:320,ic:'🐾'});return true}
if(xmasClaims.heroVoucher&&!SOC.xmasHeroGrant)grantXmasHero();if(xmasClaims.frostpet&&!SOC.xmasPetGrant)grantXmasPet();
let glbPlayerXP=Math.max(0,Number(localStorage.getItem('glb_player_xp'))||0);
function glbXPForLevel(level){return Math.floor(100+75*Math.pow(Math.max(1,level),1.35))}
function glbPlayerLevel(){let level=1,xp=glbPlayerXP;while(level<1000&&xp>=glbXPForLevel(level)){xp-=glbXPForLevel(level);level++}return level}
function glbPlayerXPProgress(){let level=glbPlayerLevel(),used=0;for(let n=1;n<level;n++)used+=glbXPForLevel(n);return {level,xp:glbPlayerXP-used,next:glbXPForLevel(level)}}
function glbAddPlayerXP(amount){const n=Math.max(0,Math.floor(Number(amount)||0));if(!n)return;const before=glbPlayerLevel();glbPlayerXP+=n;try{localStorage.setItem('glb_player_xp',String(glbPlayerXP))}catch(e){}const after=glbPlayerLevel();if(after>before)toasts.push({n:'CAPTAIN LEVEL UP!',d:'You reached Level '+after+' · '+n+' XP earned',l:300,ic:'⭐'})}
function heroRequiredLevel(i){const price=Math.max(0,Number(CH[i]?.price)||0);return Math.max(1,Math.min(80,1+Math.floor(price/15000)))}
function drawCaptainProfile(){const q=glbPlayerXPProgress(),owned=CH.filter((h,i)=>heroOwned(i)).length,bar=Math.min(1,q.xp/q.next);x.fillStyle='#071426';x.fillRect(0,0,W,H);tx('CAPTAIN PROFILE',W/2,45,32,'#ffd23f');btn(W-116,12,100,36,'BACK',()=>state='title','#37474f',14);rr(W/2-300,82,600,310,18,'#10243f','#ffd23f',3);tx(SOC.name||'Captain',W/2,132,28,'#fff');tx('CAPTAIN LEVEL '+q.level+' / 1000',W/2,174,22,'#80deea');rr(W/2-235,198,470,24,12,'#263b52','#fff4',2);rr(W/2-232,201,464*bar,18,9,'#238bca','#80deea',1);tx(q.xp.toLocaleString()+' / '+q.next.toLocaleString()+' XP to next level',W/2,244,15,'#dcecff');tx('Total XP: '+glbPlayerXP.toLocaleString(),W/2,278,16,'#b8cce2');tx('Heroes unlocked: '+owned+' / '+CH.length,W/2,315,17,'#9be79b');tx('Berries: '+BANK.toLocaleString()+'   ·   Pearls: '+(SOC.pearls||0).toLocaleString(),W/2,346,16,'#ffd23f');btn(W/2-145,360,290,38,'EDIT CAPTAIN NAME',()=>{const n=prompt('Captain name',SOC.name||'Captain');if(n&&n.trim()){SOC.name=n.trim().slice(0,24);socSave()}},'#246d9e',14);tx('Earn XP by defeating enemies and bosses. Higher level heroes need a stronger captain.',W/2,432,13,'#b8cce2')}
function buyHero(i){const C=CH[i],need=heroRequiredLevel(i);if(heroOwned(i)||C.lk||glbPlayerLevel()<need||SOC.pearls<C.price)return;SOC.pearls-=C.price;SOC.hown[i]=1;glbMasteryAdd('heroes',1);socSave();toasts.push({n:C.n+' unlocked!',d:C.sp,l:240,ic:C.e||EMO[i]});sfx(800,.3,'sine',.07,500)}
function buyPet(i){const D=PET2[i-4];if(petOwned(i)||SOC.pearls<D.price)return;SOC.pearls-=D.price;SOC.pown[i]=1;glbMasteryAdd('pets',1);socSave();toasts.push({n:D.n+' adopted!',d:PSK[D.sk],l:240,ic:D.e});sfx(800,.3,'sine',.07,500)}
function nextPet(){let k=petSel,n=0;do{k=(k+1)%PN.length;n++}while(!petOwned(k)&&n<80);petSel=k}
function petSkill(k,P,pw){const ne=en.filter(e=>e.hp>0&&!(e.em>0)),L=P.lvl,ring=c=>fx.push({x:P.x,y:P.y-20,l:16,ty:'ring',col:c,big:1.5});
 switch(k){
 case'heal':if(p.hp>=p.maxhp*.92)return false;healP(10+L*2+6*pw);ring('#8f8');break;
 case'shield':if(p.shield)return false;p.shield=true;ring('#4fc3f7');break;
 case'berry':{const g=Math.round(waveReward(wave)*.1);p.ber+=g;totB+=g;texts.push({x:P.x,y:P.y-50,s:'+'+g+' berries',l:50,z:14,col:'#ffd23f'})}break;
 case'haki':p.haki=Math.min(100,p.haki+20+L*2);ring('#b980ff');break;
 case'frost':if(!ne.length)return false;ne.forEach(e=>{if(Math.abs(e.x-P.x)<320)e.frz=Math.max(e.frz||0,70)});ring('#80d8ff');break;
 case'burn':if(!ne.length)return false;ne.forEach(e=>{e.pois=Math.max(e.pois||0,200)});ring('#ff7043');break;
 case'bolt':{if(!ne.length)return false;for(let i=0;i<3;i++){const e=ne[Math.floor(Math.random()*ne.length)];fx.push({x:e.x,y:e.y-40,l:14,ty:'bolt',col:'#fff59d'});dmg(e,12*pw+wave,0)}}break;
 case'bomb':{if(!ne.length)return false;for(let i=0;i<2;i++){const e=ne[Math.floor(Math.random()*ne.length)];hz.push({x:e.x,t:30+i*8,safe:true,pw:70,r:85})}}break;
 case'rage':if(!ne.length)return false;setBf('rage',.5);ring('#ff5252');break;
 
 case'crit':if(!ne.length)return false;setBf('crit',.6);ring('#ffab40');break;
 case'vamp':if(!ne.length)return false;setBf('vamp',.6);ring('#ef5350');break;
 case'regen':if(p.hp>=p.maxhp*.92)return false;setBf('regen',.8);p.bfm=p.bfm||{};p.bfm.regen=.6;ring('#69f0ae');break;
 case'guard':if(!ne.length)return false;setBf('iron',.5);ring('#90caf9');break;
 case'luck':for(let q=0;q<6;q++)0&&coins.push({x:P.x+(q-3)*14,y:P.y-30,vy:-6-Math.random()*3});break;
 case'slow':if(!ne.length)return false;ne.forEach(e=>{e.slow=Math.max(e.slow||0,240)});ring('#b0bec5');break;
 case'knock':if(!ne.length)return false;ne.forEach(e=>{if(Math.abs(e.x-P.x)<280){e.kb=(Math.sign(e.x-P.x)||1)*14;dmg(e,6*pw,0)}});ring('#fff');break;
 case'smite':{if(!ne.length)return false;for(let i=0;i<2;i++){const e=ne[Math.floor(Math.random()*ne.length)];fx.push({x:e.x,y:e.y-40,l:14,ty:'bolt',col:'#fff59d'});dmg(e,18*pw+wave*1.5,0)}}break}
 return true}
function petGen(P,tg,home,pw,sp){const D=PET2[P.ty-4];let tx_=home,ty_=D.mv==='g'?G:D.mv==='f'?G-140+Math.sin(t*.1)*10:G-100+Math.sin(t*.12)*8;
 if(D.atk==='m'&&tg){tx_=tg.x;P.face=Math.sign(tg.x-P.x)||1;if(D.mv!=='g')ty_=G-50}else if(D.atk==='s'&&tg)P.face=Math.sign(tg.x-P.x)||1;else P.face=p.face;
 const mx=(D.atk==='m'&&tg?7:5)*sp;P.x+=Math.max(-mx,Math.min(mx,(tx_-P.x)*.12));P.y=D.mv==='g'?G:P.y+(ty_-P.y)*.12;
 if(tg&&P.cd<=0){if(D.atk==='m'&&Math.abs(tg.x-P.x)<46){dmg(tg,D.d*pw,P.face);P.cd=Math.round(D.r/sp);fx.push({x:tg.x,y:tg.y-30,l:12,ty:'slash',col:'#fff',a:.6});sfx(260,.08,'triangle',.05,-100)}
  else if(D.atk==='s'){const fr=Math.max(10,Math.abs(tg.x-P.x)/9);shots.push({x:P.x+P.face*20,y:P.y,vx:P.face*9,vy:(tg.y-35-P.y)/fr,ice:false,l:70,d:D.d*pw,pierce:D.sh.indexOf('x')>=0,pois:D.sh.indexOf('p')>=0?1:0,slow:D.sh.indexOf('s')>=0?1:0,hom:D.sh.indexOf('h')>=0,hit:[]});P.cd=Math.round(D.r/sp);sfx(700,.07,'sine',.03,-200)}}
 if(D.sc>0){P.sk=(P.sk||0)+1;if(P.sk>=D.sc/(1+.06*(P.lvl-1))){if(petSkill(D.sk,P,pw)!==false)P.sk=0;else P.sk-=45}}
 else if(D.sk==='aura'){if(t%30===0)en.forEach(e=>{if(e.hp>0&&!(e.em>0)&&Math.abs(e.x-P.x)<160)dmg(e,2.5*pw+wave*.2,0)})}
 else if(D.sk==='mag'){coins.forEach(k=>{if(Math.abs(k.x-p.x)<520)k.x+=(p.x-k.x)*.07})}}
function drawPetGen(P,k){const D=PET2[P.ty-4];x.fillStyle=D.col;x.beginPath();x.ellipse(0,-12,19,13,0,0,7);x.fill();x.fillStyle='#ffffff55';x.beginPath();x.ellipse(2,-8,12,6,0,0,7);x.fill();x.fillStyle=D.col;x.beginPath();x.arc(17,-22,10,0,7);x.fill();x.fillStyle='#111';x.fillRect(19,-25,3,3);
 if(D.mv==='g'){x.fillStyle='#0005';x.fillRect(-12+k*3,-2,6,4);x.fillRect(8-k*3,-2,6,4)}else{x.fillStyle=D.col;x.globalAlpha*=.8;x.beginPath();x.ellipse(-4,-26-6*k,16,6,.5,0,7);x.fill()}
 x.save();x.scale(P.face,1);tx(D.e,-2,-38,18,'#fff','center',false);x.restore()}
/* hero + pet shop screens */
let hsPage=0,hsFilt=0,psPage=0,psFilt=0;
function drawHeroShop(){
 const ids=[];for(let i=2;i<CH.length;i++){if(hsFilt===1&&heroOwned(i))continue;ids.push(i)}
 const pages=Math.max(1,Math.ceil(ids.length/12));if(hsPage>=pages)hsPage=pages-1;
 btn(14,90,150,26,hsFilt?'SHOWING: NOT OWNED':'SHOWING: ALL',()=>{hsFilt=hsFilt?0:1;hsPage=0},'#455a8c',11);
 tx('HERO ARCHIVE · '+CH.length+' heroes · prices scale to 1.2M Pearls · captain level requirements apply',W/2+80,103,12,'#90a4ae','center',false);
 ids.slice(hsPage*12,hsPage*12+12).forEach((i,k)=>{
  const C=CH[i],X=14+(k%4)*272,Y=116+Math.floor(k/4)*108,w=258,h=102,own=heroOwned(i),locked=!!C.lk&&!own,price=Number(C.price)||0;
  rr(X,Y,w,h,12,'#10243f',own?'#4caf50':(C.acc||'#78909c'),2);
  fig(X+35,Y+55,{s:.62,f:1,col:C.col,hat:HATS[i],mv:0});
  tx(C.n||'Unknown Hero',X+74,Y+17,14,'#fff','left',false);
  tx(C.tag||'Fighter',X+74,Y+34,10,'#ffd23f','left',false);
  tx(heroBuffLabel(C),X+74,Y+51,8,'#9be79b','left',false);
  tx((C.sp||'Special')+' · '+(C.dmg||0)+' base DMG',X+74,Y+64,9,'#b8cce2','left',false);
  const need=heroRequiredLevel(i),levelOK=glbPlayerLevel()>=need,label=own?'OWNED ✓':locked?'STORY LOCKED':price>0?(levelOK?'BUY 🦪 '+price.toLocaleString():'NEED CAPTAIN LV '+need):'UNAVAILABLE';
  const ok=!own&&!locked&&price>0&&levelOK&&SOC.pearls>=price;
  btn(X+74,Y+72,174,24,label,()=>{if(!own&&!locked&&price>0&&levelOK)buyHero(i)},own?'#2e7d32':ok?'#c58a20':'#45505e',10);
 });
 btn(14,458,70,34,'◀',()=>{hsPage=Math.max(0,hsPage-1)},'#37474f',16);
 btn(W-84,458,70,34,'▶',()=>{hsPage=Math.min(pages-1,hsPage+1)},'#37474f',16);
 tx((hsPage+1)+'/'+pages,W/2,475,13,'#90a4ae','center',false);
}
function drawPetShop(){const ids=[];for(let i=3;i<PN.length;i++){if(i===3){if(psFilt===1)continue}else if(psFilt===1&&petOwned(i))continue;ids.push(i)}const pages=Math.max(1,Math.ceil(ids.length/12));if(psPage>=pages)psPage=pages-1;
 btn(14,90,150,26,psFilt?'SHOWING: NOT OWNED':'SHOWING: ALL',()=>{psFilt=psFilt?0:1;psPage=0},'#455a8c',11);tx('PET ARCHIVE · '+PN.length+' companions · unique skills and persistent evolution',W/2+80,103,12,'#90a4ae','center',false);
 ids.slice(psPage*12,psPage*12+12).forEach((i,k)=>{const X=14+(k%6)*178,Y=122+Math.floor(k/6)*164,own=petOwned(i),D=i>=4?PET2[i-4]:null,nm=PN[i];rr(X,Y,170,158,10,'#10243f',own?'#4caf50':(D?D.col:'#ffd23f'),3);tx(D?D.e:'🌟',X+85,Y+34,36,'#fff','center',false);tx(D?D.n:'Nova',X+85,Y+68,13);tx(PD[i],X+85,Y+84,9,'#ffd23f','center',false);if(D)tx(D.d+' dmg · skill '+(D.sc?Math.round(D.sc/60)+'s':'always')+' · EVO T'+(glbPetEvo(i).level+1),X+85,Y+100,9,'#9ad','center',false);
  const price=D?D.price:0,ok=!own&&D&&SOC.pearls>=price;btn(X+8,Y+110,154,28,own?(petSel===i?'EQUIPPED ✓':'EQUIP'):D?'BUY 🦪 '+price:'Beat the Sky Emperor',()=>{if(own)petSel=i;else if(D)buyPet(i)},own?(petSel===i?'#2e7d32':'#00897b'):ok?'#e3353a':'#555',11)});
 btn(14,458,70,34,'◀',()=>{psPage=Math.max(0,psPage-1)},'#37474f',16);btn(W-84,458,70,34,'▶',()=>{psPage=Math.min(pages-1,psPage+1)},'#37474f',16);tx((psPage+1)+'/'+pages,W/2,475,13,'#90a4ae','center',false)}
function heroTxt(C){return C.n}
const CTLSPEC={l:['L',.25,.25,1.15],r:['L',1.55,.25,1.15],j:['L',.9,1.55,1],g:['L',2.3,1.4,.95],a:['R',.25,.25,1.5],s:['R',1.95,.4,1.05],d:['R',.4,1.95,.95],u:['R',1.7,1.6,1.05],pt:['R',3.15,.3,.95],pn:['R',4.2,.3,.6],v:['R',3.05,1.5,.9]};
function ctlScale(){return parseFloat(localStorage.getItem('glb_cs')||'1')}
function toggleFS(){const d=document,e=d.documentElement;if(!d.fullscreenElement&&!d.webkitFullscreenElement){try{(e.requestFullscreen||e.webkitRequestFullscreen||function(){return Promise.resolve()}).call(e)}catch(_){}try{screen.orientation.lock('landscape').catch(()=>{})}catch(_){}}else{try{(d.exitFullscreen||d.webkitExitFullscreen||function(){}).call(d)}catch(_){}}}
function layoutCtl(){const cs=ctlScale(),lh=localStorage.getItem('glb_lh')==='1',u=Math.max(38,Math.min(innerHeight*.19,innerWidth*.095,92))*cs;
 for(const id in CTLSPEC){const b=document.getElementById(id);if(!b)continue;let a=CTLSPEC[id],sd=a[0];if(lh)sd=sd==='L'?'R':'L';b.style.left='auto';b.style.right='auto';b.style[sd==='L'?'left':'right']='calc(env(safe-area-inset-'+(sd==='L'?'left':'right')+',0px) + '+Math.round(a[1]*u)+'px)';b.style.bottom='calc(env(safe-area-inset-bottom,0px) + '+Math.round(a[2]*u)+'px)';b.style.width=b.style.height=Math.round(a[3]*u)+'px';b.style.fontSize=Math.max(10,Math.round(u*(id==='l'||id==='r'?.42:.2)))+'px'}}
addEventListener('resize',layoutCtl);addEventListener('orientationchange',()=>setTimeout(layoutCtl,200));addEventListener('blur',()=>{Object.keys(keys).forEach(k=>keys[k]=false);document.querySelectorAll('.b').forEach(b=>b.classList.remove('on'))});
function cycleCtlSize(){const o=[.8,1,1.2,1.4],c=ctlScale();const n=o[(o.indexOf(c)+1)%o.length]||1;localStorage.setItem('glb_cs',String(n));layoutCtl()}
function toggleHand(){localStorage.setItem('glb_lh',localStorage.getItem('glb_lh')==='1'?'0':'1');layoutCtl()}
let corpses=[],selPage=0,selOwn=false;
function lockOf(i){return !heroOwned(i)}
function customHeroBasic(C){
 const id=C.customKitId,dir=p.face,base=C.dmg,px=p.x,py=p.y-38,col=C.acc;
 const hit=(e,d,kn=dir)=>dmg(e,e.ty==='boss'?Math.max(12,d*.72):d,kn);
 const near=(range)=>en.filter(e=>!e._dead&&!(e.em>0)&&Math.abs(e.x-px)<range&&Math.abs(e.y-p.y)<100);
 if(id===0){p.atk=18;shots.push({x:px+dir*18,y:py,vx:dir*17,vy:0,col:col,pierce:true,hero:true,hit:[],l:48,d:base*1.7});fx.push({x:px+dir*36,y:py,l:15,ty:'ring',col:col,big:.8})}
 else if(id===1){p.atk=14;let hitSet=[];for(let n=0;n<3;n++){const e=near(155).sort((a,b)=>Math.abs(a.x-px)-Math.abs(b.x-px))[n];if(e){hitSet.push(e);hit(e,base*(1.1+n*.18),dir)}}fx.push({x:px+dir*65,y:py,l:14,ty:'slash',col:col,a:dir>0?-.3:3.4});burst(px+dir*75,py,'#fff',9,7)}
 else if(id===2){p.atk=12;for(let n=0;n<5;n++){let a=n*Math.PI*2/5+t*.08;shots.push({x:px+Math.cos(a)*25,y:py+Math.sin(a)*18,vx:Math.cos(a)*10,vy:Math.sin(a)*7,col:col,pierce:true,hero:true,hit:[],l:42,d:base*.65})}fx.push({x:px,y:py,l:16,ty:'ring',col:col,big:1.3})}
 else if(id===3){p.atk=20;p.inv=Math.max(p.inv,12);fx.push({x:px,y:py,l:22,ty:'ring',col:col,big:1.6});near(125).forEach(e=>{hit(e,base*1.45,dir);e.kb=(e.kb||0)+dir*12})}
 else if(id===4){p.atk=10;near(280).forEach(e=>{e.frz=Math.max(e.frz||0,32);hit(e,base*.85,0)});texts.push({x:px,y:py-70,s:'SYNTAX SEAL',l:28,z:15,col:'#80cbc4'});fx.push({x:px,y:py,l:18,ty:'ring',col:'#00897b',big:2})}
 else if(id===5){p.atk=8;for(let n=0;n<3;n++)shots.push({x:px+dir*16,y:py+(n-1)*13,vx:dir*(18-n*2),vy:(n-1)*1.8,col:'#fff59d',pierce:n===1,hero:true,hit:[],l:40,d:base*.9});sfx(950,.1,'square',.04,-300)}
 else if(id===6){p.atk=17;let ex=px+dir*190;fx.push({x:ex,y:py,l:20,ty:'ring',col:col,big:2});near(225).filter(e=>(e.x-px)*dir> -20).forEach(e=>{e.pois=Math.max(e.pois||0,90);hit(e,base*1.55,dir)});burst(ex,py,C.col,18,12)}
 else if(id===7){p.atk=12;p.hp=Math.min(p.maxhp,p.hp+Math.max(3,p.maxhp*.035));shots.push({x:px+dir*20,y:py,vx:dir*14,vy:0,col:col,pierce:true,hero:true,hit:[],l:55,d:base*1.15});fx.push({x:px,y:py,l:18,ty:'ring',col:col,big:1.1})}
 else if(id===8){p.atk=12;for(let n=0;n<4;n++){let a=(n/4-.5)*1.3;shots.push({x:px+dir*20,y:py,vx:dir*Math.cos(a)*15,vy:Math.sin(a)*15,col:col,pierce:true,hero:true,hit:[],l:48,d:base*.95})}fx.push({x:px+dir*75,y:py,l:16,ty:'ring',col:col,big:1.4})}
 else {p.atk=22;p.inv=Math.max(p.inv,8);near(260).forEach((e,i)=>{hit(e,base*(1.25+i*.08),dir);e.frz=Math.max(e.frz||0,18)});flash=5;flashC=col;shake=Math.max(shake,7);fx.push({x:px,y:py,l:22,ty:'ring',col:C.col,big:2.5});texts.push({x:px,y:py-90,s:'PARAGON STRIKE',l:35,z:18,col:col})}
}
function customHeroSpecial(C){const id=C.customKitId,range=[360,190,320,220,420,390,300,260,340,460][id],col=C.acc;
 const targets=en.filter(e=>!e._dead&&!(e.em>0)&&Math.abs(e.x-p.x)<range);
 const hit=(e,d,k=0)=>dmg(e,e.ty==='boss'?Math.max(18,d*.7):d,k);
 if(id===0){flash=8;flashC=col;for(let i=0;i<7;i++)shots.push({x:p.x+p.face*18,y:p.y-38+(i-3)*9,vx:p.face*(18+i*.3),vy:(i-3)*1.2,col:col,pierce:true,hero:true,hit:[],l:48,d:C.dmg*2});fx.push({x:p.x+p.face*90,y:p.y-38,l:22,ty:'ring',col:col,big:2})}
 else if(id===1){let sorted=targets.sort((a,b)=>Math.abs(a.x-p.x)-Math.abs(b.x-p.x)).slice(0,5);sorted.forEach((e,i)=>{p.x=Math.max(20,Math.min(W-20,e.x-p.face*42));fx.push({x:e.x,y:e.y-40,l:16,ty:'slash',col:i%2?'#fff':'#7986cb'});hit(e,C.dmg*2.4,p.face)});shake=10;texts.push({x:p.x,y:p.y-100,s:'FIVEFOLD EXECUTION',l:45,z:22,col:'#c5cae9'})}
 else if(id===2){flash=10;flashC=col;targets.forEach(e=>{hit(e,C.dmg*2.1,0);e.frz=Math.max(e.frz||0,75)});for(let i=0;i<32;i++){let a=i*Math.PI/16;parts.push({x:p.x,y:p.y-38,vx:Math.cos(a)*(3+i%4),vy:Math.sin(a)*(3+i%4),l:35,col:i%2?col:col})}fx.push({x:p.x,y:p.y-38,l:26,ty:'ring',col:col,big:5})}
 else if(id===3){p.inv=100;p.hp=Math.min(p.maxhp,p.hp+p.maxhp*.22);targets.forEach(e=>{if(Math.abs(e.x-p.x)<210){hit(e,C.dmg*1.7,Math.sign(e.x-p.x));e.kb=(e.kb||0)+Math.sign(e.x-p.x)*22}});fx.push({x:p.x,y:p.y-38,l:35,ty:'ring',col:col,big:4});texts.push({x:p.x,y:p.y-110,s:'AEGIS REACTOR',l:50,z:23,col:col})}
 else if(id===4){targets.forEach(e=>{e.frz=Math.max(e.frz||0,130);hit(e,C.dmg*1.65,0)});flash=12;flashC=col;fx.push({x:p.x,y:p.y-38,l:30,ty:'ring',col:col,big:5});texts.push({x:p.x,y:p.y-100,s:'ETERNAL PAUSE',l:55,z:24,col:col})}
 else if(id===5){for(let i=0;i<18;i++){let a=i/18*Math.PI*2;shots.push({x:p.x,y:p.y-38,vx:Math.cos(a)*16,vy:Math.sin(a)*11,col:'#fff59d',pierce:true,hero:true,hit:[],l:45,d:C.dmg*1.25})}targets.forEach(e=>{if(Math.abs(e.x-p.x)<200)hit(e,C.dmg*1.4,Math.sign(e.x-p.x))});shake=13;fx.push({x:p.x,y:p.y-38,l:22,ty:'ring',col:'#f9a825',big:4})}
 else if(id===6){flash=10;flashC=C.col;targets.forEach(e=>{hit(e,C.dmg*2.6,Math.sign(e.x-p.x));e.pois=Math.max(e.pois||0,300)});for(let i=0;i<26;i++)parts.push({x:p.x+p.face*35,y:p.y-45,vx:p.face*(4+Math.random()*12),vy:-Math.random()*12,l:38,col:i%2?'#ffcdd2':C.col});shake=12}
 else if(id===7){p.hp=Math.min(p.maxhp,p.hp+p.maxhp*.3);p.inv=70;targets.forEach(e=>hit(e,C.dmg*1.8,0));fx.push({x:p.x,y:p.y-38,l:30,ty:'ring',col:col,big:4});for(let i=0;i<24;i++)parts.push({x:p.x,y:p.y-40,vx:(Math.random()-.5)*12,vy:-Math.random()*10,l:35,col:col})}
 else if(id===8){for(let i=0;i<12;i++){let a=(i/12)*Math.PI*2;shots.push({x:p.x+Math.cos(a)*12,y:p.y-38+Math.sin(a)*12,vx:Math.cos(a)*17,vy:Math.sin(a)*10,col:col,pierce:true,hero:true,hit:[],l:48,d:C.dmg*1.8})}targets.forEach(e=>{e.kb=(e.kb||0)-Math.sign(e.x-p.x)*14})}
 else {flash=16;flashC=col;shake=20;zm=1.1;targets.forEach(e=>{hit(e,C.dmg*3.1,Math.sign(e.x-p.x));e.frz=Math.max(e.frz||0,45)});fx.push({x:p.x,y:p.y-38,l:35,ty:'ring',col:col,big:6});fx.push({x:p.x,y:p.y-38,l:28,ty:'ring',col:col,big:4});texts.push({x:p.x,y:p.y-120,s:'FINAL HORIZON',l:65,z:30,col:col})}
 sfx(90,.42,'sawtooth',.08,240);
}
function customHeroUltStep(f,C){
 const id=C.customKitId,targets=en.filter(e=>e.hp>0&&!e._dead&&!(e.em>0)),col=C.acc,cx=p.x,cy=p.y-42;
 const hit=(e,m,k)=>dmg(e,e.ty==='boss'?C.dmg*m*.72:C.dmg*m,k===undefined?(Math.sign(e.x-cx)||1):k);
 const pulse=(xx,yy,scale,cc)=>fx.push({x:xx,y:yy,l:20,ty:'ring',col:cc,big:scale});
 const burstAt=(xx,yy,cc,count=18)=>{for(let i=0;i<count;i++){const an=i/count*Math.PI*2,v=3+(i%5)*1.4;parts.push({x:xx,y:yy,vx:Math.cos(an)*v,vy:Math.sin(an)*v,l:30,col:i%4===0?'#fff':cc})}};
 if(f<92){
  if(f%7===0){const e=targets.length?targets[(Math.floor(f/7)*3+id)%targets.length]:null;if(e){
   if(id===1||id===6||id===8){const from=p.x;p.x=Math.max(24,Math.min(W-24,e.x-p.face*38));fx.push({x:from,y:cy,l:12,ty:'slash',col});fx.push({x:e.x,y:e.y-38,l:15,ty:'slash',col:'#fff'});hit(e,id===1?1.85:1.55)}
   else if(id===2||id===4){fx.push({x:e.x,y:e.y-42,l:18,ty:'bolt',col});e.frz=Math.max(e.frz||0,18+id*3);hit(e,1.35)}
   else if(id===3||id===7){fx.push({x:e.x,y:e.y-38,l:18,ty:'beam',col,dir:Math.sign(e.x-cx)||1});hit(e,1.45);if(id===7)p.hp=Math.min(p.maxhp,p.hp+1)}
   else{fx.push({x:e.x,y:e.y-38,l:16,ty:'bolt',col});hit(e,1.5)}
  }}
  if(f%4===0){const an=f*.18+id*.63,r=22+(id%4)*7,shape=id%5;
   if(shape===0)parts.push({x:cx+Math.cos(an)*r,y:cy+Math.sin(an)*r,vx:Math.cos(an+1.2)*2,vy:Math.sin(an+1.2)*2,l:25,col});
   else if(shape===1)parts.push({x:cx+Math.cos(an)*r,y:cy+Math.sin(an)*r,vx:Math.cos(an)*4,vy:Math.sin(an)*4,l:22,col:'#fff'});
   else if(shape===2)parts.push({x:cx+Math.cos(an)*r,y:cy+Math.sin(an)*r,vx:Math.cos(an)*2,vy:-2-Math.random()*2,l:26,col});
   else if(shape===3)parts.push({x:cx+(Math.random()-.5)*70,y:cy+(Math.random()-.5)*60,vx:0,vy:-3,l:24,col});
   else parts.push({x:cx+Math.cos(an)*r,y:cy+Math.sin(an)*r,vx:Math.cos(an)*3,vy:Math.sin(an)*3,l:24,col:'#fff'});
  }
  if(f%22===0)pulse(cx,cy,1.1+(id%3)*.25,col);
 }
 if(f===92){
  const mult=[4.3,4.6,4.1,4.4,4.2,4.5,4.7,4.0,4.6,5.0];
  flash=12+(id%4)*2;flashC=col;shake=14+(id%4)*2;zm=1.04+(id%3)*.025;
  targets.forEach(e=>{hit(e,mult[id]);if(id===1||id===8)e.kb=(e.kb||0)+Math.sign(e.x-cx)*18;if(id===2||id===4||id===9)e.frz=Math.max(e.frz||0,55+id*3);if(id===5||id===6)e.pois=Math.max(e.pois||0,95+id*8)});
  if(id===3){p.inv=Math.max(p.inv,28);p.hp=Math.min(p.maxhp,p.hp+p.maxhp*.12)}if(id===7)p.hp=Math.min(p.maxhp,p.hp+p.maxhp*.22);
  const names=['RIFT DETONATION','THOUSAND MOON CUTS','SEVENFOLD ECLIPSE','FORTRESS OF DAWN','ETERNAL PAUSE','SUNCORE DETONATION','ROTTEN SUN','CELESTIAL REQUIEM','DRAGON OF THE MAELSTROM','FINAL HORIZON'];
  pulse(cx,cy,3.2+(id%3)*.7,col);pulse(cx,cy,2.1,'#fff');burstAt(cx,cy,col,34+id*2);
  if(id===0||id===5||id===8){for(let i=0;i<12;i++){const an=i/12*Math.PI*2;shots.push({x:cx,y:cy,vx:Math.cos(an)*(13+id*.25),vy:Math.sin(an)*9,col,pierce:true,hero:true,hit:[],l:40,d:C.dmg*1.35})}}
  if(id===1||id===6){for(let i=0;i<5;i++)fx.push({x:cx+(i-2)*54,y:cy,l:20,ty:'slash',col:i%2?'#fff':col,a:i*.4})}
  if(id===2||id===4||id===9){for(let i=0;i<6;i++)pulse(cx,cy,1.2+i*.55,i%2?col:'#fff')}
  if(id===3){for(let i=0;i<4;i++)pulse(cx,cy,1.4+i*.6,i%2?col:'#fff')}
  if(id===7){for(let i=0;i<8;i++)parts.push({x:cx+(Math.random()-.5)*130,y:cy-30,vx:(Math.random()-.5)*3,vy:-4-Math.random()*5,l:45,col:'#fff'})}
  texts.push({x:cx,y:cy-92,s:names[id],l:68,z:25+id%4*2,col});
 }
}
function fireHero(C){const sh=C.sh,n=sh.n||1;for(let i=0;i<n;i++){const vy=(i-(n-1)/2)*(sh.spr||1);shots.push({x:p.x+p.face*20,y:p.y-38,vx:p.face*(sh.v||14),vy,ice:false,col:sh.col||C.acc,pierce:!!sh.pierce,hero:true,hit:[],pois:sh.pois,slow:sh.slow,pull:sh.pull,kbm:sh.kb,l:sh.l||70,d:C.dmg})}sfx(500+Math.random()*300,.08,'sawtooth',.03,-200)}
function doSpecials(C){const bs=e=>e.ty==='boss';C.spk.forEach(k=>{
 if(k==='quake'){p.sp=30;flash=10;flashC='#d7ccc8';shake=Math.max(shake,18);zm=Math.max(zm,1.05);fx.push({x:p.x,y:G-6,l:20,ty:'ring',col:C.acc,big:3.5});fx.push({x:p.x,y:G-6,l:20,ty:'ring',col:'#fff',big:2});en.forEach(e=>{if(Math.abs(e.x-p.x)<340){e.vy=-9;dmg(e,bs(e)?35:60,Math.sign(e.x-p.x)||1);e.frz=Math.max(e.frz,40)}});burst(p.x,G-8,'#8d6e63',40,18)}
 else if(k==='beam'){shake=Math.max(shake,14);fx.push({x:p.x,y:p.y-40,l:12,ty:'beam',col:C.acc,dir:p.face});flash=6;flashC=C.acc;en.forEach(e=>{if((e.x-p.x)*p.face>-30&&Math.abs(e.y-p.y)<110)dmg(e,bs(e)?45:85,p.face)})}
 else if(k==='shadow'){const d=p.face,to=d>0?W-30:30,from=p.x;fx.push({x:from,y:p.y-38,l:12,ty:'beam',col:C.acc,dir:d});en.forEach(e=>{if((e.x-from)*d>-30&&(e.x-to)*d<30){fx.push({x:e.x,y:e.y-40,l:12,ty:'slash',col:C.acc,a:Math.random()*3});dmg(e,bs(e)?30:60,d)}});for(let i=0;i<24;i++)parts.push({x:from+(to-from)*i/24,y:p.y-30,vx:0,vy:(Math.random()-.5)*3,l:25,col:C.acc});p.x=to;p.inv=40;shake=Math.max(shake,12)}
 else if(k==='heal'){p.hp=Math.min(p.maxhp,p.hp+p.maxhp*.35);p.shield=true;buff=300;fx.push({x:p.x,y:p.y-35,l:20,ty:'ring',col:'#88ff88',big:2.5});texts.push({x:p.x,y:p.y-110,s:'RENEWED!',l:60,z:22,col:'#88ff88'});if(pet&&pet.down===0)pet.hp=pet.max}
 else if(k==='blades'){for(let i=0;i<16;i++){const an=i/16*6.283;shots.push({x:p.x,y:p.y-38,vx:Math.cos(an)*14,vy:Math.sin(an)*9,ice:false,col:C.acc,pierce:true,hero:true,hit:[],l:45,d:16})}fx.push({x:p.x,y:p.y-38,l:20,ty:'ring',col:C.acc,big:2});shake=Math.max(shake,8)}
 else if(k==='toxic'){flash=10;flashC='#aed581';fx.push({x:p.x,y:p.y-38,l:20,ty:'ring',col:'#aed581',big:5});en.forEach(e=>{e.pois=360;dmg(e,10,0)})}
 else if(k==='time'){flash=14;flashC='#b2ebf2';en.forEach(e=>e.frz=230);bul=[];hz=[];fx.push({x:p.x,y:p.y-38,l:20,ty:'ring',col:'#b2ebf2',big:6});texts.push({x:p.x,y:p.y-110,s:'TIME STOP',l:70,z:26,col:'#b2ebf2'})}
 else if(k==='meteor'){let n=0;en.forEach(e=>{if(n++<8)hz.push({x:e.x+(Math.random()-.5)*30,t:25+n*5,safe:true,pw:85,r:95})});for(let i=0;i<3;i++)hz.push({x:60+Math.random()*(W-120),t:30+i*8,safe:true,pw:85,r:95})}
 else if(k==='gravity'){flash=12;flashC='#b39ddb';shake=Math.max(shake,12);en.forEach(e=>{e.frz=70;e.x+=(p.x+p.pd*60-e.x)*.85;dmg(e,bs(e)?20:40,0)});fx.push({x:p.x,y:p.y-38,l:20,ty:'ring',col:'#b39ddb',big:4})}
 else if(k==='sonic'){flash=10;flashC='#81d4fa';shake=Math.max(shake,16);for(let i=0;i<3;i++)fx.push({x:p.x,y:p.y-38,l:20,ty:'ring',col:i?'#81d4fa':'#fff',big:3+i*1.5});en.forEach(e=>{const d=Math.sign(e.x-p.x)||1;e.frz=50;dmg(e,bs(e)?30:50,d);e.kb=d*22})}
 else if(k==='chain'){const tg=en.filter(e=>e.hp>0&&!(e.em>0)).sort((a,b)=>Math.abs(a.x-p.x)-Math.abs(b.x-p.x)).slice(0,7);tg.forEach(e=>{fx.push({x:e.x,y:e.y-40,l:14,ty:'bolt',col:C.acc});dmg(e,bs(e)?30:60,Math.sign(e.x-p.x)||1);burst(e.x,e.y-40,C.acc,8,10)});flash=8;flashC=C.acc;shake=Math.max(shake,8)}
 else if(k==='nova'){for(let i=0;i<20;i++){const an=i/20*6.283;shots.push({x:p.x,y:p.y-38,vx:Math.cos(an)*13,vy:Math.sin(an)*8,ice:false,col:C.acc,pierce:true,hero:true,hit:[],l:50,d:14})}fx.push({x:p.x,y:p.y-38,l:20,ty:'ring',col:C.acc,big:3});shake=Math.max(shake,8)}
 else if(k==='vortex'){fx.push({x:p.x,y:p.y-38,l:22,ty:'ring',col:C.acc,big:5});en.forEach(e=>{e.x+=(p.x+p.pd*80-e.x)*.6;e.frz=Math.max(e.frz||0,60);dmg(e,bs(e)?25:45,0)});shake=Math.max(shake,12);flash=8;flashC=C.acc}
 else if(k==='drain'){let h=0;en.forEach(e=>{if(Math.abs(e.x-p.x)<320){dmg(e,bs(e)?25:40,Math.sign(e.x-p.x)||1);h+=4}});p.hp=Math.min(p.maxhp,p.hp+Math.min(h,p.maxhp*.4));fx.push({x:p.x,y:p.y-38,l:20,ty:'ring',col:'#ef5350',big:3});texts.push({x:p.x,y:p.y-110,s:'DRAIN',l:50,z:20,col:'#ef5350'})}
 else if(k==='rage'){setBf('rage',.8);fx.push({x:p.x,y:p.y-38,l:20,ty:'ring',col:'#ff5252',big:2.5});texts.push({x:p.x,y:p.y-110,s:'RAGE!',l:50,z:20,col:'#ff5252'})}
 
 else if(k==='barrier'){p.shield=true;setBf('iron',.8);p.inv=Math.max(p.inv,60);fx.push({x:p.x,y:p.y-38,l:20,ty:'ring',col:'#4fc3f7',big:2.5});texts.push({x:p.x,y:p.y-110,s:'BARRIER',l:50,z:20,col:'#4fc3f7'})}
 else if(k==='execute'){en.forEach(e=>{if(e.hp<=0||e.em>0)return;if(e.ty!=='boss'&&e.hp<e.max*.4){fx.push({x:e.x,y:e.y-40,l:12,ty:'slash',col:C.acc,a:Math.random()*3});dmg(e,99999,Math.sign(e.x-p.x)||1)}else dmg(e,bs(e)?40:25,Math.sign(e.x-p.x)||1)});shake=Math.max(shake,10)}
 else if(k==='barrage'){for(let i=0;i<24;i++)shots.push({x:p.x+p.face*20,y:p.y-38+(Math.random()-.5)*50,vx:p.face*(18+Math.random()*6),vy:(Math.random()-.5)*2,ice:false,col:C.acc,pierce:true,hero:true,hit:[],l:60,d:12});sfx(700,.3,'sawtooth',.05,-200)}
 else if(k==='frostnova'){flash=10;flashC='#b3e5fc';fx.push({x:p.x,y:p.y-38,l:20,ty:'ring',col:'#b3e5fc',big:4});en.forEach(e=>{if(Math.abs(e.x-p.x)<420){e.frz=Math.max(e.frz||0,150);dmg(e,bs(e)?20:30,0)}})}
 else if(k==='inferno'){flash=10;flashC='#ff7043';fx.push({x:p.x,y:p.y-38,l:20,ty:'ring',col:'#ff7043',big:5});en.forEach(e=>{e.pois=Math.max(e.pois||0,300);dmg(e,bs(e)?20:28,0)})}
 else if(k==='stomp'){shake=Math.max(shake,14);fx.push({x:p.x,y:G-6,l:20,ty:'ring',col:C.acc,big:2.5});en.forEach(e=>{if(Math.abs(e.x-p.x)<240){e.frz=Math.max(e.frz||0,100);e.vy=-6;dmg(e,bs(e)?25:40,Math.sign(e.x-p.x)||1)}})}
 else if(k==='mirror'){bul=[];p.inv=Math.max(p.inv,90);fx.push({x:p.x,y:p.y-38,l:20,ty:'ring',col:'#e1f5fe',big:3.5});en.forEach(e=>{if(Math.abs(e.x-p.x)<280){e.kb=(Math.sign(e.x-p.x)||1)*16;dmg(e,bs(e)?25:40,0)}})}
 else if(k==='gold'){for(let i=0;i<14;i++)0&&coins.push({x:p.x+(Math.random()-.5)*300,y:p.y-60,vy:-6-Math.random()*4});const g=Math.round(waveReward(wave)*.3*difficultyBerryMult());p.ber+=g;totB+=g;texts.push({x:p.x,y:p.y-110,s:'JACKPOT +'+g,l:60,z:20,col:'#ffd23f'})}
 else if(k==='overdrive'){combo=Math.max(combo,cmb());texts.push({x:p.x,y:p.y-110,s:'OVERDRIVE',l:50,z:20,col:'#ff7be5'})}
 else if(k==='smite'){const ne=en.filter(e=>e.hp>0&&!(e.em>0));for(let i=0;i<5&&ne.length;i++){const e=ne[Math.floor(Math.random()*ne.length)];fx.push({x:e.x,y:e.y-40,l:14,ty:'bolt',col:'#fff59d'});dmg(e,bs(e)?40:70,0);burst(e.x,e.y-40,'#fff59d',10,12)}flash=8;flashC='#fff59d'}
 else if(k==='lifeburst'){p.hp=Math.min(p.maxhp,p.hp+p.maxhp*.3);if(pet&&pet.down===0)pet.hp=pet.max;fx.push({x:p.x,y:p.y-35,l:20,ty:'ring',col:'#88ff88',big:3});texts.push({x:p.x,y:p.y-110,s:'MENDED!',l:50,z:20,col:'#88ff88'})}
})}
function heroFin(f,a,C){const cl=v=>Math.max(0,Math.min(1,v)),col=C.acc,cx=p.x,cy=p.y-60,k=cl((f-92)/32),st=C.fin;
 if(f<94){for(let i=0;i<50;i++){const an=i*.7+t*.18,r=(1-a)*200*(1-i/70)+12;x.globalAlpha=.9;x.fillStyle=i%3?col:'#fff';x.beginPath();x.arc(cx+Math.cos(an)*r,cy+Math.sin(an)*r*.6,3,0,7);x.fill()}x.globalAlpha=1;const og=x.createRadialGradient(cx,cy,2,cx,cy,30+a*40);og.addColorStop(0,'#fff');og.addColorStop(1,col+'00');x.fillStyle=og;x.beginPath();x.arc(cx,cy,30+a*40,0,7);x.fill()}
 if(f>=88){x.globalAlpha=Math.max(0,1-k);
  if(st==='ring'){for(let i=0;i<3;i++){x.strokeStyle=i?col:'#fff';x.lineWidth=12-i*3;x.beginPath();x.ellipse(cx,G,k*(420+i*140)+1,k*(70+i*20)+1,0,0,7);x.stroke()}x.strokeStyle='#fff';x.lineWidth=4;for(let i=0;i<10;i++){const sd=i%2?1:-1;x.beginPath();x.moveTo(cx,G+4+(i%5)*8);for(let j=1;j<=6;j++)x.lineTo(cx+sd*k*(120+i*40)*j/6,G+4+(i%5)*8+(j%2?6:-4));x.stroke()}}
  else if(st==='beam'){const d=p.face,bx=d>0?cx:0,bw=d>0?W-cx:cx,hh=1-k*.6;x.fillStyle=col;x.fillRect(bx,cy-40*hh,bw,80*hh);x.fillStyle='#fff';x.fillRect(bx,cy-16*hh,bw,32*hh)}
  else if(st==='slash'){for(let pass=0;pass<2;pass++){x.strokeStyle=pass?col:'#fff';x.lineWidth=pass?3:8;for(let i=0;i<14;i++){const sx=((i*173)%W),sy=40+((i*89)%300),a2=(i%2?.6:-.6);x.beginPath();x.moveTo(sx-90,sy-90*a2);x.lineTo(sx+90,sy+90*a2);x.stroke()}}}
  else if(st==='rain'){for(let i=0;i<26;i++){const px=(i*97)%W,py=((f-88)*22+i*60)%(G+80)-40;x.fillStyle=col;x.beginPath();x.arc(px,py,10+(i%3)*4,0,7);x.fill();x.strokeStyle='#fff';x.lineWidth=3;x.beginPath();x.moveTo(px,py);x.lineTo(px-14,py-50);x.stroke()}}
  else{x.strokeStyle=col;x.lineWidth=6;x.beginPath();x.arc(W/2,200,150*(1-k*.3),0,7);x.stroke();for(let i=0;i<12;i++){const an=i*Math.PI/6;x.beginPath();x.moveTo(W/2+Math.cos(an)*130,200+Math.sin(an)*130);x.lineTo(W/2+Math.cos(an)*150,200+Math.sin(an)*150);x.stroke()}x.lineWidth=5;x.beginPath();x.moveTo(W/2,200);x.lineTo(W/2+Math.cos((f-92)*.25)*110,200+Math.sin((f-92)*.25)*110);x.stroke();x.beginPath();x.moveTo(W/2,200);x.lineTo(W/2+Math.cos((f-92)*.04)*70,200+Math.sin((f-92)*.04)*70);x.stroke();x.fillStyle=col;x.globalAlpha=Math.max(0,1-k)*.25;x.fillRect(0,0,W,H)}
  x.globalAlpha=1}}
function portalCol(e){return e.ty==='boss'?'#ff5252':e.elite?'#ffd23f':(e.ty==='ninja'||e.ty==='wraith')?'#ce93d8':e.ty==='bomber'?'#ff8a65':'#4fc3f7'}
function drawPortal(e){const em=e.em,sp=em>40?(52-em)/12:em<12?em/12:1,big=e.ty==='boss'?1.7:e.s>1?1.3:1,cy=G-46*big,rx=24*sp*big,ry=56*sp*big,col=portalCol(e);if(sp<=0)return;
 x.save();x.fillStyle=col+'44';x.beginPath();x.ellipse(e.x,G+4,34*sp*big,8*sp*big,0,0,7);x.fill();
 const g=x.createRadialGradient(e.x,cy,2,e.x,cy,ry*1.3);g.addColorStop(0,col+'cc');g.addColorStop(1,col+'00');x.fillStyle=g;x.beginPath();x.ellipse(e.x,cy,rx*2,ry*1.25,0,0,7);x.fill();
 const cg=x.createRadialGradient(e.x,cy,2,e.x,cy,ry);cg.addColorStop(0,'#000');cg.addColorStop(1,'#101030');x.fillStyle=cg;x.beginPath();x.ellipse(e.x,cy,rx,ry,0,0,7);x.fill();
 x.lineCap='round';for(let i=0;i<4;i++){x.strokeStyle=i%2?'#fff':col;x.lineWidth=4-i*.6;const a0=t*(i%2?.14:-.1)+i*1.3;x.beginPath();x.ellipse(e.x,cy,rx*(1-i*.15),ry*(1-i*.12),0,a0,a0+3.8);x.stroke()}
 for(let i=0;i<10;i++){const ph=((t*.03+i*.1)%1),an=i*2.1+t*.05,r=1-ph;x.fillStyle=i%2?'#fff':col;x.globalAlpha=sp*(1-ph);x.beginPath();x.arc(e.x+Math.cos(an)*rx*1.8*r,cy+Math.sin(an)*ry*1.1*r,2.4,0,7);x.fill()}
 x.restore()}
/* ===== SOCIAL: fake players, global chat, clans, wars ===== */
function mulberry32(a){return function(){a|=0;a=a+0x6D2B79F5|0;let t=Math.imul(a^a>>>15,1|a);t=t+Math.imul(t^t>>>7,61|t)^t;return((t^t>>>14)>>>0)/4294967296}}
const NA1=['Shadow','Neon','Crimson','Silent','Lucky','Salty','Cosmic','Frost','Blazing','Mighty','Tiny','Sneaky','Golden','Rusty','Misty','Wild','Hyper','Lunar','Solar','Iron','Jade','Rogue','Grim','Happy','Spicy','Thunder','Velvet','Atomic','Pixel','Turbo','Mellow','Rapid','Dusty','Royal','Savage','Chill','Epic','Ghost','Sunny','Lazy'];
const NA2=['Pirate','Samurai','Ranger','Wolf','Hawk','Dragon','Mango','Ninja','Captain','Knight','Panda','Fox','Raven','Wizard','Bandit','Shark','Phoenix','Tiger','Cobra','Otter','Gunner','Monk','Viking','Yeti','Gecko','Falcon','Kraken','Sailor','Rider','Slayer','Lechon','Carabao','Kuya','Tropa','Lodi','Bisaya'];
const NSF=['','','','99','07','_xd','YT','PH','x','_gg','24','88','_ph','xx','777','01','13','_cebu','TV','_pro'];
const CLN=['Crimson Tide','Sky Pirates','Night Owls','Berry Hunters','Iron Anchors','Storm Chasers','Void Walkers','Golden Compass','Salty Dogs','Star Sailors','Shadow Crew','Thunder Hawks','Frost Fangs','Ember Guild','Neon Raiders','Moon Kraken','Rogue Waves','Phoenix Nest','Dragon Tide','Cosmic Crew','Lucky Dice','Black Sails','Tsunami Squad','Kraken Kin','Mango Mob','Lechon Legion','Sinulog Sailors','Cebu Corsairs','Visayan Vikings','Pearl Raiders','Coral Kings','Tempest Order','Aurora Fleet','Solar Wolves','Gravity Gang','Rusty Anchors','Jade Dragons','Comet Riders','Eclipse Order','Wave Breakers'];
const PERS=['friendly','troll','vet','newbie','grinder','meme','chill'],PCOL={friendly:'#80d8ff',troll:'#ff8a80',vet:'#ffd180',newbie:'#b9f6ca',grinder:'#ea80fc',meme:'#ffff8d',chill:'#a7ffeb'};
let dmSel=-1,dmPage=0,reqView=false,profId=-1,nextDM=2400,nextReq=5400,lastPH='',NP=[],CL=[],chat=[],pend=[],chatT=0,nextAmb=90,nextClanAmb=400,lastMsg=null,SOC=null,socTab='chat',boxShown=false,pendInv=null,onlineCache=[],onlineAt=-99999,warMode=false,warEnd=0,socMsg='',lastSend=0,nextInv=2400;
const cbox=document.getElementById('cbox'),ci=document.getElementById('ci'),cbtn=document.getElementById('cb');
function rp(a){return a[Math.floor(Math.random()*a.length)]}
function genWorld(){const r=mulberry32(20261205),used={};NP=[];CL=[];
 CLN.forEach((nm,i)=>{const w=nm.split(' ');CL.push({id:i,name:nm,tag:(w[0].slice(0,2)+w[1].slice(0,1)).toUpperCase(),lvl:1+Math.floor(r()*28),base:500+Math.floor(r()*4500),rate:1+Math.floor(r()*9),mem:[]})});
 for(let i=0;i<500;i++){let n,k=0;do{n=NA1[Math.floor(r()*NA1.length)]+NA2[Math.floor(r()*NA2.length)]+NSF[Math.floor(r()*NSF.length)];k++}while(used[n]&&k<30);used[n]=1;
  const lv=1+Math.floor(Math.pow(r(),1.4)*99),hero=Math.min(CH.length-1,Math.floor(Math.pow(r(),1.2)*CH.length)),cid=i<CL.length*10?(i%CL.length):(r()<.5?Math.floor(r()*CL.length):-1);
  NP.push({id:i,name:n,lv,hero,clan:cid,pers:PERS[Math.floor(r()*PERS.length)],px:r()<.3,bounty:Math.floor(200+Math.pow(r(),2.2)*40000*(lv/100+.2))});if(cid>=0)CL[cid].mem.push(i)}
 CL.forEach(c=>c.mem.sort((a,b)=>NP[b].lv-NP[a].lv))}
function socLoad(){let o={};try{o=JSON.parse(localStorage.getItem('glb_social')||'{}')}catch(e){}SOC=Object.assign({name:'Captain'+(100+Math.floor(Math.random()*900)),clan:null,cLv:1,cXp:0,pts:0,bonusBer:0,war:null,hist:[],npcTag:true,friends:[],reqs:[],last:null,vault:{},load:{},pack:[],pearls:150,vinit:0,oseed:0,mseed:0,mdone:{},odone:{},q:{dk:'',list:[],bonus:false},streak:0,lastLogin:'',tk:{w:0,s:0,g:0,m:0},ddone:{},opened:0,hown:{},pown:{},hinit:0,stars:{},shards:{},awk:{},raid:null,raidMsg:'',pity:{h:0,p:0,g:0},tix:2,free:{h:'',p:'',g:''},pulls:0},o)}
function socFix(){SOC.friends=(SOC.friends||[]).filter(f=>NP[f.id]);SOC.reqs=(SOC.reqs||[]).filter(i=>NP[i]);SOC.tk=Object.assign({w:0,s:0,g:0,m:0},SOC.tk||{});SOC.free=Object.assign({h:'',p:'',g:''},SOC.free||{});SOC.pity=Object.assign({h:0,p:0,g:0},SOC.pity||{});SOC.hown=SOC.hown||{};SOC.pown=SOC.pown||{};SOC.stars=SOC.stars||{};SOC.shards=SOC.shards||{};SOC.awk=SOC.awk||{};SOC.awkRewards=SOC.awkRewards||{};if(!SOC.vinit)starterVault();if(!SOC.hinit){SOC.hinit=1;Object.keys(MAST).forEach(k=>{if(MAST[k]>0&&+k>=2)SOC.hown[k]=1});socSave()}dailyCheck()}
function socSave(){try{localStorage.setItem('glb_social',JSON.stringify(SOC))}catch(e){}}
function clanPts(c){const d=Math.floor(Date.now()/86400000);return Math.round(c.base+100*(1+Math.sin(d*.7+c.id))*c.rate)}
function isOnline(pl){return((pl.id*7919+Math.floor(Date.now()/600000)*131)%100)<38}
function onlineNP(pool){let pl,k=0;do{pl=pool?NP[rp(pool)]:NP[Math.floor(Math.random()*NP.length)];k++}while(!isOnline(pl)&&k<40);return pl}
function clanTag(pl){return pl.clan>=0?CL[pl.clan].tag:''}
const SL={H:()=>rp(CH).n,W:()=>5+Math.floor(Math.random()*45),I:()=>rp(ISL).n,B:()=>rp(BN.concat(['Void God Omega','Cosmic Overlord Nyx','Sky Emperor Zephyros'])),U:()=>rp(['Cosmo','Gravity Lord','Celestial Dragon','Nova']),L:()=>10+Math.floor(Math.random()*60),TAG:()=>rp(CL).tag,EV:()=>rp(Object.values(EVN)).replace(/^\S+\s/,''),R1:()=>rp(REL).n,R2:()=>rp(REL).n,NAME:()=>SOC.name,GI:()=>rp(ITM.filter(i=>i.type==='gear'&&i.tier>=2)).n,TI:()=>rp(ITM.filter(i=>i.type==='tre'&&i.tier>=1)).n,P:()=>20+Math.floor(Math.random()*400)};
function fill(t){return t.replace(/\{(\w+)\}/g,(m,k)=>SL[k]?SL[k]():m)}
const T_AMB=[{t:'WTS {GI} for {P} pearls, check the market!'},{t:'opened a Mythic Chest and got {GI} 🤯'},{t:'daily deals are fire today'},{t:'fuse 3 of the same item to upgrade its tier'},{t:'anyone finished their daily quests?'},{t:'wearing 6 pieces of one theme gives a huge set bonus'},{t:'WTB {TI}, paying well'},{t:'LF trade: {TI} for {GI}, anyone?'},{t:'just pulled a {GI} from a boss 😭🔥'},{t:'is the {GI} worth keeping?',i:'gear',par:''},{t:'how does trading work?',i:'trade',par:''},{t:'anyone else stuck on {I}? the {B} boss is no joke'},{t:'just hit wave {W} 🔥'},{t:'{H} is underrated fr'},{t:'who else mains {H}?'},{t:'finally unlocked {U}!'},{t:'pro tip: guard right before a hit for the gold parry'},{t:'the {EV} event is wild when it spawns'},{t:'any clan with open slots? lvl {L} here'},{t:'bro that elite just two-shot me 💀'},{t:'gg to the {TAG} guys, close war'},{t:'portal spawns are scary on {I}'},{t:'wave {W} curse is brutal'},{t:'smart buy is lowkey broken'},{t:'my pet keeps saving me, best upgrade ever'},{t:'iron bulwark quake clears everything lol'},{t:'good morning pirates ☀️'},{t:'night grind anyone? 🌙'},{t:'grabe si {B}, ang lakas!'},{t:'astig yung {H} build ko haha'},{t:'sana all may phoenix feather'},{t:'tara clan war na!'},{t:'how do u unlock {U}?',i:'unlock',par:'{U}'},{t:'what relic should i take: {R1} or {R2}?',i:'relic',par:''},{t:'is {H} good for bosses?',i:'hero',par:'boss'},{t:'any tips for wave {W}?',i:'wave',par:'{W}'},{t:'how do i beat {B}?',i:'boss',par:'{B}'},{t:'best hero for clearing crowds?',i:'hero',par:'crowd'},{t:'how do u parry properly?',i:'guard',par:''},{t:'what upgrades first in the shop?',i:'shop',par:''},{t:'which pet is best?',i:'pet',par:''}];
const T_CLAN=['war starts soon, everyone get your 3 fights in','who still has attempts left?','nice score earlier, keep it up team','let\'s push the clan level this week','new boss raid idea: everyone bring a ranged hero','anyone online for a quick run?','gg team, we climbed the ranks 📈','don\'t forget to claim your war chest'];
const T_PAIR=[['that war was close','yeah gg, you guys were strong'],['who is online?','here lol'],['{H} nerf when?','it\'s fine, skill issue 😂'],['wave {W} is impossible','just parry the slam and you win'],['anyone got spare berries?','lol no, grind it'],['what is the best island?','{I} has the best view']];
function chatPush(m){m.at=Date.now();chat.push(m);if(chat.length>90)chat.shift();if(m.c!=='sys')lastMsg=m;if(m.np&&SOC&&m.t.indexOf('@'+SOC.name)>=0&&state!=='social')toasts.push({n:m.n,d:m.t.slice(0,44),l:240,ic:'💬'})}
function style(t,pl){let s=t;const r=Math.random();switch(pl.pers){case'friendly':if(r<.5)s+=' '+rp(['😄','🙌','👍','😊']);break;case'troll':if(r<.5)s=rp(['lol ','bruh ','skill issue? '])+s;break;case'newbie':if(r<.5)s=rp(['i think ','not sure but ','idk but '])+s;break;case'grinder':if(r<.35)s+=' (min-max it)';break;case'meme':if(r<.5)s+=' 💀';break;case'chill':if(r<.6)s=s.charAt(0).toLowerCase()+s.slice(1)+' tbh';break}
 if(pl.px&&Math.random()<.35)s+=rp([' haha',' po',' grabe',' lodi',' boss!',' hehe']);
 if(Math.random()<.07&&s.length>6){const k=2+Math.floor(Math.random()*(s.length-4));s=s.slice(0,k)+s.charAt(k+1)+s.charAt(k)+s.slice(k+2)}return s}
function npcSay(pl,text,chan,delay,rep){pend.push({due:chatT+delay,rep:rep?pl.name:'',fn:()=>chatPush({id:pl.id,n:pl.name,tag:clanTag(pl),lv:pl.lv,np:true,pers:pl.pers,t:style(text,pl),c:chan})})}
const HT={boss:['Venom Witch: poison keeps ticking on bosses','Meteor Knight hits insanely hard on bosses','Gale Archer: piercing arrows plus the volley special melt bosses'],crowd:['Iron Bulwark quake clears the whole screen','Blade Dancer Tempest and piercing blades shred crowds','Cosmo supernova one-shots most waves'],tank:['Iron Bulwark has +40 HP and the hammer knocks everything back','Celestial Dragon has +80 HP and heals with Ascent'],easy:['Gum Captain: long reach, super forgiving','Flame Fist is easy, fireballs with splash damage'],fast:['Shadow Fang: 8-frame attacks and +20% crit','Dead Eye fires so fast it feels like a machine gun'],range:['Dead Eye, Gale Archer or Cosmo (homing stars)','Chrono Sage slows everything while you shoot from range']};
function heroGroup(t){if(/boss/.test(t))return'boss';if(/(crowd|swarm|clear|many|aoe)/.test(t))return'crowd';if(/(tank|surviv|hp|defen)/.test(t))return'tank';if(/(easy|begin|new|noob|start)/.test(t))return'easy';if(/(fast|speed|quick|crit)/.test(t))return'fast';if(/(range|shoot|archer|far)/.test(t))return'range';return''}
function waveTip(n){n=Math.max(1,Math.min(60,+n||1));const isl=ISL[Math.floor((n-1)/3)%ISL.length].n,bs=(n%3===0||n===50);let tip=n<10?'grab Power and Vitality in the shop first':n<20?'curses start, Armor helps a lot':n<30?'wraiths teleport and shoot, keep guarding':n<40?'blood moon means elites everywhere, parry the golem slams':n<50?'void rain: meteors never stop, keep moving':'Void God Omega has 2.6x HP, bring Phoenix Feather or Last Light';return'wave '+n+' is on '+isl+(bs?' and it is a boss wave':'')+': '+tip}
function bossTip(t){t=t.toLowerCase();if(/(emperor|zephyros|18)/.test(t))return'Sky Emperor (wave 18): 1.6x HP, jump his shockwaves, he enrages at 50% HP. Beating him unlocks Cosmo and Nova';if(/(overlord|nyx|27)/.test(t))return'Cosmic Overlord (wave 27) is on Black Hole Abyss, watch the gravity pulls and keep your guard up. Beating him unlocks Gravity Lord';if(/(void|omega|50)/.test(t))return'Void God Omega (wave 50): 2.6x HP, bring Phoenix Feather + Last Light. Beating him unlocks Celestial Dragon';if(/(magma warden|54)/.test(t))return'Magma Warden (wave 54) guards Emberfall Island. Watch for warning markers before ground eruptions and keep moving.';if(/(cinder dragon|60)/.test(t))return'Cinder Dragon (wave 60) rains targeted meteors. Keep moving when the warning appears and save your special for its final phase.';return'jump the ground shockwaves, parry the volleys, keep your pet alive, and save your special for the enrage at 50% HP'}
function kb(i,par){const N=SOC.name;switch(i){
 case'greet':return['hey @'+N+'!','yo '+N+' 👋','hi! how is your run going?','kumusta '+N+'!'];
 case'thanks':return['no problem!','np 😄','anytime','walang anuman','gl on your run!'];
 case'gg':return['gg!','gg wp','gz!! 🔥','nice one'];
 case'real':return['I am an NPC clanmate, it even says so next to my name 😄','lol I am an AI-controlled NPC, the tag gives me away','NPC here! but I know the game well'];
 case'hero':{const g=heroGroup(par||'');if(g)return HT[g];return['depends on your style: boss killer, Venom Witch. crowds, Iron Bulwark. easy mode, Gum Captain','honestly '+rp(CH).n+' feels strong right now','what do you want, tank, speed or range?']}
 case'heroN':{const c=CH[par];return[c.n+': '+c.tag.toLowerCase()+'. '+c.desc.split('. ')[0]+'.','love '+c.n+', great pick','nice, '+c.n+' is solid with the right relics']}
 case'wave':return[waveTip(par)];
 case'boss':return[bossTip(par||'')];
 case'heroshop':return['only Gum Captain and Flame Fist are free, buy other heroes with pearls in Social > SHOP > HEROES or on the hero select screen','there are 66 heroes and 54 pets now, pets are in Social > SHOP > PETS, each has its own skill','earn pearls from runs, quests, selling items and daily login'];
 case'raid':return['clan raids are in Social > RAID: your clan fights one giant boss for 3 days, you get 3 fights a day and clanmates add damage over time','raid rewards depend on your share of damage, defeat the boss for golden tokens and a gear drop'];
 case'stars':return['duplicate hero pulls give shards, spend them in SHOP > STARS to raise a hero up to 5 stars, then awaken them','awakening gives +25% damage and HP, +30% Haki gain and a starting shield'];
 case'aspd':return['buy Attack Speed in the upgrade shop between waves, each level is +12%','base attack speed was slowed down, upgrade it in the shop or with awakening'];
 case'daily':return['Social > SHOP has daily deals, chests, bundles and daily quests, log in each day for a streak bonus','fuse 3 identical items in your VAULT to get the next tier up, costs a few pearls','wear 2, 4 or 6 pieces of one theme for set bonuses, the daily theme bundles make that easy','chests always guarantee at least one gear piece of their minimum rarity'];
 case'trade':return['open Social > TRADE: MARKET sells items for pearls, OFFERS are barter swaps, VAULT is your inventory and loadout','sell spare items in your VAULT for pearls, and watch out for BAD DEAL tags on barter offers','every item you own sits in the VAULT, equip gear there and it comes with you into every run'];
 case'gear':return['bosses and elites drop gear into your VAULT, equip it before a run','there are 384 gear pieces: 8 slots, 8 themes and 6 rarities up to Mythic','the shop sells fresh gear every wave, REROLL if you do not like the stock','collect treasures: every unique one gives +1% berries'];
 case'relic':return['Phoenix Feather and Last Light are basically free lives','Echo Shell makes the combo move charge at 8 hits, super strong','Heart of the Sea is a safe +40 HP, Iron Skin for -15% damage'];
 case'shop':return['Power, Armor, Vitality first. Smart Buy does it automatically','early: Power and Vitality. later: Armor, Reflexes for easier parries','Pet Power plus Pet Level makes your pet carry'];
 case'pet':return['Gale (hawk) grabs berries across the screen, Fang bites, Ember shoots, Nova heals you','Nova is the best pet but you unlock it by beating wave 18','pets can go down, hold REVIVE next to them to bring them back'];
 case'unlock':{const u=(par||'').toLowerCase();if(/gravity/.test(u))return['Gravity Lord unlocks when you beat the wave 27 boss'];if(/dragon/.test(u))return['Celestial Dragon unlocks by beating Void God Omega on wave 50'];return['Cosmo and Nova unlock after beating the Sky Emperor on wave 18','Gravity Lord needs the wave 27 ending, Celestial Dragon needs wave 50']}
 case'guard':return['hit GUARD right before an attack lands for a gold parry, it stuns everything near you','guard blocks 70% damage, a perfect parry blocks all of it and clears bullets'];
 case'combo':return['land 12 hits without taking damage (8 with Echo Shell) then press COMBO','the combo move freezes time and hits everyone, save it for bosses'];
 case'auto':return['AUTO-PLAY, AUTO-COMBO and AUTO-SHOP are on the title screen and pause menu','turn on AUTO-SHOP and Smart Buy handles upgrades for you'];
 case'portal':return['enemies cannot be hurt while they step out of a portal, wait for them','portals are red for bosses and gold for elites'];
 case'elite':return['elites have 2.2x HP but drop a guaranteed power-up, worth it','kill elites with your special, they drop great loot'];
 case'diff':return['Hell is 2.6x enemy HP and 2.1x damage, but score is doubled','start on Normal, move to Hard once you reach wave 20'];
 case'haki':return['Haki fills as you hit enemies, at 100 you can use your special','Haki Flow in the shop fills it faster'];
 case'music':return['the 🎵 and 🔊 buttons are on the title screen and pause menu'];
 case'clan':return['join one in Social > Clan, you get +1% dmg and +3 HP per clan level','clans do wars together, open the WAR tab, you get 3 fights per war'];
 case'war':return['go to Social > War, press START NEW WAR then FIGHT. 3 attempts, my team plays in the background','win wars for clan XP, points and a war chest of berries'];
 case'rank':return['check RANKS in Social, the leaderboard updates daily','climb the clan ranks by winning wars'];
 case'help':return['try asking about heroes, waves, bosses, relics, pets or clan wars','type /help to see chat commands'];
 case'bug':return['try refreshing the page, your progress is saved','lag? close other tabs and lower your phone brightness lol'];
 default:return['not sure what you mean, try asking about heroes, waves, relics or bosses','hmm, ask me about heroes, bosses, relics or clan wars','lol idk about that one','say again? 😅','interesting, wanna do a clan war later?']}}
function intentOf(t0){const t=t0.toLowerCase();let mm;
 if(pendInv&&/^(yes|yeah|yep|ok|okay|sure|sige|oo|join|i join)\b/.test(t))return{i:'yesinv'};
 if(/(are you|r u|ru|you) (a )?(real|human|bot|npc|ai)\b|\b(npc|bot)\?/.test(t))return{i:'real'};
 if(/^(hi|hello|hey|yo|sup|kumusta|musta|hola|good (morning|evening|night))\b/.test(t))return{i:'greet'};
 if(/(thanks|thx|salamat|tysm|\bty\b)/.test(t))return{i:'thanks'};
 if(/\b(gg|gz|congrats|nice)\b/.test(t))return{i:'gg'};
 for(let k=0;k<CH.length;k++){if(t.indexOf(CH[k].n.toLowerCase())>=0)return{i:'heroN',par:k}}
 if(mm=t.match(/wave\s*(\d+)|(\d+)\s*wave|stuck (on|at) (\d+)/))return{i:'wave',par:mm[1]||mm[2]||mm[4]};
 if(/(emperor|overlord|void god|omega|zephyros|nyx|boss)/.test(t))return{i:'boss',par:t};
 if(/(unlock|how.*(get|obtain).*(cosmo|gravity|dragon|nova))/.test(t))return{i:'unlock',par:t};
 if(/(best|which|recommend|good|top|main).*(hero|char|main)|\b(hero|character)s?\b/.test(t))return{i:'hero',par:t};
 if(/((buy|unlock|price|cost|get).*(hero|pet|character))|((hero|pet) ?shop)/.test(t))return{i:'heroshop'};if(/raid/.test(t))return{i:'raid'};if(/(star|awaken|shard)/.test(t))return{i:'stars'};if(/(attack speed|atk speed|too fast|too slow)/.test(t))return{i:'aspd'};if(/(chest|quest|daily|deal|fuse|forge|streak|set bonus)/.test(t))return{i:'daily'};if(/(trad(e|ing)|market|pearl|vault|loadout|barter|swap)/.test(t))return{i:'trade'};if(/(gear|armor|armour|equip|loot|treasure|item)/.test(t))return{i:'gear'};if(/relic/.test(t))return{i:'relic'};if(/(upgrade|shop|buy|smart)/.test(t))return{i:'shop'};if(/(pet|nova|fang|gale|ember)/.test(t))return{i:'pet'};
 if(/(parry|guard|block)/.test(t))return{i:'guard'};if(/(combo|ult|finisher)/.test(t))return{i:'combo'};if(/auto/.test(t))return{i:'auto'};
 if(/portal/.test(t))return{i:'portal'};if(/elite/.test(t))return{i:'elite'};if(/(hard|nightmare|hell|difficulty|mode)/.test(t))return{i:'diff'};
 if(/haki/.test(t))return{i:'haki'};if(/(music|song|sound)/.test(t))return{i:'music'};if(/(bug|crash|lag|stuck)/.test(t))return{i:'bug'};
 if(/war/.test(t))return{i:'war'};if(/(clan|guild|invite)/.test(t))return{i:'clan'};if(/(rank|leaderboard)/.test(t))return{i:'rank'};
 if(/(help|how (do|to)|tips?)/.test(t))return{i:'help'};return{i:'unknown'}}
function respond(text,chan){const it=intentOf(text);
 if(it.i==='yesinv'&&pendInv){const cid=pendInv.cid,pl=NP[pendInv.from];pendInv=null;npcSay(pl,'awesome, welcome to the clan! 🎉','global',70,true);pend.push({due:chatT+75,rep:'',fn:()=>joinClan(cid,true)});return}
 const ids=chan==='clan'&&SOC.clan?SOC.clan.mem:null;if(chan==='clan'&&!SOC.clan)return;
 const q=text.indexOf('?')>=0,n=it.i==='unknown'?(q?1:(Math.random()<.5?1:0)):(Math.random()<.45?2:1);let opts=kb(it.i,it.par).slice();
 for(let k=0;k<n;k++){const pl=onlineNP(ids);let ans;if(k===0||!opts.length)ans=opts.length?opts.splice(Math.floor(Math.random()*opts.length),1)[0]:rp(['^ this','facts','+1','yep same']);else ans=Math.random()<.5?rp(['^ this','facts','+1','yeah same','what he said']):opts.splice(Math.floor(Math.random()*opts.length),1)[0];
  npcSay(pl,ans,chan,Math.round(70+k*110+Math.random()*100+ans.length*2.4),true)}}
function sendChat(raw){let text=String(raw||'').trim().slice(0,80);if(!text||Date.now()-lastSend<400)return;lastSend=Date.now();text=text.replace(/(fuck|shit|bitch|nigg\w*|fag\w*|cunt|rape)/ig,'***');
 if(socTab==='dm'){return}
 const chan=socTab==='clan'&&SOC.clan?'clan':'global';
 if(text[0]==='/'){const a=text.split(' ');const cmd=a[0].toLowerCase();if(cmd==='/name'&&a[1]){SOC.name=a[1].slice(0,14);socSave();chatPush({n:'',t:'You are now '+SOC.name,c:chan,sys:1})}else if(cmd==='/clear'){chat=chat.filter(m=>m.c!==chan)}else chatPush({n:'',t:'Commands: /name NewName · /clear · ask about heroes, waves, bosses, relics, pets, clan wars',c:chan,sys:1});return}
 chatPush({id:-1,n:SOC.name,lv:0,np:false,t:text,c:chan,me:1})}
function chatTick(){chatT++;for(let k=pend.length-1;k>=0;k--){if(pend[k].due<=chatT){const p0=pend.splice(k,1)[0];try{p0.fn()}catch(e){}}}dmTick()}
function amb(){const r=Math.random();if(r<.62){const pl=onlineNP(),tp=rp(T_AMB),par=tp.par?fill(tp.par):'';let text=fill(tp.t);chatPush({id:pl.id,n:pl.name,tag:clanTag(pl),lv:pl.lv,np:true,pers:pl.pers,t:style(text,pl),c:'global'});if(tp.i){const o=onlineNP(),opts=kb(tp.i,par);npcSay(o,rp(opts),'global',170+Math.random()*260,true)}}
 else if(r<.74){const pl=onlineNP(),c=CL[Math.floor(Math.random()*CL.length)];chatPush({id:pl.id,n:pl.name,tag:clanTag(pl),lv:pl.lv,np:true,pers:pl.pers,t:style('['+c.tag+'] recruiting active players, daily clan wars! lvl '+(5+Math.floor(Math.random()*40))+'+',pl),c:'global'})}
 else if(r<.88){const a=onlineNP(),b=onlineNP(),pr=rp(T_PAIR);chatPush({id:a.id,n:a.name,tag:clanTag(a),lv:a.lv,np:true,pers:a.pers,t:style(fill(pr[0]),a),c:'global'});npcSay(b,fill(pr[1]),'global',120+Math.random()*200,true)}
 else{const pl=onlineNP();chatPush({id:pl.id,n:pl.name,tag:clanTag(pl),lv:pl.lv,np:true,pers:pl.pers,t:style(rp(['@'+SOC.name+' how is your run going?','@'+SOC.name+' which hero do you main?','@'+SOC.name+' gg on your last run','hey @'+SOC.name+', clan war later?']),pl),c:'global'})}}
function chatEvent(kind,v){}function seedChat(){chat=chat.filter(m=>!m.np);pend=[]}
function boxVis(){const want=false;const ph=socTab==='dm'&&frOf(dmSel)?'Message '+NP[dmSel].name+'…':'Say something… (ask about heroes, bosses, waves, relics)';if(ph!==lastPH){lastPH=ph;ci.placeholder=ph}if(want!==boxShown){boxShown=want;cbox.style.display=want?'flex':'none';if(!want&&ci.blur)ci.blur()}}
function onlineCount(){return Math.round(330+90*Math.sin(Date.now()/900000)+(chatT%9))}
function clanXP(n){const c=SOC.clan;if(!c){return}SOC.cXp+=n;let up=0;while(SOC.cXp>=SOC.cLv*200+200&&SOC.cLv<30){SOC.cXp-=SOC.cLv*200+200;SOC.cLv++;up=1}if(up)toasts.push({n:'Clan level '+SOC.cLv,d:'+1% damage, +3 HP, +10 berries per level',l:220,ic:'🛡️'});socSave()}
function joinClan(cid,quiet){const k=CL[cid];SOC.clan={id:cid,name:k.name,tag:k.tag,mem:k.mem.slice(0,20),mine:false};SOC.war=null;socSave();toasts.push({n:'Joined ['+k.tag+']',d:k.name,l:220,ic:'🛡️'});chatPush({n:'',t:'You joined ['+k.tag+'] '+k.name+'. Clan chat is on the CLAN tab!',c:'global',sys:1})}
function foundClan(){SOC.clan={id:-1,name:SOC.name+"'s Crew",tag:SOC.name.slice(0,3).toUpperCase(),mem:[],mine:true};SOC.war=null;socSave();toasts.push({n:'Clan founded!',d:SOC.clan.name+' · no NPC members',l:220,ic:'🛡️'});chatPush({n:'',t:'You founded '+SOC.clan.name+'.',c:'global',sys:1})}
function leaveClan(){SOC.clan=null;SOC.war=null;socSave()}
function expScore(W){return Math.round((5+2*Math.min(W+1,30))*50*3*1.4)}
function warNew(){if(!SOC.clan)return;const my=SOC.clan.mem.map(i=>NP[i]);const myPow=my.reduce((a,b)=>a+b.lv,0)/my.length;let best=null,bd=1e9;CL.forEach(c=>{if(c.id===SOC.clan.id)return;const pw=c.mem.slice(0,my.length).reduce((a,i)=>a+NP[i].lv,0)/Math.max(1,Math.min(my.length,c.mem.length));const d=Math.abs(pw-myPow)+Math.random()*12;if(d<bd){bd=d;best=c}});
 const W0=Math.max(4,Math.min(40,4+SOC.cLv*2+mlv(ch))),seed=(Date.now()%100000),sc=(pl,k)=>{const r=mulberry32(seed+pl.id*31+k);return Math.round(expScore(W0)*(.3+pl.lv/100*.9+(r()-.5)*.3))};
 const myL=my.map(pl=>({id:pl.id,s:sc(pl,1)})),rvL=best.mem.slice(0,my.length).map(i=>({id:i,s:sc(NP[i],2)}));
 SOC.war={rival:best.id,W0,start:Date.now(),att:3,mine:0,runs:[],myL,rvL,done:false};socSave();chatPush({n:'',t:'War started: ['+SOC.clan.tag+'] vs ['+best.tag+'] '+best.name+'!',c:'clan',sys:1})}
function warProg(w){return Math.min(1,(Date.now()-w.start)/90000)}
function warTotals(w,full){const pr=full?1:warProg(w);return[Math.round(w.mine+w.myL.reduce((a,b)=>a+b.s,0)*pr),Math.round(w.rvL.reduce((a,b)=>a+b.s,0)*pr)]}
function warStart(){const w=SOC.war;if(!w||w.att<=0||w.done)return;w.att--;socSave();warMode=true;warEnd=w.W0+2;socMsg='';newGame(ch);wave=w.W0-1;startWave();state='play';ctl.style.display='block'}
function warFinish(died){qp('war',1);const w=SOC.war;warMode=false;ctl.style.display='none';const sc=score;if(w){w.mine+=sc;w.runs.push(sc);socSave()}state='social';socTab='war';socMsg=(died?'Defeated! ':'Cleared all 3 waves! ')+'Your fight scored '+sc;chatEvent('war',sc)}
function warResolve(){const w=SOC.war;if(!w||w.done||warProg(w)<1)return;const t=warTotals(w,true),win=t[0]>t[1];w.done=true;w.win=win;w.t=t;const rv=CL[w.rival];
 SOC.pearls+=win?40:10;SOC.pts+=win?30:-10;if(SOC.pts<0)SOC.pts=0;SOC.bonusBer=(SOC.bonusBer||0)+(win?100+SOC.cLv*10:30);SOC.hist.unshift({tag:rv.tag,win,me:t[0],rv:t[1]});SOC.hist=SOC.hist.slice(0,6);clanXP(win?120:40);socSave();
 chatPush({n:'',t:(win?'VICTORY! ':'Defeat. ')+'['+SOC.clan.tag+'] '+t[0]+' vs ['+rv.tag+'] '+t[1],c:'clan',sys:1});chatEvent('war',t[0]);toasts.push({n:win?'War won!':'War lost',d:win?'+30 pts · war chest ready':'Better luck next time',l:220,ic:win?'🏆':'⚔️'})}
function wrapL(text,maxW){const words=String(text).split(' '),lines=[];let cur='';words.forEach(w=>{const tst=cur?cur+' '+w:w;if(x.measureText(tst).width>maxW&&cur){lines.push(cur);cur=w}else cur=tst});if(cur)lines.push(cur);return lines}
function msgPre(m){if(m.sys)return'';return(SOC.npcTag&&m.np?'[NPC] ':'')+(m.tag?'['+m.tag+'] ':'')+m.n+(m.lv?' Lv'+m.lv:'')+': '}
function drawFeed(chan,X,Y,Wd,Hd){rr(X,Y,Wd,Hd,12,'#0f1d36','#ffffff33',2);x.font='bold 14px "Trebuchet MS",sans-serif';const vis=[];let yy=Y+Hd-24;
 for(let i=chat.length-1;i>=0&&yy>Y+6;i--){const m=chat[i];if(m.c!==chan)continue;const pre=msgPre(m),pw=pre?x.measureText(pre).width:0,lines=wrapL(m.t,Wd-34-pw),h=lines.length*19+3;yy-=h;vis.push({m,pre,pw,lines,y:yy})}
 vis.reverse().forEach(v=>{if(v.y<Y+4)return;const m=v.m,col=m.sys?'#9be79b':m.me?'#ffd23f':(PCOL[m.pers]||'#fff');if(!m.sys&&m.t.indexOf('@'+SOC.name)>=0){x.fillStyle='rgba(255,210,63,.14)';x.fillRect(X+4,v.y-2,Wd-8,v.lines.length*19+3)}
  if(v.pre)tx(v.pre,X+12,v.y+10,14,col,'left',false);v.lines.forEach((ln,li)=>tx(ln,X+12+(li?0:v.pw),v.y+10+li*19,14,m.sys?'#9be79b':'#e8eef7','left',false)) });
 const ty=pend.find(p0=>p0.rep&&!p0.dm&&p0.due>chatT);if(ty)tx(ty.rep+' is typing…',X+12,Y+Hd-11,12,'#90a4ae','left',false)}
function drawChat(){const Y=60,Hd=372;drawFeed('global',14,Y,W-28,Hd);}
function drawClan(){const c=SOC.clan;
 if(!c){tx('No clan yet',W/2,120,26,'#ffd23f');tx('Create your own offline clan. NPC clans and NPC members are disabled.',W/2,158,16,'#dfe9f5');btn(W/2-150,220,300,54,'CREATE MY CLAN',foundClan,'#7e57c2',18);return}
 rr(14,58,W-28,64,12,'#10243f','#ffd23f',3);tx('['+c.tag+'] '+c.name,34,80,22,'#ffd23f','left');tx('Clan Lv '+SOC.cLv+'  ·  '+SOC.pts+' pts  ·  '+(c.mem.length+1)+' members',34,106,14,'#dfe9f5','left');
 const need=SOC.cLv*200+200;rr(W-520,66,300,14,7,'#0008');rr(W-520,66,300*Math.min(1,SOC.cXp/need),14,7,'#7e57c2');tx('XP '+SOC.cXp+'/'+need,W-370,73,11,'#fff','center',false);tx('Perks: +'+SOC.cLv+'% dmg · +'+SOC.cLv*3+' HP · +'+SOC.cLv*10+' start berries',W-520,100,13,'#9be79b','left',false);
 btn(W-190,70,150,40,'LEAVE CLAN',leaveClan,'#c0392b',14);
 rr(34,138,W-68,56,12,'#10243f','#ffffff33',1);tx('👑 '+SOC.name+' · Clan Captain',54,168,16,'#ffd23f','left',false);tx('Solo clan · no NPC roster',W-54,168,13,'#90a4ae','right',false);
 drawFeed('clan',14,220,W-28,214)}
function drawWar(){tx('CLAN WARS DISABLED',W/2,150,30,'#ffd23f');tx('NPC clans and simulated NPC opponents have been removed.',W/2,190,16,'#dfe9f5');tx('Your offline solo Auto Play remains available in battle settings.',W/2,220,14,'#9be79b');btn(W/2-110,280,220,50,'BACK TO CLAN',()=>{socTab='clan'},'#2e9e4f',18);return;
 const c=SOC.clan;if(!c){tx('Join a clan first to take part in clan wars',W/2,200,22,'#ffd23f');btn(W/2-110,250,220,50,'GO TO CLAN',()=>{socTab='clan'},'#2e9e4f',18);return}
 const w=SOC.war;
 if(!w||w.done){if(w&&w.done){const rv=CL[w.rival];tx(w.win?'🏆 WAR WON!':'⚔️ WAR LOST',W/2,92,40,w.win?'#ffd23f':'#ff8a80');tx('['+c.tag+'] '+w.t[0]+'   vs   ['+rv.tag+'] '+w.t[1],W/2,138,22);tx(w.win?'+30 clan pts · war chest: +'+(100+SOC.cLv*10)+' berries next run · +120 clan XP':'-10 clan pts · small war chest of 30 berries · +40 clan XP',W/2,172,15,'#9be79b')}else tx('No active war',W/2,100,26);
  if(SOC.hist.length){tx('Recent wars',W/2,222,16,'#ffd23f');SOC.hist.forEach((h,i)=>tx((h.win?'✔ WIN':'✘ LOSS')+'  vs ['+h.tag+']   '+h.me+' - '+h.rv,W/2,248+i*22,14,h.win?'#9be79b':'#ff8a80','center',false))}
  btn(W/2-140,400,280,56,'START NEW WAR',warNew,'#e3353a',22);if(socMsg)tx(socMsg,W/2,380,14,'#ffeb3b');return}
 const rv=CL[w.rival],pr=warProg(w),t=warTotals(w,false);
 rr(14,58,W/2-34,120,14,'#10243f','#4fc3f7',3);rr(W/2+20,58,W/2-34,120,14,'#10243f','#ff8a80',3);tx('['+c.tag+']',34,82,22,'#4fc3f7','left');tx(c.name,34,110,14,'#dfe9f5','left',false);tx(String(t[0]),W/2-40,148,34,'#fff','right');
 tx('['+rv.tag+']',W/2+40,82,22,'#ff8a80','left');tx(rv.name,W/2+40,110,14,'#dfe9f5','left',false);tx(String(t[1]),W-34,148,34,'#fff','right');tx('VS',W/2,118,28,'#ffd23f');
 rr(14,188,W-28,16,8,'#0008');rr(14,188,(W-28)*pr,16,8,pr>=1?'#4caf50':'#7e57c2');tx(pr>=1?'Teammates finished — you can resolve the war':'Teammates are fighting… '+Math.round(pr*100)+'%',W/2,196,12,'#fff',"center",false);
 const top=(L,X,col)=>{L.slice().sort((a,b)=>b.s-a.s).slice(0,5).forEach((e,i)=>{const pl=NP[e.id];tx((i+1)+'. '+pl.name.slice(0,16),X,222+i*22,13,col,'left',false);tx(String(Math.round(e.s*pr)),X+330,222+i*22,13,'#fff','right',false)})};
 tx('Your team (top fighters)',34,216,13,'#90a4ae','left',false);top(w.myL,34,'#b3e5fc');tx('Their team',W/2+40,216,13,'#90a4ae','left',false);top(w.rvL,W/2+40,'#ffcdd2');
 tx('You: '+(w.runs.length?w.runs.join(' + ')+' = '+w.mine:'no fights yet'),34,352,15,'#ffd23f','left',false);tx('Fights left: '+w.att+'/3  ·  starts at wave '+w.W0+' (3 waves)',34,376,14,'#dfe9f5','left',false);if(socMsg)tx(socMsg,34,400,14,'#ffeb3b','left',false);
 btn(34,420,300,56,w.att>0?'⚔ FIGHT  ('+w.att+' left)':'NO FIGHTS LEFT',warStart,w.att>0?'#e3353a':'#555',20);btn(W-334,420,300,56,pr>=1?'RESOLVE WAR':'WAITING…',warResolve,pr>=1?'#2e9e4f':'#555',20)}
function drawRanks(){tx('Top players',280,72,18,'#ffd23f');tx('Top clans',W-280,72,18,'#ffd23f');
 const list=NP.slice().sort((a,b)=>b.bounty-a.bounty).slice(0,14),mine=best;let shown=0;
 list.forEach((pl,i)=>{const Y=92+i*26;rr(24,Y,520,24,8,i<3?'#2a2a14':'#10243f');tx((i+1)+'.',40,Y+12,13,'#ffd23f','left',false);tx((clanTag(pl)?'['+clanTag(pl)+'] ':'')+pl.name,70,Y+12,13,PCOL[pl.pers],'left',false);tx(String(pl.bounty),530,Y+12,13,'#fff','right',false)});
 const rank=NP.filter(pl=>pl.bounty>mine).length+1;rr(24,92+14*26+4,520,26,8,'#3a2a00','#ffd23f',2);tx('#'+rank+'  '+SOC.name+' (you)',40,92+14*26+17,14,'#ffd23f','left',false);tx(String(mine),530,92+14*26+17,14,'#fff','right',false);
 const cl=CL.slice().map(c=>({c,p:clanPts(c)})).sort((a,b)=>b.p-a.p).slice(0,14);
 cl.forEach((o,i)=>{const Y=92+i*26;rr(W-560,Y,536,24,8,i<3?'#2a2a14':'#10243f');tx((i+1)+'.',W-544,Y+12,13,'#ffd23f','left',false);tx('['+o.c.tag+'] '+o.c.name,W-514,Y+12,13,'#fff','left',false);tx(String(o.p),W-40,Y+12,13,'#9be79b','right',false)});
 if(SOC.clan){const cr=CL.filter(c=>clanPts(c)>SOC.pts).length+1;rr(W-560,92+14*26+4,536,26,8,'#3a2a00','#ffd23f',2);tx('#'+cr+'  ['+SOC.clan.tag+'] '+SOC.clan.name+' (yours)',W-544,92+14*26+17,14,'#ffd23f','left',false);tx(String(SOC.pts),W-40,92+14*26+17,14,'#fff','right',false)}}
cbtn.addEventListener('click',()=>{sendChat(ci.value);ci.value=''});
ci.addEventListener('keydown',e=>{if(e.key==='Enter'){sendChat(ci.value);ci.value=''}});

/* ===== PRIVATE DMs / FRIENDS ===== */
const SECRET=['secret tip: dashing gives you about 14 frames of invincibility, use it through boss slams','secret: Rations in the shop also revive a downed pet','secret: a perfect parry gives you +20 Haki','secret: Pet Level in the shop raises your pet instantly','secret: Echo Shell makes your combo move charge at 8 hits','secret: elites always drop a power-up, farm them for shields'];
const DM_REACT={over:['gg on that run!','tough one, you will get it next time','nice effort, run it back 💪'],victory:['WAIT you beat the Sky Emperor?! 🏆','legend!! teach me','congrats pirate king!!'],ending:['you cleared wave 27?!','insane, absolute legend 👑'],war:['nice war score!','gg, that fight was clean','we are carrying the clan 😄']};
function frOf(id){return SOC.friends.find(f=>f.id===id)}
function flvl(f){return Math.min(10,1+Math.floor(f.aff/8))}
function dmUnread(){return SOC.friends.reduce((a,f)=>a+f.unread,0)+SOC.reqs.length}
function dmPush(f,me,t){f.msgs.push({me,t,at:Date.now()});if(f.msgs.length>40)f.msgs.shift();if(!me){if(state==='social'&&socTab==='dm'&&dmSel===f.id&&!reqView)f.unread=0;else{f.unread++;toasts.push({n:NP[f.id].name,d:t.slice(0,44),l:240,ic:'✉️'})}}socSave()}
function npcDM(f,text,delay){const pl=NP[f.id];pend.push({due:chatT+delay,rep:pl.name,dm:f.id,fn:()=>dmPush(f,false,style(text,pl))})}
function addFriend(id){if(!NP[id]||frOf(id)||SOC.friends.length>=30)return;const f={id,aff:0,unread:0,msgs:[],la:0};SOC.friends.push(f);SOC.reqs=SOC.reqs.filter(i=>i!==id);socSave();const pl=NP[id];toasts.push({n:'Friend added',d:pl.name,l:220,ic:'🤝'});
 npcDM(f,rp(['hey @'+SOC.name+'! thanks for adding me 😄','hi '+SOC.name+'! we should team up sometime','yo! glad we are friends now'])+(SOC.last?' saw your wave '+SOC.last.wave+' run, nice!':''),120+Math.random()*180)}
function removeFriend(id){SOC.friends=SOC.friends.filter(f=>f.id!==id);if(dmSel===id)dmSel=-1;socSave()}
function addAff(f){if(Date.now()-(f.la||0)<20000)return;f.la=Date.now();const l0=flvl(f);f.aff++;const l1=flvl(f);if(l1>l0){SOC.bonusBer=(SOC.bonusBer||0)+l1*20;npcDM(f,'we are now friend level '+l1+'! sent you a gift 🎁 (+'+l1*20+' berries at your next run)',60);vAdd(440+Math.floor(Math.random()*15)*4+Math.min(3,Math.floor(l1/3)),1,true);toasts.push({n:'Friend level '+l1,d:NP[f.id].name+' sent a gift',l:240,ic:'🎁'})}}
function dmReply(f,text){const pl=NP[f.id],t=text.toLowerCase(),it=intentOf(t),on=isOnline(pl);let opts;
 if(/(how are you|how r u|hbu|musta ka|kumusta ka|wassup|what'?s up)/.test(t))opts=['doing great! just grinding '+SL.I()+', you?','pretty good, been fighting bosses all day','all good! thanks for asking 😄'];
 else if(/(team up|play together|party|let'?s play|run together|want to play)/.test(t))opts=['sure! start a clan war and I will cheer you on','down! though I am slower than you lol','let us do it, ping me in clan chat'];
 else if(/(gift|free berr|give me)/.test(t))opts=['friends send gifts when your friend level goes up, keep chatting with me!','ask me again at a higher friend level 😉'];
 else if(/(bye|good ?night|gtg|brb|tulog|sleep|ingat)/.test(t))opts=['gn! gl on your runs','bye! catch you later','sige, ingat!'];
 else if(/(who are you|about you|your main|what do you main)/.test(t))opts=['I main '+CH[pl.hero].n+', level '+pl.lv+', I am an NPC friend btw 😄','mostly '+CH[pl.hero].n+', play style: '+pl.pers];
 else if(/(are we friends|friend level|friendship)/.test(t))opts=['yep! friend level '+flvl(f)+', keep chatting to raise it'];
 else if(it.i==='unknown')opts=['haha okay!','tell me more','hmm not sure, but I can help with heroes, bosses, relics or wars','lol 😂'];
 else opts=kb(it.i,it.par).slice();
 let reply=rp(opts);if(flvl(f)>=3&&Math.random()<.25)reply+=' — '+rp(SECRET);if(SOC.last&&Math.random()<.12)reply+=' (btw nice wave '+SOC.last.wave+' run earlier!)';if(!on)reply='sorry I was afk! '+reply;
 npcDM(f,reply,on?Math.round(70+reply.length*2.5+Math.random()*80):Math.round(700+Math.random()*900))}
function sendDM(text){const f=frOf(dmSel);if(!f)return;dmPush(f,true,text);f.unread=0;addAff(f);dmReply(f,text)}
function dmTick(){if(!SOC)return;
 if(chatT>=nextDM&&SOC.friends.length){nextDM=chatT+5400+Math.random()*7200;const on=SOC.friends.filter(f=>isOnline(NP[f.id]));if(on.length){const f=rp(on),pl=NP[f.id],lines=['yo @'+SOC.name+', want to team up for a clan war?','just hit wave '+(5+Math.floor(Math.random()*45))+'! can you beat that?','psst, which hero are you maining now?','how is your run going?','tip: '+rp(kb('guard')),'are you online? clan war later?'].concat(SOC.last?['gg on your last run, wave '+SOC.last.wave+'!']:[]);dmPush(f,false,style(rp(lines),pl))}}
 if(chatT>=nextReq){nextReq=chatT+9000+Math.random()*9000;if(SOC.friends.length<30&&SOC.reqs.length<4){let k=0,pl;do{pl=onlineNP();k++}while((frOf(pl.id)||SOC.reqs.indexOf(pl.id)>=0)&&k<30);if(!frOf(pl.id)&&SOC.reqs.indexOf(pl.id)<0){SOC.reqs.push(pl.id);socSave();toasts.push({n:'Friend request',d:pl.name+' wants to be friends',l:260,ic:'🤝'})}}}}
function drawProfile(){const pl=NP[profId];bt.push({X:0,Y:0,w:W,h:H,fn:()=>{profId=-1}});x.fillStyle='#000a';x.fillRect(0,0,W,H);rr(W/2-230,110,460,290,16,'#10243f','#ffd23f',3);bt.push({X:W/2-230,Y:110,w:460,h:290,fn:()=>{}});
 tx(EMO[pl.hero],W/2-190,160,48,'#fff','center',false);tx(pl.name,W/2-150,148,22,PCOL[pl.pers],'left');tx((clanTag(pl)?'['+clanTag(pl)+'] '+CL[pl.clan].name:'No clan')+'  ·  Lv'+pl.lv,W/2-150,176,14,'#dfe9f5','left',false);
 tx('Main hero: '+CH[pl.hero].n,W/2-210,214,15,'#fff','left',false);tx('Best bounty: '+pl.bounty,W/2-210,238,15,'#fff','left',false);tx('Play style: '+pl.pers,W/2-210,262,15,'#fff','left',false);tx(isOnline(pl)?'🟢 Online':'⚫ Offline',W/2+110,262,15,'#fff','left',false);tx('[NPC] AI-controlled player',W/2-210,288,13,'#90a4ae','left',false);
 const fr=frOf(profId);btn(W/2-210,310,200,44,fr?'✉ MESSAGE':'➕ ADD FRIEND',()=>{if(fr){socTab='dm';dmSel=profId;reqView=false;fr.unread=0;profId=-1}else addFriend(profId)},fr?'#2e9e4f':'#00897b',16);
 btn(W/2+10,310,100,44,'@ MENTION',()=>{ci.value=(ci.value||'')+'@'+pl.name+' ';profId=-1;if(socTab!=='chat'&&socTab!=='clan')socTab='chat'},'#455a8c',13);btn(W/2+120,310,90,44,'CLOSE',()=>{profId=-1},'#37474f',15)}
function drawDM(){const L=14,T=58,LW=300,HH=374;rr(L,T,LW,HH,12,'#0f1d36','#ffffff33',2);
 btn(L+8,T+8,LW-16,34,reqView?'← FRIENDS':'🤝 REQUESTS ('+SOC.reqs.length+')',()=>{reqView=!reqView},SOC.reqs.length&&!reqView?'#ef6c00':'#37474f',14);
 if(reqView){if(!SOC.reqs.length)tx('No pending requests',L+LW/2,T+90,14,'#90a4ae','center',false);SOC.reqs.slice(0,5).forEach((id,i)=>{const pl=NP[id],Y=T+50+i*64;rr(L+8,Y,LW-16,58,10,'#10243f','#fff3',2);tx(EMO[pl.hero]+' '+pl.name.slice(0,15),L+16,Y+14,13,PCOL[pl.pers],'left',false);tx('Lv'+pl.lv+' · '+CH[pl.hero].n,L+16,Y+30,11,'#90a4ae','left',false);btn(L+16,Y+36,120,18,'ACCEPT',()=>addFriend(id),'#2e9e4f',11);btn(L+144,Y+36,120,18,'DECLINE',()=>{SOC.reqs=SOC.reqs.filter(i=>i!==id);socSave()},'#c0392b',11);bt.push({X:L+8,Y:Y,w:LW-16,h:34,fn:()=>{profId=id}})})}
 else{const fl=SOC.friends.slice().sort((a,b)=>((b.msgs.length?b.msgs[b.msgs.length-1].at:0)-(a.msgs.length?a.msgs[a.msgs.length-1].at:0))),pages=Math.max(1,Math.ceil(fl.length/5));if(dmPage>=pages)dmPage=pages-1;
  if(!fl.length){wrapT('No friends yet. Tap a name in the chat Online list or the clan roster, then ADD FRIEND.',L+LW/2,T+100,LW-40,13)}
  fl.slice(dmPage*5,dmPage*5+5).forEach((fr,i)=>{const pl=NP[fr.id],Y=T+50+i*56,sel=dmSel===fr.id,last=fr.msgs.length?fr.msgs[fr.msgs.length-1]:null;rr(L+8,Y,LW-16,52,10,sel?'#1a3a6b':'#10243f',sel?'#4fc3f7':'#fff2',2);x.fillStyle=isOnline(pl)?'#4caf50':'#546e7a';x.beginPath();x.arc(L+22,Y+16,5,0,7);x.fill();tx(EMO[pl.hero]+' '+pl.name.slice(0,14),L+34,Y+16,13,PCOL[pl.pers],'left',false);tx('♥'+flvl(fr),L+LW-26,Y+16,12,'#ff8a80','right',false);tx(last?(last.me?'You: ':'')+last.t.slice(0,30):'Say hi!',L+18,Y+36,11,'#90a4ae','left',false);
   if(fr.unread>0){x.fillStyle='#e53935';x.beginPath();x.arc(L+LW-28,Y+36,10,0,7);x.fill();tx(String(fr.unread),L+LW-28,Y+36,11,'#fff','center',false)}bt.push({X:L+8,Y,w:LW-16,h:52,fn:()=>{dmSel=fr.id;fr.unread=0;reqView=false}})});
  btn(L+8,T+HH-38,70,30,'◀',()=>{dmPage=Math.max(0,dmPage-1)},'#37474f',16);btn(L+LW-78,T+HH-38,70,30,'▶',()=>{dmPage=Math.min(pages-1,dmPage+1)},'#37474f',16);tx((dmPage+1)+'/'+pages,L+LW/2,T+HH-23,12,'#90a4ae','center',false)}
 const RX=L+LW+10,RW=W-14-RX;rr(RX,T,RW,HH,12,'#0f1d36','#ffffff33',2);const f=frOf(dmSel);
 if(!f){tx('Pick a friend to start chatting privately',RX+RW/2,T+HH/2-10,18,'#90a4ae','center',false);tx('Friends are NPCs: they remember your runs and send gifts as your friend level grows',RX+RW/2,T+HH/2+20,13,'#78909c','center',false);return}
 const pl=NP[f.id],lv=flvl(f);tx(EMO[pl.hero]+' '+pl.name,RX+16,T+20,18,PCOL[pl.pers],'left');tx((clanTag(pl)?'['+clanTag(pl)+']  ':'')+'Lv'+pl.lv+'  ·  '+(isOnline(pl)?'🟢 Online':'⚫ Offline (replies later)')+'  ·  [NPC]',RX+16,T+42,12,'#90a4ae','left',false);
 rr(RX+RW-330,T+12,170,12,6,'#0008');rr(RX+RW-330,T+12,170*(lv>=10?1:(f.aff%8)/8),12,6,'#ff8a80');tx('Friend Lv '+lv+' ♥',RX+RW-245,T+36,12,'#ff8a80','center',false);
 btn(RX+RW-150,T+10,66,32,'PROFILE',()=>{profId=f.id},'#455a8c',11);btn(RX+RW-78,T+10,68,32,'UNFRIEND',()=>removeFriend(f.id),'#c0392b',10);
 x.font='bold 14px "Trebuchet MS",sans-serif';const vis=[];let yy=T+HH-30;
 for(let i=f.msgs.length-1;i>=0&&yy>T+64;i--){const m=f.msgs[i],lines=wrapL(m.t,RW-160),h=lines.length*19+14;yy-=h+6;const bw=Math.max.apply(null,lines.map(l=>x.measureText(l).width))+24;vis.push({m,lines,y:yy,h,bw})}
 vis.reverse().forEach(v=>{if(v.y<T+60)return;const X=v.m.me?RX+RW-16-v.bw:RX+16;rr(X,v.y,v.bw,v.h,12,v.m.me?'#1b5e20':'#1a3a6b');v.lines.forEach((ln,li)=>tx(ln,X+12,v.y+16+li*19,14,'#fff','left',false))});
 const ty=pend.find(p0=>p0.dm===f.id&&p0.due>chatT);if(ty)tx(pl.name+' is typing…',RX+16,T+HH-14,12,'#90a4ae','left',false);else if(f.msgs.length&&f.msgs[f.msgs.length-1].me&&isOnline(pl))tx('Seen ✓',RX+RW-16,T+HH-14,11,'#90a4ae','right',false)}
function drawSocial(){x.fillStyle='#0b1426';x.fillRect(0,0,W,H);tx('SHOP',W/2,30,26,'#ffd23f');btn(W-124,8,110,38,'BACK',()=>{state='title';profId=-1;chestRes=null},'#37474f',16);socTab='shop';drawShopTab()}
/* ===== 500-ITEM DATABASE: 384 gear + 56 potions + 60 treasures ===== */
const SLOTS=['head','body','shield','boots','charm','cape','ring','weapon'],SLOTN={head:'HEAD',body:'BODY',shield:'SHIELD',boots:'BOOTS',charm:'CHARM',cape:'CAPE',ring:'RING',weapon:'WEAPON'},SLOTNOUN={head:'Helm',body:'Mail',shield:'Aegis',boots:'Boots',charm:'Charm',cape:'Cape',ring:'Ring',weapon:'Blade'},SLOTE={head:'⛑️',body:'🥋',shield:'🛡️',boots:'👟',charm:'📿',cape:'🧣',ring:'💍',weapon:'⚔️'};
const THEMES=['Iron','Coral','Storm','Flame','Thorn','Mist','Gold','Void'],TIERN=['Worn','Sound','Fine','Grand','Epic','Mythic'],RCOL=['#9e9e9e','#66bb6a','#42a5f5','#ab47bc','#ffa726','#ef5350'],RNAME=['Common','Uncommon','Rare','Epic','Legendary','Mythic'],BM=[1,1.6,2.4,3.4,4.8,6.5];
function gdesc(st){const a=[];if(st.arm)a.push('-'+Math.round(st.arm*100)+'% dmg taken');if(st.hp)a.push('+'+st.hp+' HP');if(st.dm)a.push('+'+Math.round(st.dm*100)+'% damage');if(st.crit)a.push('+'+Math.round(st.crit*100)+'% crit');if(st.ls)a.push('+'+(st.ls*100).toFixed(1)+'% lifesteal');if(st.thorn)a.push('Reflect '+st.thorn);if(st.regen)a.push('Regen '+st.regen);if(st.guard)a.push('Guard blocks '+Math.round((1-st.guard)*100)+'%');if(st.luck)a.push('+'+Math.round(st.luck*100)+'% drops');return a.join(' · ')}
function mkGear(si,th,ti){const sl=SLOTS[si],B=BM[ti],st={},add=(k,v)=>st[k]=(st[k]||0)+v;
 switch(sl){case'head':add('arm',.014*B);add('hp',Math.round(8*B));break;case'body':add('arm',.02*B);add('hp',Math.round(14*B));break;case'shield':st.guard=Math.max(.1,+(.3-.03*B).toFixed(3));add('arm',.006*B);break;case'boots':add('spd',.02*B);add('arm',.004*B);break;case'charm':add('luck',.012*B);add('hp',Math.round(5*B));if(B>=2.4)add('regen',1);break;case'cape':add('spd',.008*B);add('thorn',Math.round(5*B));add('arm',.008*B);break;case'ring':add('crit',.015*B);add('dm',.012*B);break;case'weapon':add('dm',.03*B);add('crit',.008*B);add('ls',.004*B);break}
 switch(THEMES[th]){case'Iron':add('arm',.008*B);break;case'Coral':add('hp',Math.round(10*B));break;case'Storm':break;case'Flame':add('dm',.015*B);break;case'Thorn':add('thorn',Math.round(6*B));break;case'Mist':add('regen',Math.ceil(B/3));break;case'Gold':add('luck',.015*B);break;case'Void':add('crit',.012*B);add('ls',.003*B);break}
 for(const k in st)if(k!=='hp'&&k!=='thorn'&&k!=='regen')st[k]=Math.round(st[k]*1000)/1000;
 const val=Math.round(55*Math.pow(B,1.9)*(sl==='weapon'||sl==='body'?1.25:1));return{iid:si*48+th*6+ti,type:'gear',th,slot:sl,tier:ti,n:TIERN[ti]+' '+THEMES[th]+' '+SLOTNOUN[sl],e:SLOTE[sl],st,d:gdesc(st),val,price:Math.round(val*1.3),col:RCOL[ti]}}
const PB=[{id:'hp1',n:'Health Potion',e:'❤️',price:45},{id:'hp2',n:'Mega Health',e:'💖',price:110},{id:'regen',n:'Regen Elixir',e:'🌿',price:70},{id:'haki',n:'Haki Potion',e:'🔮',price:60},{id:'rage',n:'Rage Brew',e:'🔥',price:80},{id:'iron',n:'Iron Skin',e:'🔰',price:80},{id:'crit',n:'Crit Elixir',e:'🎯',price:75},{id:'vamp',n:'Vamp Draught',e:'🧛',price:90},{id:'bomb',n:'Fire Bomb',e:'💣',price:85},{id:'frost',n:'Frost Flask',e:'❄️',price:95},{id:'pet',n:'Pet Elixir',e:'🐾',price:70},{id:'tonic',n:'Combo Tonic',e:'⚡',price:100},{id:'revive',n:'Revival Vial',e:'✨',price:220}];
const PDF={hp1:(m)=>'Heal '+Math.min(100,Math.round(40*m))+'% HP',hp2:(m)=>'Heal '+Math.min(100,Math.round(100*m))+'% HP',regen:(m,d)=>'Heal '+Math.round(50*m)+'% over '+Math.round(10*d)+'s',haki:(m)=>'+'+Math.min(100,Math.round(70*m))+' Haki now',rage:(m,d)=>'+40% damage '+Math.round(15*d)+'s',iron:(m,d)=>'-35% damage taken '+Math.round(12*d)+'s',crit:(m,d)=>'+30% crit '+Math.round(15*d)+'s',vamp:(m,d)=>'+12% lifesteal '+Math.round(12*d)+'s',bomb:(m)=>'Blasts nearby enemies ('+Math.round(100*m)+'% power)',frost:(m)=>'Freeze all enemies '+(3*m).toFixed(1)+'s',pet:()=>'Revive and heal pet',tonic:()=>'Fills the combo meter',revive:(m)=>'Auto-revive at '+Math.min(100,Math.round(50*m))+'% HP'};
const PTM=[.7,1,1.5,2.2],PTP=[.5,1,2.2,4.5],PTN=['Minor ','','Greater ','Supreme '],PTD=[.7,1,1.3,1.7],PTC=[1,2,3,5];
const TT=['Pearl','Coral','Doubloon','Idol','Compass','Map','Tooth','Scale','Glass','Bell','Figurine','Gem','Crystal','Feather','Amber'],TE=['⚪','🪸','🪙','🗿','🧭','🗺️','🦷','🐟','🔮','🔔','🎎','💠','🔷','🪶','🟠'],TRG=['Common','Fine','Rare','Royal'],TGV=[1,2.5,6,15];
const ITM=[],POTS=[],POTM={};
for(let si=0;si<8;si++)for(let th=0;th<8;th++)for(let ti=0;ti<6;ti++)ITM.push(mkGear(si,th,ti));
PB.forEach((b,bi)=>{for(let t=0;t<4;t++){const o={iid:384+bi*4+t,type:'pot',id:t===1?b.id:b.id+'_'+t,base:b.id,tier:t,m:PTM[t],dur:PTD[t],n:PTN[t]+b.n,e:b.e,d:PDF[b.id](PTM[t],PTD[t]),price:Math.round(b.price*PTP[t]),max:b.id==='revive'?3:9,col:RCOL[PTC[t]]};o.val=Math.round(o.price*.8);ITM.push(o);POTS.push(o);POTM[o.id]=o}});
TT.forEach((nm,ti)=>{for(let g=0;g<4;g++){const val=Math.round(30*TGV[g]*(1+ti*.12));ITM.push({iid:440+ti*4+g,type:'tre',n:TRG[g]+' '+nm,e:TE[ti],val,price:val,d:'Trade good · worth '+val,col:RCOL[[0,2,3,5][g]],tier:g})}});
const RPRICE=[200,700,2400,8300,29000,100000];
ITM.forEach(it=>{if(it.type==='gear'){it.price=RPRICE[it.tier];it.val=Math.round(it.price*.7)}else if(it.type==='pot'){it.price=Math.min(100000,RPRICE[it.tier]*(it.base==='revive'?2:1));it.val=Math.round(it.price*.7)}});
const BFD={rage:[900,()=>p.dm*=1.4,()=>p.dm/=1.4,'🔥'],iron:[720,0,0,'🔰'],crit:[900,()=>p.critb=(p.critb||0)+.3,()=>p.critb-=.3,'🎯'],vamp:[720,()=>p.ls=(p.ls||0)+.12,()=>p.ls-=.12,'🧛'],regen:[600,0,0,'🌿']};
let shopTab='up';
function gscore(it){const s=it.st;return(s.arm||0)*300+(s.hp||0)*.8+(s.spd||0)*200+(s.dm||0)*300+(s.thorn||0)*1.2+(s.regen||0)*30+(s.guard?(.3-s.guard)*250:0)+(s.luck||0)*100+(s.crit||0)*250+(s.ls||0)*300}
const SETB={Iron:{arm:[.02,.04,.07]},Coral:{hp:[20,45,90]},Storm:{},Flame:{dm:[.04,.09,.16]},Thorn:{thorn:[8,18,35]},Mist:{regen:[1,2,3]},Gold:{luck:[.04,.08,.14]},Void:{crit:[.03,.07,.12],ls:[.005,.012,.02]}};
function setCalc(items){const c={},g={},txt=[];items.forEach(it=>{c[it.th]=(c[it.th]||0)+1});for(const th in c){const n=c[th],ti=n>=6?2:n>=4?1:n>=2?0:-1;if(ti<0)continue;const sb=SETB[THEMES[th]],po={};for(const k in sb){g[k]=(g[k]||0)+sb[k][ti];po[k]=sb[k][ti]}txt.push(THEMES[th]+' set '+n+'/8: '+gdesc(po))}return{g,txt}}
function gearRecalc(){const g={arm:0,hp:0,spd:0,dm:0,thorn:0,regen:0,guard:0,luck:0,crit:0,ls:0};SLOTS.forEach(sl=>{const it=p.gear[sl];if(!it)return;for(const k in it.st){if(k==='guard')g.guard=g.guard?Math.min(g.guard,it.st.guard):it.st.guard;else g[k]+=it.st[k]}});{const sc=setCalc(SLOTS.map(sl=>p.gear[sl]).filter(Boolean));for(const k in sc.g)g[k]+=sc.g[k]}
 const o=p.G;p.maxhp+=g.hp-o.hp;p.hp=Math.min(p.maxhp,p.hp+Math.max(0,g.hp-o.hp));p.dm*=(1+g.dm)/(1+o.dm);p.luck=(p.luck||0)+g.luck-o.luck;p.critb=(p.critb||0)+g.crit-o.crit;p.ls=(p.ls||0)+g.ls-o.ls;p.G=g}
function buyGear(it){const cur=p.gear[it.slot];if(cur===it)return;if(cur)p.ber+=Math.round(cur.price*.4);p.ber-=it.price;p.gear[it.slot]=it;gearRecalc();texts.push({x:p.x,y:p.y-100,s:it.e+' '+it.n,l:50,z:16,col:it.col})}
function hv(b){let best=null;POTS.forEach(q=>{if(q.base===b&&p.pot[q.id]>0&&(!best||q.tier>best.tier))best=q});return best?best.id:null}
function pc(b){return POTS.reduce((a,q)=>a+(q.base===b?(p.pot[q.id]||0):0),0)}
function potList(){return POTS.filter(q=>p.pot[q.id]>0&&q.base!=='revive').map(q=>q.id)}
function nextPot(){const l=potList();if(!l.length)return;p.sel=l[(l.indexOf(p.sel)+1)%l.length]}
function addPot(id,n){const P=POTM[id];p.pot[id]=Math.min(P.max,(p.pot[id]||0)+(n||1));if(P.base!=='revive'&&!(p.pot[p.sel]>0))p.sel=id}
function vAdd(id,n,quiet){return;n=n||1;SOC.vault[id]=(SOC.vault[id]||0)+n;const it=ITM[id];if(!quiet&&(it.type!=='gear'||it.tier>=2))toasts.push({n:it.n+(n>1?' ×'+n:''),d:'Added to your Vault',l:200,ic:it.e});socSave()}
function vDel(id,n){n=n||1;if((SOC.vault[id]||0)<n)return false;SOC.vault[id]-=n;if(SOC.vault[id]<=0){delete SOC.vault[id];SLOTS.forEach(sl=>{if(SOC.load[sl]===id)delete SOC.load[sl]});SOC.pack=SOC.pack.filter(i=>i!==id)}socSave();return true}
function dropPot(e){const boss=e.ty==='boss',el=e.elite;
 if(boss||(el&&Math.random()<.3)){const ti=Math.min(5,Math.floor((wave+Math.random()*8)/9)),id=Math.floor(Math.random()*8)*48+Math.floor(Math.random()*8)*6+ti;vAdd(id,1);texts.push({x:e.x,y:e.y-95,s:'+'+ITM[id].e+' '+ITM[id].n,l:90,z:16,col:ITM[id].col})}
 if(Math.random()<(boss?1:el?.4:.035+(p.luck||0)*.3)){const g=Math.min(3,Math.floor((wave+Math.random()*10)/14)),id=440+Math.floor(Math.random()*15)*4+g;vAdd(id,1,true);texts.push({x:e.x,y:e.y-80,s:'+'+ITM[id].e+' '+ITM[id].n,l:70,z:14,col:'#ffd23f'});qp('tre',1)}
 if(Math.random()>(boss?1:el?.4:.02+(p.luck||0)*.3))return;const pool=PB.filter(q=>q.id!=='revive'||(boss&&Math.random()<.2)),b=pool[Math.floor(Math.random()*pool.length)],tm=Math.min(3,Math.floor(wave/12)),t=Math.max(0,Math.min(3,Math.floor(Math.random()*(tm+1.6))-(Math.random()<.3?1:0))),P=POTS.find(q=>q.base===b.id&&q.tier===t);addPot(P.id);texts.push({x:e.x,y:e.y-70,s:'+'+P.e+' '+P.n,l:70,z:16,col:'#9be79b'})}
function earnP(a){p.pacc+=a;const w=Math.floor(p.pacc);if(w>0){p.pacc-=w;p.rp+=w;SOC.pearls+=w}}
function healP(a){const h=Math.min(p.maxhp-p.hp,a);if(h<=0)return 0;p.hp+=h;texts.push({x:p.x,y:p.y-90,s:'+'+Math.round(h),l:40,z:18,col:'#69f0ae'});return h}
function setBf(k,d){const D=BFD[k];if(!(p.bf[k]>0)&&D[1])D[1]();p.bf[k]=Math.round(D[0]*(d||1))}
function thornHit(rawD){const td=(p.G?p.G.thorn:0)+(p.thornb||0)+(has('seascale')?Math.round((rawD||10)*.12):0);if(td<=0)return;en.forEach(e=>{if(e.hp>0&&!e._dead&&!(e.em>0)&&Math.abs(e.x-p.x)<125)dmg(e,td+wave,Math.sign(e.x-p.x)||1,false,{raw:true})})}
function useVial(){const id=hv('revive'),P=POTM[id];p.pot[id]--;if(p.pot[id]<=0)delete p.pot[id];p.hp=Math.round(p.maxhp*Math.min(1,.5*P.m));p.inv=150;flash=20;flashC='#fff59d';fx.push({x:p.x,y:p.y-35,l:24,ty:'ring',col:'#fff59d',big:4});texts.push({x:p.x,y:p.y-100,s:'REVIVAL VIAL!',l:90,z:26,col:'#fff59d'});sfx(700,.5,'sine',.08,500);en.forEach(e=>{e.kb=(Math.sign(e.x-p.x)||1)*16})}
function usePot(id,auto){const P=POTM[id];if(!P||!(p.pot[id]>0)||p.pcd>0||state!=='play'||p.ult>0)return false;const b=P.base,m=P.m;
 if(b==='revive')return false;if((b==='hp1'||b==='hp2')&&p.hp>p.maxhp*.92)return false;if(b==='pet'&&(!pet||(pet.down<=0&&pet.hp>pet.max*.7)))return false;
 switch(b){case'hp1':healP(p.maxhp*Math.min(1,.4*m));break;case'hp2':healP(p.maxhp*Math.min(1,m));break;case'regen':setBf('regen',P.dur);p.bfm=p.bfm||{};p.bfm.regen=m/P.dur;break;case'haki':p.haki=Math.min(100,p.haki+70*m);break;case'rage':case'iron':case'crit':case'vamp':setBf(b,P.dur);break;
  case'bomb':en.forEach(e=>{if(e.hp>0&&!(e.em>0)&&Math.abs(e.x-p.x)<430){dmg(e,(45+wave*5)*m,Math.sign(e.x-p.x)||1);burst(e.x,e.y-30,'#ff9800',10)}});fx.push({x:p.x,y:p.y-35,l:22,ty:'ring',col:'#ff9800',big:5});shake=10;break;
  case'frost':en.forEach(e=>{if(e.hp>0)e.frz=Math.max(e.frz||0,Math.round(180*m))});fx.push({x:p.x,y:p.y-35,l:22,ty:'ring',col:'#80d8ff',big:5});break;
  case'pet':pet.down=0;pet.hp=pet.max;pet.inv=60;fx.push({x:pet.x,y:pet.y-20,l:20,ty:'ring',col:'#88ff88',big:1.5});break;case'tonic':combo=Math.max(combo,cmb());break}
 p.pot[id]--;if(p.pot[id]<=0)delete p.pot[id];if(!(p.pot[p.sel]>0)){const l=potList();p.sel=l[0]||'hp1'}qp('pot',1);p.pcd=40;texts.push({x:p.x,y:p.y-125,s:P.e+' '+P.n,l:50,z:16,col:'#fff'});fx.push({x:p.x,y:p.y-35,l:14,ty:'ring',col:'#69f0ae'});sfx(520,.25,'sine',.06,350);return true}
function autoPot(){if(state!=='play'||p.pcd>0||p.hp<=0)return;const al=en.filter(e=>e.hp>0&&!(e.em>0)),hf=p.hp/p.maxhp,h=b=>hv(b),U=b=>usePot(hv(b),1),bo=al.some(e=>e.ty==='boss'),near=al.filter(e=>Math.abs(e.x-p.x)<350).length;
 if(hf<.38){if(h('hp2'))return U('hp2');if(h('hp1'))return U('hp1');if(h('regen')&&!p.bf.regen)return U('regen')}
 if(hf<.6&&near>=2){if(h('iron')&&!p.bf.iron)return U('iron');if(h('hp1')&&hf<.5)return U('hp1')}
 if(!al.length){if(hf<.55&&h('regen')&&!p.bf.regen)return U('regen');if(pet&&pet.down>0&&h('pet'))return U('pet');return}
 if(near>=4&&h('bomb'))return U('bomb');if(near>=4&&hf<.75&&h('frost'))return U('frost');
 if(near>=3)for(const b of['bomb','frost','rage','crit','vamp','tonic','haki','iron']){if(pc(b)>=6&&!p.bf[b]&&(b!=='tonic'||combo>=2)&&(b!=='haki'||p.haki<60))return U(b)}
 if(bo||near>=5){if(h('rage')&&!p.bf.rage)return U('rage');if(h('crit')&&!p.bf.crit)return U('crit');if(h('vamp')&&!p.bf.vamp&&hf<.8)return U('vamp');if(h('tonic')&&combo>=2&&combo<cmb()-4)return U('tonic')}
 if(p.haki<30&&near>=3&&h('haki'))return U('haki');if(bo&&h('iron')&&!p.bf.iron)return U('iron');if(pet&&pet.down>0&&h('pet')&&near<=1)return U('pet')}
const ptB=document.getElementById('pt'),pnB=document.getElementById('pn');
function potStep(){if(p.pcd>0)p.pcd--;if(raidMode){raidT++;allyStep();if(raidT>=5400)raidFinish(false)}lfStep();if(CH[ch].reg&&t%120===0&&p.hp>0)healP(CH[ch].reg*3);if(t%60===0)qp('wave',wave,1);Object.keys(p.bf).forEach(k=>{if(p.bf[k]>0){p.bf[k]--;if(p.bf[k]===0&&BFD[k][2])BFD[k][2]()}});
 if(p.G.regen&&t%120===0&&p.hp>0)healP(p.G.regen*3);if(p.bf.regen>0&&p.bf.regen%12===0)healP(p.maxhp*.01*((p.bfm&&p.bfm.regen)||1));
 if(keys['h']&&!p._h){p._h=1;const l=potList();usePot(l.indexOf(p.sel)>=0?p.sel:l[0])}if(!keys['h'])p._h=0;if(keys['n']&&!p._n){p._n=1;nextPot()}if(!keys['n'])p._n=0;
 if((BOT||APT)&&p.ult<=0&&t%10===0)autoPot();
 const cur=POTM[p.sel],lab=cur&&p.pot[cur.id]>0?cur.e+'<br>x'+p.pot[cur.id]:'🧪<br>0';if(ptB._s!==lab){ptB._s=lab;ptB.innerHTML=lab}}
function potHud(){POTS.filter(q=>p.pot[q.id]>0).slice(0,9).forEach((q,i)=>{const X=10+i*40,Y=106,sel=p.sel===q.id;rr(X,Y,36,36,9,sel?'#ffd23f55':'#0a1a2fcc',sel?'#ffd23f':q.col,2);tx(q.e,X+18,Y+16,18,'#fff','center',false);tx('x'+p.pot[q.id],X+32,Y+30,10,'#fff','right',false);bt.push({X,Y,w:36,h:36,fn:()=>{if(q.base!=='revive')p.sel=q.id}})});
 let bx=10;Object.keys(p.bf).forEach(k=>{if(p.bf[k]>0){tx(BFD[k][3]+Math.ceil(p.bf[k]/60)+'s',bx,154,12,'#9be79b','left',false);bx+=52}});SLOTS.forEach((sl,i)=>{const g=p.gear[sl];if(g)tx(g.e,16+i*24,176,15,'#fff','center',false)})}
function stockGen(){const w=wave;if(!p.stock||p.stock.w!==w)p.rr=0;p.stock={w,gear:[],pot:[]};const base=Math.min(5,Math.floor((w+3)/8));
 for(let si=0;si<8;si++)for(let k=0;k<2;k++){const ti=Math.max(0,Math.min(5,base+(k?1:0)+(Math.random()<.3?1:0)-(Math.random()<.3?1:0)));p.stock.gear.push(si*48+Math.floor(Math.random()*8)*6+ti)}
 const pt=Math.min(3,Math.floor(w/12));PB.forEach((b,bi)=>{const t=Math.max(0,Math.min(3,pt+(Math.random()<.35?1:0)-(Math.random()<.3?1:0)));p.stock.pot.push(384+bi*4+t)})}
function drawShopX(){if(!p.stock||p.stock.w!==wave)stockGen();const gear=shopTab==='gear',ids=gear?p.stock.gear:p.stock.pot,per=Math.ceil(ids.length/2),w=Math.floor((W-24)/per)-8,rc=Math.round((100+60*(p.rr||0))*Math.pow(1.08,Math.max(0,wave-1)));
 btn(740,8,150,34,'REROLL 🪙'+rc,()=>{if(p.ber>=rc){p.ber-=rc;p.rr=(p.rr||0)+1;stockGen();sfx(500,.1,'sine',.05,200)}},p.ber>=rc?'#7e57c2':'#555',12);
 ids.forEach((id,i)=>{const it=ITM[id],r=Math.floor(i/per),X=12+(i%per)*(w+8),Y=82+r*154,h=148,cur=gear?p.gear[it.slot]:null,eq=gear&&cur===it,cnt=gear?0:(p.pot[it.id]||0),full=!gear&&cnt>=it.max,cost=gear?it.price-(cur&&cur!==it?Math.round(cur.price*.4):0):it.price,ok=!eq&&!full&&p.ber>=cost;
  rr(X,Y,w,h,12,eq?'#14391f':'#10243f',eq?'#4caf50':it.col,3);tx(it.e,X+w/2,Y+16,20,'#fff','center',false);tx(it.n,X+w/2,Y+36,w<125?10:12);wrapT(it.d,X+w/2,Y+52,w-12,9);
  tx(gear?(eq?'EQUIPPED ✔':RNAME[it.tier]+' '+SLOTN[it.slot]+(cur?' (swap)':'')):'Owned: '+cnt,X+w/2,Y+94,10,eq?'#9be79b':it.col,'center',false);
  rr(X+8,Y+106,w-16,34,9,ok?'#2e9e4f':'#555','#fff',2);tx(eq?'OWNED':full?'FULL':'🪙 '+cost,X+w/2,Y+123,14);
  bt.push({X,Y,w,h,fn:()=>{if(!ok)return;if(gear)buyGear(it);else{p.ber-=it.price;addPot(it.id)}sfx(700,.15,'sine',.06,400)}})})}
function drawShopPerm(){tx('PERMANENT UPGRADES — kept forever, every run',W/2,68,13,'#ffd23f');const cols=3,w=Math.floor((W-32)/cols)-8;PERMD.forEach((d,i)=>{if(i===3)return;const L=PERM[i]||0,X=12+(i%cols)*(w+8),Y=82+Math.floor(i/cols)*174,h=158,mx=L>=PERM_MAX,c=permCost(L),ok=!mx&&p.ber>=c;rr(X,Y,w,h,12,'#10243f',ok?'#ffd23f':'#fff4',2);tx(d[0],X+w/2,Y+29,28,'#fff','center',false);tx(d[1],X+w/2,Y+55,15);tx('Lv '+L+' / '+PERM_MAX,X+w/2,Y+76,12,'#9ad');wrapT(d[2],X+w/2,Y+96,w-18,10);tx(i===0?'DMG x'+fmtCombat(permDamageMult(L)):'+'+(L*d[3]*100).toFixed(1)+'%',X+w/2,Y+119,13,'#9be79b');rr(X+8,Y+130,w-16,23,7,ok?'#2e9e4f':'#555','#fff',1);tx(mx?'MAX':'🪙 '+fmtN(c),X+w/2,Y+142,11);bt.push({X,Y,w,h,fn:()=>{const oldL=PERM[i]||0;let bought=0;while(bought<berryBuyMult){const level=PERM[i]||0,c2=permCost(level);if(level>=PERM_MAX||p.ber<c2)break;p.ber-=c2;PERM[i]=level+1;bought++}if(!bought)return;const delta=bought;if(i===0)p.dm*=permDamageMult(PERM[i])/permDamageMult(oldL);else if(i===1)p.armor=(p.armor||0)+d[3]*delta;else if(i===2){const o=p.maxhp;p.maxhp=Math.round(p.maxhp*Math.pow(1+d[3],delta));p.hp+=p.maxhp-o}else if(i===4)p.critb=(p.critb||0)+d[3]*delta;else if(i===5)p.bb=(p.bb||1)*Math.pow(1+d[3],delta);localStorage.setItem('glb_perm',JSON.stringify(PERM));sfx(800,.2,'sine',.07,500);texts.push({x:W/2,y:60,s:d[1]+' UP! ×'+bought,l:50,z:20,col:'#ffd23f'})}})});}

let berryScrollY=0;
let berryBuyMult=1;
function berryShopMaxScroll(){if(msTab==='up'){let n=0;SHOP.forEach(it=>{if(!it.flat)n++});return Math.max(0,108+Math.ceil(n/5)*106-(H-56))}if(msTab==='gear')return Math.max(0,454-(H-56));if(msTab==='pot')return Math.max(0,90+Math.ceil(PB.length/7)*186-(H-56));return Math.max(0,112+Math.ceil(PERMD.length/3)*220-(H-56))}
function drawMenuShop(){
 berryScrollY=Math.max(0,Math.min(berryScrollY,berryShopMaxScroll()));
 x.fillStyle='#0b1426';x.fillRect(0,0,W,H);
 [['up','UPGRADES'],['gear','GEAR'],['pot','POTIONS'],['perm','FOREVER']].forEach((q,i)=>btn(12+i*118,8,112,34,q[1],()=>{msTab=q[0];berryScrollY=0},msTab===q[0]?'#e3353a':'#37474f',13));
 tx('🪙 '+BANK.toLocaleString(),W/2+210,26,22,'#ffd23f');btn(W-110,8,98,34,'◀ BACK',()=>{svM();state='title'},'#37474f',14);
 const berryButtonStart=bt.length;
 if(msTab==='up'||msTab==='perm'){[1,10,100].forEach((n,i)=>btn(12+i*86,48,78,28,'BUY x'+n,()=>{berryBuyMult=n},berryBuyMult===n?'#2e9e4f':'#455a64',12));tx('Batch purchase',W-18,62,11,'#9ad','right',false)}
 x.save();x.beginPath();x.rect(0,44,W,Math.max(1,H-56));x.clip();x.translate(0,-berryScrollY);
 const card=(X,Y,w,h,ok,col)=>rr(X,Y,w,h,12,'#10243f',col||(ok?'#ffd23f':'#fff4'),3),btnBox=(X,Y,w,h,ok,label,sz)=>{rr(X,Y,w,h,9,ok?'#2e9e4f':'#555','#fff',2);tx(label,X+w/2,Y+h/2+1,sz||14)},ping=()=>{sfx(750,.15,'sine',.06,400);svM()};
 if(msTab==='up'){const L=[];SHOP.forEach((it,i)=>{if(!it.flat&&i!==3)L.push(i)});tx('Permanent upgrades — bought once, active in every run',W/2,58,13,'#9ad');const cols=5,w=Math.floor((W-24)/cols)-8,h=98;
  L.forEach((i,k)=>{const it=SHOP[i],r=Math.floor(k/cols),X=12+(k%cols)*(w+8),Y=108+r*106,lvl=PLV[i]||0,mx=lvl>=PLV_MAX,pr=Math.round(it.base*8*Math.pow(1.12,lvl)),ok=!mx&&BANK>=pr;
   card(X,Y,w,h,ok);tx(it.n,X+w/2,Y+15,14);wrapT(it.d,X+w/2,Y+32,w-12,11);tx('Lv '+lvl+' / '+PLV_MAX,X+w/2,Y+58,12,'#9ad');btnBox(X+8,Y+66,w-16,26,ok,mx?'MAX':'🪙 '+fmtN(pr),13);
   bt.push({X,Y,w,h,fn:()=>{let bought=0;while(bought<berryBuyMult){const l=PLV[i]||0,p2=Math.round(it.base*8*Math.pow(1.12,l));if(l>=PLV_MAX||BANK<p2)break;BANK-=p2;PLV[i]=l+1;bought++}if(bought)ping()}})})}
 else if(msTab==='gear'){const sl=SLOTS[msSlot];SLOTS.forEach((q,i)=>btn(12+i*134,48,128,30,SLOTE[q]+' '+SLOTN[q],()=>{msSlot=i},msSlot===i?'#e3353a':'#37474f',12));
  btn(12,84,230,30,'THEME: '+THEMES[msTheme]+' (tap to change)',()=>{msTheme=(msTheme+1)%THEMES.length},'#455a8c',12);const eqIt=ITM[EQG[sl]];tx('Equipped: '+(eqIt?eqIt.n:'nothing'),W-16,99,13,'#9be79b','right',false);
  const w=Math.floor((W-24)/6)-8;for(let ti=0;ti<6;ti++){const id=msSlot*48+msTheme*6+ti,it=ITM[id],X=12+ti*(w+8),Y=124,h=330,own=OWNG.includes(id),eq=EQG[sl]===id,ok=!eq&&(own||BANK>=it.price);
   card(X,Y,w,h,ok,eq?'#4caf50':it.col);tx(RNAME[ti].toUpperCase(),X+w/2,Y+18,13,it.col);tx(it.e,X+w/2,Y+62,44,'#fff','center',false);wrapT(it.n,X+w/2,Y+108,w-14,13);wrapT(it.d,X+w/2,Y+140,w-16,11);
   tx(eq?'EQUIPPED ✔':own?'OWNED':'',X+w/2,Y+246,12,'#9be79b','center',false);btnBox(X+10,Y+266,w-20,44,ok,eq?'EQUIPPED':own?'EQUIP':'🪙 '+fmtN(it.price),14);
   bt.push({X,Y,w,h,fn:()=>{if(EQG[sl]===id)return;if(OWNG.includes(id)){EQG[sl]=id;ping();return}if(BANK<it.price)return;BANK-=it.price;OWNG.push(id);EQG[sl]=id;ping()}})}}
 else if(msTab==='pot'){['Minor','Normal','Greater','Supreme'].forEach((n,i)=>btn(12+i*130,48,124,30,n.toUpperCase(),()=>{msPT=i},msPT===i?'#e3353a':'#37474f',12));tx('Potions carry between runs',W-16,63,13,'#9ad','right',false);
  const w=Math.floor((W-24)/7)-8;PB.forEach((b,bi)=>{const it=ITM[384+bi*4+msPT],r=Math.floor(bi/7),X=12+(bi%7)*(w+8),Y=90+r*186,h=176,cnt=INV[it.id]||0,full=cnt>=it.max,ok=!full&&BANK>=it.price;
   card(X,Y,w,h,ok,it.col);tx(it.e,X+w/2,Y+28,30,'#fff','center',false);wrapT(it.n,X+w/2,Y+58,w-10,12);wrapT(it.d,X+w/2,Y+86,w-12,10);tx('Owned '+cnt+'/'+it.max,X+w/2,Y+124,11,'#9ad','center',false);btnBox(X+8,Y+136,w-16,30,ok,full?'FULL':'🪙 '+fmtN(it.price),13);
   bt.push({X,Y,w,h,fn:()=>{if((INV[it.id]||0)>=it.max||BANK<it.price)return;BANK-=it.price;INV[it.id]=(INV[it.id]||0)+1;ping()}})})}
 else{tx('Forever upgrades — kept permanently',W/2,58,13,'#9ad');const w=Math.floor((W-24)/3)-8;
  PERMD.forEach((d,i)=>{if(i===3)return;const L=PERM[i],X=12+(i%3)*(w+8),Y=112+Math.floor(i/3)*220,h=206,mx=L>=PERM_MAX,c=permCost(L),ok=!mx&&BANK>=c;card(X,Y,w,h,ok);tx(d[0],X+w/2,Y+34,42,'#fff','center',false);tx(d[1],X+w/2,Y+78,21);tx('Lv '+L+' / '+PERM_MAX,X+w/2,Y+104,15,'#9ad');wrapT(d[2],X+w/2,Y+128,w-30,12);tx(i===0?'DMG x'+fmtCombat(permDamageMult(L))+' · MAX 1T':'Now: +'+(i===1?(L*d[3]*100).toFixed(1):Math.round(L*d[3]*100))+'%',X+w/2,Y+163,14,'#9be79b');btnBox(X+20,Y+172,w-40,28,ok,mx?'MAX':'🪙 '+fmtN(c),15);
   bt.push({X,Y,w,h,fn:()=>{let bought=0;while(bought<berryBuyMult){const c2=permCost(PERM[i]);if(PERM[i]>=PERM_MAX||BANK<c2)break;BANK-=c2;PERM[i]++;bought++}if(bought)ping()}})})}
 x.restore();
 for(let i=berryButtonStart;i<bt.length;i++){bt[i].Y-=berryScrollY;if(bt[i].Y+bt[i].h<44||bt[i].Y>H-12)bt[i].fn=()=>{}}
 if(berryShopMaxScroll()>0){rr(W-16,48,5,H-64,3,'#ffffff22');const track=H-64,thumb=Math.max(28,track*track/(track+berryShopMaxScroll()));rr(W-16,48+(track-thumb)*(berryScrollY/berryShopMaxScroll()),5,thumb,3,'#ffd23f')}
}
let berryTouchY=null;
const berryCanvas=document.querySelector('canvas');
if(berryCanvas){
 berryCanvas.addEventListener('wheel',e=>{if(state!=='mshop')return;e.preventDefault();berryScrollY=Math.max(0,Math.min(berryShopMaxScroll(),berryScrollY+Math.sign(e.deltaY)*Math.max(35,Math.abs(e.deltaY)*.8)))},{passive:false});
 berryCanvas.addEventListener('touchstart',e=>{if(state==='mshop'&&e.touches.length===1){const r=berryCanvas.getBoundingClientRect(),y=(e.touches[0].clientY-r.top)*H/r.height;berryTouchY=y>=44?e.touches[0].clientY:null}},{passive:true});
 berryCanvas.addEventListener('touchmove',e=>{if(state!=='mshop'||berryTouchY===null||e.touches.length!==1)return;const y=e.touches[0].clientY,dy=(berryTouchY-y)*H/berryCanvas.getBoundingClientRect().height;berryTouchY=y;berryScrollY=Math.max(0,Math.min(berryShopMaxScroll(),berryScrollY+dy));e.preventDefault()},{passive:false});
 berryCanvas.addEventListener('touchend',()=>{berryTouchY=null},{passive:true});
}
function autoStock(bo){if(!p.stock||p.stock.w!==wave)stockGen();const bud=p.ber;let spent=0;const note=n=>bo[n]=(bo[n]||0)+1,buyP=(b,n)=>{const P=ITM[p.stock.pot[PB.findIndex(q=>q.id===b)]];while(pc(b)<n&&p.ber>=P.price&&spent+P.price<=bud*.5&&(p.pot[P.id]||0)<P.max){p.ber-=P.price;spent+=P.price;addPot(P.id);note(P.n)}};
 buyP('hp1',3);if(wave>=6)buyP('regen',1);if(wave>=10)buyP('hp2',1);if(wave>=15)buyP('revive',1);
 if((wave+1)%3===0||wave+1===50){if(wave>=4){buyP('rage',1);buyP('iron',1);buyP('crit',1)}if(wave>=9)buyP('bomb',1)}else if(wave>=8)buyP('bomb',1);
 let g=0;while(g++<4){let best=null,bv=0;p.stock.gear.forEach(id=>{const it=ITM[id],cur=p.gear[it.slot];if(cur===it)return;const cost=it.price-(cur?Math.round(cur.price*.4):0),gain=gscore(it)-(cur?gscore(cur):0);if(gain<=0||cost>p.ber*.6)return;const v=gain/cost;if(v>bv){bv=v;best=it}});if(!best)break;buyGear(best);note(best.n)}}
/* ===== VAULT, LOADOUT, MARKET & BARTER ===== */
function applyLoadout(){SLOTS.forEach(sl=>{const id=SOC.load[sl];if(id!=null&&SOC.vault[id]>0)p.gear[sl]=ITM[id]});gearRecalc();
 SOC.pack.slice(0,6).forEach(id=>{if(SOC.vault[id]>0&&ITM[id].type==='pot'){vDel(id);addPot(ITM[id].id)}});SOC.pack=[];const u=Object.keys(SOC.vault).filter(k=>ITM[k].type==='tre').length;p.bb=(p.bb||1)+u*.01;socSave()}
function starterVault(){SOC.vinit=1;SOC.pearls=150;for(let k=0;k<3;k++)vAdd(440+Math.floor(Math.random()*15)*4,1,true);for(let k=0;k<2;k++)vAdd(Math.floor(Math.random()*8)*48+Math.floor(Math.random()*8)*6,1,true);vAdd(384+3*4+1,1,true);socSave()}
let trSub='market',vFilt=0,vPage=0,MKc={seed:-1,list:[]},OFc={seed:-1,list:[]};
function pickItem(r,wg,wp){const q=r();if(q<wg){const w=r(),ti=w<.3?0:w<.58?1:w<.78?2:w<.9?3:w<.97?4:5;return ITM[Math.floor(r()*8)*48+Math.floor(r()*8)*6+ti]}if(q<wg+wp)return ITM[384+Math.floor(r()*14)*4+Math.floor(r()*4)];const w=r();return ITM[440+Math.floor(r()*15)*4+(w<.45?0:w<.75?1:w<.92?2:3)]}
function genMarket(){const seed=Math.floor(Date.now()/600000)+SOC.mseed*13;if(MKc.seed===seed)return;MKc.seed=seed;const r=mulberry32(seed*7919+5);MKc.list=[];for(let i=0;i<12;i++){const pl=NP[Math.floor(r()*NP.length)],it=pickItem(r,.5,.2),mult=(pl.pers==='troll'?1.3:(pl.pers==='friendly'||pl.pers==='newbie')?.95:1)*(.9+r()*.3);MKc.list.push({pl,it,price:Math.max(5,Math.round(it.val*mult)),key:seed+':'+i})}
 const nd={};Object.keys(SOC.mdone).forEach(k=>{if(k.indexOf(seed+':')===0)nd[k]=1});SOC.mdone=nd}
function genOffers(){const seed=Math.floor(Date.now()/900000)+SOC.oseed*17;if(OFc.seed===seed)return;OFc.seed=seed;const r=mulberry32(seed*977+13);OFc.list=[];for(let i=0;i<6;i++){const pl=NP[Math.floor(r()*NP.length)],a=pickItem(r,.45,.15),f=pl.pers==='troll'?1.3:(pl.pers==='friendly'||pl.pers==='newbie')?.8:1,tg=a.val*f*(.9+r()*.2);let b=null,bd=1e9;for(let k=0;k<70;k++){const c=pickItem(r,.4,.1);if(c.iid===a.iid)continue;const d=Math.abs(c.val-tg);if(d<bd){bd=d;b=c}}OFc.list.push({pl,a,b,key:seed+':'+i})}
 const nd={};Object.keys(SOC.odone).forEach(k=>{if(k.indexOf(seed+':')===0)nd[k]=1});SOC.odone=nd}
function itemCard(it,X,Y,w,h,note,btns,cnt){const bh=btns.length>=3?20:24,sp=btns.length>=3?22:28;rr(X,Y,w,h,10,'#10243f',it.col,3);tx(it.e,X+w/2,Y+18,22,'#fff','center',false);tx(it.n,X+w/2,Y+40,11);tx((it.type==='gear'?RNAME[it.tier]+' '+SLOTN[it.slot]:it.type==='pot'?'Potion':'Treasure')+(cnt?'  ·  x'+cnt:''),X+w/2,Y+54,10,it.col,'center',false);wrapT(it.d,X+w/2,Y+68,w-12,10);
 if(note)tx(note,X+w/2,Y+h-btns.length*sp-8,10,'#9ad','center',false);btns.forEach((b,i)=>{const BY=Y+h-(btns.length-i)*sp;rr(X+8,BY,w-16,bh,8,b.ok?(b.col||'#2e9e4f'):'#555','#fff',2);tx(b.t,X+w/2,BY+bh/2,11);bt.push({X:X+8,Y:BY,w:w-16,h:bh,label:b.t,fn:()=>{if(b.ok)b.fn()}})})}
function sellPrice(it){return Math.max(1,Math.round(it.val*.5))}
function tradeThanks(pl){qp('trade',1);npcSay(pl,rp(['thanks for the trade!','pleasure doing business 🤝','gg trade!','nice, come back anytime']),'global',70,true)}
function drawTrade(){genMarket();genOffers();['market','offers','vault'].forEach((k,i)=>btn(14+i*136,54,130,30,k.toUpperCase(),()=>{trSub=k},trSub===k?'#00897b':'#37474f',14));tx('🦪 '+SOC.pearls+' pearls',W-20,69,18,'#ffd23f','right');
 if(trSub==='market'){btn(430,54,170,30,'🔄 NEW LISTINGS',()=>{SOC.mseed++;MKc.seed=-1;socSave()},'#455a8c',12);tx('Players list items for pearls. Prices change every 10 min.',W/2+60,100,12,'#90a4ae','center',false);
  MKc.list.forEach((o,i)=>{const X=14+(i%6)*178,Y=112+Math.floor(i/6)*166,sold=!!SOC.mdone[o.key];itemCard(o.it,X,Y,170,158,'Seller: '+o.pl.name.slice(0,14),[{t:sold?'SOLD':'BUY 🦪'+o.price,ok:!sold&&SOC.pearls>=o.price,fn:()=>{SOC.pearls-=o.price;SOC.mdone[o.key]=1;vAdd(o.it.iid,1);tradeThanks(o.pl);sfx(700,.15,'sine',.06,400)}}])})}
 else if(trSub==='offers'){btn(430,54,170,30,'🔄 NEW OFFERS',()=>{SOC.oseed++;OFc.seed=-1;socSave()},'#455a8c',12);tx('Barter: swap one of your items for theirs. Watch out for bad deals!',W/2+60,100,12,'#90a4ae','center',false);
  OFc.list.forEach((o,i)=>{const Y=110+i*55,done=!!SOC.odone[o.key],own=SOC.vault[o.b.iid]||0,ratio=o.a.val/Math.max(1,o.b.val),fair=ratio>=1.15?'GREAT DEAL':ratio>=.9?'Fair':ratio>=.75?'Bit unfair':'BAD DEAL',fc=ratio>=1.15?'#69f0ae':ratio>=.9?'#ffd23f':'#ff8a80';rr(14,Y,W-28,50,10,'#10243f','#fff3',2);
   tx(EMO[o.pl.hero]+' '+o.pl.name.slice(0,14),26,Y+14,13,PCOL[o.pl.pers],'left',false);tx('Lv'+o.pl.lv,26,Y+34,11,'#90a4ae','left',false);tx('gives',210,Y+25,11,'#90a4ae','left',false);tx(o.a.e+' '+o.a.n,252,Y+25,13,o.a.col,'left',false);tx('⇄',520,Y+25,20,'#fff');tx('wants',552,Y+25,11,'#90a4ae','left',false);tx(o.b.e+' '+o.b.n+'  (you own '+own+')',596,Y+25,13,own>0?o.b.col:'#ff8a80','left',false);tx(fair,W-190,Y+25,12,fc,'right',false);
   btn(W-170,Y+8,142,34,done?'DONE':'ACCEPT',()=>{if(!done&&own>0&&vDel(o.b.iid)){vAdd(o.a.iid,1);SOC.odone[o.key]=1;tradeThanks(o.pl);socSave()}},done||own<1?'#555':'#2e9e4f',14)})}
 else drawVault()}
function fuseFee(it){return Math.round(it.val*.25)}
function fuseOK(id){const it=ITM[id],mx=it.type==='gear'?5:3;return(SOC.vault[id]||0)>=3&&it.tier<mx&&SOC.pearls>=fuseFee(it)}
function fuse(id){if(!fuseOK(id))return;const it=ITM[id];SOC.pearls-=fuseFee(it);vDel(id,3);vAdd(id+1,1,true);toasts.push({n:'Fused!',d:ITM[id+1].n,l:200,ic:'✨'});sfx(800,.3,'sine',.07,500)}
function drawVault(){const ids=Object.keys(SOC.vault).map(Number).filter(id=>vFilt===0||(vFilt===1&&ITM[id].type==='gear')||(vFilt===2&&ITM[id].type==='pot')||(vFilt===3&&ITM[id].type==='tre')).sort((a,b)=>(ITM[a].type===ITM[b].type?ITM[b].val-ITM[a].val:ITM[a].type<ITM[b].type?-1:1));
 ['ALL','GEAR','POTIONS','TREASURE'].forEach((n,i)=>btn(14+i*104,90,98,26,n,()=>{vFilt=i;vPage=0},vFilt===i?'#00897b':'#37474f',11));
 tx('Loadout:',444,103,11,'#90a4ae','left',false);SLOTS.forEach((sl,i)=>{const id=SOC.load[sl],X=500+i*34;rr(X,90,30,26,7,'#10243f',id!=null?ITM[id].col:'#fff3',2);tx(id!=null?ITM[id].e:'·',X+15,103,14,'#fff','center',false);bt.push({X,Y:90,w:30,h:26,fn:()=>{delete SOC.load[sl];socSave()}})});
 const u=Object.keys(SOC.vault).filter(k=>ITM[k].type==='tre').length,sc=setCalc(SLOTS.map(sl=>SOC.load[sl]).filter(i=>i!=null).map(i=>ITM[i]));tx('Pack '+SOC.pack.length+'/6 · Treasures '+u+'/60 (+'+u+'% berries)',W-20,103,11,'#9be79b','right',false);tx(sc.txt.length?'Set bonuses: '+sc.txt.join('  |  '):'Wear 2, 4 or 6 pieces of one theme for set bonuses',14,120,10,'#ffd23f','left',false);
 const pages=Math.max(1,Math.ceil(ids.length/12));if(vPage>=pages)vPage=pages-1;if(!ids.length)tx('Your vault is empty here. Fight bosses and elites, or visit the MARKET and SHOP.',W/2,260,16,'#90a4ae','center',false);
 ids.slice(vPage*12,vPage*12+12).forEach((id,i)=>{const it=ITM[id],X=14+(i%6)*178,Y=128+Math.floor(i/6)*164,cnt=SOC.vault[id],sp=sellPrice(it),btns=[];
  if(it.type==='gear'){const eq=SOC.load[it.slot]===id;btns.push({t:eq?'EQUIPPED ✓':'EQUIP',ok:!eq,fn:()=>{SOC.load[it.slot]=id;socSave()}})}else if(it.type==='pot'){const inP=SOC.pack.filter(q=>q===id).length;btns.push({t:'PACK ('+inP+')',ok:SOC.pack.length<6&&inP<cnt,fn:()=>{SOC.pack.push(id);socSave()},col:'#7e57c2'})}
  if(it.tier<(it.type==='gear'?5:3))btns.push({t:'FUSE ×3 🦪'+fuseFee(it),ok:fuseOK(id),col:'#7e57c2',fn:()=>fuse(id)});
  btns.push({t:'SELL 🦪'+sp,ok:true,col:'#c0392b',fn:()=>{if(vDel(id)){SOC.pearls+=sp;sfx(600,.1,'sine',.05,200)}}});itemCard(it,X,Y,170,160,'',btns,cnt)});
 btn(14,458,70,34,'◀',()=>{vPage=Math.max(0,vPage-1)},'#37474f',16);btn(W-84,458,70,34,'▶',()=>{vPage=Math.min(pages-1,vPage+1)},'#37474f',16);tx((vPage+1)+'/'+pages,W/2,475,13,'#90a4ae','center',false)}
/* ===== PEARL SHOP: deals, chests, packs, daily quests ===== */
let ssSub='gacha',chestRes=null,DLc={dk:'',list:[]};
function dayKey(){const d=new Date();return d.getFullYear()+'-'+(d.getMonth()+1)+'-'+d.getDate()}
function dayHash(){let h=0;for(const c0 of dayKey())h=h*31+c0.charCodeAt(0);return h>>>0}
function dayTheme(){return dayHash()%8}
const QDEF=[{id:'kill',k:'kill',t:'Defeat # enemies',n:[60,120,250],r:[30,55,100]},{id:'wave',k:'wave',t:'Reach wave #',n:[8,14,22],r:[30,55,100]},{id:'pot',k:'pot',t:'Use # potions',n:[2,4,7],r:[25,45,80]},{id:'tre',k:'tre',t:'Find # treasures',n:[2,4,7],r:[30,50,90]},{id:'boss',k:'boss',t:'Defeat # bosses',n:[1,2,4],r:[40,70,120]},{id:'chest',k:'chest',t:'Open # chest',n:[1,2,3],r:[30,50,80]},{id:'war',k:'war',t:'Fight # clan war battle',n:[1,2,3],r:[35,60,90]},{id:'trade',k:'trade',t:'Complete # trade',n:[1,2,3],r:[30,50,80]},{id:'pull',k:'pull',t:'Do # summons',n:[1,3,5],r:[30,50,90]}];
function genQuests(dk){let h=0;for(const c0 of dk)h=h*17+c0.charCodeAt(0);const r=mulberry32((h>>>0)+7),pool=QDEF.slice(),list=[];for(let i=0;i<4;i++){const d=pool.splice(Math.floor(r()*pool.length),1)[0],lv=Math.floor(r()*3);list.push({id:d.id,n:d.n[lv],r:d.r[lv],prog:0,cl:false})}SOC.q={dk,list,bonus:false}}
function qd(id){return QDEF.find(d=>d.id===id)}
function qp(kind,v,mx){if(!SOC||!SOC.q||!SOC.q.list)return;SOC.q.list.forEach(q=>{const d=qd(q.id);if(d.k!==kind||q.prog>=q.n)return;q.prog=Math.min(q.n,mx?Math.max(q.prog,v):q.prog+v);if(q.prog>=q.n){toasts.push({n:'Quest complete',d:d.t.replace('#',q.n),l:220,ic:'✅'});socSave()}})}
function qClaimable(){return !!(SOC&&SOC.q&&SOC.q.list&&(SOC.q.list.some(q=>q.prog>=q.n&&!q.cl)||(SOC.q.list.length&&SOC.q.list.every(q=>q.cl)&&!SOC.q.bonus)))}
function dailyCheck(){const dk=dayKey();let changed=false;if(SOC.lastLogin!==dk){const y=new Date(Date.now()-86400000),yk=y.getFullYear()+'-'+(y.getMonth()+1)+'-'+y.getDate();SOC.streak=SOC.lastLogin===yk?Math.max(1,(SOC.streak||0)+1):1;SOC.lastLogin=dk;const rw=40+10*Math.min(SOC.streak,7);SOC.pearls=(SOC.pearls||0)+rw;SOC.tix=(SOC.tix||0)+1;if(SOC.streak%7===0)SOC.tk.g=(SOC.tk.g||0)+1;toasts.push({n:'Daily login: day '+SOC.streak,d:'+'+rw+' pearls'+(SOC.streak%7===0?' + Golden Chest token!':''),l:300,ic:'🎁'});changed=true}if(!SOC.q||SOC.q.dk!==dk){genQuests(dk);changed=true}if(changed)socSave()}
function genDeals(){const dk=dayKey();if(DLc.dk===dk)return;DLc.dk=dk;const r=mulberry32(dayHash()),nd={};DLc.list=[];for(let i=0;i<8;i++){let it=pickItem(r,.7,.15);if(it.type==='gear'&&it.tier<2&&r()<.7)it=ITM[it.iid+2];const disc=.2+r()*.25;DLc.list.push({it,disc,old:Math.round(it.val*1.5),price:Math.max(5,Math.round(it.val*1.5*(1-disc))),key:dk+':'+i})}Object.keys(SOC.ddone).forEach(k=>{if(k.indexOf(dk+':')===0)nd[k]=1});SOC.ddone=nd}
const CHESTS=[{n:'Wooden Chest',e:'📦',cost:100,k:3,lo:0,hi:2,min:0,tk:'w'},{n:'Silver Chest',e:'🧰',cost:300,k:4,lo:1,hi:3,min:2,tk:'s'},{n:'Golden Chest',e:'🎁',cost:800,k:5,lo:2,hi:4,min:3,tk:'g'},{n:'Mythic Chest',e:'👑',cost:2000,k:6,lo:3,hi:5,min:4,tk:'m'}];
function gearRoll(lo,hi){const ti=lo+Math.floor(Math.random()*(hi-lo+1));return ITM[Math.floor(Math.random()*8)*48+Math.floor(Math.random()*8)*6+ti]}
function rollChest(c){const q=Math.random();if(q<.6)return gearRoll(c.lo,c.hi);if(q<.8)return ITM[384+Math.floor(Math.random()*14)*4+Math.max(0,Math.min(3,Math.floor((c.lo+c.hi)/2.5)+(Math.random()<.5?0:1)-(Math.random()<.3?1:0)))];return ITM[440+Math.floor(Math.random()*15)*4+Math.min(3,Math.floor(Math.random()*(c.hi*.7+1))+(c.lo>1?1:0))]}
function openChest(ci,free){const c=CHESTS[ci];if(free){if(!SOC.tk[c.tk])return;SOC.tk[c.tk]--}else{if(SOC.pearls<c.cost)return;SOC.pearls-=c.cost}const res=[];for(let k=0;k<c.k;k++)res.push(rollChest(c));if(!res.some(it=>it.type==='gear'&&it.tier>=c.min))res[0]=gearRoll(c.min,c.hi);res.forEach(it=>vAdd(it.iid,1,true));chestRes=res;SOC.opened=(SOC.opened||0)+1;qp('chest',1);sfx(600,.4,'sine',.07,600);socSave()}
const gid=(si,th,ti)=>si*48+th*6+ti,pid=(b,t)=>384+PB.findIndex(q=>q.id===b)*4+t;
const PACKS=[{n:'Potion Kit',e:'🧪',d:'3× Health, Regen, Mega Health, Fire Bomb',cost:90,fn:()=>['hp1','hp1','hp1','regen','hp2','bomb'].forEach(b=>vAdd(pid(b,1),1,true))},{n:'Boss Prep Pack',e:'🔥',d:'Greater Rage, Iron Skin, Crit Elixir, Vamp Draught and Fire Bomb',cost:200,fn:()=>['rage','iron','crit','vamp','bomb'].forEach(b=>vAdd(pid(b,2),1,true))},{n:'Treasure Sack',e:'💰',d:'6 random treasures (Common to Rare)',cost:120,fn:()=>{for(let k=0;k<6;k++)vAdd(440+Math.floor(Math.random()*15)*4+Math.floor(Math.random()*3),1,true)}},{n:'Armor Starter',e:'🥋',d:'Head, Body, Shield and Boots of the daily theme (Sound)',cost:260,fn:()=>[0,1,2,3].forEach(si=>vAdd(gid(si,dayTheme(),1),1,true))},{n:'Full Set (Fine)',e:'👑',d:'All 8 slots of the daily theme at Fine tier, unlocks the 6-piece set bonus',cost:900,fn:()=>{for(let si=0;si<8;si++)vAdd(gid(si,dayTheme(),2),1,true)}},{n:'Berry Boost',e:'🪙',d:'+500 berries at the start of your next run',cost:60,fn:()=>{SOC.bonusBer=(SOC.bonusBer||0)+500}}];
function drawChestRes(){bt.push({X:0,Y:0,w:W,h:H,fn:()=>{}});x.fillStyle='#000c';x.fillRect(0,0,W,H);tx('YOU GOT',W/2,70,34,'#ffd23f');chestRes.forEach((it,i)=>{const n=chestRes.length,X=(W-n*178+8)/2+i*178;itemCard(it,X,130,170,200,'',[])});btn(W/2-110,380,220,54,'COLLECT',()=>{chestRes=null},'#2e9e4f',22)}
function drawQuests(){const q=SOC.q;tx('Daily quests · login streak: '+SOC.streak+' day'+(SOC.streak===1?'':'s')+' (day 7 gives a Golden Chest token)',W/2,104,14,'#9be79b','center',false);
 q.list.forEach((d,i)=>{const Y=120+i*62,df=qd(d.id),done=d.prog>=d.n;rr(14,Y,W-28,56,10,'#10243f',done&&!d.cl?'#ffd23f':'#fff3',2);tx(df.t.replace('#',d.n),30,Y+18,16,'#fff','left',false);rr(30,Y+34,500,12,6,'#0008');rr(30,Y+34,500*Math.min(1,d.prog/d.n),12,6,done?'#4caf50':'#7e57c2');tx(d.prog+'/'+d.n,540,Y+40,12,'#fff','left',false);tx('Reward: 🦪 '+d.r,W-300,Y+28,14,'#ffd23f','center',false);
  btn(W-190,Y+10,160,36,d.cl?'CLAIMED':done?'CLAIM':'IN PROGRESS',()=>{if(done&&!d.cl){d.cl=true;SOC.pearls+=d.r;socSave();sfx(800,.2,'sine',.07,400)}},d.cl?'#455a64':done?'#2e9e4f':'#555',13)});
 const all=q.list.every(d=>d.cl);btn(W/2-200,380,400,50,q.bonus?'BONUS CLAIMED':all?'ALL DONE BONUS: Silver token + 60 pearls':'Finish all 4 quests for a bonus',()=>{if(all&&!q.bonus){q.bonus=true;SOC.tk.s++;SOC.pearls+=60;SOC.tix=(SOC.tix||0)+2;socSave()}},q.bonus?'#455a64':all?'#e3353a':'#555',14)}
function drawShopTab(){dailyCheck();genDeals();['gacha','quests','heroes','stars','pets'].forEach((k,i)=>btn(14+i*114,54,110,30,k.toUpperCase()+(k==='quests'&&qClaimable()?' ●':''),()=>{ssSub=k},ssSub===k?'#00897b':'#37474f',11));tx('🦪 '+SOC.pearls+'  🎫 '+SOC.tix,W-14,69,14,'#ffd23f','right');
 if(ssSub==='gacha')drawGacha();else if(ssSub==='deals'){tx('Daily deals (reset every day) · theme of the day: '+THEMES[dayTheme()],W/2+60,100,12,'#90a4ae','center',false);DLc.list.forEach((o,i)=>{const X=14+(i%4)*272,Y=110+Math.floor(i/4)*172,sold=!!SOC.ddone[o.key];itemCard(o.it,X,Y,262,164,'was 🦪'+o.old+'  (-'+Math.round(o.disc*100)+'%)',[{t:sold?'SOLD OUT':'BUY 🦪'+o.price,ok:!sold&&SOC.pearls>=o.price,fn:()=>{SOC.pearls-=o.price;SOC.ddone[o.key]=1;vAdd(o.it.iid,1);sfx(700,.15,'sine',.06,400)}}])})}
 else if(ssSub==='chests'){CHESTS.forEach((c,i)=>{const X=14+i*272,Y=100,tk=SOC.tk[c.tk]||0;rr(X,Y,262,330,14,'#10243f',RCOL[Math.min(5,c.hi)],3);tx(c.e,X+131,Y+62,64,'#fff','center',false);tx(c.n,X+131,Y+124,20);tx(c.k+' items',X+131,Y+154,14,'#dfe9f5','center',false);tx(RNAME[c.lo]+' to '+RNAME[c.hi],X+131,Y+178,13,RCOL[c.hi],'center',false);wrapT('Guaranteed: 1+ gear piece of '+RNAME[c.min]+' or better. Also potions and treasures.',X+131,Y+206,230,11);
  btn(X+16,Y+250,230,32,'OPEN 🦪 '+c.cost,()=>openChest(i,false),SOC.pearls>=c.cost?'#2e9e4f':'#555',14);btn(X+16,Y+288,230,32,'USE TOKEN ('+tk+')',()=>openChest(i,true),tk>0?'#e3353a':'#555',13)});tx('Chests opened: '+(SOC.opened||0),W/2,448,12,'#90a4ae','center',false)}
 else if(ssSub==='packs'){tx('Bundles go straight to your Vault · today\'s set theme: '+THEMES[dayTheme()],W/2+60,100,12,'#90a4ae','center',false);PACKS.forEach((k,i)=>{const Y=110+i*56,ok=SOC.pearls>=k.cost;rr(14,Y,W-28,50,10,'#10243f','#fff3',2);tx(k.e,40,Y+25,26,'#fff','center',false);tx(k.n,76,Y+16,16,'#fff','left');tx(k.d,76,Y+36,12,'#9ad','left',false);btn(W-190,Y+8,160,34,'BUY 🦪 '+k.cost,()=>{if(SOC.pearls>=k.cost){SOC.pearls-=k.cost;k.fn();socSave();toasts.push({n:k.n,d:'Added to your Vault',l:200,ic:k.e});sfx(700,.15,'sine',.06,400)}},ok?'#2e9e4f':'#555',14)})}
 else if(ssSub==='heroes')drawHeroShop();else if(ssSub==='pets')drawPetShop();else if(ssSub==='stars')drawStars();else drawQuests();if(chestRes)drawChestRes();if(gachaRes)drawGachaRes()}
function drawShopSell(){const ids=Object.keys(SOC.vault).map(Number).filter(id=>{const it=ITM[id];return it.type==='tre'||(it.type==='gear'&&!(SOC.load[it.slot]===id&&SOC.vault[id]<=1))}).sort((a,b)=>ITM[b].val-ITM[a].val),pages=Math.max(1,Math.ceil(ids.length/12));if(shopPage>=pages)shopPage=pages-1;
 btn(740,8,56,34,'◀',()=>{shopPage=Math.max(0,shopPage-1)},'#37474f',14);btn(800,8,56,34,'▶',()=>{shopPage=Math.min(pages-1,shopPage+1)},'#37474f',14);tx((shopPage+1)+'/'+pages,885,25,12,'#90a4ae','center',false);
 if(!ids.length)tx('Nothing to sell. Treasures and spare gear from your Vault appear here.',W/2,220,16,'#90a4ae','center',false);
 ids.slice(shopPage*12,shopPage*12+12).forEach((id,i)=>{const it=ITM[id],X=12+(i%6)*178,Y=82+Math.floor(i/6)*154,pr=Math.round(it.val*1.2);itemCard(it,X,Y,170,148,'',[{t:'SELL 🪙'+pr,ok:true,col:'#c0392b',fn:()=>{if(vDel(id)){p.ber+=pr;totB+=pr;sfx(700,.12,'sine',.06,300)}}}],SOC.vault[id])})}
let shopPage=0;
/* ===== GACHA: rotating banners ===== */
let gachaRes=null;
const RARN=['Common','Rare','Epic','Legendary'],RARC=['#66bb6a','#42a5f5','#ab47bc','#ffa726'];
function banner(){const d=Math.floor(Date.now()/(2*86400000)),r=mulberry32(d*31337+7),hs=[],ps=[];for(let i=2;i<CH.length;i++)if(!CH[i].lk&&CH[i].price>=800)hs.push(i);for(let i=4;i<PN.length;i++)if(PET2[i-4].price>=700)ps.push(i);return{d,h:hs[Math.floor(r()*hs.length)],p:ps[Math.floor(r()*ps.length)],th:Math.floor(r()*8),end:(d+1)*2*86400000}}
function leftTxt(ms){const m=Math.max(0,Math.floor(ms/60000)),dd=Math.floor(m/1440),hh=Math.floor(m%1440/60),mm=m%60;return dd>0?dd+'d '+hh+'h':hh+'h '+mm+'m'}
function heroTier(C){return Number.isInteger(C.shopTier)?C.shopTier:C.price<=250?0:C.price<=700?1:C.price<=1250?2:3}
function petTier(C){return C.price<=250?0:C.price<=700?1:C.price<=1250?2:3}
function rollRar(pity,min){const q=Math.random();let r=q<.6?0:q<.9?1:q<.98?2:3;if(pity>=30&&r<2)r=2;if(min!==undefined&&r<min)r=min;return r}
function applyPull(kind,r,B){const col=RARC[r];
 if(kind==='h'){const pool=[];for(let i=2;i<CH.length;i++)if(!CH[i].lk&&heroTier(CH[i])===r)pool.push(i);const i=(heroTier(CH[B.h])===r&&Math.random()<.5)?B.h:pool[Math.floor(Math.random()*pool.length)],C=CH[i];let sub;if(heroOwned(i)){const sh=[2,3,5,8][r],rf=Math.round(C.price*.15);SOC.shards[i]=(SOC.shards[i]||0)+sh;SOC.pearls+=rf;sub='Duplicate: +'+sh+' shards, +'+rf+' 🦪'}else{SOC.hown[i]=1;sub='NEW HERO!'}return{r,col,e:EMO[i],n:C.n,sub,isNew:sub==='NEW HERO!'}}
 if(kind==='p'){const pool=[];for(let i=4;i<PN.length;i++)if(petTier(PET2[i-4])===r)pool.push(i);const i=(petTier(PET2[B.p-4])===r&&Math.random()<.5)?B.p:pool[Math.floor(Math.random()*pool.length)],D=PET2[i-4];let sub;if(petOwned(i)){const rf=Math.round(D.price*.4);SOC.pearls+=rf;sub='Duplicate +'+rf+' 🦪'}else{SOC.pown[i]=1;sub='NEW PET!'}return{r,col,e:D.e,n:D.n,sub,isNew:sub==='NEW PET!'}}
 const q=Math.random();let id;if(q<.7){const ti=r===0?Math.floor(Math.random()*2):r===1?2:r===2?3+Math.floor(Math.random()*2):5,th=Math.random()<.5?B.th:Math.floor(Math.random()*8);id=Math.floor(Math.random()*8)*48+th*6+ti}else if(q<.85)id=384+Math.floor(Math.random()*14)*4+Math.min(3,r);else id=440+Math.floor(Math.random()*15)*4+Math.min(3,r);vAdd(id,1,true);const it=ITM[id];return{r,col:it.col,e:it.e,n:it.n,sub:'Added to Vault',isNew:false}}
function doPull(kind,n,free){const B=banner();SOC.free=SOC.free||{h:'',p:'',g:''};if(free){if(SOC.free[kind]===dayKey())return;SOC.free[kind]=dayKey();n=1}else if(n===1&&SOC.tix>0)SOC.tix--;else{const c=n===10?1350:150;if(SOC.pearls<c)return;SOC.pearls-=c}
 const res=[];for(let i=0;i<n;i++){SOC.pity[kind]++;const min=(n===10&&i===9&&!res.some(o=>o.r>=1))?1:undefined,r=rollRar(SOC.pity[kind],min);if(r>=2)SOC.pity[kind]=0;res.push(applyPull(kind,r,B))}
 gachaRes=res;SOC.pulls=(SOC.pulls||0)+n;qp('pull',n);sfx(500,.5,'sine',.07,700);socSave()}
function drawGachaRes(){bt.push({X:0,Y:0,w:W,h:H,fn:()=>{}});x.fillStyle='#000d';x.fillRect(0,0,W,H);tx('SUMMON RESULTS',W/2,34,30,'#ffd23f');
 gachaRes.forEach((o,i)=>{const per=gachaRes.length>5?5:gachaRes.length,X=(W-per*208+8)/2+(i%5)*208,Y=gachaRes.length>5?66+Math.floor(i/5)*172:150;rr(X,Y,200,164,12,'#10243f',o.col,4);if(o.r>=2){x.globalAlpha=.25;rr(X,Y,200,164,12,o.col);x.globalAlpha=1}tx(o.e,X+100,Y+44,44,'#fff','center',false);tx(o.n,X+100,Y+92,14);tx('★'.repeat(o.r+1)+' '+RARN[o.r],X+100,Y+114,12,o.col,'center',false);tx(o.sub,X+100,Y+138,12,o.isNew?'#69f0ae':'#9ad','center',false)});
 btn(W/2-110,gachaRes.length>5?418:360,220,54,'COLLECT',()=>{gachaRes=null},'#2e9e4f',22)}
function drawGacha(){const B=banner(),dk=dayKey();tx('Banners rotate every 2 days · next rotation in '+leftTxt(B.end-Date.now()),W/2,100,13,'#90a4ae','center',false);
 const cols=[{k:'h',t:'HERO BANNER',c:'#e3353a'},{k:'p',t:'PET BANNER',c:'#00897b'},{k:'g',t:'GEAR BANNER',c:'#7e57c2'}];
 cols.forEach((cl,i)=>{const X=14+i*358,Y=112,w=348,h=340,k=cl.k;rr(X,Y,w,h,14,'#10243f',cl.c,4);tx(cl.t,X+w/2,Y+22,22,cl.c==='#e3353a'?'#ff8a80':'#fff');
  if(k==='h'){const C=CH[B.h];fig(X+w/2-60,Y+130,{s:1.4,f:1,col:C.col,hat:HATS[B.h],mv:0});tx('RATE UP',X+w/2+70,Y+70,14,'#ffd23f');tx(C.n,X+w/2+70,Y+94,16);tx(C.tag,X+w/2+70,Y+114,11,'#9ad','center',false);tx(C.sp,X+w/2+70,Y+132,11,'#b980ff','center',false)}
  else if(k==='p'){const D=PET2[B.p-4];tx(D.e,X+w/2-60,Y+100,64,'#fff','center',false);tx('RATE UP',X+w/2+70,Y+70,14,'#ffd23f');tx(D.n,X+w/2+70,Y+94,16);tx(PSK[D.sk],X+w/2+70,Y+114,10,'#b980ff','center',false)}
  else{tx('Theme: '+THEMES[B.th],X+w/2,Y+66,18,'#ffd23f');SLOTS.forEach((sl,j)=>tx(SLOTE[sl],X+34+j*40,Y+110,26,'#fff','center',false));tx('Rate-up on all '+THEMES[B.th]+' gear',X+w/2,Y+146,12,'#9ad','center',false)}
  tx('Common 60% · Rare 30% · Epic 8% · Legendary 2%',X+w/2,Y+176,11,'#dfe9f5','center',false);tx('Epic or better guaranteed in '+Math.max(0,30-SOC.pity[k])+' pulls',X+w/2,Y+194,11,'#9be79b','center',false);
  const fr=SOC.free[k]!==dk;btn(X+16,Y+210,w-32,34,fr?'FREE DAILY PULL':'Free pull used today',()=>doPull(k,1,true),fr?'#2e9e4f':'#555',14);
  btn(X+16,Y+252,(w-40)/2,34,'x1  '+(SOC.tix>0?'🎫 1':'🦪 150'),()=>doPull(k,1,false),(SOC.tix>0||SOC.pearls>=150)?cl.c:'#555',13);btn(X+24+(w-40)/2,Y+252,(w-40)/2,34,'x10  🦪 1350',()=>doPull(k,10,false),SOC.pearls>=1350?cl.c:'#555',13);
  tx('10-pull guarantees a Rare or better',X+w/2,Y+306,10,'#78909c','center',false);tx('Duplicate heroes give star shards',X+w/2,Y+322,10,'#78909c','center',false)});
 tx('🎫 Tickets from daily login and quests · Summons made: '+(SOC.pulls||0),W/2,472,12,'#90a4ae','center',false)}

/* ===== LUFFY: GEAR 5 (Sun God) + RED HAKI ===== */
let G5C=[];
function bolt(x1,y1,x2,y2,n,j,c1,c2,w){x.lineCap='round';x.lineJoin='round';for(let pass=0;pass<2;pass++){x.strokeStyle=pass?c2:c1;x.lineWidth=pass?w*.45:w;x.beginPath();x.moveTo(x1,y1);for(let i=1;i<n;i++){const k=i/n;x.lineTo(x1+(x2-x1)*k+(Math.random()-.5)*j,y1+(y2-y1)*k+(Math.random()-.5)*j)}x.lineTo(x2,y2);x.stroke()}}
function luffySpecial(){if(p.g5>0){p.bg=60;p.sp=60;texts.push({x:p.x,y:p.y-130,s:'BAJRANG GUN!',l:70,z:30,col:'#ff5252'});sfx(70,.6,'sawtooth',.1,300);return}
 p.dm*=1.5;p.spd*=1.2;p.specialDmg=(p.specialDmg||1)*1.15;p.g5=900;p.sp=40;p.gat=45;hs=8;flash=26;flashC='#ffffff';shake=24;zm=1.1;
 for(let i=0;i<3;i++)setTimeout(()=>{if(state==='play'){fx.push({x:p.x,y:p.y-38,l:20,ty:'ring',col:i%2?'#ffd23f':'#ffffff',big:3+i*1.5});sfx(60,.4,'sine',.16,-15)}},i*190);
 fx.push({x:p.x,y:p.y-38,l:20,ty:'ring',col:'#ff1744',big:5});en.forEach(e=>{if(Math.abs(e.x-p.x)<340){dmg(e,e.ty==='boss'?30:55,Math.sign(e.x-p.x)||1);e.kb=(Math.sign(e.x-p.x)||1)*14}});
 texts.push({x:p.x,y:p.y-135,s:'GEAR 5',l:110,z:44,col:'#fff59d'});texts.push({x:p.x,y:p.y-100,s:'SUN GOD NIKA!',l:110,z:22,col:'#ffffff'});
 setTimeout(()=>{if(state==='play'&&p.g5>0)texts.push({x:p.x,y:p.y-120,s:'HAHAHAHA!',l:70,z:24,col:'#ffd23f'})},500);
 for(let i=0;i<50;i++)parts.push({x:p.x,y:p.y-38,vx:(Math.random()-.5)*26,vy:(Math.random()-.5)*20,l:46,col:['#ffffff','#ffd23f','#ff1744','#111111'][i%4]})}
function bajrang(){const d=p.pd||p.face,X=p.x;fx.push({x:X+d*300,y:G-6,l:20,ty:'ring',col:'#ff1744',big:5});fx.push({x:X+d*300,y:G-6,l:20,ty:'ring',col:'#ffffff',big:3});flash=24;flashC='#ffffff';shake=30;zm=1.13;hs=8;
 en.forEach(e=>{const dx=(e.x-X)*d;if(dx>-60&&dx<660){fx.push({x:e.x,y:e.y-40,l:14,ty:'bolt',col:'#ff1744'});dmg(e,e.ty==='boss'?110:190,d);e.kb=d*20;e.vy=-8;e.frz=Math.max(e.frz||0,40)}});
 for(let i=0;i<70;i++)parts.push({x:X+d*(60+Math.random()*580),y:G-10-Math.random()*60,vx:(Math.random()-.5)*10,vy:-Math.random()*12,l:46,col:['#ff1744','#ffffff','#ffd54f','#111111'][i%4]});sfx(40,.9,'sawtooth',.15,-10)}
function lfStep(){if(ch!==0)return;
 if(p.g5>0){p.g5--;if(p.g5===0){p.dm/=1.5;p.spd/=1.2;p.hg/=1.6;texts.push({x:p.x,y:p.y-110,s:'GEAR 5 ENDS',l:60,z:20,col:'#bbb'})}
  if(t%3===0&&G5C.length<40)G5C.push({x:p.x+(Math.random()-.5)*26,y:p.y-14-Math.random()*50,vx:-p.face*(.4+Math.random()*.8),vy:-.3-Math.random()*.6,l:38,r:6+Math.random()*7})}
 if(p.bg>0){p.bg--;p.inv=Math.max(p.inv,2);if(p.bg===18)bajrang()}
 G5C.forEach(q=>{q.x+=q.vx;q.y+=q.vy;q.l--});G5C=G5C.filter(q=>q.l>0)}
function drawBajrang(){if(!(p.bg>0))return;const d=p.pd||p.face,pr=60-p.bg;let fxp,sz,al=1;if(pr<24){fxp=p.x+d*60;sz=34+pr*3.7}else if(pr<42){const k=(pr-24)/18;fxp=p.x+d*(60+520*k*k);sz=122}else{fxp=p.x+d*580;sz=122-(pr-42)*3;al=Math.max(0,1-(pr-42)/18)}
 const fy=p.y-56;x.save();x.globalAlpha=al;drawGlow(fxp,fy,sz*2,'#ff1744',.5);x.strokeStyle='#cfd8dc';x.lineWidth=sz*.62;x.lineCap='round';x.beginPath();x.moveTo(p.x,p.y-44);x.lineTo(fxp,fy);x.stroke();x.strokeStyle='#ffffff';x.lineWidth=sz*.5;x.beginPath();x.moveTo(p.x,p.y-44);x.lineTo(fxp,fy);x.stroke();
 x.fillStyle='#ffffff';x.beginPath();x.arc(fxp,fy,sz,0,7);x.fill();x.strokeStyle='#e0e0e0';x.lineWidth=5;x.stroke();x.strokeStyle='#d7ccc8';x.lineWidth=3;for(let i=-1;i<=1;i++){x.beginPath();x.arc(fxp+d*sz*.35,fy+i*sz*.38,sz*.2,-1,1);x.stroke()}
 for(let i=0;i<5;i++){const a=Math.random()*6.28;bolt(fxp+Math.cos(a)*sz*.3,fy+Math.sin(a)*sz*.3,fxp+Math.cos(a)*sz*1.5,fy+Math.sin(a)*sz*1.5,6,18,'#111','#ff1744',6)}bolt(p.x,p.y-44,fxp,fy,10,22,'#111','#ff1744',6);x.restore()}
function drawLuffy(){const g=p.g5>0,mv=(keys['a']||keys['d']||keys['arrowleft']||keys['arrowright'])&&p.y>=G,vy=p.vy||0,sq=g?Math.min(.2,Math.abs(vy)*.011):0,sy=1+(vy<0?sq:-sq*.6),sxx=1/Math.sqrt(sy);
 x.save();if(g){x.translate(p.x,p.y);x.scale(sxx,sy);x.translate(-p.x,-p.y);drawGlow(p.x,p.y-40,95+9*Math.sin(t*.25),'#fff5c0',.6);drawGlow(p.x,p.y-40,62,'#ff1744',.28)}
 G5C.forEach(q=>{x.globalAlpha=Math.min(1,q.l/38)*.75;x.fillStyle='#fff';x.beginPath();x.arc(q.x,q.y,q.r,0,7);x.fill()});x.globalAlpha=1;
 if(g){fig(p.x,p.y,{s:1,f:p.face,col:'#fafafa',col2:'#cfd8dc',hat:null,mv,scar:false});const hx=p.x,hy=p.y-56;x.fillStyle='#fff3e6';x.beginPath();x.arc(hx,hy,11,0,7);x.fill();
  x.fillStyle='#fff';x.strokeStyle='#e3e3e3';x.lineWidth=2;[[-12,-9,10],[-3,-15,12],[8,-14,12],[15,-6,10],[1,-5,13]].forEach(a=>{x.beginPath();x.arc(hx+a[0],hy+a[1],a[2],0,7);x.fill();x.stroke()});
  for(let j=0;j<4;j++){x.globalAlpha=.9-j*.15;x.beginPath();x.arc(hx-p.face*(16+j*9),hy-8+Math.sin(t*.2+j)*5,10-j*1.5,0,7);x.fill()}x.globalAlpha=1;
  x.fillStyle='#fff';x.beginPath();x.arc(p.x-p.face*10,p.y-44,7,0,7);x.arc(p.x-p.face*17,p.y-42+Math.sin(t*.25)*2,6,0,7);x.fill();
  x.fillStyle='#fff';x.strokeStyle='#222';x.lineWidth=1.5;for(const ex of[-4,5]){x.beginPath();x.ellipse(hx+ex+p.face*2,hy-3,3.2,4.2,0,0,7);x.fill();x.stroke();x.fillStyle='#222';x.beginPath();x.arc(hx+ex+p.face*3,hy-3,1.6,0,7);x.fill();x.fillStyle='#fff'}
  x.strokeStyle='#222';x.lineWidth=2;x.beginPath();x.arc(hx+p.face*2,hy+1,6.5,.1,Math.PI-.1);x.stroke();x.fillStyle='#fff';x.beginPath();x.arc(hx+p.face*2,hy+1,6.2,.15,Math.PI-.15);x.fill();
  const lx=p.x,ly=p.y-38;for(let i=0;i<3;i++){const a=Math.random()*6.28,r=18+Math.random()*30;bolt(lx+(Math.random()-.5)*10,ly+(Math.random()-.5)*30,lx+Math.cos(a)*r,ly+Math.sin(a)*r*1.3,5,12,'#111','#ff1744',4)}
  bolt(p.x-10,p.y-34,p.x-24,p.y-10,4,8,'#111','#ff5252',3);bolt(p.x+10,p.y-34,p.x+24,p.y-10,4,8,'#111','#ff5252',3);bolt(p.x,p.y-12,p.x+(Math.random()-.5)*30,p.y+4,3,8,'#111','#ff1744',3)}
 else{fig(p.x,p.y,{s:1,f:p.face,col:CH[0].col,col2:'#0004',hat:HATS[0],mv,scar:true});if(p.haki>=100){const lx=p.x,ly=p.y-38;for(let i=0;i<2;i++){const a=Math.random()*6.28,r=14+Math.random()*20;bolt(lx,ly+(Math.random()-.5)*30,lx+Math.cos(a)*r,ly+Math.sin(a)*r*1.4,4,8,'#111','#ff1744',3)}}}
 x.restore()}
/* ===== ATTACK SPEED, HERO STARS, AWAKENING, CLAN RAID ===== */
function atkCD(C){let r=C.rate*1.5;if(p.g5>0)r*=.65;if(p.oc>0)r*=.55;r/=(p.as||1);return Math.max(4,Math.round(r))}
const STC=[4,8,14,24];
function starOf(i){return SOC.stars[i]||1}
function starUp(i){const st=starOf(i);if(st>=5)return;const need=STC[st-1];if((SOC.shards[i]||0)<need)return;SOC.shards[i]-=need;SOC.stars[i]=st+1;socSave();toasts.push({n:CH[i].n+' ★'+(st+1),d:'+8% damage, +6% HP per star',l:220,ic:'⭐'});sfx(800,.3,'sine',.07,500)}
function shardCost(i){return Math.max(60,Math.round((CH[i].price||250)*.3))}
function buyShards(i){const c=shardCost(i);if(SOC.pearls<c)return;SOC.pearls-=c;SOC.shards[i]=(SOC.shards[i]||0)+5;socSave()}
const AWAKENING_SUFFIX=['SUN GOD','INFERNO EMPEROR','ABSOLUTE ZERO','THUNDER DEITY','PHANTOM ACE','NOVA BORN','TITAN UNBOUND','VOID REAPER','PLAGUE SOVEREIGN','TIDAL EMPRESS','CRIMSON TEMPEST','ETERNAL MOMENT'];
function awakeningTitle(i){const C=CH[i]||CH[0];return C.n.toUpperCase()+' · '+AWAKENING_SUFFIX[i%AWAKENING_SUFFIX.length]}
function awakeningPerk(C){return C.type==='stretch'?'Titan Reach · +8% damage':C.type==='slash'?'Flash Tempo · +8% attack speed':C.type==='smash'?'Iron Resolve · +5% damage resistance':'Arcane Flow · +15% Haki gain and +5% critical chance'}
function awakeningSkillName(type){return type==='stretch'?'Titan Breaker':type==='slash'?'Phantom Cross':type==='smash'?'Worldsplitter':'Arcane Barrage'}
function awakenCost(i){return 800+(CH[i].price||300)}
function awaken(i){if(starOf(i)<5||SOC.awk[i]||SOC.pearls<awakenCost(i))return;SOC.pearls-=awakenCost(i);SOC.awk[i]=1;socSave();toasts.push({n:awakeningTitle(i)+' AWAKENED!',d:'Unique form unlocked · '+awakeningPerk(CH[i]),l:300,ic:'✨'});sfx(600,.5,'sine',.08,700)}
let stPage=0;
function drawStars(){const ids=[];for(let i=0;i<CH.length;i++)if(heroOwned(i))ids.push(i);ids.sort((a,b)=>(starOf(b)-starOf(a))||(a-b));const per=5,pages=Math.max(1,Math.ceil(ids.length/per));if(stPage>=pages)stPage=pages-1;
 tx('AWAKENING FOR ALL '+CH.length+' HEROES · 5 stars + pearls unlock a unique form, aura and class passive.',W/2,102,12,'#90a4ae','center',false);
 ids.slice(stPage*per,stPage*per+per).forEach((i,k)=>{const C=CH[i],st=starOf(i),Y=116+k*64,aw=!!SOC.awk[i],need=st<5?STC[st-1]:0,sh=SOC.shards[i]||0;rr(14,Y,W-28,58,10,'#10243f',aw?'#ffd23f':'#fff3',aw?3:2);fig(46,Y+54,{s:.55,f:1,col:C.col,hat:HATS[i],mv:0});
  tx(C.n,86,Y+16,15,aw?'#ffd23f':'#fff','left');tx('★'.repeat(st)+'☆'.repeat(5-st)+(aw?'  ✦ '+awakeningTitle(i):''),86,Y+38,aw?11:15,'#ffd23f','left',false);
  tx('+'+(8*(st-1))+'% dmg · +'+(6*(st-1))+'% HP'+(aw?' · '+awakeningPerk(C):''),340,Y+16,11,'#9be79b','left',false);
  if(st<5){rr(340,Y+32,220,12,6,'#0008');rr(340,Y+32,220*Math.min(1,sh/need),12,6,sh>=need?'#4caf50':'#7e57c2');tx('Shards '+sh+'/'+need,450,Y+38,10,'#fff','center',false)}else tx(aw?'MAX':'Ready to awaken',450,Y+38,12,'#ffd23f','center',false);
  btn(590,Y+8,130,42,st>=5?'MAX ★':'STAR UP',()=>starUp(i),st<5&&sh>=need?'#2e9e4f':'#555',13);btn(728,Y+8,150,42,'+5 SHARDS 🦪'+shardCost(i),()=>buyShards(i),SOC.pearls>=shardCost(i)&&st<5?'#7e57c2':'#555',12);
  btn(886,Y+8,190,42,aw?'AWAKENED ✦':st<5?'Need 5★':'AWAKEN 🦪'+awakenCost(i),()=>awaken(i),(!aw&&st>=5&&SOC.pearls>=awakenCost(i))?'#e3353a':'#555',12)});
 btn(14,458,70,34,'◀',()=>{stPage=Math.max(0,stPage-1)},'#37474f',16);btn(W-84,458,70,34,'▶',()=>{stPage=Math.min(pages-1,stPage+1)},'#37474f',16);tx((stPage+1)+'/'+pages,W/2,475,13,'#90a4ae','center',false)}
/* clan raid */
let raidMode=false,raidT=0,raidDmg=0;
const RAIDB=[['Kraken King','🦑','#006064'],['Storm Tyrant','🌩️','#512da8'],['Magma Colossus','🌋','#bf360c'],['Frost Leviathan','🐋','#0277bd'],['Void Reaper','💀','#311b92'],['Sky Dragon','🐉','#2e7d32'],['Shadow Emperor','👑','#37474f'],['Abyss Titan','🗿','#263238']];
const RAID_D=16000;
function raidNew(){if(!SOC.clan)return;const my=SOC.clan.mem.slice(0,14).map(i=>NP[i]),W0=Math.min(55,10+SOC.cLv*2+Math.floor(mlv(ch)/2)),bi=Math.floor(Date.now()/259200000)%RAIDB.length,seed=Date.now()%100000,pw=Math.pow(W0/20,1.3);
 const myL=my.map(pl=>{const r=mulberry32(seed+pl.id*17);return{id:pl.id,s:Math.round(RAID_D*pw*(.3+pl.lv/100*.9)/.75*(.85+r()*.3))}}),ai=myL.reduce((a,b)=>a+b.s,0);
 SOC.raid={start:Date.now(),dur:259200000,W:W0,bi,myL,aiTotal:ai,hpTotal:Math.round(ai/.75),you:0,att:3,attDay:dayKey(),done:false,def:false,claimed:false,best:0};socSave()}
function raidSt(){const r=SOC.raid,pr=Math.min(1,(Date.now()-r.start)/r.dur),left=Math.max(0,r.hpTotal-r.aiTotal*pr-r.you-(r.ally||0));if(left<=0&&!r.done){r.done=true;r.def=true;socSave()}if(pr>=1&&!r.done){r.done=true;socSave()}return{pr,left}}
function raidStart(){const r=SOC.raid;if(!r||r.claimed||r.done)return;if(r.attDay!==dayKey()){r.attDay=dayKey();r.att=3}if(r.att<=0)return;r.att--;socSave();raidMode=true;raidT=0;raidDmg=0;socMsg='';newGame(ch);wave=r.W;p.ber=Math.min(400000,waveReward(r.W)*8);smartBuy();boss=true;bossSpawned=false;spawnLeft=0;en=[];spawn();const b=en[en.length-1];b.raid=true;b.name=RAIDB[r.bi][0];b.hp=b.max=1e9;b.s=2.1;b.col=RAIDB[r.bi][2];b.bt=r.bi%3;raidAlly=0;mkAllies();state='play';ctl.style.display='block'}
function raidFinish(died){const r=SOC.raid;raidMode=false;ctl.style.display='none';if(r){const d=Math.round(raidDmg);r.you+=d;r.ally=(r.ally||0)+Math.round(raidAlly);r.best=Math.max(r.best||0,d);const pe=Math.floor(d/400);SOC.pearls+=pe;socSave();socMsg=(died?'You fell! ':'Time is up! ')+'You: '+d.toLocaleString()+' · Squad: '+Math.round(raidAlly).toLocaleString()+'  (+'+pe+' 🦪)'}allies=[];state='social';socTab='raid';raidT=0;chatEvent('war',0)}
function raidClaim(){const r=SOC.raid;if(!r||!r.done||r.claimed)return;const sh=r.you/r.hpTotal;r.claimed=true;let pe=100+Math.round(sh*600),msg=[];SOC.pearls+=pe;msg.push(pe+' 🦪');
 if(sh>=.02){SOC.tk.w++;msg.push('Wooden token')}if(sh>=.06){SOC.tk.s++;msg.push('Silver token')}if(sh>=.15){SOC.tk.g++;msg.push('Golden token')}if(sh>=.3){SOC.tk.m++;msg.push('Mythic token')}
 if(r.def){SOC.tk.g++;SOC.tix=(SOC.tix||0)+2;const id=Math.floor(Math.random()*8)*48+Math.floor(Math.random()*8)*6+Math.min(5,Math.floor(r.W/10));vAdd(id,1,true);msg.push('Golden token, 2 tickets, '+ITM[id].n);clanXP(300)}else clanXP(120);
 socSave();toasts.push({n:'Raid rewards',d:msg.join(' · '),l:320,ic:'🎁'});SOC.raidMsg='Claimed: '+msg.join(' · ')}
function drawRaid(){const c=SOC.clan;if(!c){tx('Join a clan to fight raid bosses together',W/2,200,22,'#ffd23f');btn(W/2-110,250,220,50,'GO TO CLAN',()=>{socTab='clan'},'#2e9e4f',18);return}
 const r=SOC.raid;if(!r||r.claimed){tx('No active raid',W/2,110,28);if(SOC.raidMsg)tx(SOC.raidMsg,W/2,150,14,'#9be79b','center',false);tx('Your clan fights one huge boss together for 3 days. NPC clanmates deal damage over time, you add yours in battle.',W/2,200,13,'#90a4ae','center',false);btn(W/2-150,260,300,60,'START NEW RAID',raidNew,'#e3353a',22);return}
 const st=raidSt(),B=RAIDB[r.bi],tl=Math.max(0,r.start+r.dur-Date.now());
 rr(14,58,W-28,100,14,'#10243f',B[2],4);tx(B[1],70,108,56,'#fff','center',false);tx(B[0]+'  ·  Lv '+r.W,130,84,26,'#ffd23f','left');tx(r.done?(r.def?'DEFEATED!':'The boss escaped...'):'Time left: '+leftTxt(tl),130,114,15,r.done?(r.def?'#69f0ae':'#ff8a80'):'#dfe9f5','left',false);
 rr(130,128,820,18,9,'#0008');rr(130,128,820*(st.left/r.hpTotal),18,9,'#e53935');tx(Math.round(st.left).toLocaleString()+' / '+r.hpTotal.toLocaleString()+' HP',540,137,12,'#fff','center',false);
 tx('Squad (live clanmates): '+Math.round(r.ally||0).toLocaleString()+'  ·  Your damage: '+Math.round(r.you).toLocaleString()+'  ('+(r.you/r.hpTotal*100).toFixed(1)+'% of boss) · best attempt '+Math.round(r.best||0).toLocaleString(),14,176,14,'#9be79b','left',false);
 const rows=r.myL.map(o=>({n:NP[o.id].name,s:o.s*st.pr,me:0}));rows.push({n:SOC.name+' (you)',s:r.you,me:1});rows.sort((a,b)=>b.s-a.s);
 rows.slice(0,7).forEach((o,i)=>{const Y=196+i*28;rr(14,Y,560,24,8,o.me?'#3a2a00':'#10243f',o.me?'#ffd23f':null,2);tx((i+1)+'. '+o.n.slice(0,22),26,Y+12,13,o.me?'#ffd23f':'#dfe9f5','left',false);tx(Math.round(o.s).toLocaleString(),560,Y+12,13,'#fff','right',false)});
 if(r.attDay!==dayKey()){r.attDay=dayKey();r.att=3}
 tx('Attempts today: '+r.att+'/3',W-250,214,16,'#ffd23f');tx('90 s fight with a starter kit + 3 clanmates',W-250,236,11,'#90a4ae','center',false);
 btn(W-420,256,340,56,r.done?'RAID OVER':r.att>0?'⚔ FIGHT THE RAID BOSS':'NO ATTEMPTS LEFT',raidStart,!r.done&&r.att>0?'#e3353a':'#555',17);
 btn(W-420,324,340,56,r.done?'CLAIM REWARDS':'Rewards at the end',raidClaim,r.done?'#2e9e4f':'#555',17);if(socMsg)tx(socMsg,W-250,400,12,'#ffeb3b','center',false);tx('Squad: '+raidSquad().map(i=>NP[i].name.slice(0,10)).join(', '),W-250,424,12,'#9be79b','center',false);
 tx('Rewards: tokens by your share (2%, 6%, 15%, 30%), big bonus if the boss is defeated',W/2,468,11,'#78909c','center',false)}

/* ===== DIAGNOSTICS, ERROR LOG, SAVE BACKUP ===== */
const VER='3.2 CAPTAINS LOG UPDATE',SAVEKEYS=['glb_acb','glb_ach','glb_apt','glb_ash','glb_auto','glb_best','glb_bot','glb_brbest','glb_cs','glb_dif','glb_endbest','glb_fps','glb_lh','glb_mast','glb_music','glb_perm','glb_shk','glb_vib','glb_mute','glb_q','glb_sfps','glb_social'];
let ERRLOG=[],resetArm=0,diagMsg='';
function logErr(src,msg){try{ERRLOG.push({t:Date.now(),c:'E'+String(ERRLOG.length+1).padStart(2,'0'),s:src,m:String(msg).slice(0,100)});if(ERRLOG.length>30)ERRLOG.shift();if(ERRLOG.length<=3)toasts.push({n:'Error logged ('+ERRLOG[ERRLOG.length-1].c+')',d:'See the ⚙ Diagnostics screen on the title',l:200,ic:'⚠️'})}catch(e){}}
addEventListener('error',e=>logErr('window',(e&&e.message)||'error'));addEventListener('unhandledrejection',e=>logErr('promise',e&&e.reason));
function saveCode(){const o={};SAVEKEYS.forEach(k=>{const v=localStorage.getItem(k);if(v!=null)o[k]=v});return btoa(unescape(encodeURIComponent(JSON.stringify(o))))}
function exportSave(){const code=saveCode();try{if(navigator.clipboard&&navigator.clipboard.writeText){navigator.clipboard.writeText(code).then(()=>{diagMsg='Save code copied to clipboard ('+code.length+' chars)'},()=>{prompt('Copy your save code:',code)})}else prompt('Copy your save code:',code)}catch(e){try{prompt('Copy your save code:',code)}catch(e2){}}diagMsg='Save code ready ('+code.length+' chars)'}
function importSave(){let c=null;try{c=prompt('Paste your save code:')}catch(e){}if(!c)return;try{const o=JSON.parse(decodeURIComponent(escape(atob(c.trim()))));let n=0;SAVEKEYS.forEach(k=>{if(o[k]!=null){localStorage.setItem(k,o[k]);n++}});if(!n)throw new Error('empty');diagMsg='Imported '+n+' items, reloading...';setTimeout(()=>{try{location.reload()}catch(e){}},600)}catch(e){diagMsg='Invalid save code'}}
function resetSave(){if(Date.now()-resetArm<4000){SAVEKEYS.forEach(k=>{try{localStorage.removeItem(k)}catch(e){}});diagMsg='All data erased, reloading...';setTimeout(()=>{try{location.reload()}catch(e){}},600)}else{resetArm=Date.now();diagMsg='Tap RESET again within 4 seconds to erase EVERYTHING'}}
function drawDiag(){x.fillStyle='#0b1426';x.fillRect(0,0,W,H);tx('⚙ DIAGNOSTICS',W/2,34,30,'#ffd23f');
 let sz=0;SAVEKEYS.forEach(k=>{const v=localStorage.getItem(k);if(v)sz+=v.length});const fps=Math.round(1000/Math.max(10,drAvg));
 const rows=[['Version',VER],['Graphics',QL.n+' (render x'+RK.toFixed(2)+')'],['FPS Mode',fpsLabel()+' (~'+fps+' fps)'],['Save size',(sz/1024).toFixed(1)+' KB'],['Heroes owned',CH.filter((c,i)=>heroOwned(i)).length+' / '+CH.length],['Pets owned',PN.filter((n,i)=>petOwned(i)).length+' / '+PN.length],['Vault items',Object.values(SOC.vault).reduce((a,b)=>a+b,0)+''],['Pearls',SOC.pearls+''],['Errors logged',ERRLOG.length+'']];
 rows.forEach((r,i)=>{const Y=70+i*30;rr(20,Y,420,26,8,'#10243f');tx(r[0],34,Y+13,14,'#9ad','left',false);tx(r[1],424,Y+13,14,'#fff','right',false)});
 tx('Error log',640,76,16,'#ffd23f');if(!ERRLOG.length)tx('No errors. All good!',640,110,14,'#9be79b','center',false);ERRLOG.slice(-8).reverse().forEach((e,i)=>{const Y=92+i*34;rr(470,Y,610,30,8,'#2a1414');tx(e.c+' ['+e.s+']',482,Y+15,12,'#ff8a80','left',false);tx(e.m.slice(0,62),580,Y+15,11,'#dfe9f5','left',false)});
 btn(20,350,200,44,'COPY SAVE CODE',exportSave,'#00897b',14);btn(230,350,210,44,'IMPORT SAVE CODE',importSave,'#455a8c',14);btn(470,350,150,44,'FPS: '+fpsLabel(),cycleFPS,'#455a8c',12);btn(630,350,150,44,'HUD FPS: '+(SHOW_FPS?'ON':'OFF'),()=>{SHOW_FPS=!SHOW_FPS;localStorage.setItem('glb_sfps',SHOW_FPS?'1':'0')},SHOW_FPS?'#2e9e4f':'#37474f',12);btn(790,350,140,44,'CLEAR LOG',()=>{ERRLOG=[];diagMsg='Log cleared'},'#37474f',12);btn(940,350,140,44,Date.now()-resetArm<4000?'CONFIRM!':'RESET SAVE',resetSave,Date.now()-resetArm<4000?'#e53935':'#7a1f1f',12);
 if(diagMsg)tx(diagMsg,W/2,414,14,'#ffeb3b');btn(W/2-100,436,200,50,'BACK',()=>{state='title'},'#37474f',20)}
/* ===== LIVE CLANMATE ALLIES IN RAIDS ===== */
let allies=[],raidAlly=0;
const ALLYSAY={friendly:["Let's go team!","I got you!","Nice hit!"],troll:['Too slow lol','Watch me carry','Skill issue boss'],vet:['Watch the dash','Break the shield','Stay mobile'],newbie:['Is this safe?','He is huge!','I will try!'],grinder:['DPS check!','Focus the boss','Optimizing...'],meme:['BONK','Sheesh','This boss is mid 💀'],chill:['chill, we got this','nice and easy','vibes']};
function raidSquad(){if(!SOC.clan)return[];const on=SOC.clan.mem.filter(i=>isOnline(NP[i])),off=SOC.clan.mem.filter(i=>!isOnline(NP[i]));return on.concat(off).slice(0,3)}
function mkAllies(){allies=[];raidSquad().forEach((id,k)=>{const pl=NP[id];allies.push({id,pl,hero:pl.hero,x:Math.max(30,Math.min(W-30,p.x+(k-1)*110)),y:G,face:1,hp:300+pl.lv*4,max:300+pl.lv*4,cd:40+k*12,down:0,say:200+k*150,flash:0,tr:null,k})});
 allies.forEach(a=>texts.push({x:a.x,y:a.y-100,s:a.pl.name.slice(0,12)+' joins!',l:80,z:14,col:'#9be79b'}))}
function dmgAlly(e,d,dir){const npcDamage=Math.max(1000,Math.min(GAME_STAT_CAP,Number(d)||0));inAllyDmg=true;try{dmg(e,npcDamage,dir,false,{raw:true})}finally{inAllyDmg=false}}
function hurtAlly(a,d){if(a.down>0)return;d=Math.max(1,Math.min(GAME_STAT_CAP,Number(d)||0));a.hp-=d;a.flash=10;texts.push({x:a.x,y:a.y-85,s:'-'+fmtCombat(d),l:30,z:14,col:'#ff8a80'});if(a.hp<=0){a.hp=0;a.down=420;texts.push({x:a.x,y:a.y-100,s:'DOWN!',l:60,z:18,col:'#ff5252'})}}
const ALLY_AT=[{d:7,col:'#ffd7a8'},{d:8,col:'#ff7a18',pois:240},{d:6,col:'#8fe3ff',frz:150},{d:8,col:'#fff59d'},{d:9,col:'#ffcc80'},{d:10,col:'#e1bee7'},{d:6,col:'#cfd8dc',kb:12,shield:1},{d:9,col:'#b0bec5'},{d:6,col:'#aed581',pois:360},{d:6,col:'#81d4fa',kb:20},{d:8,col:'#ffcdd2'},{d:4,col:'#b2ebf2',slow:300},{d:10,col:'#ffcc80'},{d:9,col:'#c8e6c9'},{d:6,col:'#b39ddb',pull:1},{d:5,col:'#fff59d',heal:.35,shield:1}];
const aSay=(a,s,col)=>texts.push({x:a.x,y:a.y-105,s,l:70,z:14,col:col||PCOL[a.pl.pers]||'#fff'});
const aUnit=a=>{const pw=Math.pow((SOC.raid?SOC.raid.W:20)/20,.5),A=Math.round(CH[a.hero].rate*1.5);return RAID_D*.4*(.4+a.pl.lv/100*.8)*pw/(5400/A)};
const aInit=a=>{if(a.cb===undefined){a.cb=0;a.sp=0;a.ult=0;a.vy=0;a.rv=0;a.cbT=0;a.pot=1;a.mt=0;a.sh=0;a.ucd=300;a.role=(a.hero===15||(a.pl.pers==='friendly'&&a.hero%4===0))?'medic':(a.hero===6?'tank':'dps')}};
let allySpecial=a=>{const T=ALLY_AT[a.hero]||ALLY_AT[0],u=aUnit(a),C=CH[a.hero];a.sp=0;fx.push({x:a.x,y:a.y-38,l:20,ty:'ring',col:T.col,big:3});aSay(a,(C.sp||'SPECIAL')+'!',T.col);
 en.forEach(e=>{if(e.hp<=0||e.em>0)return;if(Math.abs(e.x-a.x)>(e.raid?560:380))return;dmgAlly(e,u*T.d*(e.raid?1:1.3),Math.sign(e.x-a.x)||1);if(!e.raid){if(T.pois)e.pois=Math.max(e.pois||0,T.pois);if(T.frz)e.frz=Math.max(e.frz||0,T.frz);if(T.slow)e.slow=Math.max(e.slow||0,T.slow);if(T.kb)e.kb=(Math.sign(e.x-a.x)||1)*T.kb;if(T.pull)e.x+=(a.x-e.x)*.6}fx.push({x:e.x,y:e.y-40,l:14,ty:'star',col:T.col})});
 if(T.heal){healP(p.maxhp*T.heal);allies.forEach(o=>{if(o.down<=0)o.hp=Math.min(o.max,o.hp+o.max*T.heal)})}if(T.shield){p.shield=true;allies.forEach(o=>{o.sh=300})}sfx(300,.3,'sawtooth',.06,200)};
let allyUlt=a=>{const T=ALLY_AT[a.hero]||ALLY_AT[0],u=aUnit(a);a.cb=0;a.sp=Math.max(0,a.sp-40);flash=Math.max(flash,8);flashC=T.col;shake=Math.max(shake,12);fx.push({x:a.x,y:a.y-38,l:20,ty:'ring',col:T.col,big:5});fx.push({x:a.x,y:a.y-38,l:20,ty:'ring',col:'#ffffff',big:3});
 en.forEach(e=>{if(e.hp<=0||e.em>0)return;dmgAlly(e,u*(e.raid?12:7),Math.sign(e.x-a.x)||1);fx.push({x:e.x,y:e.y-40,l:14,ty:'bolt',col:T.col})});for(let i=0;i<30;i++)parts.push({x:a.x,y:a.y-38,vx:(Math.random()-.5)*22,vy:(Math.random()-.5)*16,l:40,col:T.col});sfx(80,.6,'sawtooth',.1,100)};
function allyStep(){const bs=en.find(e=>e.raid);
 allies.forEach((a,k)=>{aInit(a);const C=CH[a.hero],ranged=C.type==='proj';if(a.flash>0)a.flash--;if(a.tr)a.tr.l--;if(a.sh>0)a.sh--;if(a.ucd>0)a.ucd--;if(a.cbT>0){a.cbT--;if(a.cbT===0)a.cb=0}
  if(a.down>0){a.down--;a.y=G;a.vy=0;a.cb=0;if(a.down===0){a.hp=a.max*.5;texts.push({x:a.x,y:a.y-90,s:'BACK!',l:40,z:16,col:'#88ff88'})}return}
  a.vy+=.7;a.y+=a.vy;if(a.y>=G){a.y=G;a.vy=0}
  if(a.ult>0){a.ult--;if(a.ult===0)allyUlt(a);return}
  const dn=allies.find(o=>o!==a&&o.down>1);let moveTo=null,busy=false;
  if(dn&&a.hp>a.max*.35&&Math.abs(dn.x-a.x)<460&&!allies.some(o=>o!==a&&o.down<=0&&o.helpFor===dn&&Math.abs(o.x-dn.x)<Math.abs(a.x-dn.x))){a.helpFor=dn;moveTo=dn.x;if(Math.abs(dn.x-a.x)<50){a.rv=(a.rv||0)+1;busy=true;if(a.rv%30===0)fx.push({x:dn.x,y:dn.y-20,l:12,ty:'ring',col:'#88ff88'});if(a.rv>=80){dn.down=1;a.rv=0;texts.push({x:dn.x,y:dn.y-80,s:'REVIVED!',l:50,z:16,col:'#88ff88'});aSay(a,'Got you!')}}}else{a.rv=0;a.helpFor=null}
  let dodgeX=null;hz.forEach(h=>{if(h.eo&&h.t<45&&Math.abs(h.x-a.x)<85)dodgeX=a.x<h.x?-1:1});
  bul.forEach(b=>{if(b.w&&a.y>=G-1&&Math.abs(b.x-a.x)<100&&Math.sign(b.vx)===Math.sign(a.x-b.x))a.vy=-11.5});
  if(bs&&bs.chg>0&&bs.chg<28&&Math.abs(bs.x-a.x)<260&&Math.sign(bs.dd||0)===Math.sign(a.x-bs.x)&&a.y>=G-1)a.vy=-12;
  let tg=null,bd=1e9;en.forEach(e=>{if(e.hp<=0||e.em>0)return;let sc=Math.abs(e.x-a.x);if(e.raid)sc+=(bs&&bs.shd>0?-120:80);else{if(Math.abs(e.x-a.x)>320)return;sc-=140;sc+=e.hp/e.max*60;if(e.ty==='gunner'||e.ty==='bomber')sc-=80}if(sc<bd){bd=sc;tg=e}});
  const want=ranged?235:74,home=p.x+(a.k-1)*95;let tx_=tg?tg.x-(Math.sign(tg.x-a.x)||1)*want:home;
  if(a.hp<a.max*.3&&a.role!=='tank'&&bs){tx_=bs.x<W/2?W-60:60;if(a.pot&&a.hp<a.max*.22){a.pot=0;a.hp=Math.min(a.max,a.hp+a.max*.45);aSay(a,'Potion!','#69f0ae')}}
  if(moveTo!==null)tx_=moveTo;if(dodgeX!==null)tx_=a.x+dodgeX*120;
  allies.forEach(o=>{if(o!==a&&o.down<=0&&Math.abs(o.x-a.x)<38)tx_+=(a.x<o.x?-40:40)});
  const spd=dodgeX!==null?6:3.4;a.x+=Math.max(-spd,Math.min(spd,(tx_-a.x)*.1));a.x=Math.max(20,Math.min(W-20,a.x));a.face=Math.sign((tg?tg.x:p.x)-a.x)||1;a.cd--;
  if(!busy&&tg&&a.cd<=0&&Math.abs(tg.x-a.x)<want+50){const u=aUnit(a),A=Math.round(C.rate*1.5);dmgAlly(tg,tg.raid?u:u*1.4,a.face);a.cd=Math.max(14,Math.round(A*(.9+Math.random()*.3)));a.cb++;a.cbT=130;a.sp=Math.min(100,a.sp+(tg.raid?4:5));
   if(ranged)a.tr={x1:a.x+a.face*20,y1:a.y-40,x2:tg.x,y2:tg.y-40*tg.s,l:6};else fx.push({x:tg.x,y:tg.y-40*tg.s,l:12,ty:'slash',col:C.acc,a:Math.random()*3});
   if(a.cb>=14&&a.sp>=40&&bs&&a.ucd<=0){a.ult=55;a.ucd=900;a.cbT=0;aSay(a,(ULTN[a.hero]||'FINISHER')+'!','#ff7be5');fx.push({x:a.x,y:a.y-38,l:20,ty:'ring',col:'#ff7be5',big:2})}else if(a.sp>=100){allySpecial(a)}}
  if(a.role==='medic'){a.mt++;if(a.mt>=540&&(p.hp<p.maxhp*.6||allies.some(o=>o.hp<o.max*.45&&o.down<=0))){a.mt=0;healP(p.maxhp*.18);allies.forEach(o=>{if(o.down<=0)o.hp=Math.min(o.max,o.hp+o.max*.2)});fx.push({x:a.x,y:a.y-38,l:20,ty:'ring',col:'#69f0ae',big:2});aSay(a,'Healing!','#69f0ae')}}
  if(bs&&t%(260+a.k*60)===a.k*25&&Math.abs(a.x-bs.x)<300){if(a.ult>0||a.sh>0)texts.push({x:a.x,y:a.y-85,s:'BLOCK',l:30,z:13,col:'#4fc3f7'});else if(a.y<G-25)texts.push({x:a.x,y:a.y-85,s:'DODGE!',l:30,z:13,col:'#fff59d'});else hurtAlly(a,50*wave*[.8,1,1.25,1.6,2.1][DIF]*1.2*(a.role==='tank'?.6:1))}
  a.say--;if(a.say<=0){a.say=600+Math.random()*500;aSay(a,rp(ALLYSAY[a.pl.pers]||ALLYSAY.friendly))}})}
function drawAllies(){if(!raidMode)return;allies.forEach(a=>{const C=CH[a.hero],T=ALLY_AT[a.hero]||ALLY_AT[0];x.save();if(a.down>0)x.globalAlpha=.35;
 if(a.tr&&a.tr.l>0){x.globalAlpha=.8;x.strokeStyle=C.acc;x.lineWidth=3;x.beginPath();x.moveTo(a.tr.x1,a.tr.y1);x.lineTo(a.tr.x2,a.tr.y2);x.stroke();x.globalAlpha=a.down>0?.35:1}
 if(a.ult>0)drawGlow(a.x,a.y-40,80+6*Math.sin(t*.4),T.col,.65);
 fig(a.x,a.y,{s:.95,f:a.face,col:C.col,hat:HATS[a.hero],mv:a.down>0?0:(Math.abs(a.x-p.x)>20&&t%20<10)});
 if(a.flash>0){x.fillStyle='rgba(255,255,255,'+(a.flash/10*.5)+')';x.beginPath();x.ellipse(a.x,a.y-38,16,40,0,0,7);x.fill()}
 if(a.sh>0){x.strokeStyle='rgba(79,195,247,.8)';x.lineWidth=3;x.beginPath();x.arc(a.x,a.y-38,34,0,7);x.stroke()}x.restore();
 tx((SOC.npcTag?'[NPC] ':'')+a.pl.name.slice(0,12),a.x,a.y-92,11,PCOL[a.pl.pers],'center');const bw=40;rr(a.x-bw/2,a.y-84,bw,5,2,'#0008');
 if(a.down>0){rr(a.x-bw/2,a.y-84,bw*Math.max(0,1-a.down/420),5,2,'#42a5f5');tx('💤',a.x,a.y-100,13,'#fff','center',false)}else{rr(a.x-bw/2,a.y-84,Math.max(1,bw*a.hp/a.max),5,2,a.hp/a.max>.5?'#66bb6a':'#ffa726');rr(a.x-bw/2,a.y-77,bw,3,1,'#0008');rr(a.x-bw/2,a.y-77,bw*Math.min(1,(a.sp||0)/100),3,1,'#b980ff');if((a.cb||0)>=3)tx('x'+a.cb,a.x+30,a.y-70,12,'#ffd23f','center',false)}})}
function ultStep(){const f=130-p.ult;p.ult--;p.vy=0;if(f>=52&&f<92)p.y=G-70*Math.min(1,(f-52)/16);else if(f>=92)p.y=G;p.inv=3;const C=CH[ch];
 if(f===6||f===18||f===30||f===42||f===50){const tg=en.filter(e=>e.hp>0&&!e._dead);if(tg.length){const e=tg[Math.floor(Math.random()*tg.length)],d=Math.sign(p.x-e.x)||1;p.x=Math.max(20,Math.min(W-20,e.x+d*55));p.y=G;p.face=-d;p.pd=-d;e.frz=40;
  fx.push({x:e.x,y:e.y-40*e.s,l:12,ty:'slash',col:C.acc,a:Math.random()*3.14});fx.push({x:e.x,y:e.y-40*e.s,l:12,ty:'slash',col:'#fff',a:Math.random()*3.14});dmg(e,e.ty==='boss'?22:45,-d);shake=12;flash=4;flashC='#fff'}}
 if(f===92){flash=22;flashC='#ffffff';shake=26;zm=1.12;fx.push({x:p.x,y:p.y-30,l:20,ty:'ring',col:C.acc,big:4});fx.push({x:p.x,y:p.y-30,l:20,ty:'ring',col:'#fff',big:2.5});
  en.forEach(e=>{if(!e._dead){dmg(e,e.ty==='boss'?90:150,Math.sign(e.x-p.x)||1);e.kb*=2}});for(let i=0;i<50;i++)parts.push({x:p.x,y:p.y-30,vx:(Math.random()-.5)*26,vy:-Math.random()*14,l:45,col:C.acc});sfx(50,.8,'sawtooth',.14,-20)}
 compact(en,e=>e.hp>0);
 for(let i=0;i<parts.length;i++){const q=parts[i];q.x+=q.vx;q.y+=q.vy;q.vy+=.3;q.l--}compact(parts,q=>q.l>0);
 for(let i=0;i<texts.length;i++){texts[i].y-=1;texts[i].l--}compact(texts,q=>q.l>0);
 if(flash>0)flash--;for(let i=0;i<fx.length;i++)fx[i].l--;compact(fx,q=>q.l>0);
 if(p.ult===0){combo=0;comboT=0;p.inv=40}}
function hurt(d){p.wHit=1;if(p.shield){p.shield=false;p.inv=50;fx.push({x:p.x,y:p.y-35,l:16,ty:'ring',col:'#4fc3f7'});texts.push({x:p.x,y:p.y-90,s:'BLOCKED!',l:40,z:18,col:'#4fc3f7'});sfx(600,.2,'sine',.06,200);return}
 if(p.guardT>0){const pw_=(has('guardian')?16:10)+(p.parryb||0);if(p.guardT<=pw_){en.forEach(e=>{if(Math.abs(e.x-p.x)<150){e.frz=50;e.kb=(Math.sign(e.x-p.x)||1)*14}});compact(bul,b=>Math.abs(b.x-p.x)>160);p.haki=Math.min(100,p.haki+20);p.inv=25;fx.push({x:p.x,y:p.y-35,l:18,ty:'ring',col:'#ffd23f',big:1.5});texts.push({x:p.x,y:p.y-90,s:'PARRY!',l:45,z:24,col:'#ffd23f'});shake=8;hs=6;sfx(900,.2,'triangle',.08,300);ach('parry');return}texts.push({x:p.x,y:p.y-90,s:'GUARD',l:30,z:14,col:'#90caf9'});sfx(300,.1,'square',.05,-100);d*=has('guardian')?.15:((p.G&&p.G.guard)||.3)}
 p.rev=0;d*=(1-Math.min(.8,(p.armor||0)+(p.G?p.G.arm:0)))*(p.bf&&p.bf.iron>0?.65:1)*[.8,1,1.25,1.6,2.1][DIF]*(has('ironskin')?.85:1)*(ev==='fury'?1.3:1);d=Math.max(1,Math.min(GAME_STAT_CAP,d));if(p.guardT===0)p.dmgW=true;if(has('lastlight')&&!p.ll&&p.hp-d<=0){p.ll=true;d=Math.max(0,p.hp-1);texts.push({x:p.x,y:p.y-110,s:'LAST LIGHT!',l:60,z:22,col:'#fff59d'})}p.hp-=d;if((p.G&&p.G.thorn)||p.thornb||has('seascale'))thornHit(d);p.inv=45;shake=8;if(p.guardT===0)combo=0;burst(p.x,p.y-30,'#f33',10);sfx(100,.2,'sawtooth',.07,-50)}
/* drawing helpers */
function rr(X,Y,w,h,r,f,s,lw=2){x.beginPath();x.roundRect(X,Y,w,h,r);if(f){x.fillStyle=f;x.fill()}if(s){x.strokeStyle=s;x.lineWidth=lw;x.stroke()}}
function tx(s,X,Y,sz=18,col='#fff',al='center',st=true){s=String(s);const sc=RK>1?Math.min(2,Math.ceil(RK*2)/2):1,key=s+'\u0001'+sz+'\u0001'+col+'\u0001'+al+'\u0001'+(st?1:0)+'\u0001'+sc;let e=TXC.get(key);
 if(!e){const f='bold '+sz+'px "Trebuchet MS",sans-serif';TXM.font=f;const w=Math.ceil(TXM.measureText(s).width),lw=Math.max(3,sz/6),pad=Math.ceil(lw+3),cw=w+pad*2,ch=Math.ceil(sz*1.5)+pad*2,cv=document.createElement('canvas');cv.width=Math.max(1,Math.ceil(cw*sc));cv.height=Math.max(1,Math.ceil(ch*sc));const g=cv.getContext('2d');g.scale(sc,sc);g.font=f;g.textAlign='left';g.textBaseline='middle';if(st){g.lineWidth=lw;g.strokeStyle='#0a1a2fcc';g.strokeText(s,pad,ch/2)}g.fillStyle=col;g.fillText(s,pad,ch/2);e={cv,ox:al==='center'?pad+w/2:al==='right'?pad+w:pad,oy:ch/2,w:cw,h:ch};TXC.set(key,e);if(TXC.size>600)TXC.delete(TXC.keys().next().value)}
 x.drawImage(e.cv,X-e.ox,Y-e.oy,e.w,e.h)}
function btn(X,Y,w,h,label,fn,col='#e3353a',sz=22){const hov=false;rr(X,Y+4,w,h,14,'#0006');rr(X,Y,w,h,14,col,'#fff',3);tx(label,X+w/2,Y+h/2,sz);bt.push({X,Y,w,h,fn})}
function bg(){const IS=gMode==='xmas'?{n:'Winterfront Island',sky:['#0d3157','#b9e5ff'],sea:['#246b9b','#0b3559'],deck:['#b8d8e8','#e8f7ff'],deco:3}:ISL[isI()],tint=IS.sky;const g=x.createLinearGradient(0,0,0,300);g.addColorStop(0,tint[0]);g.addColorStop(1,tint[1]);x.fillStyle=g;x.fillRect(0,0,W,H);
 x.fillStyle='#fff9';x.beginPath();x.arc(740+OX,110,38,0,7);x.fill();
 x.fillStyle='#ffffff77';for(let i=0;i<7;i++){const cx=(i*230+t*.25)%(W+250)-120;x.beginPath();x.arc(cx,70+i*16,30,0,7);x.arc(cx+30,76+i*16,24,0,7);x.arc(cx-28,80+i*16,20,0,7);x.fill()}
 x.save();x.translate(OX,0);decor(IS.deco);x.restore();
 const sg=x.createLinearGradient(0,300,0,G);sg.addColorStop(0,IS.sea[0]);sg.addColorStop(1,IS.sea[1]);x.fillStyle=sg;x.fillRect(0,300,W,G-300);
 x.strokeStyle='#ffffff55';x.lineWidth=2;for(let r=0;r<4;r++){x.beginPath();for(let i=0;i<=W;i+=15){const yy=312+r*24+Math.sin((i+t*(1+r*.4))*.03)*4;i?x.lineTo(i,yy):x.moveTo(i,yy)}x.stroke()}if(gMode==='xmas'){for(let i=0;i<58;i++){const sx=(i*173+t*(.18+i%3*.06))%W,sy=(i*89+t*(.45+i%4*.12))%G;x.fillStyle='rgba(240,250,255,.72)';x.fillRect(sx,sy,2,5)}}
 x.save();x.translate(W-900,0);x.fillStyle='#5d3a1a';x.fillRect(830,120,12,G-120);x.fillStyle='#f5f0e0';x.beginPath();x.moveTo(842,130);x.lineTo(900,200);x.lineTo(842,260);x.fill();x.fillStyle='#222';x.beginPath();x.arc(868,196,10,0,7);x.fill();x.restore();
 x.fillStyle=IS.deck[0];x.fillRect(0,G,W,H-G);x.fillStyle=IS.deck[1];x.fillRect(0,G,W,8);x.fillStyle='#6e4520';for(let i=0;i<W;i+=70)x.fillRect(i,G+8,2,H-G);x.fillRect(0,G+38,W,2);
 x.fillStyle='#5d3a1a';x.fillRect(0,G-26,W,5);for(let i=10;i<W;i+=90)x.fillRect(i,G-26,6,26);
 if((wave-1)%3===2){x.fillStyle='rgba(0,0,40,.22)';x.fillRect(0,0,W,H);x.strokeStyle='rgba(200,220,255,.45)';x.lineWidth=1.5;for(let i=0;i<80;i++){const rx=(i*83+t*3)%(W+60)-30,ry=(i*47+t*14)%H;x.beginPath();x.moveTo(rx,ry);x.lineTo(rx-5,ry+16);x.stroke()}if(t%300<4){x.fillStyle='rgba(255,255,255,.35)';x.fillRect(0,0,W,H)}}}
function fig(px,py,o){x.save();x.translate(px,py);if(o.rot)x.rotate(o.rot);x.scale(o.s*o.f,o.s);const sw=o.mv?Math.sin(t*.35)*6:0,bob=o.mv?Math.abs(Math.sin(t*.35))*-2:0;
 x.fillStyle='#222';x.fillRect(-9+sw,-15,8,15);x.fillRect(1-sw,-15,8,15);
 x.translate(0,bob);x.fillStyle=o.col;x.fillRect(-11,-46,22,32);x.fillStyle=o.col2||'#0003';x.fillRect(-11,-26,22,4);
 x.fillStyle='#ffd7a8';x.fillRect(-15,-44,5,18);x.fillRect(10,-44,5,18);x.beginPath();x.arc(0,-56,11,0,7);x.fill();
 x.fillStyle='#222';x.fillRect(3,-58,3,3);if(o.scar){x.fillStyle='#b33';x.fillRect(-6,-54,2,8)}
 const h=o.hat;if(h==='straw'){x.fillStyle='#f2c94c';x.fillRect(-20,-63,40,5);x.beginPath();x.arc(0,-63,11,Math.PI,0);x.fill();x.fillStyle='#c0392b';x.fillRect(-11,-65,22,3)}
 else if(h==='bolt'){x.fillStyle='#ffeb3b';for(let i=-2;i<=2;i++){x.beginPath();x.moveTo(i*5-4,-64);x.lineTo(i*6+(i%2?4:-4),-78-(i%2?6:0));x.lineTo(i*5+4,-64);x.fill()}}
 else if(h==='helm'){x.fillStyle='#90a4ae';x.fillRect(-12,-70,24,14);x.fillStyle='#cfd8dc';x.fillRect(-12,-60,24,4);x.fillStyle='#c62828';x.fillRect(-2,-78,4,10)}
 else if(h==='mask'){x.fillStyle='#212121';x.fillRect(-11,-66,22,6);x.fillRect(-11,-52,22,7);x.fillStyle='#b71c1c';x.fillRect(-14,-48,28,4)}
 else if(h==='witch'){x.fillStyle='#4a148c';x.fillRect(-20,-63,40,4);x.beginPath();x.moveTo(-10,-63);x.lineTo(2,-92);x.lineTo(10,-63);x.fill();x.fillStyle='#ffd54f';x.fillRect(-10,-66,20,3)}
 else if(h==='tide'){x.fillStyle='#4fc3f7';x.beginPath();x.moveTo(-10,-64);x.lineTo(-4,-82);x.lineTo(2,-66);x.lineTo(8,-80);x.lineTo(12,-64);x.fill()}
 else if(h==='goggles'){x.fillStyle='#8d6e63';x.fillRect(-12,-62,24,6);x.fillStyle='#80deea';x.fillRect(-9,-60,7,5);x.fillRect(2,-60,7,5)}
 else if(h==='halo'){x.strokeStyle='#ffe082';x.lineWidth=3;x.beginPath();x.ellipse(0,-76,13,4,0,0,7);x.stroke();x.fillStyle='#00838f';x.fillRect(-11,-66,22,5)}
 else if(h==='horns'){x.fillStyle='#fff';x.beginPath();x.moveTo(-10,-64);x.lineTo(-16,-82);x.lineTo(-4,-66);x.fill();x.beginPath();x.moveTo(10,-64);x.lineTo(16,-82);x.lineTo(4,-66);x.fill();x.fillStyle='#b71c1c';x.fillRect(-11,-66,22,4)}
 else if(h==='arrow'){x.fillStyle='#2e7d32';x.beginPath();x.moveTo(-12,-64);x.lineTo(0,-76);x.lineTo(12,-64);x.fill();x.fillStyle='#fff';x.fillRect(6,-80,3,16);x.fillStyle='#ef5350';x.fillRect(6,-84,3,6)}
 else if(h==='crown'){x.fillStyle='#ffd54f';x.beginPath();x.moveTo(-11,-64);x.lineTo(-11,-76);x.lineTo(-5,-69);x.lineTo(0,-78);x.lineTo(5,-69);x.lineTo(11,-76);x.lineTo(11,-64);x.fill();x.fillStyle='#7e57c2';x.fillRect(-2,-72,4,4)}
 else if(h==='spike'){x.fillStyle='#ffca28';for(let i=-2;i<=2;i++){x.beginPath();x.moveTo(i*5-3,-64);x.lineTo(i*5,-80-(2-Math.abs(i))*4);x.lineTo(i*5+3,-64);x.fill()}x.fillStyle='#e53935';x.fillRect(-11,-64,22,3)}
 else if(h==='star'){x.fillStyle='#e1bee7';x.beginPath();for(let i=0;i<10;i++){const r=i%2?5:12,a=-Math.PI/2+i*Math.PI/5;const px=Math.cos(a)*r,py=-72+Math.sin(a)*r;i?x.lineTo(px,py):x.moveTo(px,py)}x.closePath();x.fill();x.fillStyle='#5e35b1';x.fillRect(-11,-64,22,4)}
 else if(h==='cow'){x.fillStyle='#5d4037';x.fillRect(-21,-63,42,4);x.beginPath();x.moveTo(-10,-63);x.lineTo(-8,-77);x.lineTo(8,-77);x.lineTo(10,-63);x.fill();x.fillStyle='#ffcc80';x.fillRect(-10,-66,20,3)}
 else if(h==='fire'){x.fillStyle='#ff5722';for(let i=-2;i<=2;i++){x.beginPath();x.moveTo(i*5-4,-64);x.lineTo(i*5,-80-Math.abs(i)*-3-Math.sin(t*.3+i)*4);x.lineTo(i*5+4,-64);x.fill()}}
 else if(h==='ice'){x.fillStyle='#e1f5fe';x.fillRect(-11,-68,22,8);x.fillStyle='#1565c0';x.fillRect(-11,-60,22,3)}
 else if(h==='navy'){x.fillStyle='#fff';x.fillRect(-13,-69,26,9);x.fillStyle='#1a3c8c';x.fillRect(-11,-62,22,3)}
 else if(h==='cap'){x.fillStyle='#fff';x.fillRect(-15,-72,30,12);x.fillStyle='#c9a227';x.fillRect(-15,-62,30,3)}
 else if(h==='bandana'){x.fillStyle='#2e8b57';x.fillRect(-11,-66,22,6)}else if(h==='hood'){x.fillStyle='#4e342e';x.fillRect(-12,-68,24,10)}
 x.restore()}
function drawPlayer(){const C=CH[ch];if(p.guardT>0){x.strokeStyle=p.guardT<=10?'#ffd23f':C.acc;x.lineWidth=6;x.beginPath();x.arc(p.x,p.y-35,44,p.face>0?-1.2:Math.PI-1.2,p.face>0?1.2:Math.PI+1.2);x.stroke()}
 if(p.shield){x.strokeStyle='rgba(79,195,247,.85)';x.lineWidth=3;x.fillStyle='rgba(79,195,247,.15)';x.beginPath();x.arc(p.x,p.y-35,46,0,7);x.fill();x.stroke()}
 if(p.inv%6>=3&&p.dash===0&&p.ult===0)return;
 if(p.ult>0){x.fillStyle='rgba(255,255,255,'+(.15+.1*Math.sin(t))+')';x.beginPath();x.arc(p.x,p.y-38,48+Math.random()*8,0,7);x.fill()}
 if(C.customKit&&p.atk>0){const id=C.customKitId,pr=1-p.atk/[18,14,12,20,10,8,17,12,12,22][id];x.save();x.translate(p.x,p.y-38);x.scale(p.pd||p.face,1);x.globalAlpha=.8;
  if(id===0){x.strokeStyle=C.acc;x.lineWidth=7;x.beginPath();x.moveTo(0,0);x.lineTo(90+pr*45,0);x.stroke();x.fillStyle=C.acc;x.beginPath();x.arc(90+pr*45,0,10+pr*8,0,7);x.fill()}
  else if(id===1){x.strokeStyle=C.acc;x.lineWidth=7;x.beginPath();x.arc(24,0,62,-1.3+pr*2.6,1.3+pr*2.6);x.stroke()}
  else if(id===2){for(let n=0;n<5;n++){let a=n*1.256+t*.12;x.fillStyle=C.acc;x.beginPath();x.arc(Math.cos(a)*38,Math.sin(a)*25,6,0,7);x.fill()}}
  else if(id===3){x.strokeStyle=C.acc;x.lineWidth=8;x.strokeRect(-28,-60,56,70);x.strokeRect(-38,-48,76,45)}
  else if(id===4){x.strokeStyle=C.acc;x.lineWidth=5;x.strokeRect(24,-55,45,45);x.beginPath();x.moveTo(30,-48);x.lineTo(62,-16);x.moveTo(62,-48);x.lineTo(30,-16);x.stroke()}
  else if(id===5){for(let n=0;n<3;n++){x.fillStyle=C.acc;x.beginPath();x.arc(35+n*28,(n-1)*13,5,0,7);x.fill()}}
  else if(id===6){x.strokeStyle=C.acc;x.lineWidth=12;x.beginPath();x.moveTo(8,-8);x.lineTo(110,-28);x.stroke();x.fillStyle=C.col;x.beginPath();x.arc(110,-28,16,0,7);x.fill()}
  else if(id===7){x.strokeStyle=C.acc;x.lineWidth=5;x.beginPath();x.arc(0,-4,45+pr*12,0,7);x.stroke();x.fillStyle=C.acc;x.beginPath();x.arc(0,-4,10,0,7);x.fill()}
  else if(id===8){x.strokeStyle=C.acc;x.lineWidth=5;for(let n=0;n<4;n++){x.beginPath();x.moveTo(15,-25);x.lineTo(80,-45+n*22);x.stroke()}}
  else{x.strokeStyle=C.acc;x.lineWidth=8;x.strokeRect(15,-65,65,60);x.strokeStyle='#fff';x.lineWidth=3;x.beginPath();x.moveTo(25,-50);x.lineTo(70,-50);x.moveTo(25,-32);x.lineTo(70,-32);x.stroke()}
  x.restore();x.globalAlpha=1}
 if(C.type==='stretch'&&p.atk>0){const len=Math.sin((16-p.atk)/16*Math.PI)*(p.g5>0?300:210);x.strokeStyle='#fff7';x.lineWidth=24;x.lineCap='round';x.beginPath();x.moveTo(p.x,p.y-38);x.lineTo(p.x+p.pd*len,p.y-38);x.stroke();x.strokeStyle=(p.g5>0?'#fff':'#ffd7a8');x.lineWidth=(p.g5>0?15:11);x.lineCap='round';x.beginPath();x.moveTo(p.x,p.y-38);x.lineTo(p.x+p.pd*len,p.y-38);x.stroke();x.fillStyle=(p.g5>0?'#fff':'#ffd7a8');x.beginPath();x.arc(p.x+p.pd*len,p.y-38,(p.g5>0?26:20),0,7);x.fill();x.strokeStyle=(p.g5>0?'#ffe082':'#fff');x.lineWidth=3;x.stroke();if(ch===0&&(p.g5>0||p.haki>=100)){bolt(p.x,p.y-38,p.x+p.pd*len,p.y-38,9,16,'#111','#ff1744',5);bolt(p.x+p.pd*len*.3,p.y-44,p.x+p.pd*len,p.y-32,6,12,'#111','#ff5252',4)}if(p.g5>0&&ch===0){x.globalAlpha=.35;for(let q=-1;q<=1;q+=2){x.strokeStyle='#fff';x.lineWidth=9;x.beginPath();x.moveTo(p.x,p.y-38+q*16);x.lineTo(p.x+p.pd*len*.8,p.y-38+q*20);x.stroke();x.fillStyle='#fff';x.beginPath();x.arc(p.x+p.pd*len*.8,p.y-38+q*20,14,0,7);x.fill()}x.globalAlpha=1}for(let i=0;i<4;i++){x.strokeStyle='#fff8';x.lineWidth=2;const yy=p.y-62+i*14;x.beginPath();x.moveTo(p.x+p.pd*len*.2,yy);x.lineTo(p.x+p.pd*len*.7,yy);x.stroke()}}
 if(C.type==='smash'&&p.atk>0){const pr=1-p.atk/16,a=-2.4+pr*2.9;x.save();x.translate(p.x,p.y-40);x.scale(p.pd,1);x.rotate(a);x.strokeStyle='#6d4c41';x.lineWidth=8;x.lineCap='round';x.beginPath();x.moveTo(0,0);x.lineTo(70,0);x.stroke();x.fillStyle='#90a4ae';x.fillRect(58,-20,38,40);x.strokeStyle='#eceff1';x.lineWidth=3;x.strokeRect(58,-20,38,40);x.restore()}
 if(C.type==='slash'&&p.atk>0){const pr=1-p.atk/12;x.save();x.translate(p.x,p.y-35);x.scale(p.pd,1);const a=-1.4+pr*2.8;for(let i=0;i<3;i++){x.strokeStyle=['rgba(126,87,194,.5)','rgba(255,255,255,.9)','rgba(255,235,59,.9)'][i];x.lineWidth=[22,10,4][i];x.lineCap='round';x.beginPath();x.arc(10,0,105,a-1.1,a);x.stroke()}x.restore()}
 if(p.gat>0)for(let i=0;i<7;i++){const a=Math.random()*6.28,l=60+Math.random()*170;x.strokeStyle='#ffd7a8';x.lineWidth=7;x.lineCap='round';x.beginPath();x.moveTo(p.x,p.y-38);x.lineTo(p.x+Math.cos(a)*l,p.y-38+Math.sin(a)*l*.5);x.stroke()}
 if(p.haki>=100){x.strokeStyle=(ch===0?'rgba(255,23,68,':'rgba(255,210,63,')+(.4+.3*Math.sin(t*.2))+')';x.lineWidth=4;x.beginPath();x.ellipse(p.x,p.y-38,26,50,0,0,7);x.stroke()}
 if(p.dash>0){for(let i=1;i<=3;i++){x.globalAlpha=.28/i;fig(p.x-p.face*i*16,p.y,{s:1,f:p.face,col:C.col,hat:HATS[ch],mv:1})}x.globalAlpha=1}

 if(ch===ASTRAL_WRAITH){
  const moving=(keys['a']||keys['d']||keys['arrowleft']||keys['arrowright'])&&p.y>=G;
  const bob=Math.sin(t*.09)*3,spin=t*.045,charge=p.atk>0?Math.sin((15-p.atk)/15*Math.PI):0;
  x.save();x.translate(p.x,p.y-37+bob);
  drawGlow(0,0,38,'#34205f',.24+.12*Math.sin(t*.08));
  x.globalAlpha=.85;x.strokeStyle='#6fffe9';x.lineWidth=2.5;x.beginPath();x.ellipse(0,0,24,39,Math.sin(t*.025)*.18,0,Math.PI*2);x.stroke();x.globalAlpha=1;
  x.fillStyle='#17152e';x.fillRect(-10,-4,8,20);x.fillRect(3,-4,8,20);
  x.fillStyle='#34205f';x.beginPath();x.moveTo(-12,-31);x.lineTo(12,-31);x.lineTo(15,7);x.lineTo(0,19);x.lineTo(-15,7);x.closePath();x.fill();
  x.fillStyle='#6fffe9';x.fillRect(-8,-27,16,3);x.fillStyle='#d8fff9';x.beginPath();x.arc(0,-43,10,0,Math.PI*2);x.fill();
  x.fillStyle='#34205f';x.beginPath();x.moveTo(-9,-49);x.lineTo(-17,-66);x.lineTo(-3,-57);x.lineTo(0,-69);x.lineTo(5,-56);x.lineTo(17,-65);x.lineTo(9,-47);x.closePath();x.fill();
  x.fillStyle='#6fffe9';x.beginPath();x.moveTo(-10,-24);x.lineTo(-29,8+Math.sin(t*.12)*5);x.lineTo(-3,-9);x.fill();x.beginPath();x.moveTo(10,-24);x.lineTo(29,8-Math.sin(t*.12)*5);x.lineTo(3,-9);x.fill();
  for(let k=0;k<2;k++){const a=spin+k*Math.PI,ox=Math.cos(a)*29,oy=-18+Math.sin(a)*13;x.save();x.translate(ox,oy);x.rotate(a*.6);x.shadowColor='#6fffe9';x.shadowBlur=14;x.fillStyle='#eaffff';x.beginPath();x.moveTo(0,-19);x.lineTo(5,0);x.lineTo(0,19);x.lineTo(-5,0);x.closePath();x.fill();x.restore()}
  if(p.atk>0){x.save();x.rotate((p.face||1)*(-.9+charge*1.8));x.globalAlpha=.35+charge*.6;x.strokeStyle='#6fffe9';x.lineWidth=12;x.beginPath();x.arc(17,-4,56,-1.25,1.1);x.stroke();x.strokeStyle='#fff';x.lineWidth=3;x.beginPath();x.arc(17,-4,62,-1.25,1.1);x.stroke();x.restore();for(let n=0;n<5;n++){const a=spin+n*1.256;x.fillStyle=n%2?'#b980ff':'#6fffe9';x.beginPath();x.arc(Math.cos(a)*48,Math.sin(a)*28,3+charge*3,0,7);x.fill()}}
  if(p.ult>0){const u=1-p.ult/130;x.globalAlpha=.7;x.strokeStyle='#b980ff';x.lineWidth=4;x.beginPath();x.arc(0,0,52+u*95,-t*.12,t*.12+Math.PI*2);x.stroke();x.strokeStyle='#6fffe9';x.lineWidth=2;for(let k=0;k<8;k++){const a=k*Math.PI/4+t*.025;x.beginPath();x.moveTo(Math.cos(a)*35,Math.sin(a)*35);x.lineTo(Math.cos(a)*(100+u*55),Math.sin(a)*(100+u*55));x.stroke()}x.globalAlpha=1;drawGlow(0,0,75+u*35,'#6fffe9',.32)}
  if(moving){x.globalAlpha=.2;for(let k=1;k<=3;k++){x.fillStyle='#6fffe9';x.beginPath();x.ellipse(-p.face*k*12,5,10,24,0,0,7);x.fill()}x.globalAlpha=1}
  x.restore();
 }else if(ch===0){drawLuffy();drawBajrang()}else fig(p.x,p.y,{s:1,f:p.face,col:C.col,col2:'#0004',hat:HATS[ch],mv:(keys['a']||keys['d']||keys['arrowleft']||keys['arrowright'])&&p.y>=G,scar:false})}

/* ===== GRAPHICS: glow sprites, weather, rays, vignette, trails ===== */
const GLC={};let VIGC=null,RAYC=null,TR=[];
function hex6(c){if(/^#[0-9a-f]{6}/i.test(c))return c.slice(0,7);if(/^#[0-9a-f]{3}$/i.test(c))return '#'+c[1]+c[1]+c[2]+c[2]+c[3]+c[3];return '#ffffff'}
function glowSp(col){const k=hex6(col);let g=GLC[k];if(!g){g=document.createElement('canvas');g.width=g.height=64;const q=g.getContext('2d'),gr=q.createRadialGradient(32,32,0,32,32,32);gr.addColorStop(0,'#ffffff');gr.addColorStop(.22,k);gr.addColorStop(1,k+'00');q.fillStyle=gr;q.fillRect(0,0,64,64);GLC[k]=g}return g}
function drawGlow(X,Y,r,col,a){if(!QL.glow)return;x.globalCompositeOperation='lighter';x.globalAlpha=a;x.drawImage(glowSp(col),X-r,Y-r,r*2,r*2);x.globalAlpha=1;x.globalCompositeOperation='source-over'}
function mkOverlays(){try{VIGC=document.createElement('canvas');VIGC.width=W;VIGC.height=H;let q=VIGC.getContext('2d'),g=q.createRadialGradient(W/2,H/2,H*.45,W/2,H/2,W*.62);g.addColorStop(0,'rgba(0,0,0,0)');g.addColorStop(1,'rgba(0,0,0,.5)');q.fillStyle=g;q.fillRect(0,0,W,H);
 RAYC=document.createElement('canvas');RAYC.width=W;RAYC.height=H;q=RAYC.getContext('2d');for(let i=0;i<5;i++){const x0=120+i*230,gr=q.createLinearGradient(x0,0,x0+160,H);gr.addColorStop(0,'rgba(255,255,255,.22)');gr.addColorStop(1,'rgba(255,255,255,0)');q.fillStyle=gr;q.beginPath();q.moveTo(x0,0);q.lineTo(x0+60+i*8,0);q.lineTo(x0+260,H);q.lineTo(x0+110,H);q.closePath();q.fill()}}catch(e){VIGC=null;RAYC=null}}
function drawWeather(){const n=QL.weather;if(!n)return;const d=ISL[isI()].deco;x.save();for(let i=0;i<n;i++){const sx=(i*173)%W,sy=(i*97)%(H-60),v=.4+(i%5)*.25;let X,Y,col='#fff',a=.5,w=2,h=2;
  switch(d){case 3:Y=(sy+t*v*1.2)%H;X=(sx+Math.sin(t*.02+i)*25+W)%W;w=h=2+(i%3);a=.7;break;
   case 4:Y=H-((t*v*1.3+sy)%H);X=sx+Math.sin(t*.03+i)*18;col='#ff9800';a=.8*(Y/H+.2);break;
   case 2:X=(sx+t*v*3.2)%W;Y=sy%410;col='#f3d9a0';w=7;h=1;a=.35;break;
   case 5:X=(sx+t*v*1.5)%W;Y=sy%300;col='#e8eaff';w=10;h=2;a=.25;break;
   case 6:X=sx;Y=sy;col='#ff9de2';a=.2+.6*Math.abs(Math.sin(t*.04+i));break;
   case 7:X=sx;Y=sy%300;a=.2+.7*Math.abs(Math.sin(t*.05+i*1.7));w=h=1+(i%3===0?1:0);break;
   case 8:Y=H-((t*v*.8+sy)%H);X=sx+Math.sin(t*.02+i)*10;col='#b388ff';a=.6;break;
   case 1:X=sx+Math.sin(t*.015+i)*30;Y=sy%380+Math.cos(t*.02+i)*14;col='#e6ff8a';a=.2+.6*Math.abs(Math.sin(t*.06+i));break;
   default:X=sx+Math.sin(t*.01+i)*20;Y=(sy+t*.2*v)%H;col='#fff7c2';a=.35}
  x.globalAlpha=a;x.fillStyle=col;x.fillRect(X,Y,w,h)}
 if(QL.shim){x.fillStyle='#fff';for(let i=0;i<24;i++){x.globalAlpha=.2+.25*Math.sin(t*.1+i);x.fillRect((i*211+t*.6*(i%3+1))%W,312+((i*53)%100),3,1)}}x.restore()}
function drawPost(){if(!QL.glow&&!QL.vig)return;if(!VIGC&&!RAYC)mkOverlays();if(QL.rays&&RAYC&&!boss){x.globalCompositeOperation='lighter';x.globalAlpha=.35+.15*Math.sin(t*.012);x.drawImage(RAYC,0,0);x.globalAlpha=1;x.globalCompositeOperation='source-over'}
 drawWeather();if(QL.vig&&VIGC)x.drawImage(VIGC,0,0)}
function drawTrail(){if(!QL.trail)return;if((p.dash>0||(p.atk>0&&CH[ch].type==='slash'))&&t%2===0)TR.push({x:p.x,y:p.y,f:p.face,l:10});TR.forEach(g=>{x.globalAlpha=g.l/10*.35;fig(g.x,g.y,{s:1,f:g.f,col:CH[ch].col,hat:HATS[ch],mv:0});g.l--});x.globalAlpha=1;TR=TR.filter(g=>g.l>0)}
function drawAwakeningSigil(i,cx,cy){const C=CH[i],style=i%12,pulse=.5+.5*Math.sin(t*.12),rot=t*.012,primary=C.col||'#ffd23f',accent=C.acc||'#fff';if(QL.glow)drawGlow(cx,cy,66+Math.sin(t*.1)*5,primary,.22);x.save();x.translate(cx,cy);x.globalAlpha=.62;
 x.strokeStyle=accent;x.fillStyle=primary;x.lineWidth=style%3===0?3:2;x.lineCap='round';
 if(style===0||style===5||style===10){for(let k=0;k<3;k++){x.beginPath();x.ellipse(0,0,42+k*12,20+k*7,rot+(k*Math.PI/3),0,Math.PI*2);x.stroke()}if(style===5){for(let k=0;k<8;k++){const a=rot+k*Math.PI/4;x.beginPath();x.arc(Math.cos(a)*58,Math.sin(a)*29,3+ pulse*2,0,7);x.fill()}}}
 else if(style===1||style===8){for(let k=0;k<7;k++){const a=k*Math.PI*2/7+rot,r=40+(k%2)*17;x.beginPath();x.moveTo(Math.cos(a)*24,Math.sin(a)*18);x.lineTo(Math.cos(a+.22)*r,Math.sin(a+.22)*r*.6);x.lineTo(Math.cos(a-.12)*31,Math.sin(a-.12)*24);x.closePath();x.globalAlpha=.18+pulse*.22;x.fill()}x.globalAlpha=.62}
 else if(style===2||style===6){for(let k=0;k<8;k++){const a=k*Math.PI/4+rot,r=48+(k%2)*13;x.beginPath();x.moveTo(Math.cos(a)*25,Math.sin(a)*16);x.lineTo(Math.cos(a)*r,Math.sin(a)*r*.65);x.lineTo(Math.cos(a+.13)*28,Math.sin(a+.13)*18);x.stroke()}}
 else if(style===3||style===7){for(let k=0;k<6;k++){const a=k*Math.PI/3+rot;x.beginPath();x.moveTo(Math.cos(a)*22,Math.sin(a)*15);x.lineTo(Math.cos(a+.18)*43,Math.sin(a+.18)*30);x.lineTo(Math.cos(a-.1)*61,Math.sin(a-.1)*39);x.stroke()}}
 else if(style===4||style===9){for(let k=0;k<5;k++){const a=k*Math.PI*2/5+rot,r=48+Math.sin(t*.1+k)*6;x.beginPath();x.arc(Math.cos(a)*r*.55,Math.sin(a)*r*.36,7+pulse*2,0,7);x.stroke();x.beginPath();x.arc(Math.cos(a)*r*.55,Math.sin(a)*r*.36,2,0,7);x.fill()}}
 else{for(let k=0;k<12;k++){const a=k*Math.PI/6+rot;x.beginPath();x.moveTo(Math.cos(a)*47,Math.sin(a)*29);x.lineTo(Math.cos(a)*59,Math.sin(a)*37);x.stroke()}}
 x.globalAlpha=.9;x.beginPath();x.ellipse(0,0,68+Math.sin(t*.08)*4,36+Math.sin(t*.08)*3,0,0,Math.PI*2);x.stroke();x.restore()}
function drawAura(){if(!p||p.ult>0)return;const cy=p.y-40;if(SOC.awk&&SOC.awk[ch]){drawAwakeningSigil(ch,p.x,cy);tx(awakeningTitle(ch),p.x,p.y-105,10,CH[ch].acc||'#ffd23f','center',false)}if(QL.glow&&p.haki>=100)drawGlow(p.x,cy,70+6*Math.sin(t*.2),CH[ch].acc,.4);if(QL.glow&&p.bf){if(p.bf.rage>0)drawGlow(p.x,cy,60,'#ff5252',.3);if(p.bf.iron>0)drawGlow(p.x,cy,60,'#4fc3f7',.28);if(p.bf.swift>0)drawGlow(p.x,cy,60,'#fff176',.28);if(p.bf.vamp>0)drawGlow(p.x,cy,60,'#ef5350',.25)}}

const ULT_CINEMATICS=[
 ['BAJRANG GUN','SUN GOD IMPACT'],['INFERNO PHOENIX','BLAZE OF THE LAST SUN'],['ABSOLUTE ZERO','ETERNAL FROST'],['THUNDER GOD CUT','HEAVEN SPLITTER'],['DEADSHOT OVERDRIVE','A THOUSAND PERFECT SHOTS'],['SUPERNOVA','BIRTH OF A STAR'],['WORLD BREAKER','TITAN QUAKE'],['SHADOW EXECUTION','VOID CROSSING'],['PLAGUE BLOOM','VENOMOUS APOCALYPSE'],['TSUNAMI CROWN','OCEAN DEVOURER'],['BLADE TEMPEST','CRIMSON CYCLONE'],['CHRONO LOCK','THE STOPPED SECOND'],['STARFALL JUDGMENT','METEOR KING'],['CELESTIAL VOLLEY','ARROW OF THE HORIZON'],['EVENT HORIZON','SINGULARITY COLLAPSE'],['DRAGON ASCENSION','HEAVENLY DAWN']
];
function drawHeroUlt(){
 if(!p||p.ult<=0)return;
 const f=130-p.ult,pr=Math.max(0,Math.min(1,f/130)),C=CH[ch],cx=p.x,cy=p.y-48;
 const pulse=.5+.5*Math.sin(t*.32),fade=Math.min(1,f/12,(130-f)/14);
 x.save();x.globalAlpha=Math.max(0,fade);
 const beam=(x1,y1,x2,y2,col,w)=>{x.strokeStyle=col;x.lineWidth=w;x.lineCap='round';x.beginPath();x.moveTo(x1,y1);x.lineTo(x2,y2);x.stroke()};
 const ring=(xx,yy,r,col,w=5,rot=0)=>{x.strokeStyle=col;x.lineWidth=w;x.beginPath();x.ellipse(xx,yy,r,r*.32,rot,0,Math.PI*2);x.stroke()};
 const star=(xx,yy,r,col)=>{x.fillStyle=col;x.beginPath();for(let i=0;i<10;i++){const a=-Math.PI/2+i*Math.PI/5,rr=i%2?r*.42:r;x.lineTo(xx+Math.cos(a)*rr,yy+Math.sin(a)*rr)}x.closePath();x.fill()};
 const hit=pr>.68,scale=.35+pr*1.25;
 // Every hero gets a different silhouette, motion language and signature colour.
 if(ch===0){ // colossal rubber fist and red-black haki
  const fx0=cx+p.face*(80+pr*470),fy=cy-70*scale;
  x.fillStyle='#fff';x.beginPath();x.ellipse(fx0,fy,42+scale*40,28+scale*25,-.2,0,7);x.fill();
  for(let i=0;i<7;i++)beam(cx+p.face*i*25,cy-20-i*8,fx0,fy+(i-3)*10,'#ff1744',3+i%3);
  if(hit){x.fillStyle='#fff';x.beginPath();x.arc(fx0,fy,90,0,7);x.fill()}
 }else if(ch===1){ // rising flame phoenix
  for(let i=0;i<9;i++){const a=i*.7+t*.05,rr=45+pr*250;x.fillStyle=i%2?'#ff5722':'#ffd54f';x.beginPath();x.ellipse(cx+Math.cos(a)*rr,cy-40-Math.sin(a)*rr*.5,12+pr*20,34+pr*30,a,0,7);x.fill()}
  beam(cx-110,cy-20,cx,cy-210*scale,'#ffb300',9);beam(cx+110,cy-20,cx,cy-210*scale,'#ff5722',9);
 }else if(ch===2){ // ice crystal prison
  for(let i=0;i<11;i++){const xx=cx+(i-5)*42,hh=65+Math.sin(i*2+t*.08)*24+pr*110;x.fillStyle=i%2?'#80deea':'#e1f5fe';x.beginPath();x.moveTo(xx-15,G);x.lineTo(xx, G-hh);x.lineTo(xx+15,G);x.closePath();x.fill();beam(xx,G-hh,xx,G,'#fff',2)}
  ring(cx,cy,80+pr*260,'#80deea',6);
 }else if(ch===3){ // intersecting lightning sword arcs
  for(let i=0;i<5;i++){const yy=cy-150+i*65,xx=cx+p.face*(pr*420-210);beam(xx-170,yy-85,xx+170,yy+85,'#ffeb3b',8);beam(xx-170,yy-85,xx+170,yy+85,'#fff',2)}
  for(let i=0;i<8;i++)beam(cx+(i-4)*35,0,cx+(i-4)*18,H,'#7e57c2',2);
 }else if(ch===4){ // sniper scope and converging shots
  x.strokeStyle='#ffcc80';x.lineWidth=5;x.beginPath();x.arc(cx,cy,90+pr*220,0,7);x.stroke();beam(cx-30,cy,cx+30,cy,'#fff',3);beam(cx,cy-30,cx,cy+30,'#fff',3);
  for(let i=0;i<13;i++){const yy=30+i*34;beam(cx-p.face*W,yy,cx+p.face*(pr*W),cy+(i-6)*7,'#ffd180',2)}
 }else if(ch===5){ // star core becomes supernova
  const r=18+pr*270;drawGlow(cx,cy,r,'#e1bee7',.85);x.fillStyle='#fff';x.beginPath();x.arc(cx,cy,12+pr*30,0,7);x.fill();
  for(let i=0;i<18;i++){const a=i*Math.PI/9+t*.015;beam(cx+Math.cos(a)*r*.25,cy+Math.sin(a)*r*.25,cx+Math.cos(a)*r,cy+Math.sin(a)*r,'#fff59d',3);star(cx+Math.cos(a)*r,cy+Math.sin(a)*r,10,'#e1bee7')}
 }else if(ch===6){ // hammer shockwave and ground fracture
  const r=40+pr*520;ring(cx,G-8,r,'#cfd8dc',10);ring(cx,G-8,r*.72,'#90a4ae',5);
  for(let i=0;i<13;i++){const xx=cx+(i-6)*48;beam(xx,G,xx+(i-6)*20,G-35-pr*90,'#eceff1',4)}
  x.fillStyle='#90a4ae';x.fillRect(cx-15,cy-150,30,130);
 }else if(ch===7){ // shadow afterimages and X execution
  for(let i=0;i<7;i++){const xx=cx-p.face*(i-3)*95;x.globalAlpha*=.82;fig(xx,G,{s:1.1,f:p.face,col:'#263238',hat:HATS[ch],mv:0});x.globalAlpha=fade}
  beam(cx-250,cy-180,cx+250,cy+180,'#b0bec5',12);beam(cx+250,cy-180,cx-250,cy+180,'#fff',5);
 }else if(ch===8){ // toxic bloom
  for(let i=0;i<15;i++){const a=i*2.4+t*.02,r=45+pr*260;x.fillStyle=i%2?'#76ff03':'#ab47bc';x.globalAlpha=fade*.55;x.beginPath();x.arc(cx+Math.cos(a)*r,cy+Math.sin(a)*r*.55,18+pr*22,0,7);x.fill()}
  x.globalAlpha=fade;ring(cx,cy,80+pr*240,'#aed581',8);beam(cx,cy,cx+Math.sin(t*.05)*100,G,'#76ff03',15);
 }else if(ch===9){ // giant rolling water wall
  x.fillStyle='#0288d1';x.beginPath();x.moveTo(0,G);for(let xx=0;xx<=W;xx+=18)x.lineTo(xx,G-35-Math.sin(xx*.018+t*.12)*25-pr*150*Math.max(0,1-Math.abs(xx-cx)/650));x.lineTo(W,G);x.closePath();x.fill();
  for(let i=0;i<18;i++){const xx=(i*71+t*7)%W;x.fillStyle='#b3e5fc';x.beginPath();x.arc(xx,G-45-Math.sin(xx*.02+t*.1)*30,5+pr*8,0,7);x.fill()}
 }else if(ch===10){ // twin blade cyclone
  for(let i=0;i<12;i++){const a=i*Math.PI/6+t*.12,r=70+pr*230;beam(cx+Math.cos(a)*r*.45,cy+Math.sin(a)*r*.35,cx+Math.cos(a)*r,cy+Math.sin(a)*r*.35,'#ffcdd2',7);beam(cx+Math.cos(a)*r*.45,cy-Math.sin(a)*r*.35,cx+Math.cos(a)*r,cy-Math.sin(a)*r*.35,'#fff',3)}
  ring(cx,cy,100+pr*250,'#e53935',7,t*.04);
 }else if(ch===11){ // clock face and frozen time hands
  for(let i=0;i<4;i++)ring(cx,cy,55+i*55+pr*70,'#80deea',3,t*.01+i*.3);
  x.strokeStyle='#e0f7fa';x.lineWidth=5;x.beginPath();x.arc(cx,cy,100,0,7);x.stroke();
  beam(cx,cy,cx+Math.cos(pr*6.28)*95,cy+Math.sin(pr*6.28)*95,'#fff',7);beam(cx,cy,cx+Math.cos(pr*3.14)*65,cy+Math.sin(pr*3.14)*65,'#00bcd4',5);
  for(let i=0;i<12;i++){const a=i*Math.PI/6;beam(cx+Math.cos(a)*85,cy+Math.sin(a)*85,cx+Math.cos(a)*98,cy+Math.sin(a)*98,'#b2ebf2',3)}
 }else if(ch===12){ // falling meteors
  for(let i=0;i<14;i++){const xx=(i*89+pr*W*.7)%W,yy=((i*47+pr*600)%360)-100;x.fillStyle=i%2?'#ff8a65':'#ffd180';x.beginPath();x.arc(xx,yy,7+pr*12,0,7);x.fill();beam(xx,yy-70,xx-35,yy+12,'#ff5722',5)}
 }else if(ch===13){ // geometric arrow constellation
  for(let i=0;i<17;i++){const a=i*Math.PI*2/17+t*.01,rr=90+pr*310,xx=cx+Math.cos(a)*rr,yy=cy+Math.sin(a)*rr*.5;beam(cx,cy,xx,yy,'#c8e6c9',2);beam(xx-10,yy-8,xx,yy,'#fff',5);beam(xx+10,yy-8,xx,yy,'#fff',5)}
  ring(cx,cy,70+pr*230,'#66bb6a',3);
 }else if(ch===14){ // black hole singularity
  const r=35+pr*250;drawGlow(cx,cy,r,'#7e57c2',.9);x.fillStyle='#05000d';x.beginPath();x.arc(cx,cy,20+pr*30,0,7);x.fill();
  for(let i=0;i<5;i++)ring(cx,cy,r*(.55+i*.12),'#b39ddb',5,t*.02+i*.5);
  for(let i=0;i<14;i++){const a=i*6.28/14+t*.03;beam(cx+Math.cos(a)*r*1.5,cy+Math.sin(a)*r*.7,cx+Math.cos(a)*r*.2,cy+Math.sin(a)*r*.1,'#fff',2)}
 }else if(ch===15){ // Celestial Dragon: radiant dragon wings
  drawGlow(cx,cy,150+pr*180,'#fff59d',.75);
  for(let i=0;i<9;i++){const side=i%2?1:-1,xx=cx+side*(45+i*23),yy=cy-70-i*17;beam(cx,cy,xx,yy,'#fff59d',5);beam(xx,yy,xx+side*65,yy+35,'#ffd54f',3)}
  ring(cx,cy,100+pr*250,'#fff59d',8);star(cx,cy-150*scale,35,'#fff')
 }else{ // 60 additional roster heroes: personalized signature sequences
  const id=ch-16,mode=id%12,variant=Math.floor(id/12),col=C.col,acc=C.acc;
  const radius=65+pr*(210+(id%5)*24),spin=t*(.012+(id%7)*.002)*(id%2?1:-1);
  drawGlow(cx,cy,55+pr*100,col,.48);
  if(mode===0){ // orbiting blade constellation
   for(let i=0;i<5+variant;i++){const a=i*Math.PI*2/(5+variant)+spin,xx=cx+Math.cos(a)*radius,yy=cy+Math.sin(a)*radius*.48;beam(xx,yy,cx+Math.cos(a+1)*radius*.32,cy+Math.sin(a+1)*radius*.2,acc,5);star(xx,yy,9+variant*2,col)}
  }else if(mode===1){ // expanding elemental rings
   for(let i=0;i<4;i++)ring(cx,cy,35+i*radius*.28, i%2?acc:col,4+i%2,spin+i*.35);
   for(let i=0;i<7;i++){const a=i*.897+spin;beam(cx,cy,cx+Math.cos(a)*radius,cy+Math.sin(a)*radius*.5,acc,3)}
  }else if(mode===2){ // rising pillar barrage
   for(let i=0;i<9;i++){const xx=cx+(i-4)*38,hh=45+pr*(90+(i%3)*45);x.fillStyle=i%2?col:acc;x.globalAlpha=fade*.8;x.beginPath();x.moveTo(xx-12,G);x.lineTo(xx,G-hh);x.lineTo(xx+12,G);x.closePath();x.fill()}
  }else if(mode===3){ // sweeping crescent arcs
   x.save();x.translate(cx,cy);x.rotate(spin);for(let i=0;i<4;i++){x.strokeStyle=i%2?acc:col;x.lineWidth=13-i*2;x.beginPath();x.arc(0,0,radius*.55+i*19,-2.5+i*.18,1.2+i*.18);x.stroke()}x.restore()
  }else if(mode===4){ // focused beam finisher
   for(let i=0;i<7;i++){const yy=cy+(i-3)*18;beam(cx-p.face*(80+i*9),yy,cx+p.face*radius,cy+(i-3)*5,i%2?acc:col,3+i%3)}
   x.fillStyle='#fff';x.beginPath();x.arc(cx+p.face*radius,cy,18+variant*4,0,7);x.fill()
  }else if(mode===5){ // spiraling energy drill
   for(let i=0;i<8;i++){const a=i*.79+spin*3,r=radius*(.25+i*.09);beam(cx+Math.cos(a)*r,cy+Math.sin(a)*r*.5,cx+Math.cos(a+.8)*r*.65,cy+Math.sin(a+.8)*r*.32,i%2?acc:col,6)}
   ring(cx,cy,45+pr*150,acc,7,spin)
  }else if(mode===6){ // falling star rain
   for(let i=0;i<12;i++){const xx=(i*83+id*31+pr*W*.65)%W,yy=(i*47+pr*430)%390-100;star(xx,yy,8+(i%3)*3,i%2?acc:col);beam(xx-35,yy-55,xx,yy,'#fff',3)}
  }else if(mode===7){ // protective sigil detonates outward
   for(let i=0;i<8;i++){const a=i*Math.PI/4+spin,rr=70+pr*radius*.65;beam(cx+Math.cos(a)*45,cy+Math.sin(a)*25,cx+Math.cos(a)*rr,cy+Math.sin(a)*rr*.45,acc,5)}
   ring(cx,cy,60+pr*radius,col,8,spin);ring(cx,cy,35+pr*radius*.55,acc,3,-spin)
  }else if(mode===8){ // elemental wave sweep
   x.fillStyle=col;x.beginPath();x.moveTo(0,G);for(let xx=0;xx<=W;xx+=14)x.lineTo(xx,G-20-Math.sin(xx*.025+spin*5)*22-pr*125*Math.max(0,1-Math.abs(xx-cx)/Math.max(1,radius)));x.lineTo(W,G);x.closePath();x.fill();
   for(let i=0;i<10;i++)star((i*97+id*23+t*2)%W,G-35-(i%4)*22,7,acc)
  }else if(mode===9){ // cross-cut finisher
   for(let i=0;i<variant+2;i++){const off=i*24;beam(cx-radius,cy-radius*.5+off,cx+radius,cy+radius*.5-off,acc,8-i);beam(cx+radius,cy-radius*.5+off,cx-radius,cy+radius*.5-off,col,5)}
  }else if(mode===10){ // vortex pulls particles into a core
   for(let i=0;i<16;i++){const a=i*Math.PI/8+spin*2,rr=radius*(.3+(i%4)*.16);beam(cx+Math.cos(a)*rr,cy+Math.sin(a)*rr*.5,cx+Math.cos(a+1.1)*rr*.45,cy+Math.sin(a+1.1)*rr*.22,acc,3)}
   x.fillStyle='#080018';x.beginPath();x.arc(cx,cy,20+pr*22,0,7);x.fill();ring(cx,cy,65+pr*radius,col,5,spin)
  }else{ // giant summoned sigil / spirit avatar
   const r=45+pr*radius*.6;x.strokeStyle=acc;x.lineWidth=8;x.beginPath();x.ellipse(cx,cy-30,r*.72,r,0,0,7);x.stroke();
   for(let i=0;i<6;i++){const side=i%2?1:-1,xx=cx+side*(30+i*24),yy=cy-65-i*17;beam(cx,cy-20,xx,yy,col,5);star(xx,yy,8+variant*2,acc)}
   ring(cx,cy,r,col,5,spin)
  }
 }
 x.globalAlpha=fade;
 if(f<18||f>112){x.fillStyle='rgba(0,0,0,.68)';x.fillRect(0,0,W,42);x.fillRect(0,H-42,W,42)}
 tx(C.n.toUpperCase(),W/2,24,13,'#fff');tx(C.ult||ULTN[ch]||'ULTIMATE',W/2,H-25,23,C.acc);
 if(f>92&&f<116){x.fillStyle='rgba(255,255,255,'+(.12+.22*pulse)+')';x.fillRect(0,0,W,H)}
 x.restore();
}

function drawWorld(){
 hz.forEach(h=>{const k=Math.max(0,1-h.t/55);x.fillStyle='rgba(255,60,30,'+(.15+.25*k)+')';x.beginPath();x.ellipse(h.x,G+4,58*(.3+k*.7),12,0,0,7);x.fill();x.strokeStyle='#ff7043';x.lineWidth=2;x.stroke();x.fillStyle='#222';x.beginPath();x.arc(h.x,G-10-h.t*8,10,0,7);x.fill()});
 coins.forEach(k=>{x.fillStyle='#ffd23f';x.beginPath();x.arc(k.x,k.y,7,0,7);x.fill();x.strokeStyle='#b8860b';x.lineWidth=2;x.stroke();x.fillStyle='#b8860b';x.fillRect(k.x-1,k.y-4,2,8)});
 if(ev==='gravwell'){const bg2=x.createRadialGradient(W/2,200,5,W/2,200,60);bg2.addColorStop(0,'#000');bg2.addColorStop(1,'#7e57c244');x.fillStyle=bg2;x.beginPath();x.arc(W/2,200,60,0,7);x.fill();x.strokeStyle='#b388ff';x.lineWidth=3;x.beginPath();x.ellipse(W/2,200,80,18,t*.03,0,7);x.stroke()}
 x.fillStyle='rgba(0,0,0,.28)';en.forEach(e=>{const k=Math.max(.4,1-(G-e.y)/260);x.beginPath();x.ellipse(e.x,G+4,22*e.s*k,6*e.s*k,0,0,7);x.fill()});{const k=Math.max(.4,1-(G-p.y)/260);x.beginPath();x.ellipse(p.x,G+4,22*k,6*k,0,0,7);x.fill()}
 corpses.forEach(c=>{x.globalAlpha=Math.min(1,c.l/20);fig(c.x,c.y,{s:c.s,f:c.vx>0?-1:1,col:c.col,hat:c.hat,mv:0,rot:c.rot});x.globalAlpha=1});
 pups.forEach(u=>{if(u.l<120&&u.l%10<5)return;x.fillStyle='#fff3';x.beginPath();x.arc(u.x,u.y,17,0,7);x.fill();tx({meat:'🍖',sake:'🍶',rage:'💢',shield:'🛡️',clock:'⏱️',chest:'🎁'}[u.ty],u.x,u.y,20,'#fff','center',false)});
 en.forEach(e=>{const h={grunt:'navy',sword:'bandana',gunner:'hood',brute:'hood',bomber:'bandana',ninja:'bandana',shield:'navy',golem:'hood',wraith:'hood',boss:'cap'}[e.ty];if(e.em>0){drawPortal(e);if(e.em<=44){x.globalAlpha=e.em<24?1:(44-e.em)/20;fig(e.x,e.y,{s:e.s,f:Math.sign(p.x-e.x)||1,col:e.col,hat:h,mv:0});x.globalAlpha=1}return}if(e.frz>0){x.fillStyle='#8fe3ff55';x.fillRect(e.x-22*e.s,e.y-82*e.s,44*e.s,84*e.s)}
  if(e.ty==='sword'&&e.t%110>90&&Math.abs(p.x-e.x)<220&&Math.abs(p.x-e.x)>90)tx('!',e.x,e.y-108*e.s,24,'#ff5252');const cyc=e.ty==='golem'?220:e.ty==='boss'?(e.rage?110:200):0;if(cyc&&(e.t+30)%cyc<30){x.strokeStyle='rgba(255,60,60,.7)';x.lineWidth=3;x.beginPath();x.ellipse(e.x,G+4,20+((e.t+30)%cyc)*3,8+((e.t+30)%cyc)*.4,0,0,7);x.stroke()}
  if(e.elite){x.fillStyle='rgba(255,215,0,'+(.25+.12*Math.sin(t*.25))+')';x.beginPath();x.ellipse(e.x,e.y-45*e.s,36*e.s,58*e.s,0,0,7);x.fill();tx('★ ELITE',e.x,e.y-112*e.s,11,'#ffd23f','center',false)}
  if(e.rage){x.fillStyle='rgba(255,40,40,'+(.22+.1*Math.sin(t*.3))+')';x.beginPath();x.ellipse(e.x,e.y-45*e.s,40*e.s,60*e.s,0,0,7);x.fill()}
  fig(e.x,e.y,{s:e.s,f:Math.sign(p.x-e.x)||1,col:e.col,hat:h,mv:e.kb<.5&&e.frz<=0,rot:Math.max(-.35,Math.min(.35,e.kb*.025))});if(e.hf>0){x.fillStyle='rgba(255,255,255,'+(e.hf/8*.6)+')';x.beginPath();x.ellipse(e.x,e.y-38*e.s,16*e.s,40*e.s,0,0,7);x.fill();e.hf--}if(e.pois>0){x.fillStyle='rgba(124,179,66,.25)';x.beginPath();x.ellipse(e.x,e.y-38*e.s,18*e.s,42*e.s,0,0,7);x.fill()}if(e.shd>0){const sd=Math.sign(p.x-e.x)||1;x.strokeStyle='#4fc3f7';x.lineWidth=5;x.beginPath();x.arc(e.x+sd*6,e.y-35,38,sd>0?-1.1:Math.PI-1.1,sd>0?1.1:Math.PI+1.1);x.stroke()}
  x.fillStyle='#000a';x.fillRect(e.x-25,e.y-95*e.s-8,50,6);x.fillStyle=e.ty==='boss'?'#ff9800':'#e33';x.fillRect(e.x-25,e.y-95*e.s-8,50*Math.max(0,e.hp)/e.max,6)});
 if(p.ult>0){x.fillStyle='rgba(10,0,30,.5)';x.fillRect(0,0,W,H);x.fillStyle='#000';x.fillRect(0,0,W,42);x.fillRect(0,H-42,W,42)}
 drawTrail();drawAllies();drawPet();drawPlayer();drawAura();drawFin();drawHeroUlt();
 shots.forEach(s=>{const c0=s.col||(s.hom?'#e1bee7':s.ice?'#8fe3ff':'#ffb300');if(QL.trail){x.strokeStyle=c0;x.globalAlpha=.4;x.lineWidth=5;x.lineCap='round';x.beginPath();x.moveTo(s.x,s.y);x.lineTo(s.x-(s.vx||0)*2.5,s.y-(s.vy||0)*2.5);x.stroke();x.globalAlpha=1}if(QL.glow)drawGlow(s.x,s.y,26,c0,.9);else{x.fillStyle=c0+'55';x.beginPath();x.arc(s.x,s.y,14,0,7);x.fill()}x.fillStyle='#fff';x.beginPath();x.arc(s.x,s.y,4,0,7);x.fill();x.fillStyle=c0;x.beginPath();x.arc(s.x,s.y,6,0,7);x.fill()});
 bul.forEach(b=>{if(b.w){x.fillStyle='rgba(255,152,0,.85)';x.beginPath();x.ellipse(b.x,G-14,22,18,0,0,7);x.fill();x.strokeStyle='#fff';x.lineWidth=2;x.stroke();return}x.fillStyle='#222';x.beginPath();x.arc(b.x,b.y,b.g?12:6,0,7);x.fill();x.strokeStyle=b.g?'#f44':'#ff0';x.lineWidth=2;x.stroke();if(b.g){x.fillStyle=t%6<3?'#ffeb3b':'#ff5722';x.beginPath();x.arc(b.x+7,b.y-12,4,0,7);x.fill()}});
 if(QL.glow){x.globalCompositeOperation='lighter';parts.forEach(q=>{x.globalAlpha=Math.min(1,q.l/22)*.9;x.drawImage(glowSp(q.col),q.x-6,q.y-6,12,12)});x.globalAlpha=1;x.globalCompositeOperation='source-over'}else parts.forEach(q=>{x.fillStyle=q.col;x.globalAlpha=Math.min(1,q.l/20);x.fillRect(q.x,q.y,4,4);x.globalAlpha=1});
 if(QL.glow)x.globalCompositeOperation='lighter';fx.forEach(f=>{const mx=f.ty==='ring'?20:12,k=1-f.l/mx;x.save();x.translate(f.x,f.y);x.globalAlpha=Math.max(0,Math.min(1,1-k));x.strokeStyle=f.col;x.lineWidth=4;if(f.ty==='ring'){x.beginPath();x.arc(0,0,20+k*90*(f.big||1),0,7);x.stroke()}else if(f.ty==='star'){for(let i=0;i<8;i++){const a=i*.785+f.x;x.beginPath();x.moveTo(Math.cos(a)*10,Math.sin(a)*10);x.lineTo(Math.cos(a)*(26+k*30),Math.sin(a)*(26+k*30));x.stroke()}x.fillStyle=f.col;x.beginPath();x.arc(0,0,14*(1-k),0,7);x.fill()}else if(f.ty==='streak'){x.rotate(f.a);x.strokeStyle=f.col;x.lineWidth=5*(1-k);x.beginPath();x.moveTo(-10,0);x.lineTo(70*(.4+k),0);x.stroke()}else if(f.ty==='beam'){x.strokeStyle=f.col;x.lineWidth=40*(1-k);x.beginPath();x.moveTo(0,0);x.lineTo(f.dir*W,0);x.stroke();x.strokeStyle='#fff';x.lineWidth=14*(1-k);x.stroke()}else if(f.ty==='slash'){x.rotate(f.a);x.strokeStyle=f.col;x.lineWidth=12*(1-k);x.beginPath();x.moveTo(-100,0);x.lineTo(100,0);x.stroke()}else{x.strokeStyle='#fff59d';x.lineWidth=7;x.beginPath();x.moveTo(0,-f.y);for(let i=1;i<=8;i++)x.lineTo((Math.random()-.5)*40,-f.y+i*f.y/8);x.stroke()}x.restore()});x.globalCompositeOperation='source-over';
 drawPost();texts.forEach(s=>{tx(s.s,s.x,s.y,s.z||18,s.col||'#ffeb3b')})}
function hud(){if(p.hp<p.maxhp*.3&&p.hp>0){const vg=x.createRadialGradient(W/2,250,200,W/2,250,520);vg.addColorStop(0,'rgba(255,0,0,0)');vg.addColorStop(1,'rgba(255,0,0,'+(.25+.15*Math.sin(t*.2))+')');x.fillStyle=vg;x.fillRect(0,0,W,H)}
 
 rr(10,10,290,64,16,'#0a1a2fcc','#fff8',2);x.fillStyle=CH[ch].col;x.beginPath();x.arc(44,42,24,0,7);x.fill();x.strokeStyle='#fff';x.lineWidth=3;x.stroke();tx(EMO[ch],44,43,22,'#fff',0,false);
 rr(78,18,208,18,9,'#0008');rr(78,18,Math.max(0,208*p.hp/p.maxhp),18,9,p.hp/p.maxhp<.3?'#ff5252':'#4caf50');tx(Math.ceil(p.hp)+' / '+p.maxhp,182,28,12);
 rr(78,44,208,14,7,'#0008');rr(78,44,208*Math.max(0,1-(p.specialCd||0)/300),14,7,(p.specialCd||0)<=0?'#ffd23f':'#42c5f5');tx((p.specialCd||0)<=0?(ch===0&&p.g5>0?'BAJRANG GUN READY':'SPECIAL READY'):'SPECIAL '+Math.ceil((p.specialCd||0)/60)+'s',182,52,10);if(ch===0&&p.g5>0){rr(78,62,208,6,3,'#0008');rr(78,62,208*p.g5/900,6,3,'#fff59d')}
 rr(W-210,10,200,64,12,'#f4e4bc','#8b5a2b',3);tx('WANTED',W-110,24,13,'#5d3a1a','center',false);tx((score*1000).toLocaleString()+' ฿',W-110,46,20,'#5d3a1a','center',false);tx('🪙 '+p.ber+'   Best '+(best*1000).toLocaleString(),W-110,64,11,'#5d3a1a','center',false);tx('🦪 +'+p.rp+' money',W-110,88,13,'#80deea');
 rr(W/2-70,10,140,30,15,'#0a1a2fcc','#fff8',2);tx((boss?'BOSS ':'WAVE ')+wave+(gMode==='bossrush'?'/50':gMode==='story'?'/2000':'/∞'),W/2,25,16,boss?'#ff9800':'#fff');
 if(spawnLeft+en.length>0)tx('Enemies: '+(spawnLeft+en.length),W/2,52,12);if(raidMode)tx('⚔ RAID · ⏱ '+Math.max(0,Math.ceil((5400-raidT)/60))+'s · 💥 '+Math.round(raidDmg).toLocaleString(),W/2,108,14,'#ffd23f');if(!boss)tx('☠ Threat: HP x'+(HS()*DM[DIF]).toFixed(1)+' · DMG x'+(DMG_W()*[.8,1,1.25,1.6,2.1][DIF]).toFixed(1),W/2,66,11,'#ff8a65');
 btn(W/2+90,10,36,30,'II',()=>{paused=true},'#37474f',16);
 if(combo>=2){tx(combo+' HIT'+(combo>1?'S':''),W-90,110,26+Math.min(14,combo),'#ffeb3b');if(combo>=10)tx('x'+(1+Math.floor(combo/10)*.5)+' bounty',W-90,138,14,'#fff')}
 const bo=en.find(e=>e.ty==='boss');if(bo){rr(W/2-210,78,420,16,8,'#0008','#fff6',2);rr(W/2-208,80,416*Math.max(0,bo.hp)/bo.max,12,6,bo.rage?'#ff5252':'#ff9800');x.fillStyle='#fff';x.fillRect(W/2-208+416*.66-1,80,2,12);x.fillRect(W/2-208+416*.33-1,80,2,12);if(bo.shd>0){rr(W/2-208,95,416*Math.min(1,bo.shd/(45+wave*6)),4,2,'#4fc3f7')}tx(bo.name+' · '+(bo.ph===2?'FINAL PHASE':bo.ph===1?'PHASE 2':'PHASE 1'),W/2,68,14,bo.ph===2?'#ff5252':'#fff')}
 if(combo>=cmb()&&p.ult===0&&t%40<28)tx('⚡ COMBO MOVE READY ⚡',W/2,130,20,'#ff7be5');
 potHud();p.rel.forEach((id,i)=>tx(REL.find(r=>r.id===id).e,22+i*24,88,16,'#fff','center',false));
 if(cb&&cb.l>0){cb.l--;const k=Math.min(1,cb.l/20,(210-cb.l)/15);x.globalAlpha=Math.max(0,k);tx(cb.n,W/2,165,24,'#ff5252');x.globalAlpha=1}
 if(ib&&ib.l>0){ib.l--;const k=Math.min(1,ib.l/20,(170-ib.l)/15);x.globalAlpha=Math.max(0,k);tx('🏝️ '+ib.n,W/2,118,40,'#fff');x.globalAlpha=1}
 if(bb&&bb.l>0){bb.l--;const k=Math.min(1,bb.l/20,(160-bb.l)/12);x.globalAlpha=Math.max(0,k);x.fillStyle='rgba(120,0,0,.55)';x.fillRect(0,170,W,70);tx('⚠ WARNING ⚠',W/2,190,16,'#ffeb3b');tx(bb.n,W/2,218,34,'#fff');x.globalAlpha=1}
 if(BOT)tx('🤖 AUTO-PLAY',12,186,13,'#7dff9a','left');
 if(ev){tx(EVN[ev],12,165,14,'#ffeb3b','left');if(evT>0){x.globalAlpha=Math.min(1,evT/30);tx(EVN[ev],W/2,215,38,'#ffeb3b');tx(EVD[ev],W/2,250,17,'#fff');x.globalAlpha=1}}
 if(pet&&pet.down>0&&p.rev===0&&t%60<45)tx('💤 Pet down! Stand close and hold REVIVE (E)',W/2,150,15,'#9be79b');
 if(buff>0)tx('💢 RAGE x1.5  '+Math.ceil(buff/60)+'s',W/2,112,16,'#ff8a65');
 if(clearT>0)tx('WAVE CLEARED!',W/2,180,44,'#ffeb3b')}
function drawGPTCorner(){
 x.fillStyle='#071426';x.fillRect(0,0,W,H);
 rr(90,28,W-180,H-56,22,'#10243f','#45c9e8',3);
 tx('🤖 GPT CORNER',W/2,76,38,'#7de8ff');
 tx('A little thank-you from the game creator',W/2,108,16,'#dfe9f5');
 rr(150,135,W-300,92,14,'#0a1a2f','#526f8b',2);
 tx('AI ASSISTANCE CREDIT',W/2,163,15,'#7de8ff');
 tx('Game code review, debugging ideas and feature assistance',W/2,190,17,'#fff');
 tx('ChatGPT by OpenAI',W/2,213,14,'#9be79b');
 tx('GPT heroes and pets are fan-made game characters',W/2,232,12,'#80cbc4');
 rr(150,246,W-300,112,14,'#0a1a2f','#526f8b',2);
 tx('GPT SHOP · JUST FOR FUN',W/2,273,20,'#ffd23f');
 tx('No real purchases · no payments · no premium currency',W/2,300,14,'#dfe9f5');
 tx('This is a credits page, not an in-game purchase system',W/2,324,14,'#dfe9f5');
 tx('Made with human creativity + AI-assisted coding',W/2,382,16,'#e1bee7');
 btn(W/2-110,414,220,48,'BACK TO MENU',()=>state='title','#2e9e4f',18);
}

/* ===== UPDATE 3.2: CAPTAIN'S LOG ===== */
let logTab='overview';
function drawCaptainLog(){
 dailyCheck();
 x.fillStyle='#071426';x.fillRect(0,0,W,H);
 const pulse=.5+.5*Math.sin(t*.035);
 const gr=x.createLinearGradient(0,0,W,H);gr.addColorStop(0,'#102a46');gr.addColorStop(1,'#090f20');x.fillStyle=gr;x.fillRect(0,0,W,H);
 tx("CAPTAIN'S LOG",W/2,34,30,'#ffd23f');
 tx('Your voyage at a glance · progress is saved on this device',W/2,54,12,'#9db5cc','center',false);
 ['overview','quests','records'].forEach((k,i)=>btn(230+i*150,68,140,34,k.toUpperCase(),()=>logTab=k,logTab===k?'#00897b':'#37474f',13));
 btn(W-132,68,112,34,'BACK',()=>state='title','#37474f',15);
 if(logTab==='quests'){
  drawQuests();
  tx('Complete objectives during normal play then claim your pearls here',W/2,444,11,'#90a4ae','center',false);
  return;
 }
 if(logTab==='overview'){
  const q=SOC.q||{list:[],bonus:false},done=q.list.filter(v=>v.prog>=v.n).length,claimed=q.list.filter(v=>v.cl).length;
  rr(34,118,1032,76,14,'#142e4b','#ffd23f',2);
  tx('DAILY VOYAGE',58,145,18,'#ffd23f','left');
  tx('Login streak  '+SOC.streak+' day(s)',58,173,14,'#fff','left',false);
  tx('Daily objectives  '+done+'/'+q.list.length+' complete',560,145,16,'#9be79b','left',false);
  rr(560,158,470,12,6,'#0008');rr(560,158,470*(q.list.length?done/q.list.length:0),12,6,'#4caf50');
  q.list.forEach((d,i)=>{
   const y=210+i*48,df=qd(d.id),ready=d.prog>=d.n&&!d.cl;
   rr(34,y,1032,42,9,'#10243f',ready?'#ffd23f':'#ffffff28',ready?2:1);
   tx(df.t.replace('#',d.n),50,y+17,14,'#fff','left',false);
   tx(d.prog+'/'+d.n,690,y+17,12,'#b7c8d8','right',false);
   rr(710,y+10,190,10,5,'#0008');rr(710,y+10,190*Math.min(1,d.prog/d.n),10,5,ready?'#4caf50':'#7e57c2');
   btn(920,y+5,130,32,d.cl?'CLAIMED':ready?'CLAIM +'+d.r:'IN PROGRESS',()=>{if(ready){d.cl=true;SOC.pearls+=d.r;socSave();sfx(800,.2,'sine',.07,400)}},d.cl?'#455a64':ready?'#2e9e4f':'#555',11);
  });
  const all=q.list.length>0&&q.list.every(d=>d.cl);
  btn(W/2-180,410,360,42,q.bonus?'BONUS CLAIMED':all?'CLAIM FULL CLEAR BONUS':'Complete and claim all quests for a bonus',()=>{if(all&&!q.bonus){q.bonus=true;SOC.tk.s++;SOC.pearls+=60;SOC.tix=(SOC.tix||0)+2;socSave();sfx(900,.25,'sine',.07,500)}},q.bonus?'#455a64':all?'#e09b22':'#555',13);
 }else{
  const cards=[
   ['BEST BOUNTY',(best*1000).toLocaleString()+' ฿'],
   ['BEST ENDLESS WAVE',String(bestEnd||0)],
   ['BEST BOSS RUSH',String(bestBR||0)],
   ['ENEMIES DEFEATED',String(kills||0)],
   ['CHESTS OPENED',String(SOC.opened||0)],
   ['PEARLS',String(SOC.pearls||0)],
   ['FRIENDS',String((SOC.friends||[]).length)],
   ['LOGIN STREAK',String(SOC.streak||0)+' days']
  ];
  cards.forEach((a,i)=>{const col=i%4,row=Math.floor(i/4),X=34+col*262,Y=140+row*130;rr(X,Y,246,108,14,'#10243f','#4fc3f7',2);tx(a[0],X+123,Y+32,13,'#90a4ae','center',false);tx(a[1],X+123,Y+72,25,'#ffd23f','center',false)});
  tx('Keep sailing. Your best records and social inventory stay saved locally on this device.',W/2,430,12,'#90a4ae','center',false);
 }
}

function drawRankResult(){x.fillStyle='#071426';x.fillRect(0,0,W,H);tx(rankWon?'VICTORY':'DEFEATED',W/2,110,58,rankWon?'#ffd23f':'#ff5252');tx(rankLabel().toUpperCase(),W/2,160,30,'#fff');tx(rankWon?'Rank star earned':'No star earned this match',W/2,205,20,'#9be79b');tx('Stars: '+rankData.stars+' / 5',W/2,245,22,'#ffd23f');tx('Wins '+rankData.wins+' · Losses '+rankData.losses,W/2,280,16,'#cfd8dc');btn(W/2-210,350,190,58,'FIGHT AGAIN',()=>newGame(ch,'rank'),'#2e9e4f',19);btn(W/2+20,350,190,58,'RANK MENU',()=>{state='rank';rankMode=false;gMode='story'},'#37474f',19);}
function drawRank(){x.fillStyle='#071426';x.fillRect(0,0,W,H);const g=x.createLinearGradient(0,0,W,H);g.addColorStop(0,'#172d55');g.addColorStop(1,'#080d1c');x.fillStyle=g;x.fillRect(0,0,W,H);tx('GRAND LINE RANKED',W/2,48,34,'#ffd23f');tx('OFFLINE SOLO LADDER',W/2,72,14,'#9db5cc');rr(250,100,600,132,18,'#10243f','#ffd23f',3);tx('CURRENT RANK',W/2,130,15,'#90a4ae');tx(rankLabel().toUpperCase(),W/2,174,36,'#ffd23f');tx('★'.repeat(rankData.stars)+'☆'.repeat(5-rankData.stars),W/2,210,24,'#fff');tx('Wins '+rankData.wins+'   Losses '+rankData.losses,W/2,260,16,'#dfe9f5');tx('Season points '+rankData.points+' · Win streak '+rankData.streak+' · Best '+rankData.bestStreak,W/2,282,14,'#80deea');tx('Enemy strength ×'+rankEnemyScale().toFixed(2)+' · 5 stars to promote',W/2,312,15,'#ff9e80');tx('Win: +25 to +40 season points · Loss: −10 · win streak adds bonus points',W/2,338,13,'#9be79b');RANKS.forEach((n,i)=>{const X=105+(i%4)*230,Y=350+Math.floor(i/4)*38;rr(X,Y,210,30,8,i===rankData.tier?'#80551b':i<rankData.tier?'#1b4937':'#10243f',i===rankData.tier?'#ffd23f':'#ffffff25',i===rankData.tier?2:1);tx((i<rankData.tier?'✓ ':'')+n,X+105,Y+20,13,i===rankData.tier?'#ffd23f':i<rankData.tier?'#9be79b':'#90a4ae');});btn(W/2-220,438,190,48,'START RANKED',()=>newGame(ch,'rank'),'#2e9e4f',19);btn(W/2-10,438,150,48,'BACK',()=>state='title','#37474f',17);btn(W/2+160,438,190,48,'EXPORT SAVE',exportLocalSave,'#455a8c',16);btn(W/2+360,438,150,48,'IMPORT SAVE',importLocalSave,'#6a4c93',15);}
function drawChristmasLobby(){x.fillStyle='#071a32';x.fillRect(0,0,W,H);const g=x.createLinearGradient(0,0,0,H);g.addColorStop(0,'#123e69');g.addColorStop(1,'#07101f');x.fillStyle=g;x.fillRect(0,0,W,H);for(let i=0;i<75;i++){const sx=(i*137+t*.12)%W,sy=(i*71+t*(.3+i%4*.1))%H;x.fillStyle='rgba(230,248,255,.55)';x.fillRect(sx,sy,2,4)}tx('WINTERFRONT ISLAND',W/2,62,34,'#dff7ff');tx('CHRISTMAS EVENT · DEC 8–26, 2026',W/2,94,17,'#80deea');if(!xmasActive()){tx('EVENT CLOSED',W/2,170,34,'#ff8a80');tx('Claimed rewards remain yours',W/2,205,16,'#dfe9f5');btn(W/2-110,330,220,52,'BACK TO MENU',()=>state='title','#37474f',18);return}tx('Defeat 5 limited bosses and earn Christmas Coins',W/2,145,18,'#fff');tx('Daily login gift: +150 Coins · one claim per day',W/2,168,12,'#b8e9ff');tx('Bosses defeated: '+xmasBest+' / 5',W/2,183,17,'#ffd54f');tx('CHRISTMAS COINS: '+xmasCoins,W/2,220,22,'#80deea');btn(W/2-110,226,220,38,xmasDailyReady()?'CLAIM DAILY GIFT · 150 COINS':'DAILY GIFT CLAIMED',xmasDailyClaim,xmasDailyReady()?'#2e9e4f':'#455a64',13);['Frostfang','Krampus','Snow Queen','Yule Titan','Winter King'].forEach((n,i)=>{const X=W/2-260+i*105;rr(X,280,94,70,10,'#102c4b',i<xmasBest?'#80deea':'#ffffff35',2);tx('BOSS '+(i+1),X+47,304,12,'#9ad');tx(n,X+47,330,10,'#fff')});btn(W/2-245,374,210,58,'START EVENT',()=>{if(heroOwned(ch))newGame(ch,'xmas')},'#168bba',20);btn(W/2-15,374,210,58,'EVENT SHOP',()=>state='xmasshop','#b7791f',19);btn(W/2+215,374,150,58,'BACK',()=>state='title','#37474f',18);tx('Event currency and rewards save separately from campaign and ranked',W/2,440,13,'#b0bec5')}function drawChristmasShop(){x.fillStyle='#071a32';x.fillRect(0,0,W,H);tx('WINTERFRONT EVENT SHOP',W/2,42,28,'#dff7ff');tx('CHRISTMAS COINS: '+xmasCoins,W/2,76,17,'#80deea');btn(W-132,12,112,38,'BACK',()=>state='xmas','#37474f',15);const items=[['pearlpack','Pearl Cache','250 Pearls',180,()=>{SOC.pearls+=250;socSave()}],['berrypack','Berry Crate','25,000 Berries',120,()=>{BANK+=25000;localStorage.setItem('glb_bank',BANK);socSave()}],['heroVoucher','Hero Unlock Voucher','Unlock next unowned hero',420,()=>{if(!grantXmasHero()){xmasCoins+=420;delete xmasClaims.heroVoucher;toasts.push({n:'No hero available',d:'Coins refunded because every hero is unlocked',l:300,ic:'🪙'})}}],['frostpet','Frost Penguin Pet','Permanent pet unlock',500,()=>{if(!grantXmasPet()){xmasCoins+=500;delete xmasClaims.frostpet;toasts.push({n:'No pet available',d:'Coins refunded because every pet is unlocked',l:300,ic:'🪙'})}}],['wintertitle','Winter Champion Title','Permanent title',300,()=>{SOC.xmasTitle='Winter Champion';socSave()}],['snowtrail','Snowfall Aura','Permanent cosmetic',420,()=>{SOC.xmasSnow=1;socSave()}]];items.forEach((it,i)=>{const X=36+(i%3)*350,Y=112+Math.floor(i/3)*155;rr(X,Y,320,132,14,'#102c4b',xmasClaims[it[0]]?'#80deea':'#ffffff40',2);tx(it[1],X+170,Y+34,18,'#fff');tx(it[2],X+170,Y+59,13,'#b0bec5');btn(X+90,Y+82,210,36,xmasClaims[it[0]]?'CLAIMED':'BUY · '+it[3]+' COINS',()=>xmasBuy(it[0],it[3],it[4]),xmasClaims[it[0]]?'#455a64':xmasCoins>=it[3]?'#168bba':'#555',14)});tx('Purchased rewards stay after the event closes',W/2,438,13,'#b0bec5')}function draw(){bt=[];x.save();if(shake>0){if(SHK)x.translate((Math.random()-.5)*shake,(Math.random()-.5)*shake);shake*=.85}x.translate(W/2,H/2);x.scale(zm,zm);x.translate(-W/2,-H/2);
 bg();
 if(state==='title'){x.fillStyle='#0007';x.fillRect(0,0,W,H);
  const pulse=.5+.5*Math.sin(t*.035);const halo=x.createRadialGradient(W/2,165,18,W/2,165,310);halo.addColorStop(0,'rgba(255,205,75,'+(.20+pulse*.10)+')');halo.addColorStop(1,'rgba(20,90,150,0)');x.fillStyle=halo;x.fillRect(0,0,W,H);
  for(let i=0;i<46;i++){const sx=(i*197+Math.sin(t*.012+i)*22)%W,sy=(i*83+t*(.12+i%3*.025))%330;x.fillStyle='rgba(255,230,160,'+(.18+(i%5)*.12)+')';x.fillRect(sx,sy,1+(i%3),1+(i%3))}
  x.save();x.textAlign='center';x.shadowColor='#ffbf36';x.shadowBlur=18+pulse*18;tx('GRAND LINE',W/2,120,70,'#ffd23f');x.shadowBlur=12+pulse*10;tx('B R A W L',W/2,190,50,'#fff');x.restore();tx('✦ GALAXY EDITION ✦',W/2,230,20,'#e1bee7');
  fig(W/2,G,{s:1.6,f:1,col:CH[0].col,hat:'straw',scar:1,mv:0});btn(W/2-120,250,240,64,'SET SAIL',()=>state='select',undefined,28);btn(W/2+130,250,190,48,'👤 ACCOUNT',glbAccountOpen,'#246d9e',16);btn(W/2-330,326,200,48,'🏪 SHOP'+(qClaimable()?' ●':''),()=>{state='social';socTab='shop';ssSub='gacha';ctl.style.display='none'},'#f9a825',20);btn(W-64,8,54,40,'⛶',toggleFS,'#37474f',20);btn(10,8,64,40,'⚙'+(ERRLOG.length?'!':''),()=>{state='diag';diagMsg=''},ERRLOG.length?'#c62828':'#37474f',20);btn(10,102,120,38,'🤖 GPT CORNER',()=>{state='gpt';ctl.style.display='none'},'#176b83',13);btn(10,194,120,38,'🛒 BERRY SHOP',()=>{vaultConv();state='mshop';msTab='up';ctl.style.display='none'},'#f57c00',12);btn(10,56,120,38,'👤 PROFILE',()=>{state='profile';ctl.style.display='none'},'#246d9e',13);btn(10,148,120,38,'📖 CAPTAIN LOG',()=>{dailyCheck();logTab='overview';state='log';ctl.style.display='none'},'#6a4c93',13);btn(10,240,120,38,'🏆 RANKED',()=>{state='rank';ctl.style.display='none'},'#b8860b',15);btn(10,286,120,38,'🎄 CHRISTMAS',()=>{state='xmas';ctl.style.display='none'},'#168bba',13);btn(10,332,120,38,'📜 CONTRACTS',()=>{glbContracts=glbLoadContracts();state='contracts';ctl.style.display='none'},'#00897b',13);btn(10,378,120,38,'🏅 500 MASTERY',()=>{glbMastery=glbMasteryLoad();glbMasteryTrack=0;glbMasteryPage=0;state='mastery';ctl.style.display='none'},'#8e6bb0',12);btn(W/2+130,326,200,48,'🏪 SHOP',()=>{state='social';socTab='shop';ssSub='gacha';ctl.style.display='none'},'#00897b',20);if(lastMsg)tx('💬 '+(lastMsg.n||'')+': '+String(lastMsg.t).slice(0,70),W/2,424,13,'#cfd8dc');btn(W/2-120,326,240,48,'🏆 TROPHIES',()=>state='ach','#7e57c2',20);togRow(10+OX,H-56,102,42,10,4);btn(828,H-56,150,42,'GFX: '+QL.n,()=>setQ(QI+1),'#455a8c',13);btn(548+OX,H-56,170,42,'MODE: '+DN[DIF].toUpperCase()+' +'+Math.round((difficultyBerryMult()-1)*100)+'% BERRIES',()=>{DIF=(DIF+1)%5;localStorage.setItem('glb_dif',DIF)},['#2e9e4f','#455a8c','#c0392b','#8e24aa','#212121'][DIF],12);btn(W-210,H-56,90,42,MUSIC?'🎵':'🎵✖',()=>setMusic(!MUSIC),MUSIC?'#2e9e4f':'#455a64',18);btn(W-110,H-56,90,42,MUTE?'🔇':'🔊',()=>{MUTE=!MUTE;localStorage.setItem('glb_mute',MUTE?'1':'0')},'#37474f',20);tx('Best bounty: '+(best*1000).toLocaleString()+' ฿',W/2,398,18,'#ffeb3b');tx('Fan-made game · not affiliated with any publisher',W/2,H-14,11,'#fffa')}
 else if(state==='select'){x.fillStyle='#0008';x.fillRect(0,0,W,H);if(!heroOwned(ch))ch=0;if(!petOwned(petSel))petSel=0;tx('CHOOSE YOUR POWER · OVERDRIVE EDITION',W/2,26,26,'#ffd23f');tx('🦪 '+SOC.pearls,W-16,26,18,'#ffd23f','right');
  const list=[];CH.forEach((c,i)=>{if(!selOwn||heroOwned(i))list.push(i)});const pages=Math.max(1,Math.ceil(list.length/6));if(selPage>=pages)selPage=pages-1;btn(18,8,105,30,'◀ PREV',()=>{selPage=(selPage+pages-1)%pages},'#37474f',12);btn(W-123,8,105,30,'NEXT ▶',()=>{selPage=(selPage+1)%pages},'#37474f',12);btn(W/2-82,8,164,30,'↩ BACK TO MENU',()=>{state='title';selPage=0;clearKeys();paused=false},'#8b3f55',12);
  list.slice(selPage*6,selPage*6+6).forEach((i,k)=>{
   const C=CH[i],w=350,X=10+(k%3)*360,Y=48+Math.floor(k/3)*176,h=164,lock=lockOf(i);
   rr(X,Y,w,h,16,'#10243fee',i===ch?'#ffd23f':lock?'#9b78d1':'#ffffff45',i===ch?4:2);
   fig(X+54,Y+93,{s:.86,f:1,col:C.col,hat:HATS[i],scar:i===0,mv:0});
   tx(C.n,X+112,Y+23,17,'#fff','left',false);
   tx(C.tag,X+112,Y+42,12,'#ffd23f','left',false);
   tx('Mastery Lv '+mlv(i)+' · '+(MAST[i]||0)+' XP',X+112,Y+59,10,'#9be79b','left',false);
   tx('★'.repeat(starOf(i))+'☆'.repeat(5-starOf(i))+(SOC.awk[i]?' ✦':''),X+112,Y+76,12,SOC.awk[i]?'#ffd23f':'#ffe082','left',false);
   wrapT(C.desc,X+112,Y+94,w-124,9);
   tx('Special: '+C.sp,X+112,Y+132,9,'#b980ff','left',false);
   if(C.shopTier!==undefined)tx(heroBuffLabel(C),X+112,Y+148,8,'#9be79b','left',false);
   if(!lock)btn(X+112,Y+137,210,23,i===ch?'SELECTED ✓':'SELECT HERO',()=>{ch=i;sfx(500,.1)},i===ch?'#21834b':'#246d9e',11);
   bt.push({X,Y,w,h,fn:()=>{if(!lock){ch=i;sfx(500,.1)}}});
   if(lock){
    rr(X,Y,w,h,16,'#0009');
    tx('🔒',X+54,Y+85,34,'#fff','center',false);
    if(C.lk){wrapT(C.lkt||'Story locked',X+112,Y+105,w-124,10)}
    else{
     const need=heroRequiredLevel(i),levelOK=glbPlayerLevel()>=need;
     tx(C.n,X+112,Y+25,17,'#fff','left',false);
     tx('🦪 '+C.price.toLocaleString()+' Pearls',X+112,Y+67,13,'#ffd23f','left',false);
     btn(X+112,Y+112,210,38,levelOK?'UNLOCK HERO':'NEED CAPTAIN LV '+need,()=>{if(levelOK)buyHero(i)},levelOK&&SOC.pearls>=C.price?'#c58a20':'#45505e',14);
    }
   }
  });
  btn(130+OX-100,425,250,56,'PET: '+PN[petSel],nextPet,'#455a8c',18);tx(PD[petSel],255+OX-100,493,11,'#dfe9f5');
  btn(W/2-110,425,220,56,'START',()=>{if(heroOwned(ch))newGame(ch)},heroOwned(ch)?'#2e9e4f':'#555',26);btn(278,425,145,56,'🎯 BOUNTY HUNT · W57',()=>{if(heroOwned(ch))newGame(ch,'bounty')},heroOwned(ch)?'#087e8b':'#555',14);const navY=Math.max(390,Math.min(H-68,425));btn(670,navY,60,56,'◀ PREV',()=>{selPage=(selPage+pages-1)%pages},'#37474f',14);btn(740,navY,60,56,'NEXT ▶',()=>{selPage=(selPage+1)%pages},'#37474f',14);tx('PAGE '+(selPage+1)+' / '+pages+' · SWIPE TO BROWSE',735,navY-9,12,'#dfe9f5','center',false);
  btn(810,365,120,42,'✦ EVOLUTION',()=>state='evolution','#7e57c2',13);btn(810,425,120,56,selOwn?'OWNED: ON':'OWNED: OFF',()=>{selOwn=!selOwn;selPage=0},selOwn?'#2e9e4f':'#455a64',12);btn(940,425,120,56,'🏪 SHOP',()=>{state='social';socTab='shop';ssSub='heroes'},'#f9a825',16)}
 else if(state==='evolution'){x.fillStyle='#071426';x.fillRect(0,0,W,H);const lv=glbEvoLevel(ch),xp=glbEvoXP(ch),names=['Base Form',CH[ch].sp+' Ascendant',CH[ch].n+' Awakened',CH[ch].n+' Transcendent'];tx('HERO EVOLUTION',W/2,52,34,'#ffd23f');btn(18,14,100,36,'◀ BACK',()=>state='select','#37474f',14);fig(W/2,155,{s:1.65,f:1,col:CH[ch].col,hat:HATS[ch],scar:ch===0,mv:0});tx(CH[ch].n,W/2,260,26,'#fff');tx(names[lv],W/2,296,22,'#d7a7ff');tx('Evolution level '+lv+' / 3',W/2,330,17,'#9be79b');tx('Progress '+xp+' / 150 XP',W/2,358,16,'#dfe9f5');rr(W/2-220,375,440,16,8,'#263b52','#fff4',1);rr(W/2-218,377,436*Math.min(1,xp/150),12,6,'#9b59b6');tx('Each evolution stage grants +6% permanent hero damage',W/2,420,15,'#ffd23f');tx('Earn evolution XP by clearing waves with this hero. Boss waves grant +3.',W/2,448,13,'#cfd8dc');tx('Stages unlock at 25 · 75 · 150 XP',W/2,475,13,'#9ad');}
 else if(state==='xmas'){drawChristmasLobby()}else if(state==='xmasshop'){drawChristmasShop()}else if(state==='contracts'){drawContracts()}else if(state==='mastery'){drawMastery()}else if(state==='profile'){drawCaptainProfile()}else if(state==='rank'){drawRank()}
 else if(state==='rankresult'){drawRankResult()}
 else if(state==='gpt'){drawGPTCorner()}
 else if(state==='diag'){drawDiag()}
 else if(state==='social'){drawSocial()}
 else if(state==='log'){drawCaptainLog()}
 else if(state==='ending'){drawEnding()}
 else if(state==='victory'){x.fillStyle='#000b';x.fillRect(0,0,W,H);for(let i=0;i<90;i++){x.fillStyle=['#ffd23f','#ff5252','#4fc3f7','#81c784','#e1bee7'][i%5];x.fillRect((i*73+Math.sin(t*.03+i)*30)%W,(i*41+t*(1.5+i%3))%H,6,10)}tx('VICTORY!',W/2,80,76,'#ffd23f');tx('You defeated the Sky Emperor — you are the Pirate King!',W/2,140,22);tx('Bounty '+(score*1000).toLocaleString()+' ฿   ·   Kills '+kills+'   ·   Wave '+wave,W/2,185,18,'#dfe9f5');tx('🌌 Cosmo (character) and 🌟 Nova (pet) are unlocked!',W/2,235,20,'#e1bee7');tx('Keep sailing into Galaxy waters: the sea gets harder and stranger.',W/2,275,16,'#9be79b');btn(W/2-250,330,230,64,'CONTINUE ▶',afterBoss,'#2e9e4f',24);btn(W/2+20,330,230,64,'CASH OUT',()=>{const l0=mlv(ch);MAST[ch]=(MAST[ch]||0)+score;localStorage.setItem('glb_mast',JSON.stringify(MAST));if(score>best){best=score;localStorage.setItem('glb_best',best)}state='title'},'#c0392b',24);if(BOT)tx('Auto-continuing…',W/2,430,15,'#9be79b')}
 else if(state==='mshop'){drawMenuShop()}
 else if(state==='relic'){x.fillStyle='#000b';x.fillRect(0,0,W,H);tx('CHOOSE A RELIC',W/2,50,38,'#ffd23f');tx('A reward for beating the boss — it lasts the whole run',W/2,88,15,'#dfe9f5');relOpts.forEach((r,i)=>{const X=40+OX+i*290,Y=120,w=260,h=270;rr(X,Y,w,h,18,'#10243f','#ffd23f',4);tx(r.e,X+w/2,Y+70,64,'#fff','center',false);tx(r.n,X+w/2,Y+135,22);wrapT(r.d,X+w/2,Y+175,220,15);btn(X+30,Y+205,w-60,46,'TAKE',()=>pickRelic(r),'#2e9e4f',20)});if(ASH||BOT)tx('Auto-picking…',W/2,430,16,'#9be79b')}
 else if(state==='ach'){x.fillStyle='#0009';x.fillRect(0,0,W,H);tx('TROPHIES  '+Object.keys(AS).length+'/'+ACH.length,W/2,40,32,'#ffd23f');ACH.forEach((a,i)=>{const X=14+OX+(i%3)*292,Y=80+Math.floor(i/3)*46,got=AS[a[0]];rr(X,Y,284,40,12,got?'#1b3d2a':'#10243f',got?'#7dff9a':'#fff4',2);tx((got?'🏆 ':'🔒 ')+a[1],X+12,Y+13,13,got?'#ffd23f':'#9ab','left');tx(a[2],X+12,Y+29,11,'#dfe9f5','left')});btn(W/2-100,452,200,34,'BACK',()=>state='title','#37474f',22)}
 else{drawWorld();hud();if(state==='play')btn(W-150,54,138,34,BATTLE_SPEED>1?'⚡ SPEED '+BATTLE_SPEED+'X':'⚡ SPEED 1X',toggleBattleSpeed,BATTLE_SPEED>=4?'#ff7043':BATTLE_SPEED===3?'#ff8a65':BATTLE_SPEED===2?'#b980ff':'#37474f',13);if(flash>0){x.globalAlpha=flash/20;x.fillStyle=flashC;x.fillRect(0,0,W,H);x.globalAlpha=1}
  if(paused){x.fillStyle='#000a';x.fillRect(0,0,W,H);tx('PAUSED',W/2,170,50);btn(W/2-110,220,220,60,'RESUME',()=>paused=false,'#2e9e4f');btn(W/2-110,295,220,60,'QUIT',()=>{state='title';paused=false;warMode=false;raidMode=false;ctl.style.display='none';socSave()},'#37474f');togRow((W-624)/2,372,150,44,12,8);btn(W/2-110,428,220,46,'MUSIC: '+(MUSIC?'ON':'OFF'),()=>setMusic(!MUSIC),MUSIC?'#2e9e4f':'#455a64',16);btn(W/2-350,225,220,50,'GRAPHICS: '+QL.n,()=>setQ(QI+1),'#455a8c',15);btn(W/2+130,225,220,50,'⛶ FULLSCREEN',toggleFS,'#37474f',15);btn(W/2-350,290,220,50,'SCREEN SHAKE: '+(SHK?'ON':'OFF'),()=>{SHK=!SHK;localStorage.setItem('glb_shk',SHK?'1':'0')},SHK?'#2e9e4f':'#455a64',14);btn(W/2+130,290,220,50,'VIBRATION: '+(VIB?'ON':'OFF'),()=>{VIB=!VIB;localStorage.setItem('glb_vib',VIB?'1':'0');if(VIB&&navigator.vibrate)navigator.vibrate(30)},VIB?'#2e9e4f':'#455a64',14);btn(W/2-350,428,220,46,'BUTTONS: '+Math.round(ctlScale()*100)+'%',cycleCtlSize,'#455a8c',15);btn(W/2+130,428,220,46,'HAND: '+(localStorage.getItem('glb_lh')==='1'?'LEFT':'RIGHT'),toggleHand,'#455a8c',15)}
  if(state==='shop'){x.fillStyle='#000b';x.fillRect(0,0,W,H);tx('WAVE '+wave+' CLEARED',W/2,28,30,'#ffeb3b');tx('🪙 '+p.ber+' berries',W/2,62,20,'#ffd23f');
   ['up','gear','pot','perm','sell'].forEach((k,i)=>btn(12+i*90,8,86,34,k==='up'?'UPGRADE':k==='gear'?'GEAR':k==='pot'?'POTION':k==='perm'?'FOREVER':'SELL',()=>{shopTab=k},shopTab===k?'#e3353a':'#37474f',12));tx('🛡 '+Math.round(Math.min(.8,(p.armor||0)+p.G.arm)*100)+'% · ❤ '+p.maxhp+' · ⚔×'+(p.as||1).toFixed(2),W-12,26,13,'#9be79b','right',false);
   if(shopTab==='sell')drawShopSell();else if(shopTab==='perm')drawShopPerm();else if(shopTab!=='up')drawShopX();else{const nS=SHOP.length,per=Math.ceil(nS/2),w=Math.floor((W-24)/per)-8;
   SHOP.forEach((s,i)=>{const r=Math.floor(i/per),X=12+(i%per)*(w+8),Y=82+r*154,h=148,pr=upPrice(s,i),ok=p.ber>=pr;rr(X,Y,w,h,12,'#10243f',ok?'#ffd23f':'#fff4',3);tx(s.n,X+w/2,Y+16,w<110?13:16);wrapT(s.d,X+w/2,Y+38,w-14,11);tx('Lv '+lv[i],X+w/2,Y+94,12,'#9ad');
    rr(X+8,Y+106,w-16,34,9,ok?'#2e9e4f':'#555','#fff',2);tx('🪙 '+pr,X+w/2,Y+123,16);bt.push({X,Y,w,h,fn:()=>{if(p.ber>=pr){p.ber-=pr;lv[i]++;s.fn();sfx(700,.15,'sine',.06,400)}}})});}
   btn(W/2-130,398,260,56,'NEXT WAVE ▶',startWave,'#e3353a',24);btn(40,398,250,56,'⚡ SMART BUY',smartBuy,'#7e57c2',20);btn(W-290,398,250,56,'AUTO-SHOP: '+(ASH||BOT?'ON':'OFF'),()=>{ASH=!ASH;localStorage.setItem('glb_ash',ASH?'1':'0')},ASH||BOT?'#2e9e4f':'#455a64',16);if(ASH||BOT)tx('Auto-continuing in '+Math.max(0,Math.ceil((170-shopT)/60))+'s',165,470,13,'#9be79b');tx(shopLog,W/2,486,14,'#9be79b');tx(boss||(wave+1)%3===0||wave+1===50?'⚠ Boss incoming next wave!':'',W/2,468,15,'#ff9800')}
  if(state==='over'){x.fillStyle='#000c';x.fillRect(0,0,W,H);tx('DEFEATED',W/2,100,56,'#ff5252');tx('Final bounty: '+(score*1000).toLocaleString()+' ฿',W/2,170,28);tx('Reached wave '+wave,W/2,208,20,'#ffd23f');tx('💰 Money earned this run: +'+(p.rp||0)+' 🦪   (total '+SOC.pearls+')',W/2,372,17,'#80deea');tx('Rank: '+rankOf(score),W/2,236,20,'#b980ff');tx('Kills '+kills+'  ·  Best combo '+bestC+'  ·  Berries '+totB+'  ·  Pet Lv '+(pet?pet.lvl:1),W/2,400,16,'#dfe9f5');if(mInfo)tx('Mastery +'+mInfo.g+(mInfo.l1>mInfo.l0?'  —  LEVEL UP! Lv'+mInfo.l1:'  (Lv'+mInfo.l1+')'),W/2,428,16,'#b980ff');if(newBest)tx('★ NEW BEST BOUNTY ★',W/2,268,24,'#ffeb3b');
   btn(W/2-250,300,230,64,'RETRY',()=>newGame(ch),'#2e9e4f',26);btn(W/2+20,300,230,64,'MENU',()=>state='select','#37474f',26)}}
 toasts.forEach(q=>q.l--);toasts=toasts.filter(q=>q.l>0);toasts.forEach((q,i)=>{const sl=Math.min(1,q.l/15,(200-q.l)/15),X=10-(1-sl)*290,Y=100+i*52;rr(X,Y,270,46,12,'#10243fee','#ffd23f',3);tx((q.ic||'🏆')+' '+q.n,X+12,Y+16,16,'#ffd23f','left');tx(q.d,X+12,Y+34,12,'#dfe9f5','left')});
 x.restore()}
function wrapT(s,X,Y,w,sz){x.font='bold '+sz+'px sans-serif';const ws=s.split(' ');let l='',yy=Y;ws.forEach(wd=>{if(x.measureText(l+wd).width>w){tx(l,X,yy,sz,'#dfe9f5');yy+=sz+5;l=wd+' '}else l+=wd+' '});tx(l,X,yy,sz,'#dfe9f5')}
c.addEventListener('pointerdown',e=>{e.preventDefault();const r=c.getBoundingClientRect(),mx=(e.clientX-r.left)*W/r.width,my=(e.clientY-r.top)*H/r.height;
 for(let i=bt.length-1;i>=0;i--){const b=bt[i];if(mx>=b.X&&mx<=b.X+b.w&&my>=b.Y&&my<=b.Y+b.h){b.fn();sfx(520,.07);return}}});
genWorld();socLoad();socFix();if(SOC&&SOC.clan){if(!SOC.clan.mine)SOC.clan=null;else{SOC.clan.mem=[];SOC.war=null}socSave()}seedChat();layoutCtl();
function persistAllGameData(){try{xmasSave();socSave();svM();saveRank();localStorage.setItem('glb_mast',JSON.stringify(MAST));localStorage.setItem('glb_best',String(Math.max(0,Number(best)||0)));localStorage.setItem('glb_endbest',String(Math.max(0,Number(bestEnd)||0)));localStorage.setItem('glb_brbest',String(Math.max(0,Number(bestBR)||0)));saveGameBackup()}catch(e){}}
setInterval(persistAllGameData,5000);
addEventListener('pagehide',persistAllGameData);
document.addEventListener('visibilitychange',()=>{if(document.hidden)persistAllGameData()});

function capFx(){const eco=QI<=1||lowFx;const a=eco?90:(QI===2?220:380),b=eco?20:(QI===2?48:80),c=eco?100:(QI===2?180:260);if(parts.length>a)parts=parts.slice(-a);if(fx.length>b)fx=fx.slice(-b);if(texts.length>40)texts=texts.slice(-40);if(shots.length>c)shots=shots.slice(-c);if(bul.length>c)bul=bul.slice(-c);if(coins.length>90)coins=coins.slice(-90);if(corpses.length>(eco?8:24))corpses=corpses.slice(-(eco?8:24));if(TR.length>(eco?8:24))TR=TR.slice(-(eco?8:24))}
function frame(ts){requestAnimationFrame(frame);if(document.hidden)return;if(!lastTs){lastTs=ts;lastDr=ts;lastRender=ts;try{x.setTransform(RK,0,0,RK,0,0);draw()}catch(err){console.error('Initial render failed',err)}return}let dt=ts-lastTs;lastTs=ts;if(dt>120)dt=120;accT+=dt;let n=0;const renderEvery=is30FPS()?33.333:16.667;
 try{while(accT>=16.667&&n<3){for(let si=0;si<BATTLE_SPEED;si++)update();accT-=16.667;n++}if(accT>34)accT=0}catch(err){accT=0;console.error('Game update failed',err);try{logErr('update',err&&err.message)}catch(e){}}
 if(ts-lastRender>=renderEvery-1){lastRender=ts;sfxN=0;try{capFx();x.setTransform(RK,0,0,RK,0,0);draw();const d=ts-lastDr;lastDr=ts;drAvg=drAvg*.97+Math.min(d,100)*.03;if(drAvg>renderEvery+9){if(++lowCnt>240){if(QI>0){setQ(QI-1);toasts.push({n:'Graphics lowered',d:'Now '+QL.n+' to keep the game smooth',l:200,ic:'⚙️'})}lowCnt=-400}}else lowCnt=Math.max(0,lowCnt-1);lowFx=QI===0}catch(err){console.error('Game render failed',err);try{x.setTransform(1,0,0,1,0,0);x.fillStyle='#06101f';x.fillRect(0,0,c.width,c.height);x.fillStyle='#fff';x.font='bold 18px sans-serif';x.textAlign='center';x.fillText('GAME RENDER ERROR',c.width/2,c.height/2-10);x.font='13px sans-serif';x.fillText(String(err&&err.message||err).slice(0,100),c.width/2,c.height/2+18)}catch(e){}}}}
requestAnimationFrame(frame);

/* Embedded from js/hero-visuals.js */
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

/* Embedded from js/expansion.js */
/* Grand Line Brawl: Crew & Frontier Expansion
   Keeps the original offline save model. All expansion progress uses glb_ keys. */
(function(){
'use strict';
const CREW_KEY='glb_crew_team', BOND_KEY='glb_crew_bonds', EXP_KEY='glb_frontier_progress', RECRUIT_KEY='glb_crew_recruits';
let recruits=(()=>{try{const q=JSON.parse(localStorage.getItem(RECRUIT_KEY)||'[]');return Array.isArray(q)?q.filter(Number.isInteger):[]}catch(e){return[]}})();
function saveRecruits(){try{localStorage.setItem(RECRUIT_KEY,JSON.stringify(recruits))}catch(e){}}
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
var crewActive=false, frontierIndex=-1, frontierBoss=0, challengeKind='', challengeRewarded=false;
try{Object.defineProperty(window,'crewActive',{configurable:true,get:function(){return crewActive},set:function(v){crewActive=!!v}})}catch(e){window.crewActive=false}
function loadCrew(){let q;try{q=JSON.parse(localStorage.getItem(CREW_KEY)||'null')}catch(e){}if(!q||typeof q!=='object')q={slots:[],relic:'none'};q.slots=Array.isArray(q.slots)?q.slots.slice(0,3):[];q.relic=q.relic||'none';return q}
function saveCrew(){try{localStorage.setItem(CREW_KEY,JSON.stringify(crew))}catch(e){}}
function loadBonds(){try{return JSON.parse(localStorage.getItem(BOND_KEY)||'{}')||{}}catch(e){return{}}}
function saveBonds(){try{localStorage.setItem(BOND_KEY,JSON.stringify(bonds))}catch(e){}}
function loadFrontier(){try{return JSON.parse(localStorage.getItem(EXP_KEY)||'null')||{unlocked:0,clears:[0,0,0],relics:[]}}catch(e){return{unlocked:0,clears:[0,0,0],relics:[]}}}
function saveFrontier(){try{localStorage.setItem(EXP_KEY,JSON.stringify(frontier))}catch(e){}}
function bondOf(id){return bonds[id]||(bonds[id]={xp:0,level:1})}
function crewUpgradeData(id){const b=bondOf(id);if(!b.upgrades||typeof b.upgrades!=='object')b.upgrades={};['power','vitality','haste','special'].forEach(k=>{b.upgrades[k]=Math.max(0,Math.min(10,Number(b.upgrades[k])||0))});return b.upgrades}
function crewUpgradeCost(id,key){const lv=crewUpgradeData(id)[key]||0;return Math.round((12000+id*1100)*Math.pow(1.72,lv))}
function buyCrewUpgrade(id,key){const up=crewUpgradeData(id),cost=crewUpgradeCost(id,key);if(up[key]>=10||BANK<cost)return;BANK-=cost;up[key]++;saveBonds();localStorage.setItem('glb_bank',String(BANK));if(typeof svM==='function')svM();toasts.push({n:CH[id].n+' upgraded',d:key.toUpperCase()+' Lv '+up[key]+' · '+cost.toLocaleString()+' Berries',l:220,ic:'⚓'});sfx(700,.2,'sine',.06,350)}
function bondNeed(level){return 18+Math.max(1,level)*12}
/* Pair bonds are keyed by both hero IDs, so every captain/companion pairing has its own saved progression. */
function pairBondKey(a,b){const lo=Math.min(Number(a),Number(b)),hi=Math.max(Number(a),Number(b));return 'pair_'+lo+'_'+hi}
function pairBondOf(a,b){if(!Number.isInteger(Number(a))||!Number.isInteger(Number(b))||Number(a)===Number(b))return{xp:0,level:0};const k=pairBondKey(a,b);let q=bonds[k];if(!q||typeof q!=='object')q=bonds[k]={xp:0,level:0};q.xp=Math.max(0,Number(q.xp)||0);q.level=Math.max(0,Math.min(5,Number(q.level)||0));return q}
function pairBondNeed(level){return 40+Math.max(0,level)*35}
function addPairBond(a,b,n){if(!Number.isInteger(Number(a))||!Number.isInteger(Number(b))||Number(a)===Number(b)||!CH[a]||!CH[b])return;const q=pairBondOf(a,b);if(q.level>=5)return;q.xp+=Math.max(1,Math.floor((Number(n)||1)*.5));while(q.level<5&&q.xp>=pairBondNeed(q.level)){q.xp-=pairBondNeed(q.level);q.level++;if(typeof toasts!=='undefined')toasts.push({n:'HERO BOND LEVEL UP',d:CH[a].n+' + '+CH[b].n+' · Bond Lv '+q.level+'/5',l:230,ic:'💠'});}saveBonds()}
function pairBondBonus(a,b){return 1+pairBondOf(a,b).level*.012}
function addBond(id,n){const b=bondOf(id);b.xp=(b.xp||0)+n;while(b.level<20&&b.xp>=bondNeed(b.level)){b.xp-=bondNeed(b.level);b.level++;if(typeof toasts!=='undefined')toasts.push({n:'Crew bond increased',d:CH[id].n+' reached Bond Lv '+b.level,l:180,ic:'💠'});}if(Number.isInteger(ch)&&ch!==id)addPairBond(ch,id,n);saveBonds()}
function ownedHeroes(){return recruits.filter((id,i,a)=>Number.isInteger(id)&&id>=0&&id<CH.length&&id!==ch&&a.indexOf(id)===i)}
function cleanSlots(){const own=ownedHeroes();crew.slots=crew.slots.filter((v,i,a)=>Number.isInteger(v)&&own.includes(v)&&a.indexOf(v)===i).slice(0,3);saveCrew()}
cleanSlots();
function crewRelicBonus(){return crew.relic==='vanguard'?1.12:1}
function crewInit(){
 cleanSlots();allies=[];
 crew.slots.forEach((id,k)=>{const b=bondOf(id),C=CH[id],up=crewUpgradeData(id),lv=Math.min(100,1+(b.level-1)*2),pairLv=pairBondOf(ch,id).level,hp=300+lv*4+up.vitality*90+pairLv*18;
  allies.push({id,pl:{id,name:C.n,hero:id,lv:lv+up.power*12+pairLv*4,pers:'friendly'},hero:id,pairLv,x:Math.max(30,Math.min(W-30,p.x+(k-1)*110)),y:G,face:1,hp,max:hp,cd:Math.max(10,Math.round((32+k*9)*(1-up.haste*.055))),down:0,say:260+k*120,flash:0,tr:null,k});
 });
 if(typeof texts!=='undefined')allies.forEach(a=>texts.push({x:a.x,y:a.y-100,s:a.pl.name.slice(0,12)+' joins your crew!',l:80,z:14,col:'#9be79b'}));
}
const baseNewGame=newGame;
newGame=function(i,mode){const r=baseNewGame(i,mode);crewActive=state==='play'&&mode!=='rank'&&!rankMode;challengeRewarded=false;if(crew.relic==='tideheart'&&p){p.maxhp=Math.round(p.maxhp*1.1);p.hp=p.maxhp}if(crew.relic==='compass'&&p)p.bb=(p.bb||1)*1.08;if(crewActive){crewInit();const pairLv=crew.slots.reduce((s,id)=>s+pairBondOf(ch,id).level,0);p.dm*=1+Math.min(.15,pairLv*.01)}return r};
const baseMkAllies=mkAllies;
mkAllies=function(){if(window.glbSoloRaid||rankMode){allies=[];return}if(crewActive&&!raidMode){crewInit();return}baseMkAllies()};
const basePotStep=potStep;
potStep=function(){basePotStep()};
const baseDrawAllies=drawAllies;
drawAllies=function(){if(crewActive&&!raidMode){const old=raidMode;raidMode=true;try{baseDrawAllies()}finally{raidMode=old}}else baseDrawAllies();allies.forEach(a=>{if((a.swing||0)>0){const C=CH[a.hero],col=C.acc||'#fff';x.save();x.globalAlpha=Math.min(1,a.swing/8);x.strokeStyle=col;x.lineWidth=3+(a.comboHits%3);x.lineCap='round';x.beginPath();x.arc(a.x+a.face*18,a.y-42,20+(12-a.swing)*1.4,a.face>0?-1.25:Math.PI-1.25,a.face>0?1.25:Math.PI+1.25);x.stroke();if(a.comboHits>=3){x.strokeStyle='#fff';x.lineWidth=2;x.beginPath();x.arc(a.x+a.face*23,a.y-42,29+(12-a.swing),a.face>0?-1:Math.PI-1,a.face>0?1:Math.PI+1);x.stroke()}x.restore()}})};
const baseAllyStep=allyStep;
allyStep=function(){const before=allies.map(a=>({cb:a.cb||0,sp:a.sp||0})),rates=[];allies.forEach(a=>{const C=CH[a.hero];rates.push([C,C.rate]);C.rate=Math.max(4,C.rate*(1-crewUpgradeData(a.hero).haste*.055))});baseAllyStep();rates.forEach(q=>q[0].rate=q[1]);allies.forEach((a,i)=>{const delta=Math.max(0,(a.cb||0)-before[i].cb);if(delta){const up=crewUpgradeData(a.hero);a.sp=Math.min(100,(a.sp||0)+delta*up.special*2);addBond(a.hero,delta);a.swing=12;a.comboHits=(a.comboHits||0)+delta;const C=CH[a.hero],target=en.filter(e=>e.hp>0&&e.em<=0).sort((u,v)=>Math.abs(u.x-a.x)-Math.abs(v.x-a.x))[0];if(target&&a.comboHits%3===0){for(let n=0;n<3;n++)fx.push({x:target.x+(n-1)*13,y:target.y-42,l:13,ty:'slash',col:n===1?'#fff':C.acc,a:(n-1)*.65});burst(target.x,target.y-35,C.acc,10,9);texts.push({x:a.x,y:a.y-112,s:'COMBO x'+a.comboHits,l:38,z:13,col:C.acc})}}if(a.swing>0)a.swing--;})};
const baseCrewSpecial=(typeof allySpecial==='function')?allySpecial:function(a){};allySpecial=function(a){baseCrewSpecial(a);const C=CH[a.hero],col=C.acc||'#80deea',pairLv=pairBondOf(ch,a.hero).level;flash=Math.max(flash,5);flashC=col;shake=Math.max(shake,7);for(let n=0;n<3;n++)fx.push({x:a.x,y:a.y-38,l:24+n*3,ty:'ring',col:n===1?'#fff':col,big:2+n*1.25});for(let n=0;n<8;n++){const an=n/8*Math.PI*2;parts.push({x:a.x,y:a.y-38,vx:Math.cos(an)*7,vy:Math.sin(an)*7,l:28,col})}if(pairLv>=3){texts.push({x:a.x,y:a.y-142,s:'HERO LINK · '+C.n.toUpperCase(),l:75,z:18,col});for(let n=0;n<2;n++)fx.push({x:p.x+(a.x-p.x)*n,y:p.y-38,l:30,ty:'ring',col:n?'#fff':col,big:3+n*2})}};
const baseCrewUlt=allyUlt;allyUlt=function(a){baseCrewUlt(a);const C=CH[a.hero],col=C.acc||'#d9a7ff',pairLv=pairBondOf(ch,a.hero).level;flash=Math.max(flash,12);flashC='#fff';shake=Math.max(shake,16);fx.push({x:a.x,y:a.y-38,l:28,ty:'ring',col,big:7});fx.push({x:a.x,y:a.y-38,l:24,ty:'ring',col:'#fff',big:4});for(let n=0;n<44;n++){const an=n/44*Math.PI*2,v=4+(n%5)*1.8;parts.push({x:a.x,y:a.y-38,vx:Math.cos(an)*v,vy:Math.sin(an)*v,l:38,col:n%4===0?'#fff':col})}texts.push({x:a.x,y:a.y-126,s:(C.sp||'CREW ULTIMATE').toUpperCase(),l:70,z:22,col});if(pairLv>=5){const captain=CH[ch],cc=captain?.acc||'#ffd66b';en.forEach(e=>{if(e&&e.hp>0&&e.em<=0)dmgAlly(e,Math.max(1,(p.atk||p.dm||10)*.55),Math.sign(e.x-a.x)||1)});flashC=cc;shake=Math.max(shake,20);fx.push({x:p.x,y:p.y-38,l:36,ty:'ring',col:cc,big:10});fx.push({x:a.x,y:a.y-38,l:36,ty:'ring',col,big:8});texts.push({x:(p.x+a.x)/2,y:Math.min(p.y,a.y)-125,s:'DUO ULTIMATE!',l:100,z:26,col:'#fff'})}};
const baseDmgAlly=dmgAlly;
dmgAlly=function(e,d,dir){return baseDmgAlly(e,d*crewRelicBonus(),dir)};
const baseIsI=isI;
isI=function(){if(crewActive&&frontierIndex>=0)return ISL.length-FRONTIER.length+frontierIndex;return baseIsI()};
FRONTIER.forEach(q=>ISL.push({n:q.name,sky:q.sky,sea:q.sea,deck:q.deck,deco:q.deco}));
const baseSpawn=spawn;
spawn=function(fty){baseSpawn(fty);if((frontierIndex>=0||challengeKind==='raid')&&en.length){const e=en[en.length-1];if(e&&e.ty==='boss'&&!e._frontierNamed){const idx=frontierIndex>=0?frontierIndex:((p&&p.bossKills||0)%3),stage=frontierIndex>=0?Math.min(2,p&&p.bossKills||0):Math.min(2,p&&p.bossKills||0);e.name=frontierIndex>=0?FRONTIER_BOSSES[idx][stage]:['Ironclad Ravager','Voidstorm Leviathan','The Grandline Annihilator'][stage];e.col=frontierIndex>=0?FRONTIER_COLORS[idx][stage]:['#b26a35','#4b3c91','#b33d67'][stage];e._frontierNamed=1;e.s= Math.max(e.s||1,1.45);e.hp*=1.12;e.max=e.hp;}}if(en.length)capEnemyStats(en[en.length-1]);};
const baseUpdate=update;
update=function(){
if(state==='glbcrew'||state==='glbfrontier'||state==='glbfrontierresult'||state==='glbraidresult')return;baseUpdate();if(crewActive&&state==='play'&&!paused&&!raidMode)allyStep();if(challengeKind&&state==='shop'&&p&&p.bossKills>=3&&!challengeRewarded)finishChallenge()};
function finishChallenge(){
 challengeRewarded=true;window.addHeroMastery(ch,challengeKind==='frontier'?120:150);glbEvoAdd(ch,25);if(pet&&pet.down===0)petXP(45);crewActive=false;allies=[];raidMode=false;window.glbSoloRaid=false;ctl.style.display='none';
 const isFront=frontierIndex>=0;
 if(isFront){frontier.clears[frontierIndex]=Math.max(frontier.clears[frontierIndex]||0,1);frontier.unlocked=Math.min(2,Math.max(frontier.unlocked,frontierIndex+1));const relic=['vanguard','tideheart','compass'][frontierIndex];if(!frontier.relics.includes(relic))frontier.relics.push(relic);saveFrontier();BANK+=60000;SOC.pearls=(SOC.pearls||0)+40;localStorage.setItem('glb_bank',String(BANK));socSave();challengeRewarded=true;state='glbfrontierresult';}
 else{BANK+=100000;SOC.pearls=(SOC.pearls||0)+75;localStorage.setItem('glb_bank',String(BANK));socSave();state='glbraidresult'}
}
function beginFrontier(i){if(i>frontier.unlocked)return;frontierIndex=i;challengeKind='frontier';frontierBoss=0;challengeRewarded=false;newGame(ch,'bossrush');}
function beginRaid(){frontierIndex=-1;challengeKind='raid';challengeRewarded=false;window.glbSoloRaid=true;crewActive=false;allies=[];newGame(ch,'bossrush');}
function beginEndless(){frontierIndex=-1;challengeKind='';crewActive=true;newGame(ch,'endless')}
function exitExpansion(){crewActive=false;frontierIndex=-1;challengeKind='';crewShop=false;allies=[];window.glbSoloRaid=false;state='select';ctl.style.display='none';}
let crewPage=0,crewSlot=0,crewUpgradeId=-1;
let crewShop=false,crewShopPage=0;
function buyCrewRecruit(id){const price=crewRecruitPrice(id);if(!Number.isInteger(id)||id<0||id>=CH.length||id===ch||recruits.includes(id)||Number(SOC.pearls||0)<price)return;SOC.pearls-=price;recruits.push(id);saveRecruits();socSave();cleanSlots();toasts.push({n:CH[id].n+' recruited!',d:'Crew companion unlocked · add them to a crew slot',l:260,ic:CH[id].e||'⚓'});sfx(800,.3,'sine',.07,500)}
function crewRecruitPrice(id){return Math.min(1000000,Math.round(15000+Math.pow(Math.max(1,id+1),1.55)*1200))}
function drawCrewShop(){
 x.fillStyle='#071426';x.fillRect(0,0,W,H);const g=x.createLinearGradient(0,0,W,H);g.addColorStop(0,'#173d5b');g.addColorStop(1,'#080f20');x.fillStyle=g;x.fillRect(0,0,W,H);
 tx('CREW RECRUITMENT',W/2,30,29,'#ffd23f');tx('Recruit companions with Pearls · playable hero ownership is not required',W/2,54,12,'#c5d8ea');
 const ids=[];for(let i=0;i<CH.length;i++)if(i!==ch&&!recruits.includes(i))ids.push(i);const pages=Math.max(1,Math.ceil(ids.length/12));crewShopPage=Math.max(0,Math.min(pages-1,crewShopPage));
 ids.slice(crewShopPage*12,crewShopPage*12+12).forEach((id,k)=>{const X=14+(k%4)*272,Y=72+Math.floor(k/4)*105,C=CH[id],owned=recruits.includes(id),price=crewRecruitPrice(id);rr(X,Y,258,96,12,'#10243f',owned?'#4caf50':C.acc||'#78909c',2);fig(X+38,Y+56,{s:.66,f:1,col:C.col,hat:HATS[id],mv:0});tx(C.n,X+78,Y+22,14,'#fff','left');tx((C.tag||'Crew Fighter')+' · '+(C.sp||'Special'),X+78,Y+41,9,'#b8cce2','left');tx(owned?'RECRUITED':'Recruit fee: '+price.toLocaleString()+' Pearls',X+78,Y+58,10,owned?'#9be79b':'#ffd23f','left');btn(X+78,Y+66,164,24,owned?'UNLOCKED ✓':'RECRUIT',()=>buyCrewRecruit(id),owned?'#2e7d32':SOC.pearls>=price?'#a66a19':'#45505e',11)});
 btn(14,410,72,32,'◀',()=>crewShopPage=(crewShopPage+pages-1)%pages,'#455a8c',15);tx((crewShopPage+1)+' / '+pages,W/2,430,11,'#dfe9f5');btn(W-86,410,72,32,'▶',()=>crewShopPage=(crewShopPage+1)%pages,'#455a8c',15);btn(W/2-105,450,210,36,'BACK TO MY CREW',()=>{crewShop=false},'#37474f',14);
}
function drawCrewUpgrade(){const id=crewUpgradeId,C=CH[id],up=crewUpgradeData(id);x.fillStyle='#071426';x.fillRect(0,0,W,H);const g=x.createLinearGradient(0,0,W,H);g.addColorStop(0,'#173d5b');g.addColorStop(1,'#080f20');x.fillStyle=g;x.fillRect(0,0,W,H);tx('CREW TRAINING',W/2,42,32,'#ffd23f');fig(W/2-170,245,{s:2.1,f:1,col:C.col,hat:HATS[id],mv:0});tx(C.n,W/2+40,110,25,'#fff','left');tx('Bond Lv '+bondOf(id).level+' · '+(up.power+up.vitality+up.haste+up.special)+' total training upgrades',W/2+40,138,13,'#9be79b','left');const rows=[['power','ATTACK POWER','More damage on basic attacks, specials and ultimates'],['vitality','CREW VITALITY','More companion HP and survivability'],['haste','ATTACK SPEED','Shorter cooldown between companion attacks'],['special','SPECIAL MASTERY','Faster special meter charging']];rows.forEach((r,k)=>{const Y=174+k*62,cost=crewUpgradeCost(id,r[0]),lv=up[r[0]],ok=lv<10&&BANK>=cost;rr(420,Y,600,54,10,'#10243f',lv>=10?'#ffd23f':'#ffffff44',2);tx(r[1]+'  Lv '+lv+'/10',438,Y+19,14,'#fff','left');tx(r[2],438,Y+39,10,'#b8cce2','left');btn(840,Y+9,164,36,lv>=10?'MAX LEVEL':'UPGRADE '+cost.toLocaleString()+' ฿',()=>buyCrewUpgrade(id,r[0]),ok?'#2e8b57':'#45505e',11)});tx('Available Berries: '+Math.floor(BANK).toLocaleString(),W/2,444,14,'#ffd23f');btn(20,20,120,38,'BACK',()=>crewUpgradeId=-1,'#37474f',14)}
function drawCrew(){
 if(crewUpgradeId>=0){drawCrewUpgrade();return}
 if(crewShop){drawCrewShop();return}
 x.fillStyle='#071426';x.fillRect(0,0,W,H);
 const g=x.createLinearGradient(0,0,W,H);g.addColorStop(0,'#143b5b');g.addColorStop(1,'#080f20');x.fillStyle=g;x.fillRect(0,0,W,H);
 tx('CAPTAIN’S CREW',W/2,28,29,'#ffd23f');
 btn(W-164,10,145,32,'RECRUIT CREW',()=>{crewShop=true},'#a66a19',12);
 tx('Choose up to 3 owned heroes · every captain/companion pair has its own Hero Bond',W/2,51,12,'#c5d8ea');
 cleanSlots();
 for(let k=0;k<3;k++){
  const X=22+k*346,Y=66,id=crew.slots[k];
  rr(X,Y,330,82,12,'#10243f',crewSlot===k?'#ffd23f':'#ffffff44',crewSlot===k?3:2);
  tx('SLOT '+(k+1),X+14,Y+18,11,'#9be7ff','left');
  if(id!==undefined&&CH[id]){fig(X+48,Y+57,{s:.48,f:1,col:CH[id].col,hat:HATS[id],mv:0});tx(CH[id].n,X+86,Y+33,13,'#fff','left');const b=bondOf(id),pb=pairBondOf(ch,id);tx('Crew Lv '+b.level+' · Hero Bond '+pb.level+'/5',X+86,Y+51,10,'#9be79b','left');tx('Pair XP '+pb.xp+'/'+(pb.level<5?pairBondNeed(pb.level):'MAX'),X+86,Y+67,9,'#9bd9ff','left')}
  else tx('EMPTY',X+165,Y+49,15,'#9aa');
  btn(X+238,Y+46,78,25,'SELECT',()=>crewSlot=k,crewSlot===k?'#b8860b':'#455a8c',10);
 }
 const own=ownedHeroes(),pages=Math.max(1,Math.ceil(own.length/12));crewPage=Math.max(0,Math.min(pages-1,crewPage));
 tx('AVAILABLE CREW  '+own.length+'/'+CH.length,W/2,166,14,'#ffd23f');
 own.slice(crewPage*12,crewPage*12+12).forEach((id,k)=>{
  const X=14+(k%6)*178,Y=178+Math.floor(k/6)*68,b=bondOf(id),active=crew.slots.includes(id);
  rr(X,Y,166,62,8,'#10243f',active?'#4caf50':'#ffffff35',2);
  fig(X+22,Y+34,{s:.32,f:1,col:CH[id].col,hat:HATS[id],mv:0});
  tx(CH[id].n.slice(0,15),X+42,Y+17,9,'#fff','left');
  tx('Bond '+b.level,X+42,Y+31,9,'#9be79b','left');
  btn(X+42,Y+37,92,19,active?'REMOVE':'ADD',()=>{if(active)crew.slots=crew.slots.filter(v=>v!==id);else if(!crew.slots.includes(id)&&crew.slots.length<3){crew.slots[crewSlot]=id;crew.slots=crew.slots.filter(v=>v!==undefined)}saveCrew()},active?'#8e3b3b':crew.slots.length<3?'#2e9e4f':'#455a64',8);btn(X+137,Y+37,20,19,'↑',()=>{crewUpgradeId=id},'#a66a19',12);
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
const MODE_LEVELS={crew:5,xmas:5,bounty:10,frontier:15,raid:20,endless:25,rank:30,era:15};
let glbStoryHeroPicker=false,glbStoryHeroPage=0;
function glbDrawStoryHeroPicker(){
 const owned=CH.map((h,i)=>i).filter(i=>heroOwned(i)),pages=Math.max(1,Math.ceil(owned.length/6));glbStoryHeroPage=Math.max(0,Math.min(pages-1,glbStoryHeroPage));
 x.fillStyle='rgba(0,0,0,.82)';x.fillRect(0,0,W,H);const X=105,Y=24,MW=W-210,MH=452;rr(X,Y,MW,MH,20,'#10243f','#ffd23f',4);
 tx('CHOOSE YOUR HERO',W/2,52,28,'#ffd23f');tx('Tap a character then press START STORY',W/2,76,13,'#dcecff');
 owned.slice(glbStoryHeroPage*6,glbStoryHeroPage*6+6).forEach((i,k)=>{const col=k%3,row=Math.floor(k/3),cx=X+18+col*250,cy=94+row*145,selected=i===ch,C=CH[i];rr(cx,cy,236,132,12,selected?'#1c563e':'#172f4b',selected?'#ffd23f':'#66809b',selected?4:2);fig(cx+42,cy+87,{s:.82,f:1,col:C.col,hat:HATS[i],scar:i===0,mv:0});tx(C.n,cx+78,cy+25,15,'#fff','left',false);tx(C.tag,cx+78,cy+47,11,'#ffd23f','left',false);tx('Mastery Lv '+mlv(i),cx+78,cy+66,10,'#9be79b','left',false);btn(cx+78,cy+88,140,32,selected?'SELECTED ✓':'PICK HERO',()=>{ch=i;sfx(600,.1)},selected?'#21834b':'#246d9e',12)});
 btn(X+24,Y+MH-52,120,36,'◀ PREV',()=>{glbStoryHeroPage=(glbStoryHeroPage+pages-1)%pages},'#455a64',13);tx('PAGE '+(glbStoryHeroPage+1)+' / '+pages,W/2,Y+MH-34,13,'#dcecff');btn(X+MW-144,Y+MH-52,120,36,'NEXT ▶',()=>{glbStoryHeroPage=(glbStoryHeroPage+1)%pages},'#455a64',13);
 btn(W/2-190,Y+MH-8,150,40,'CANCEL',()=>{glbStoryHeroPicker=false},'#8e3434',14);btn(W/2+40,Y+MH-8,150,40,'START STORY ▶',()=>{if(heroOwned(ch)){glbStoryHeroPicker=false;modeStart('story')}},heroOwned(ch)?'#247a45':'#45505e',14);
}
function modeStart(mode){
 const required=MODE_LEVELS[mode]||1,current=typeof glbPlayerLevel==='function'?glbPlayerLevel():1;
 if(current<required){toasts.push({n:'MODE LOCKED',d:'Reach Captain Level '+required+' to unlock this mode · current Lv '+current,l:260,ic:'🔒'});return}
 if(mode==='crew'){crewPage=0;cleanSlots();state='glbcrew';ctl.style.display='none';return}
 if(mode==='frontier'){state='glbfrontier';ctl.style.display='none';return}
 if(mode==='rank'){newGame(ch,'rank');return}
 if(mode==='raid'){beginRaid();return}
 if(mode==='endless'){beginEndless();return}
 if(mode==='bounty'){newGame(ch,'bounty');return}
 if(mode==='xmas'){if(typeof xmasActive==='function'&&xmasActive())newGame(ch,'xmas');else{state='xmas';ctl.style.display='none'}return}
 newGame(ch,mode);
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
  const modes=[['STORY','story','#247a45'],['BOUNTY HUNT','bounty','#087e8b'],['RAID CHALLENGE','raid','#8e44ad'],['EXPLORE ISLANDS','frontier','#087e8b'],['ENDLESS','endless','#455a8c'],['RANKED','rank','#b8860b'],['CHRISTMAS','xmas','#168bba'],['MY CREW','crew','#176b83'],['EMPEROR ERA','era','#9b4f78']];
  modes.forEach((m,i)=>{const col=i%5,row=Math.floor(i/5),X=12+col*216,Y=410+row*42,need=MODE_LEVELS[m[1]]||1,lv=typeof glbPlayerLevel==='function'?glbPlayerLevel():1,locked=lv<need;btn(X,Y,204,36,m[0]+(locked?' · LV '+need:''),()=>{if(m[1]==='era'){if(locked)return;if(typeof window.glbOpenEmperorEra==='function')window.glbOpenEmperorEra();return}if(m[1]==='story'){glbStoryHeroPage=0;glbStoryHeroPicker=true}else modeStart(m[1])},locked?'#45505e':m[2],12)});if(glbStoryHeroPicker)glbDrawStoryHeroPicker();
 }
};
const baseCashOut=cashOut;
cashOut=function(){crewActive=false;frontierIndex=-1;challengeKind='';allies=[];window.glbSoloRaid=false;baseCashOut()};
window.glbExpansionStatus=function(){return{crew:crew.slots.map(i=>CH[i]?.n),bonds:Object.keys(bonds).length,frontier:frontier.unlocked,relics:frontier.relics.slice()}};
})();

/* Embedded from js/new-world.js */
/* Grand Line Brawl — New World 2.2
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
let prog=load(KEY,{unlocked:0,clears:[0,0,0,0,0,0],rep:0,secret:false,weekly:{week:'',clear:0},titles:[],bestBoss:0,difficulty:0});
prog.difficulty=Math.max(0,Math.min(2,Number(prog.difficulty)||0));
const DIFF=[{name:'NORMAL',hp:1,dmg:1,sp:1,reward:1},{name:'HARD',hp:1.55,dmg:1.22,sp:1.08,reward:1.7},{name:'NIGHTMARE',hp:2.25,dmg:1.6,sp:1.16,reward:2.8}];
let mastery=load(MAST,{});
let page=0,activeIsland=-1,inBattle=false,battleKind='island',resultText='',hazardTick=0;
const save=()=>{try{localStorage.setItem(KEY,JSON.stringify(prog));localStorage.setItem(MAST,JSON.stringify(mastery))}catch(e){}};
function load(k,d){try{const q=JSON.parse(localStorage.getItem(k)||'null');return q&&typeof q==='object'?q:d}catch(e){return d}}
function weekKey(){const d=new Date(),u=new Date(Date.UTC(d.getFullYear(),d.getMonth(),d.getDate()));u.setUTCDate(u.getUTCDate()+4-(u.getUTCDay()||7));const y=u.getUTCFullYear(),start=new Date(Date.UTC(y,0,1));return y+'-'+String(Math.ceil((((u-start)/86400000)+1)/7)).padStart(2,'0')}
function heroMastery(id){const k=String(id);if(!mastery[k])mastery[k]={xp:0,level:1};return mastery[k]}
function addHeroMastery(id,xp){const m=heroMastery(id);m.xp+=xp;while(m.level<100&&m.xp>=m.level*100){m.xp-=m.level*100;m.level++;if(typeof toasts!=='undefined')toasts.push({n:'HERO MASTERY UP',d:(CH[id]?.n||'Hero')+' reached Mastery '+m.level,l:220,ic:'✦'})}save()}
window.heroMastery=heroMastery;window.addHeroMastery=addHeroMastery;try{const q=window.__glbMasteryQueue||[];for(const v of q)addHeroMastery(v[0],v[1]);q.length=0}catch(e){}
function addRep(n){prog.rep=Math.max(0,(Number(prog.rep)||0)+n);save()}
function currentLevel(){return typeof glbPlayerLevel==='function'?glbPlayerLevel():1}
function openWorld(){page=0;eraOpen=false;state='glbnewworld';ctl.style.display='none'}
function startIsland(i,kind='island'){
 if(i<0||i>=ISLANDS.length||(i>prog.unlocked&&!(i===5&&prog.secret)))return;
 if(i===5&&!prog.secret)return;
 activeIsland=i;battleKind=kind;inBattle=true;resultText='';
 newGame(ch,'bossrush');
}
function finishWorld(won){
 if(!inBattle)return;
 inBattle=false;ctl.style.display='none';
 if(won){
  const q=ISLANDS[activeIsland],eventReward=eraEvent().r||1,mult=DIFF[prog.difficulty].reward*(battleKind==='weekly'?1.4:1)*eventReward,gain=Math.round(30000*q.rep*mult),pearls=Math.max(8,Math.round(8*q.rep*mult*(eraEvent().p||1)));
  prog.clears[activeIsland]=Math.max(1,prog.clears[activeIsland]||0);
  if(activeIsland<5)prog.unlocked=Math.max(prog.unlocked,Math.min(4,activeIsland+1));
  if(prog.clears.slice(0,5).every(Boolean))prog.secret=true;
  addRep(Math.round(100*q.rep*mult));
  if(typeof BANK==='number'){BANK+=gain;localStorage.setItem('glb_bank',String(BANK))}
  if(typeof SOC!=='undefined'){SOC.pearls=(SOC.pearls||0)+pearls;if(typeof socSave==='function')socSave()}
  window.addHeroMastery(ch,Math.round((180+activeIsland*45)*mult*(eraEvent().xp||1)));glbEvoAdd(ch,30+activeIsland*10);if(pet&&pet.down===0)petXP(60+activeIsland*15);
  if(typeof toasts!=='undefined')toasts.push({n:'NEW WORLD CONQUERED',d:'+'+gain.toLocaleString()+' Berries · +'+pearls+' Pearls · Hero mastery increased',l:280,ic:'✦'});
  resultText='ISLAND CLEARED · +'+gain.toLocaleString()+' BERRIES · +'+pearls+' PEARLS';
  prog.titles=Array.isArray(prog.titles)?prog.titles:[];
  const title=['Stormbreaker','Frostbound','Dragonbane','Sky Sovereign','Worldwalker','Last Captain'][activeIsland];
  if(!prog.titles.includes(title))prog.titles.push(title);
 }else resultText='EXPEDITION FAILED · YOUR PROGRESS IS SAFE';
 if(battleKind==='weekly'&&won){prog.weekly={week:weekKey(),clear:1}}
 if(battleKind==='emperor'&&won){era.emperorClear=[0,1,2,3,4];eraAch('first_emperor');if(typeof BANK==='number'){BANK+=250000;try{localStorage.setItem('glb_bank',String(BANK))}catch(e){}}}
 if(era.conquests.length>=3)eraAch('conquer_3');if(heroMastery(ch).level>=50)eraAch('mastery_50');
 if(typeof eraSkill==='function'&&won){const sk=eraSkill();sk.points=Math.min(99,(sk.points||0)+2);eraSave()}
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
 txSafe('THE NEW WORLD',W/2,35,34,'#ffd56a');txSafe('Six frontiers · 18 bosses · 100-level mastery · secret endgame',W/2,59,13,'#b9d9f5');
 txSafe('REPUTATION  '+prog.rep.toLocaleString(),120,91,12,'#9be7ff','left');txSafe('HERO MASTERY  Lv '+heroMastery(ch).level+'/100',W/2,91,12,'#e6c9ff');txSafe('CAPTAIN LEVEL  '+currentLevel(),W-120,91,12,'#ffd56a','right');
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
 btn(W/2-145,414,290,34,'PAGE '+(page+1)+'/2  ·  '+DIFF[prog.difficulty].name,()=>{prog.difficulty=(prog.difficulty+1)%DIFF.length;save();if(typeof toasts!=='undefined')toasts.push({n:DIFF[prog.difficulty].name+' DIFFICULTY',d:'Enemy strength and expedition rewards updated',l:180,ic:'⚔'})},prog.difficulty===2?'#9b3155':prog.difficulty===1?'#9a632b':'#455a8c',12);
 btn(W-110,414,92,34,'PAGE ▶',()=>page=Math.min(1,page+1),'#455a8c',11);
 const wk=weekKey(),done=prog.weekly?.week===wk&&prog.weekly?.clear;
 tx('WORLD EVENT: '+eraEvent().n,W/2,396,12,'#ffd66b');
 btn(W/2-160,452,150,34,done?'WEEKLY RAID CLEARED':'WEEKLY RAID',startWeekly,done?'#45505e':'#8054a5',11);
 btn(W/2+10,452,150,34,'EMPEROR ERA',()=>{eraOpen=true;eraTab=0},'#9b4f78',11);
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
dmg=function(e,value,dir,slow,opts){const m=heroMastery(ch),before=e&&e.hp,boost=1+Math.min(.12,(m.level-1)*.0025);const sk=eraSkill(),tree=1+sk.power*.04,conquest=1+era.conquests.length*.02,bond=1+eraBond()*.02,comboBoost=1+Math.min(15,eraCombo)*.01;const oldCrit=p.critb||0;p.critb=oldCrit+sk.focus*.03;const out=baseDmg(e,value*boost*tree*conquest*bond*comboBoost,dir,slow,opts);p.critb=oldCrit;if(e&&before>0&&e.hp<before){eraCombo=Math.min(100,eraCombo+1);eraComboTimer=150;if(eraCombo>=50)eraAch('combo_50');if(e.hp<=0&&e.ty==='boss'){eraFinisher=90;eraFinisherName=e.name||'BOSS';era.bossCount=(era.bossCount||0)+1;sk.points=Math.min(99,(sk.points||0)+1);eraSave()}}if(e&&before>0&&e.hp<before&&m.level<100){m.xp+=.15;while(m.level<100&&m.xp>=m.level*100){m.xp-=m.level*100;m.level++;if(typeof toasts!=='undefined')toasts.push({n:'HERO MASTERY UP',d:(CH[ch]?.n||'Hero')+' reached Mastery '+m.level,l:220,ic:'✦'})}save()}return out};
const baseSpawn=spawn;
spawn=function(fty){
 baseSpawn(fty);
 if(!inBattle||!en.length)return;
 const e=en[en.length-1],q=ISLANDS[activeIsland];if(!e)return;
 const diff=DIFF[prog.difficulty]||DIFF[0];
 if(!e._nwDiff){e.hp*=diff.hp*(eraEvent().hp||1);e.max=e.hp;e.dmg*=diff.dmg*(eraEvent().dm||1);e.sp*=diff.sp*(eraEvent().sp||1);e._nwDiff=1}
 if(e.ty!=='boss'||!q){capEnemyStats(e);return;}
 const phase=Math.min(2,Number(p?.bossKills)||0),scale=q.rep*(battleKind==='weekly'?1.4:1);
 e.name=q.bosses[phase];e.col=q.color;e.s=Math.max(e.s||1,1.75+phase*.12);
 e.hp*=scale*(1.22+phase*.18);e.max=e.hp;e.dmg*=1.2+phase*.16;e.sp*=1.08+phase*.08;
 e._newWorldBoss=1;e._nwPhase=phase;
 if(battleKind==='emperor'){const ep=Math.min(4,Number(p?.bossKills)||0),em=EMPERORS[ep];e.name=em.n;e.col=em.c;e.hp*=em.hp;e.max=e.hp;e.dmg*=em.dm;e.s=2.05+ep*.18;e._emperor=ep;}capEnemyStats(e);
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
 const guardScale=1-eraSkill().guard*.03,savedEnemyDamage=[];if(inBattle&&state==='play'&&!paused&&guardScale<1)en.forEach(e=>{if(e&&typeof e.dmg==='number'){savedEnemyDamage.push([e,e.dmg]);e.dmg*=guardScale}});
 baseUpdate();savedEnemyDamage.forEach(([e,d])=>{if(e)e.dmg=d});
 if(eraComboTimer>0)eraComboTimer--;else eraCombo=0;
 if(battleKind==='tower'&&state==='play'&&wave>era.towerBest){era.towerBest=wave;eraTowerBest=wave;try{localStorage.setItem('glb_era_tower_best',String(wave))}catch(e){}eraSave();if(wave>=25)eraAch('tower_25')}
 if(eraFinisher>0)eraFinisher--;
 if(inBattle&&state==='play'&&!paused&&battleKind!=='tower'&&crewActive&&Array.isArray(allies)&&allies.length&&t%480===0&&en.length){const target=en.find(z=>z&&z.hp>0);if(target){dmg(target,Math.max(1,(p.atk||10)*(.35+eraBond()*.12)),0,0);if(typeof texts!=='undefined')texts.push({x:target.x,y:target.y-24,s:'DUO STRIKE!',c:'#ffe18a',l:45})}}
 if(inBattle&&p&&Number(p.bossKills)>=(battleKind==='emperor'?5:3)&&state!=='play'&&state!=='glbnewworldresult'&&battleKind!=='tower'){
  finishWorld(true);
 }else if(inBattle&&state==='over'){
  finishWorld(false);
 }
};
const baseDraw=draw;
draw=function(){
 if(state==='glbnewworld'){bt=[];if(eraOpen)eraDraw();else drawHub();return}
 if(state==='glbnewworldresult'){bt=[];drawResult();return}
 baseDraw();
 if(state==='glbfrontier'){
  btn(W-270,10,245,34,'⚔ THE NEW WORLD 2.3',openWorld,'#8054a5',13);
 }
 if((state==='play'||state==='shop')&&inBattle){if(state==='play')drawWeather();if(eraCombo>1){tx('COMBO '+eraCombo,W/2,82,18,'#ffd66b')}const raging=en.find(z=>z&&z.ty==='boss'&&z.hp>0&&z.hp/Math.max(1,z.max)<.35);if(raging)tx('BOSS ENRAGED · FINAL PHASE',W/2,108,12,'#ff806d');if(eraFinisher>0){x.save();x.globalAlpha=Math.min(1,eraFinisher/18);tx('CINEMATIC FINISH!',W/2,H*.28,30,'#ffe18a');tx(eraFinisherName,W/2,H*.28+27,15,'#fff');x.restore()}}
};
const baseCashOut=cashOut;
cashOut=function(){if(inBattle){inBattle=false;activeIsland=-1}baseCashOut()};

/* EMPEROR'S ERA 2.3 — all progress stays in this single HTML/local save */
let eraOpen=false,eraTab=0,eraCombo=0,eraComboTimer=0,eraFinisher=0,eraFinisherName='',eraTowerBest=Number(localStorage.getItem('glb_era_tower_best')||0);
window.glbOpenEmperorEra=function(){eraOpen=true;eraTab=1;state='glbnewworld';ctl.style.display='none'};
const ERA_KEY='glb_emperors_era_v1';
let era=load(ERA_KEY,{emperorClear:[],towerBest:0,conquests:[],achievements:[],bonds:{},events:{},skill:{},bossCount:0});
era.emperorClear=Array.isArray(era.emperorClear)?era.emperorClear:[];
era.conquests=Array.isArray(era.conquests)?era.conquests:[];
era.achievements=Array.isArray(era.achievements)?era.achievements:[];
era.bonds=era.bonds||{};era.events=era.events||{};era.skill=era.skill||{};
const EMPERORS=[
 {n:'Emperor Kaizoku',title:'THE RED TEMPEST',c:'#ff6b6b',hp:1.8,dm:1.2},
 {n:'Abyssal Empress',title:'QUEEN OF THE DEEP',c:'#65d8ff',hp:2.1,dm:1.3},
 {n:'Ironjaw Tyrant',title:'THE UNBREAKABLE',c:'#ffc46b',hp:2.45,dm:1.42},
 {n:'Celestial Destroyer',title:'STARFALL CALAMITY',c:'#d7a2ff',hp:2.8,dm:1.55},
 {n:'The Final Sovereign',title:'RULER OF THE NEW WORLD',c:'#ffdf75',hp:3.4,dm:1.75}
];
const ERA_EVENTS=[
 {id:'maelstrom',n:'MAELSTROM',d:'Enemies move faster. Expedition rewards +20%.',sp:1.18,r:1.2},
 {id:'bloodmoon',n:'BLOOD MOON',d:'Enemies hit harder. Hero mastery XP +30%.',dm:1.22,xp:1.3},
 {id:'golden',n:'GOLDEN CURRENT',d:'Earn 35% more Berries from this expedition.',r:1.35},
 {id:'calm',n:'CALM BEFORE THE STORM',d:'Enemies are tougher. Pearls reward +50%.',hp:1.18,p:1.5}
];
function eraSave(){try{localStorage.setItem(ERA_KEY,JSON.stringify(era))}catch(e){}}
function eraEvent(){const day=Math.floor(Date.now()/86400000);return ERA_EVENTS[day%ERA_EVENTS.length]}
function eraSkill(id){const k=String(ch);if(!era.skill[k])era.skill[k]={points:0,power:0,focus:0,guard:0};return era.skill[k]}
function eraBond(){const k=String(ch);if(!era.bonds[k])era.bonds[k]=0;return era.bonds[k]}
function eraAch(id){if(era.achievements.includes(id))return;era.achievements.push(id);eraSave();if(typeof BANK==='number'){BANK+=50000;try{localStorage.setItem('glb_bank',String(BANK))}catch(e){}}if(typeof SOC!=='undefined'){SOC.pearls=(SOC.pearls||0)+5;if(typeof socSave==='function')socSave()}if(typeof toasts!=='undefined')toasts.push({n:'ACHIEVEMENT UNLOCKED',d:id+' · +50,000 Berries · +5 Pearls',l:240,ic:'🏆'})}
function eraStartEmperor(){
 eraOpen=false;activeIsland=5;battleKind='emperor';inBattle=true;resultText='';
 newGame(ch,'bossrush');
}
function eraStartTower(){
 eraOpen=false;activeIsland=4;battleKind='tower';inBattle=true;resultText='';
 newGame(ch,'endless');
}
function eraDraw(){
 x.fillStyle='#070b19';x.fillRect(0,0,W,H);
 const g=x.createLinearGradient(0,0,W,H);g.addColorStop(0,'#392044');g.addColorStop(.55,'#101a36');g.addColorStop(1,'#060b17');x.fillStyle=g;x.fillRect(0,0,W,H);
 tx('EMPEROR\'S ERA',W/2,32,31,'#ffd66b');
 tx('ENDGAME SYSTEMS  ·  NO ITEM DROPS  ·  OFFLINE PROGRESS',W/2,55,11,'#c8d6f0');
 const tabs=['EMPERORS','SKILL TREE','CONQUEST','BONDS','ACHIEVEMENTS'];
 tabs.forEach((n,i)=>btn(18+i*(W-36)/5,72,(W-48)/5,30,n,()=>eraTab=i,eraTab===i?'#8854a8':'#26344e',10));
 if(eraTab===0){
  tx('THE FIVE EMPERORS',W/2,132,21,'#fff');
  EMPERORS.forEach((b,i)=>{const col=i%2,row=Math.floor(i/2),xx=32+col*(W/2-20),yy=151+row*76,done=era.emperorClear.includes(i);
   card(xx,yy,W/2-48,64,'#131d32',done?'#e7c46b':'#56617b');
   tx(b.title,xx+12,yy+18,10,b.c,'left');tx(b.n,xx+12,yy+41,15,'#fff','left');
   tx(done?'DEFEATED':'BOSS '+(i+1),xx+W/2-116,yy+22,10,done?'#9ce6a3':'#d9dff0');
  });
  btn(W/2-145,382,290,38,'START EMPEROR GAUNTLET',eraStartEmperor,'#a34d69',13);
  btn(W/2-145,428,290,38,'START SURVIVAL TOWER',eraStartTower,'#277a83',13);
  tx('Defeat five bosses or survive endless floors',W/2,478,10,'#c7d5e9');
 }else if(eraTab===1){
  const q=eraSkill(),m=heroMastery(ch);
  tx((CH[ch]?.n||'Selected Hero')+' · HERO SKILL TREE',W/2,132,17,'#fff');
  tx('Available points: '+q.points+'  ·  Mastery '+m.level+'/100',W/2,154,12,'#e4d5ff');
  const rows=[['power','POWER','+4% hero damage per rank',q.power],['focus','FOCUS','+3% critical chance per rank',q.focus],['guard','GUARD','+3% damage resistance per rank',q.guard]];
  rows.forEach((a,i)=>{const yy=184+i*76;card(42,yy,W-84,62,'#13243b','#526b8d');tx(a[1]+'  ·  RANK '+a[3]+'/10',58,yy+22,14,'#fff','left');tx(a[2],58,yy+43,11,'#b7cce7','left');btn(W-140,yy+13,78,36,'UPGRADE',()=>{if(q.points>0&&q[a[0]]<10){q.points--;q[a[0]]++;eraSave()}},q.points>0&&q[a[0]]<10?'#267b65':'#45505e',10) });
  tx('Earn skill points by defeating bosses and clearing expeditions',W/2,423,11,'#c7d5e9');
  const spent=q.power+q.focus+q.guard;
  btn(W/2-125,440,250,34,'♻ RESPEC SKILLS  ·  REFUND '+spent,()=>{const refund=q.power+q.focus+q.guard;if(refund<=0)return;if(confirm('Reset this hero skill tree and refund '+refund+' skill points?')){q.points+=refund;q.power=0;q.focus=0;q.guard=0;eraSave();if(typeof toasts!=='undefined')toasts.push({n:'SKILL TREE RESET',d:refund+' skill points refunded',l:200,ic:'♻'})}},spent>0?'#9a5b43':'#45505e',11);
 }else if(eraTab===2){
  tx('ISLAND CONQUEST',W/2,132,20,'#fff');
  ISLANDS.forEach((is,i)=>{const yy=151+i*48,owned=era.conquests.includes(i);card(44,yy,W-88,40,'#14243a',owned?'#e2bd64':'#465a77');tx(is.name,58,yy+25,13,'#fff','left');btn(W-154,yy+5,92,30,owned?'CAPTURED':'CLAIM 75K',()=>{if(owned||BANK<75000)return;BANK-=75000;localStorage.setItem('glb_bank',String(BANK));era.conquests.push(i);eraSave();if(era.conquests.length>=3)eraAch('conquer_3');if(typeof toasts!=='undefined')toasts.push({n:'ISLAND CONQUERED',d:is.name+' · permanent +2% damage',l:180,ic:'⚑'})},owned?'#4b765b':BANK>=75000?'#946b31':'#45505e',9)});
  tx('Each captured island grants a permanent +2% damage bonus',W/2,453,11,'#c7d5e9');
 }else if(eraTab===3){
  const lv=eraBond();
  tx('CAPTAIN AND CREW BOND',W/2,136,20,'#fff');
  tx('Bond level '+lv+'/10',W/2,170,16,'#ffd66b');
  tx('Each level grants +2% damage and improves duo-strike power',W/2,202,11,'#c7d5e9');
  tx('Bond upgrades cost 25,000 Berries each',W/2,228,11,'#c7d5e9');
  btn(W/2-120,258,240,46,'STRENGTHEN BOND',()=>{if(lv<10&&BANK>=25000){BANK-=25000;localStorage.setItem('glb_bank',String(BANK));era.bonds[String(ch)]=lv+1;eraSave()}},lv<10&&BANK>=25000?'#267b65':'#45505e',13);
  tx('DUO STRIKE activates automatically during combat when crew is active',W/2,339,11,'#a9c9ed');
  tx('Current companion bond: '+(lv*2)+'% bonus damage',W/2,367,12,'#e7d8ff');tx(lv>0?'Crew: “We fight as one, Captain!”':'Reach Bond Level 1 to unlock crew dialogue',W/2,397,11,'#c7d5e9');
 }else{
  const items=[['first_emperor','Emperor Slayer','Defeat the Emperor Gauntlet'],['tower_25','Tower Climber','Reach floor 25 in Survival Tower'],['combo_50','Unstoppable','Reach a 50-hit combo'],['conquer_3','Island Lord','Capture three islands'],['mastery_50','Master Captain','Reach hero mastery level 50']];
  tx('ACHIEVEMENT COLLECTION',W/2,132,20,'#fff');
  items.forEach((a,i)=>{const yy=155+i*54,done=era.achievements.includes(a[0]);card(55,yy,W-110,44,'#14243a',done?'#d7b75e':'#465a77');tx((done?'✓  ':'🔒  ')+a[1],70,yy+18,13,done?'#ffe18a':'#fff','left');tx(a[2],70,yy+34,10,'#b9cce4','left')});
  tx('Achievements award Berries and Pearls once',W/2,445,11,'#c7d5e9');
 }
 btn(18,12,92,32,'BACK',()=>{eraOpen=false},'#37474f',12);
}

window.glbNewWorldStatus=()=>({unlocked:prog.unlocked,clears:prog.clears.slice(),reputation:prog.rep,secretUnlocked:prog.secret,heroMastery:Object.keys(mastery).length,titles:prog.titles.slice(),emperorClear:era.emperorClear.slice(),towerBest:era.towerBest,conquests:era.conquests.slice(),achievements:era.achievements.slice()});
/* GLB ASCENSION V14 — persistent prestige foundation */
const GLB_ASC_KEY='glb_ascension_v14';
let glbAsc=load(GLB_ASC_KEY,{rank:0,damage:0,defense:0,berries:0,relic:0,start:0,records:{voyages:0,conquests:0,bestDanger:0}});
glbAsc.rank=Math.max(0,Math.min(25,Number(glbAsc.rank)||0));
glbAsc.records=glbAsc.records&&typeof glbAsc.records==='object'?glbAsc.records:{voyages:0,conquests:0,bestDanger:0};
function glbAscSave(){try{localStorage.setItem(GLB_ASC_KEY,JSON.stringify(glbAsc));saveGameBackup()}catch(e){}}
function glbAscUnlocked(){return Number(best||0)>=2000||Number(bestEnd||0)>=2000||(Array.isArray(era.emperorClear)&&era.emperorClear.length>=5)}
function glbAscClaim(){
 if(!glbAscUnlocked()||glbAsc.rank>=25)return;
 const cost=Math.floor(250000*Math.pow(1.42,glbAsc.rank));
 if((Number(BANK)||0)<cost)return;
 BANK-=cost;try{localStorage.setItem('glb_bank',String(BANK))}catch(e){}
 glbAsc.rank++;glbAsc.damage=glbAsc.rank*2;glbAsc.defense=glbAsc.rank;glbAsc.berries=glbAsc.rank*2;glbAsc.relic=glbAsc.rank;glbAsc.start=glbAsc.rank;
 glbAscSave();sfx(880,.25,'sine',.08,500);
 if(typeof toasts!=='undefined')toasts.push({n:'ASCENSION RANK '+glbAsc.rank,d:'Permanent prestige bonuses increased',l:220,ic:'✦'});
}
function glbAscDraw(){
 bt=[];x.fillStyle='#07101f';x.fillRect(0,0,W,H);
 const gr=x.createLinearGradient(0,0,W,H);gr.addColorStop(0,'#2d1b43');gr.addColorStop(.55,'#101a32');gr.addColorStop(1,'#060b15');x.fillStyle=gr;x.fillRect(0,0,W,H);
 tx('GRAND LINE ASCENSION',W/2,40,30,'#ffd66b');tx('PRESTIGE VOYAGE  ·  25 PERMANENT RANKS',W/2,65,11,'#c7d5e9');
 const unlocked=glbAscUnlocked(),rank=glbAsc.rank;
 rr(70,88,W-140,82,14,'#14243b','#9d7bca',2);
 tx('ASCENSION '+rank+' / 25',W/2,119,23,rank?'#ffe08a':'#fff');
 tx(unlocked?'Final milestone cleared · prestige is available':'Unlock requirement: reach Story Wave 2000 or defeat all five Emperor bosses',W/2,146,12,'#d7e4f5');
 const stats=[['DAMAGE','+'+glbAsc.damage+'%'],['DEFENSE','+'+glbAsc.defense+'%'],['BERRY GAIN','+'+glbAsc.berries+'%'],['RELIC QUALITY','+'+glbAsc.relic+'%'],['STARTING POWER','+'+glbAsc.start+'%']];
 stats.forEach((q,i)=>{const xx=88+(i%3)*310,yy=190+Math.floor(i/3)*76;rr(xx,yy,280,58,10,'#10213a','#465a7b',1);tx(q[0],xx+14,yy+22,11,'#9fc7ed','left');tx(q[1],xx+14,yy+44,18,'#ffe08a','left')});
 tx('NEXT RANK COST',W/2,354,12,'#b9cce4');const cost=rank>=25?0:Math.floor(250000*Math.pow(1.42,rank));
 tx(rank>=25?'MAXIMUM ASCENSION REACHED':cost.toLocaleString()+' BERRIES',W/2,380,20,'#ffd66b');
 btn(W/2-150,397,300,48,rank>=25?'MAX RANK REACHED':'CLAIM ASCENSION RANK '+(rank+1),glbAscClaim,unlocked&&rank<25&&BANK>=cost?'#9a6b35':'#45505e',14);
 btn(18,12,100,32,'◀ BACK',()=>{state='title'},'#37474f',12);
 tx('Local save enabled · Ascension survives reloads and device snapshots',W/2,476,10,'#a9bdd5');
}
const glbAscBaseDraw=draw;
draw=function(){
 if(state==='glbascension'){glbAscDraw();return}
 glbAscBaseDraw();
 if(state==='title')btn(W-220,12,198,34,'✦ ASCENSION',()=>{state='glbascension'},'#8054a5',13);
};
const glbAscBaseUpdate=update;
update=function(){if(state==='glbascension')return;glbAscBaseUpdate()};
const glbAscBaseNewGame=newGame;
newGame=function(){glbAscBaseNewGame.apply(this,arguments);if(p&&glbAsc.rank>0){p.atk=Math.max(1,Math.floor((p.atk||1)*(1+glbAsc.damage/100)));if(typeof p.max==='number'){p.max=Math.floor(p.max*(1+glbAsc.defense/100));p.hp=Math.min(p.max,Math.floor((p.hp||p.max)*(1+glbAsc.defense/100)))}}};
window.glbAscensionStatus=()=>({rank:glbAsc.rank,damage:glbAsc.damage,defense:glbAsc.defense,berryBonus:glbAsc.berries,relicQuality:glbAsc.relic,startingPower:glbAsc.start,unlocked:glbAscUnlocked(),records:{...glbAsc.records}});

/* GLB EXPEDITION V14 PHASE 2 — map, danger ladder, boss chapter, local records */
const GLB_EXP_KEY='glb_expedition_v14';
let glbExp=load(GLB_EXP_KEY,{danger:1,node:0,clears:0,records:{runs:0,bestDanger:1,bosses:[]},lastReward:0});
glbExp.danger=Math.max(1,Math.min(50,Number(glbExp.danger)||1));
glbExp.records=glbExp.records&&typeof glbExp.records==='object'?glbExp.records:{runs:0,bestDanger:1,bosses:[]};
glbExp.records.bosses=Array.isArray(glbExp.records.bosses)?glbExp.records.bosses:[];
let glbExpRun=false,glbExpNode=0,glbExpBossIndex=-1,glbExpHazard=0,glbExpHazardX=0;
const GLB_EXP_NODES=[
 ['BATTLE','Standard enemy encounter','⚔'],['ELITE BATTLE','Elite enemy encounter','✦'],['SHOP','Spend berries for a run boost','◆'],['MYSTERY EVENT','A random voyage event','?'],['RELIC TRIAL','Risk a challenge for a relic reward','◇'],['BOSS CAMP','A named boss encounter','☠'],['REST STOP','Recover before the next battle','✚'],['BATTLE','Standard enemy encounter','⚔'],['ELITE BATTLE','Elite enemy encounter','✦'],['FINAL CONQUEST','Defeat the chapter boss','👑']
];
const GLB_EXP_BOSSES=[
 {name:'THE VOID ADMIRAL',color:'#a58cff',hp:1.7,dmg:1.25,desc:'Void pressure · shifting danger zones'},
 {name:'TEMPEST COLOSSUS',color:'#62d9e8',hp:2,dmg:1.4,desc:'Storm pressure · periodic arena hazards'},
 {name:'AXIOM CROWN',color:'#ffd36a',hp:2.5,dmg:1.55,desc:'Adaptive pressure · stronger final phase'}
];
function glbExpSave(){try{localStorage.setItem(GLB_EXP_KEY,JSON.stringify(glbExp));saveGameBackup()}catch(e){}}
function glbExpReward(mult=1){const berry=Math.floor((18000+glbExp.danger*3200)*mult);BANK+=berry;try{localStorage.setItem('glb_bank',String(BANK))}catch(e){}glbExp.lastReward=berry;glbExp.records.runs++;glbExp.records.bestDanger=Math.max(glbExp.records.bestDanger,glbExp.danger);glbExpSave();if(typeof toasts!=='undefined')toasts.push({n:'EXPEDITION REWARD',d:'+'+berry.toLocaleString()+' Berries',l:210,ic:'🧭'})}
function glbExpFinish(win){
 glbExpRun=false;
 if(win){glbExp.clears++;glbExpReward(glbExpNode===9?3:1);if(glbExpBossIndex>=0&&!glbExp.records.bosses.includes(glbExpBossIndex)){glbExp.records.bosses.push(glbExpBossIndex)}}
 state='glbexpedition';paused=false;glbExpSave();
}
function glbExpStartNode(i){
 glbExpNode=i;const type=GLB_EXP_NODES[i][0];
 if(type==='SHOP'){if(BANK>=25000){BANK-=25000;try{localStorage.setItem('glb_bank',String(BANK))}catch(e){};glbExpReward(.55)}else{glbExp.lastReward=0;if(typeof toasts!=='undefined')toasts.push({n:'SHOP CLOSED',d:'Need 25,000 Berries to buy a voyage boost',l:180,ic:'◆'})}return}
 if(type==='MYSTERY EVENT'){const r=Math.random();if(r<.34){BANK+=30000;glbExp.lastReward=30000}else if(r<.67){glbExp.danger=Math.min(50,glbExp.danger+1);glbExp.lastReward=0}else{glbExp.lastReward=1}try{localStorage.setItem('glb_bank',String(BANK))}catch(e){}glbExpSave();if(typeof toasts!=='undefined')toasts.push({n:'MYSTERY EVENT',d:r<.34?'+30,000 Berries':r<.67?'Danger increased by 1':'A quiet passage · no reward',l:200,ic:'?' });return}
 if(type==='REST STOP'){glbExp.lastReward=2;glbExpSave();if(typeof toasts!=='undefined')toasts.push({n:'REST STOP',d:'Your crew recovered for the next voyage',l:180,ic:'✚'});return}
 if(type==='RELIC TRIAL'){glbExp.lastReward=3;glbExpSave();if(typeof toasts!=='undefined')toasts.push({n:'RELIC TRIAL',d:'Trial cleared · voyage bonus recorded',l:180,ic:'◇'});return}
 glbExpBossIndex=type==='FINAL CONQUEST'?2:type==='BOSS CAMP'?((glbExp.clears%2)?1:0):-1;
 glbExpRun=true;glbExpHazard=0;
 newGame(ch,'bossrush');
}
function glbExpDraw(){
 bt=[];x.fillStyle='#07101f';x.fillRect(0,0,W,H);
 const g=x.createLinearGradient(0,0,W,H);g.addColorStop(0,'#183d53');g.addColorStop(.5,'#111c35');g.addColorStop(1,'#090d1a');x.fillStyle=g;x.fillRect(0,0,W,H);
 tx('EXPEDITION MAP',W/2,34,29,'#8ee9f0');tx('10-NODE VOYAGE  ·  LOCAL PROGRESSION',W/2,57,11,'#c7d8e9');
 btn(18,12,92,30,'◀ BACK',()=>{state='title'},'#37474f',11);
 tx('DANGER LEVEL',W/2,91,13,'#ffd66b');tx('LEVEL '+glbExp.danger+' / 50',W/2,119,22,'#fff');
 btn(W/2-145,133,58,32,'−',()=>{glbExp.danger=Math.max(1,glbExp.danger-1);glbExpSave()},'#46536b',18);
 btn(W/2+87,133,58,32,'+',()=>{glbExp.danger=Math.min(50,glbExp.danger+1);glbExpSave()},'#8b5c37',18);
 tx('Enemy HP +'+(glbExp.danger*8)+'%   Damage +'+(glbExp.danger*3)+'%   Speed +'+(glbExp.danger)+'%',W/2,185,11,'#b9cde2');
 GLB_EXP_NODES.forEach((n,i)=>{const col=i%2,row=Math.floor(i/2),xx=64+col*(W/2-80),yy=205+row*53;const active=i===glbExp.node;rr(xx,yy,W/2-110,43,9,active?'#274c62':'#14243a',active?'#8ee9f0':'#455b78',active?2:1);tx(n[2]+'  '+(i+1)+'. '+n[0],xx+12,yy+17,12,active?'#ffe08a':'#fff','left');tx(n[1],xx+12,yy+33,9,'#b5c9df','left');btn(xx+W/2-190,yy+7,64,29,'GO',()=>{glbExpStartNode(i);if(glbExpRun){return}if(n[0]==='SHOP'){if(glbExp.lastReward){glbExp.lastReward=0;glbExpSave()}}else if(n[0]==='REST STOP'){glbExp.lastReward=0;glbExpSave()}else if(n[0]==='RELIC TRIAL'){glbExp.lastReward=0;glbExpSave()}},'#286d70',10)});
 tx('Runs '+glbExp.records.runs+'   Clears '+glbExp.clears+'   Best Danger '+glbExp.records.bestDanger,W/2,488,11,'#d4e4f5');
 tx('Bosses defeated: '+glbExp.records.bosses.length+' / 3',W/2,507,10,'#a9c5df');
}
const glbExpPrevDraw=draw;
draw=function(){
 if(state==='glbexpedition'){glbExpDraw();return}
 glbExpPrevDraw();
 if(state==='title')btn(W-220,54,198,34,'🧭 EXPEDITION',()=>{state='glbexpedition'},'#287b86',13);
};
const glbExpPrevUpdate=update;
update=function(){
 if(state==='glbexpedition')return;
 if(glbExpRun&&state==='play'&&!paused){
  glbExpHazard++;
  if(glbExpHazard%360===0){glbExpHazardX=80+Math.random()*(W-160);if(typeof texts!=='undefined')texts.push({x:glbExpHazardX,y:G-65,s:'DANGER ZONE!',l:55,z:18,col:'#ffd36a'});}
  if(glbExpHazard%360>=300&&glbExpHazard%360<=315&&p&&Math.abs(p.x-glbExpHazardX)<72&&p.inv<=0){p.hp=Math.max(1,p.hp-Math.max(1,Math.floor(p.maxhp*.035)));p.inv=22;if(typeof texts!=='undefined')texts.push({x:p.x,y:p.y-75,s:'HAZARD!',l:35,z:15,col:'#ff9d70'});}
 }
 glbExpPrevUpdate();
};
const glbExpPrevSpawn=spawn;
spawn=function(fty){
 glbExpPrevSpawn(fty);
 if(!glbExpRun)return;
 const e=en[en.length-1];if(!e)return;
 const d=glbExp.danger;
 if(e.ty!=='dummy'){const hm=1+d*.08,dm=1+d*.03;e.hp=Math.min(GAME_STAT_CAP,e.hp*hm);e.max=e.hp;e.dmg=Math.min(GAME_STAT_CAP,e.dmg*dm);e.sp*=1+d*.01}
 if(e.ty==='boss'&&glbExpBossIndex>=0){
  const b=GLB_EXP_BOSSES[glbExpBossIndex];e.name=b.name;e.col=b.color;e.hp=Math.min(GAME_STAT_CAP,e.hp*b.hp*(1+d*.025));e.max=e.hp;e.dmg=Math.min(GAME_STAT_CAP,e.dmg*b.dmg);e.customBoss='ascension_'+glbExpBossIndex;
  if(typeof texts!=='undefined')texts.push({x:W/2,y:120,s:b.name,l:110,z:25,col:b.color});
 }
};
const glbExpPrevAfterBoss=afterBoss;
afterBoss=function(){if(glbExpRun){glbExpFinish(true);return}glbExpPrevAfterBoss()};
const glbExpPrevCashOut=cashOut;
cashOut=function(){if(glbExpRun){glbExpFinish(false);return}glbExpPrevCashOut()};
window.glbExpeditionStatus=()=>({danger:glbExp.danger,clears:glbExp.clears,records:{...glbExp.records},bosses:GLB_EXP_BOSSES.map((b,i)=>({name:b.name,defeated:glbExp.records.bosses.includes(i)}))});

})();


/* v14.3 — three offline captain build presets */
(()=>{
 const KEY='glb_build_presets_v143';
 const load=()=>{try{const a=JSON.parse(localStorage.getItem(KEY)||'[]');return Array.isArray(a)?a:[]}catch(e){return []}};
 let presets=load(),notice='Save your current upgrades and equipment into a slot';
 const save=()=>{try{localStorage.setItem(KEY,JSON.stringify(presets))}catch(e){}};
 function capture(){return {plv:JSON.parse(JSON.stringify(PLV)),eqg:JSON.parse(JSON.stringify(EQG)),inv:JSON.parse(JSON.stringify(INV)),savedAt:Date.now()}}
 function applyBuild(i){const b=presets[i];if(!b)return;PLV=JSON.parse(JSON.stringify(b.plv||[]));EQG=JSON.parse(JSON.stringify(b.eqg||{}));INV=JSON.parse(JSON.stringify(b.inv||{}));svM();notice='Build '+(i+1)+' equipped · upgrades and gear restored';}
 function drawBuilds(){
  bt=[];x.fillStyle='#071426';x.fillRect(0,0,W,H);
  const gr=x.createLinearGradient(0,0,W,H);gr.addColorStop(0,'#183d5b');gr.addColorStop(1,'#080f20');x.fillStyle=gr;x.fillRect(0,0,W,H);
  tx('CAPTAIN BUILD PRESETS',W/2,42,29,'#ffd66b');tx('3 offline save slots · upgrades, equipment and inventory snapshot',W/2,66,12,'#c8d9ec');
  btn(16,14,92,30,'◀ BACK',()=>state='title','#37474f',12);
  for(let i=0;i<3;i++){
   const X=75+i*320,Y=112,b=presets[i],exists=!!b;
   rr(X,Y,270,230,14,'#10243f',exists?'#ffd66b':'#607d8b',2);
   tx('PRESET '+(i+1),X+135,Y+32,20,'#fff');
   tx(exists?'SAVED BUILD':'EMPTY SLOT',X+135,Y+66,13,exists?'#9be79b':'#9db1c7');
   if(exists){
    const count=Object.keys(b.eqg||{}).filter(k=>b.eqg[k]).length;
    tx('Permanent upgrade entries: '+(b.plv||[]).length,X+135,Y+101,11,'#c8d9ec');
    tx('Equipped gear slots: '+count,X+135,Y+122,11,'#c8d9ec');
    tx('Inventory snapshot saved',X+135,Y+143,11,'#c8d9ec');
    btn(X+20,Y+162,230,28,'EQUIP BUILD',()=>applyBuild(i),'#287b55',12);
    btn(X+20,Y+195,108,25,'OVERWRITE',()=>{presets[i]=capture();save();notice='Preset '+(i+1)+' updated'},'#8a6422',11);
    btn(X+142,Y+195,108,25,'DELETE',()=>{presets[i]=null;save();notice='Preset '+(i+1)+' cleared'},'#8b3c42',11);
   }else btn(X+20,Y+162,230,36,'SAVE CURRENT BUILD',()=>{presets[i]=capture();save();notice='Current build saved to preset '+(i+1)},'#287b86',12);
  }
  tx(notice,W/2,390,12,'#ffe08a');
  tx('Presets are stored on this device and do not use cloud saves',W/2,424,11,'#9db1c7');
 }
 const prevDraw=draw;
 draw=function(){if(state==='glbbuilds'){drawBuilds();return}prevDraw();if(state==='title')btn(W-220,96,198,34,'⚔ BUILD PRESETS',()=>{presets=load();notice='Save your current upgrades and equipment into a slot';state='glbbuilds'},'#70539a',13)};
 const prevUpdate=update;
 update=function(){if(state==='glbbuilds')return;prevUpdate()};
 window.glbBuildPresetsStatus=()=>({slots:presets.map((b,i)=>({slot:i+1,saved:!!b}))});
})();
