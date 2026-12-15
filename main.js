import {simulation} from './simulation.js?v=ca5c3091241b';
import {renderer} from './render.js?v=ca5c3091241b';

const $=id=>document.getElementById(id);
const canvas=$('scene'), dialog=$('controls'), menu=$('views');
const cameras={inspector:8,gantry:0,crew:8,transfer:7,overhead:3,bench:1,loading:2,floor:5,street:4,booth:6};
const buttons=[...document.querySelectorAll('button[data-shot]')];
const params=new URLSearchParams(location.search);
const valid=(key,items,base)=>items.includes(params.get(key))?params.get(key):base;
let shot=valid('view',Object.keys(cameras),'inspector');
let night=params.has('night'),wet=!params.has('dry'),close=params.has('close');
let paused=matchMedia('(prefers-reduced-motion: reduce)').matches;
let sim,render,gl,time=0,zoom=1,dirty=true,stopped=false;
let then=0,frameAverage=0,frames=0,frameScale=1,hintTimer=0;
const keys=new Set();
$('cue').value=valid('motion',['0','1','2','3','4'],shot==='crew'?'0':'1');
$('workers').value=valid('count',['8','24','48','96'],'24');
$('card').value=valid('panel',['0','1','2'],'0');

const icons={
  inspector:'M4 17V9a8 8 0 0116 0v8l-4 4H8z M6 10h12v4H6z M10 18h4 M2 11v4m20-4v4',
  gantry:'M3 21V5h18v16M1 9h22M12 9v4c0 2-3 1-3 4a3 3 0 006 0',
  crew:'M6 21v-2a6 6 0 0112 0v2 M8 7a4 4 0 108 0 4 4 0 10-8 0 M19 5a3 3 0 010 6m0 3q4 1 4 6M5 5a3 3 0 000 6m0 3q-4 1-4 6',
  transfer:'M3 7l9-5 9 5v10l-9 5-9-5z M3 7l9 5 9-5M12 12v10M7.5 4.5l9 5',
  more:'M5 15l7-7 7 7',
  light:'M21 14a9 9 0 01-11-11 9.4 9.4 0 1011 11Z',
  sun:'M7 12a5 5 0 1010 0 5 5 0 10-10 0 M12 1v2m0 18v2M1 12h2m18 0h2 M4 4l1.5 1.5m13 13L20 20M4 20l1.5-1.5m13-13L20 4',
  help:'M2 12a10 10 0 1020 0 10 10 0 10-20 0 M9 9a3 3 0 115 2.25Q12 12 12 14 M12 17v.2',
  share:'M8 9H5a2 2 0 00-2 2v9a1 1 0 001 1h16a1 1 0 001-1v-9a2 2 0 00-2-2h-3 M12 15V2m-5 5 5-5 5 5',
  full:'M3 9V3h6m6 0h6v6m0 6v6h-6m-6 0H3v-6',
  shrink:'M3 9h6V3m6 0v6h6m0 6h-6v6m-6 0v-6H3',
  pause:'M8 5v14M16 5v14',
  play:'M6 4l13 8-13 8z',
  closeup:'M8 3H3v5m13-5h5v5M3 16v5h5m13-5v5h-5 M8 12a4 4 0 108 0 4 4 0 10-8 0',
  home:'M3 4v6h6M4 9a8.5 8.5 0 118 11.5A8.5 8.5 0 014 15',
  hide:'M3 3l18 18M9 5a12 12 0 0113 7 15 15 0 01-3 4M5.5 6.5A15 15 0 002 12q6 10 15 6.5M9 9a4 4 0 006 6',
  reveal:'M2 12q10-15 20 0-10 15-20 0M9 12a3 3 0 106 0 3 3 0 10-6 0',
  dismiss:'M6 6l12 12M6 18 18 6',
  volume:'M3 9h4l5-4v14l-5-4H3zM16 9a4 4 0 010 6m3-9a8 8 0 010 12',
  mute:'M3 9h4l5-4v14l-5-4H3z M16 10l5 5m-5 0 5-5',
  rain:'M12 2Q4 12 5 15a7 7 0 0014 0Q20 12 12 2zM9 15q0 2 2 3'
};
function icon(name) {
  return '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="'+(name==='pause'?3:1.8)+'" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="'+icons[name]+'"/></svg>';
}
for(const id of ['share','help','full','closeup','home','hide','reveal','dismiss']) $(id).innerHTML=icon(id);
buttons.forEach((b,i)=>{
  b.dataset.key=(i+1)%10;
  if (i<4) b.insertAdjacentHTML('afterbegin',icon(b.dataset.shot));
  b.onclick=()=>switchShot(b.dataset.shot);
});
function toggleButton(id,symbol,label,key) {
  $(id).innerHTML=icon(symbol);
  $(id).setAttribute('aria-label',label);
  $(id).title=label+(key?' ('+key+')':'');
}
function showHint(message) {
  clearTimeout(hintTimer);
  $('hint').textContent=message;
  $('hint').classList.add('visible');
  hintTimer=setTimeout(()=>$('hint').classList.remove('visible'),2300);
}
function updateUI() {
  const actor=shot==='inspector'||shot==='crew';
  const transfer=shot==='transfer';
  for (const b of buttons) b.setAttribute('aria-current',String(b.dataset.shot===shot));
  const chosen=menu.querySelector('[aria-current=true]');
  $('more').classList.toggle('chosen',!!chosen);
  $('more').textContent=chosen?chosen.textContent:'More';
  $('more').insertAdjacentHTML('beforeend',icon('more'));
  $('cueLabel').hidden=!actor;
  $('closeup').hidden=shot!=='inspector';
  $('closeup').setAttribute('aria-pressed',String(close));
  $('crewLabel').hidden=shot!=='crew';
  $('cardLabel').hidden=shot!=='booth';
  $('rain').hidden=actor||transfer||shot==='booth';
  $('rain').innerHTML=icon('rain')+(wet?'Wet floor':'Dry floor');
  $('volume').hidden=$('break').hidden=!transfer;
  toggleButton('volume',soundOn?'volume':'mute',soundOn?'Mute sound':'Enable sound');
  toggleButton('play',paused?'play':'pause',paused?'Play':'Pause','Space');
  toggleButton('light',night?'sun':'light',night?'Switch to day':'Switch to night','N');
  toggleButton('full',document.fullscreenElement?'shrink':'full',document.fullscreenElement?'Exit full screen':'Full screen','F');
  $('full').hidden=!document.fullscreenEnabled;
  dirty=true;
}
function menuOpen(open) {
  menu.hidden=!open;
  $('more').setAttribute('aria-expanded',String(open));
}
function home() {
  sim.home();zoom=1;dirty=true;
  $('home').classList.remove('active');
}
function switchShot(next) {
  menuOpen(false);
  if (shot!==next) {
    shot=next;
    $('cue').value=shot==='crew'?'0':'1';
    close=false;
    if (shot==='transfer') {
      sim.reset();
      $('break').textContent='Open hatch';
    }
    if (shot==='floor') wet=true;
    time=shot==='crew'?5:0;
    frameAverage=0;frames=0;
  }
  home();
  updateUI();
  syncSound();
}
function nextAction() {
  if (shot==='transfer') {
    const mode=sim.wall();
    $('break').textContent=['Open hatch','Break wall','Rebuild wall'][mode];
    if (paused) togglePlay();
    dirty=true;
  } else if (shot==='crew'||shot==='inspector') {
    const sel=$('cue');
    sel.selectedIndex=(sel.selectedIndex+1)%sel.length;
    sel.onchange();
  } else if (shot==='booth') {
    $('card').selectedIndex=($('card').selectedIndex+1)%3;dirty=true;
  } else toggleRain();
}
function togglePlay() {paused=!paused;then=0;updateUI();syncSound()}
function toggleRain() {wet=!wet;updateUI();showHint(wet?'Wet floor':'Dry floor')}
function hide() {
  menuOpen(false);
  $('hud').hidden=!$('hud').hidden;
  $('reveal').hidden=!$('hud').hidden;
}
$('play').onclick=togglePlay;
$('rain').onclick=toggleRain;
$('light').onclick=()=>{night=!night;updateUI()};
$('home').onclick=home;
$('hide').onclick=$('reveal').onclick=hide;
$('more').onclick=()=>menuOpen(menu.hidden);
$('break').onclick=nextAction;
$('closeup').onclick=()=>{close=!close;home();updateUI()};
$('cue').onchange=()=>{time=0;home();if(paused)togglePlay()};
$('workers').onchange=()=>{home();frames=0};
$('card').onchange=()=>{dirty=true};
$('quality').onchange=()=>{frameScale=1;dirty=true;frames=0};
$('share').onclick=async()=>{
  const url=new URL(location.href);
  url.search='';url.hash='';
  const q=url.searchParams;
  q.set('view',shot);
  if (night) q.set('night','1');
  if (!wet) q.set('dry','1');
  if (shot==='inspector' || shot==='crew') q.set('motion',$('cue').value);
  if (shot==='inspector' && close) q.set('close','1');
  if (shot==='crew') q.set('count',$('workers').value);
  if (shot==='booth') q.set('panel',$('card').value);
  try {
    await navigator.clipboard.writeText(url.href);
    showHint('View link copied');
  } catch {window.prompt('Copy this view link',url.href)}
};
$('help').onclick=()=>{menuOpen(false);keys.clear();dialog.showModal();syncSound()};
$('dismiss').onclick=()=>dialog.close();
dialog.addEventListener('close',()=>{then=0;syncSound()});
dialog.onclick=e=>{const r=dialog.getBoundingClientRect();if(e.target===dialog && (e.clientX<r.left||e.clientX>r.right||e.clientY<r.top||e.clientY>r.bottom))dialog.close()};
$('full').onclick=async()=>{
  try {if(document.fullscreenElement)await document.exitFullscreen();else await document.documentElement.requestFullscreen()}
  catch {showHint('Full screen unavailable')}
};
document.addEventListener('fullscreenchange',updateUI);
document.addEventListener('pointerdown',e=>{if(!e.target.closest('nav'))menuOpen(false)});


// Web Audio queues short chunks of the native 48 kHz stereo mixer after
// an explicit user gesture. Never run it while hidden or outside the bay.
let audio, soundOn=false, nextSample=0, timer=0;
function queueSound() {
  if(!audio || audio.state!=='running')return;
  nextSample=Math.max(nextSample,audio.currentTime+.005);
  while (nextSample<audio.currentTime+.115) {
    const data=sim.audio(), buffer=audio.createBuffer(2,4096,48000);
    const a=buffer.getChannelData(0),b=buffer.getChannelData(1);
    for(let i=0;i<4096;i++) {a[i]=data[i*2];b[i]=data[i*2+1]}
    const src=audio.createBufferSource();
    src.buffer=buffer;
    src.connect(audio.destination);
    src.start(nextSample);
    nextSample+=buffer.duration;
  }
}
function syncSound() {
  clearInterval(timer);
  if (!audio) return;
  if (!soundOn||shot!=='transfer'||paused||document.hidden||dialog.open||stopped) {
    audio.suspend().catch(()=>{});
  } else {
    audio.resume().catch(()=>showHint('Audio unavailable'));
    timer=setInterval(queueSound,38);
    queueSound();
  }
}
$('volume').onclick=()=>{
  try {
    if (!audio) audio=new AudioContext();
    soundOn=!soundOn;
    syncSound();updateUI();
  }catch {showHint('Audio unavailable')}
};

const pointers=new Map();
function pinchDistance() {
  const [a,b]=pointers.values();
  return Math.hypot(a.x-b.x,a.y-b.y);
}
function changeZoom(factor) {
  zoom=Math.max(.49,Math.min(1.55,zoom*factor));
  dirty=true;
}
canvas.onwheel=e=>{e.preventDefault();changeZoom(Math.exp(Math.sign(e.deltaY)*Math.min(.18,Math.abs(e.deltaY)*.0015)))};
canvas.onpointerdown=e=>{
  if(!sim || e.button!==0)return;
  canvas.focus();
  canvas.setPointerCapture(e.pointerId);
  pointers.set(e.pointerId,{x:e.clientX,y:e.clientY});
};
canvas.onpointermove=e=>{
  const p=pointers.get(e.pointerId);
  if(!p)return;
  const pinching=pointers.size===2;
  const prior=pinching?pinchDistance():0;
  const dx=e.clientX-p.x,dy=e.clientY-p.y;
  p.x=e.clientX;p.y=e.clientY;
  if(pinching){
    changeZoom(Math.max(1,prior)/Math.max(1,pinchDistance()));
  }else if(dx||dy){
    const speed=1.28*zoom/canvas.clientHeight;
    sim.move(-speed*dx,speed*dy,0,0,0);dirty=true;
  }
};
canvas.onpointerup=canvas.onpointercancel=canvas.onlostpointercapture=e=>pointers.delete(e.pointerId);
window.onblur=()=>{keys.clear();pointers.clear()};
window.onkeyup=e=>keys.delete(e.code);
window.onkeydown=e=>{
  if (!sim||dialog.open||e.metaKey||e.ctrlKey||e.altKey||e.target instanceof HTMLSelectElement)return;
  if(e.code==='Space' && e.target instanceof HTMLButtonElement && e.target.matches(':focus-visible')) return;
  if(['KeyW','KeyA','KeyS','KeyD','KeyQ','KeyE','ShiftLeft','ShiftRight','ArrowLeft','ArrowRight','ArrowDown','ArrowUp'].includes(e.code)){
    keys.add(e.code);e.preventDefault();return;
  }
  if(e.repeat)return;
  if (/^Digit[0-9]$/.test(e.code)) {buttons[(Number(e.code[5])+9)%10].click();return}
  switch(e.code){
    case 'KeyH': hide();break;
    case 'KeyF': $('full').click();break;
    case 'KeyR': toggleRain();break;
    case 'KeyN': $('light').click();break;
    case 'KeyX': nextAction();break;
    case 'KeyC': if(shot==='inspector')$('closeup').click();break;
    case 'Space': togglePlay();break;
    case 'Slash': $('help').click();break;
    case 'Escape': if(!menu.hidden)menuOpen(false);else home();break;
    default:return;
  }
  e.preventDefault();
};
function fly(dt) {
  if(!keys.size)return;
  const input=(a,b)=>Number(keys.has(a))-Number(keys.has(b));
  const speed=(keys.has('ShiftLeft')||keys.has('ShiftRight')?8:3.2)*dt;
  sim.move(input('ArrowRight','ArrowLeft')*dt*1.6,input('ArrowUp','ArrowDown')*dt*1.6,
           input('KeyD','KeyA')*speed,input('KeyE','KeyQ')*speed,input('KeyW','KeyS')*speed);
  dirty=true;
}

function outputSize() {
  const width=canvas.clientWidth,height=canvas.clientHeight;
  const quality=$('quality').value;
  const maxPixels=quality==='high'?3686400:quality==='low'?518400:window.innerWidth<750?1050000:2073600;
  const scale=Math.min(window.devicePixelRatio||1,Math.sqrt(maxPixels/(width*height)),4096/Math.max(width,height));
  const w=Math.max(2,Math.round(width*scale)),h=Math.max(2,Math.round(height*scale));
  if (canvas.width!==w || canvas.height!==h) {canvas.width=w;canvas.height=h}
  return [Math.round(w*frameScale),Math.round(h*frameScale)];
}
function animate(now) {
  if (stopped) return;
  try {
    let dt=then ? Math.max(0,Math.min((now-then)/1000,.1)) : 0;
    then=now;
    if(!dialog.open && !document.hidden){
      fly(dt);
      if(!paused||dirty) {
        if(paused)dt=0;
        time+=dt;
        const actor=shot==='inspector';
        const count=shot==='crew'?Number($('workers').value):0;
        const cue=Number($('cue').value);
        const intro=actor && !close && cue!==0;
        const flags=Number(night)+(actor&&close?2:0)+(intro?12:0)+(shot==='booth'?16*Number($('card').value):0)+(wet?0:64);
        if (dt && $('quality').value==='auto') {
          frameAverage+=dt;
          if(++frames>=75) {
            const avg=frameAverage/frames;
            if (avg>.030) frameScale=Math.max(.6,frameScale-.1);
            else if(avg<.019) frameScale=Math.min(1,frameScale+.05);
            frames=0;frameAverage=0;
          }
        }
        const [w,h]=outputSize();
        const s=sim.update(cameras[shot],cue,count,flags,time,dt,w/h,zoom);
        render(s,w,h);
        $('home').classList.toggle('active',s.flying||zoom!==1);
        dirty=false;
      }
    }
    requestAnimationFrame(animate);
  }catch(e){failed(e)}
}
function failed(e) {
  console.error(e);
  stopped=true;
  syncSound();
  $('hud').hidden=$('load').hidden=$('reveal').hidden=true;
  $('splash').hidden=$('retry').hidden=false;
  $('status').textContent=e.message?.startsWith('WebGL') ? e.message :
    'The workshop could not start. Please reload in a recent browser with graphics acceleration enabled.';
}
document.addEventListener('visibilitychange',()=>{then=0;keys.clear();syncSound()});
window.addEventListener('resize',()=>{dirty=true;frames=0;frameAverage=0});
canvas.addEventListener('webglcontextlost',e=>{e.preventDefault();failed(Error('WebGL paused. Reload to restore the workshop.'))});

async function start() {
  gl=canvas.getContext('webgl2',{alpha:false,depth:false,antialias:false,powerPreference:'high-performance'});
  if(!gl)throw Error('WebGL 2 is required. Try a recent browser with graphics acceleration enabled.');
  let received=0;
  async function asset(file,compressed=false){
    const resp=await fetch('./'+file+'?v=ca5c3091241b');
    if(!resp.ok)throw Error(file+' '+resp.status);
    const body=resp.body.pipeThrough(new TransformStream({
      transform(chunk,controller) {
        received+=chunk.byteLength;
        $('load').value=Math.min(70,70*received/9320000);
        controller.enqueue(chunk);
      }
    }));
    return new Response(compressed?body.pipeThrough(new DecompressionStream('gzip')):body).arrayBuffer();
  }
  $('status').textContent='Loading the workshop…';
  const [code,rig,hall,surfaces]=await Promise.all([asset('crane.wasm'),asset('rig.bin',true),asset('hall.bin',true),asset('maps.bin')]);
  sim=await simulation(code,rig);
  $('status').textContent='Preparing lights and materials…';
  render=await renderer(gl,hall,surfaces,sim.capacity,p=>$('load').value=70+28*p);
  if (shot==='crew')time=5;
  updateUI();
  $('load').value=100;
  animate(performance.now());
  if(stopped)return;
  if(gl.getError()!==gl.NO_ERROR)throw Error('Graphics initialization failed');
  $('splash').hidden=true;
  $('hud').hidden=false;
  document.body.dataset.ready='true';
}
start().catch(failed);
