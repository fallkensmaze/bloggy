// Simuladores del curso de baterías. Dibujan solo dentro de `root`; la función
// devuelta detiene las animaciones y los observadores.
export function mountBatteryWidgets(root) {
let dead = false
const requestAnimationFrame = fn => dead ? 0 : window.requestAnimationFrame(t => { if (!dead) fn(t) })
// En móvil las tablas .stack se apilan y cada celda necesita el nombre de su columna.
const labelCells = () => {
  for (const c of root.querySelectorAll('.stack td:not([data-l])')) {
    let i = 0, p = c
    while ((p = p.previousElementSibling)) i += p.colSpan
    c.dataset.l = c.closest('table').rows[0].cells[i]?.textContent || ''
  }
}
const tables = new MutationObserver(labelCells)
tables.observe(root, { childList: true, subtree: true })

const $=s=>root.querySelector(s),$$=s=>[...root.querySelectorAll(s)];
const f=(x,d=1)=>Number(x).toLocaleString('es-ES',{minimumFractionDigits:d,maximumFractionDigits:d});
const RM=matchMedia('(prefers-reduced-motion: reduce)').matches;
const NS='http://www.w3.org/2000/svg';
const OS=[0,.05,.1,.2,.4,.6,.8,.9,1],OV=[3.0,3.35,3.5,3.6,3.7,3.8,3.95,4.05,4.2];
function ocv(s){if(s<=0)return 3+8*s;if(s>=1)return 4.2+2.5*(s-1);let i=1;while(OS[i]<s)i++;const t=(s-OS[i-1])/(OS[i]-OS[i-1]);return OV[i-1]+t*(OV[i]-OV[i-1])}
function inv(v){let a=-.3,b=1.3;for(let i=0;i<50;i++){const m=(a+b)/2;if(ocv(m)<v)a=m;else b=m}return(a+b)/2}
function lerpT(T,s){s=Math.max(T[0][0],Math.min(T[T.length-1][0],s));let i=1;while(T[i][0]<s)i++;const[a,va]=T[i-1],[b,vb]=T[i];return va+(s-a)/(b-a)*(vb-va)}
function ticks(a,b,n){const raw=(b-a)/n,st=Math.pow(10,Math.floor(Math.log10(raw))),e=raw/st,step=st*(e>=7.5?10:e>=3.5?5:e>=1.5?2:1),out=[];for(let v=Math.ceil(a/step)*step;v<=b+1e-9;v+=step)out.push(+v.toFixed(10));return out}
function chart(svg,xs,ys,o){
  const W=svg.clientWidth,H=svg.clientHeight;if(!W||!H)return;
  const nar=W<520,m={l:nar?40:48,r:10,t:12,b:26};
  const all=ys.flat().filter(Number.isFinite);let lo=Math.min(...all,o.lo??Infinity),hi=Math.max(...all,o.hi??-Infinity);
  if(!Number.isFinite(lo)||!Number.isFinite(hi)){lo=0;hi=1}
  const pad=(hi-lo)*.06||1;lo-=pad;hi+=pad;
  const xa=o.x0??0,x1=Math.max(xs[xs.length-1]??1,xa+1e-9);
  const X=v=>m.l+(v-xa)/(x1-xa)*(W-m.l-m.r),Y=v=>H-m.b-(v-lo)/(hi-lo)*(H-m.t-m.b);
  let g='';
  for(const v of ticks(lo,hi,nar?3:5))g+=`<line class="gl" x1="${m.l}" x2="${W-m.r}" y1="${Y(v)}" y2="${Y(v)}"/><text class="tk" x="${m.l-6}" y="${Y(v)+4}" text-anchor="end">${o.fy(v)}</text>`;
  for(const v of ticks(xa,x1,nar?3:6))if(v<=x1+1e-9&&v>=xa&&!(o.xu&&X(v)>W-m.r-24))g+=`<text class="tk" x="${X(v)}" y="${H-8}" text-anchor="middle">${o.fx?o.fx(v):f(v,v%1?1:0)}</text>`;
  if(o.xu)g+=`<text class="tk" x="${W-m.r}" y="${H-8}" text-anchor="end" style="font-weight:600;paint-order:stroke;stroke:var(--bg);stroke-width:4px">${o.xu}</text>`;
  for(const r of o.refs||[])if(r.v>lo&&r.v<hi){const up=r.v>(lo+hi)/2,right=o.flip?up:!up;g+=`<line class="rl" x1="${m.l}" x2="${W-m.r}" y1="${Y(r.v)}" y2="${Y(r.v)}"/><text class="rt" x="${right?W-m.r-6:m.l+6}" y="${Y(r.v)+(up?14:-5)}" text-anchor="${right?'end':'start'}">${r.t}</text>`}
  ys.forEach((d,j)=>{let p='';d.forEach((v,i)=>{if(Number.isFinite(v))p+=(p?'L':'M')+X(xs[i]).toFixed(1)+' '+Y(v).toFixed(1)});if(d.length===1)p+='h3';g+=`<path class="${(o.cls&&o.cls[j])||'s'+j}" d="${p}"/>`});
  for(const k of o.mk||[])g+=`<circle class="${k.c}" cx="${X(k.x)}" cy="${Y(k.y)}" r="6" stroke="var(--bg)" stroke-width="2"/>`;
  svg.innerHTML=g;
}
const draws=new Map();const ro=new ResizeObserver(es=>es.forEach(e=>{const d=draws.get(e.target);if(d)d()}));
function reg(svg,fn){draws.set(svg,fn);ro.observe(svg)}
function tunit(sec){return sec<180?{k:1,u:'s'}:sec<10800?{k:60,u:'min'}:{k:3600,u:'h'}}
function dur(h){if(h<1/60)return h>0?'< 1 min':'0 min';if(h<1)return f(h*60,0)+' min';const H=Math.floor(h),M=Math.round((h-H)*60);return H+' h '+M+' min'}
function durS(s){return s<120?f(s,s<10?1:0)+' s':dur(s/3600)}
const safe=fn=>{try{fn()}catch(e){console.error(e)}};

/* ---------- S1 celda por dentro ---------- */
safe(()=>{
  const slots=$('#s1slots'),parts=$('#s1parts'),A=[],C=[];
  for(let k=0;k<24;k++){const i=k%4,j=Math.floor(k/4);
    const a=document.createElementNS(NS,'circle');a.setAttribute('cx',48+i*28);a.setAttribute('cy',120+j*30);a.setAttribute('r',8);slots.appendChild(a);A.push(a);
    const c=document.createElementNS(NS,'circle');c.setAttribute('cx',348+i*28);c.setAttribute('cy',120+j*30);c.setAttribute('r',8);slots.appendChild(c);C.push(c)}
  const ions=[],els=[];
  for(let k=0;k<7;k++){const a=document.createElementNS(NS,'circle');a.setAttribute('r',7);a.setAttribute('class','ion');parts.appendChild(a);ions.push({e:a,p:k/7,y:120+Math.random()*150})}
  for(let k=0;k<8;k++){const a=document.createElementNS(NS,'circle');a.setAttribute('r',5);a.setAttribute('class','el');parts.appendChild(a);els.push({e:a,p:k/8})}
  const P=[[90,100],[90,46],[390,46],[390,100]],SL=[54,300,54],TL=408;
  const at=p=>{let d=p*TL;for(let i=0;i<3;i++){if(d<=SL[i]){const t=d/SL[i];return[P[i][0]+(P[i+1][0]-P[i][0])*t,P[i][1]+(P[i+1][1]-P[i][1])*t]}d-=SL[i]}return P[3]};
  let soc=.8,mode='p',raf=0;
  const txt={p:'En pausa. Mira cuántos iones de litio hay en cada lado: con la celda llena casi todos están en el grafito (ánodo).',d:'Descargando: los iones de litio salen del grafito, cruzan el electrolito y el separador y entran en el cátodo. Los electrones no pueden cruzar el electrolito: dan la vuelta por el cable, y ese viaje es la corriente que enciende la bombilla.',c:'Cargando: el cargador empuja los electrones al revés por el cable y los iones vuelven al grafito. Se está «subiendo el agua al depósito».'};
  function draw(){
    const n=Math.round(soc*24);A.forEach((c,k)=>c.setAttribute('class',k<n?'li':'sl'));C.forEach((c,k)=>c.setAttribute('class',k<24-n?'li':'sl'));
    const show=mode!=='p'&&!RM;
    ions.forEach(q=>{const x=mode==='d'?150+q.p*180:330-q.p*180;q.e.setAttribute('cx',x);q.e.setAttribute('cy',q.y);q.e.style.display=show?'':'none'});
    els.forEach(q=>{const[x,y]=at(mode==='d'?q.p:1-q.p);q.e.setAttribute('cx',x);q.e.setAttribute('cy',y);q.e.style.display=show?'':'none'});
    $('#s1bulb').setAttribute('class','bulb'+(mode==='d'?' on':''));$('#s1lab').textContent=mode==='c'?'cargador':'aparato';
    $('#s1o').textContent=Math.round(soc*100)+' %';$('#s1soc').value=Math.round(soc*100);
    $('#s1v').textContent=f(ocv(soc),2)+' V';$('#s1n').textContent=n+' de 24';$('#s1t').textContent=txt[mode];
    [['s1d','d'],['s1c','c'],['s1p','p']].forEach(([id,m])=>$('#'+id).setAttribute('aria-pressed',mode===m))
  }
  function tick(){
    if(mode==='p'){raf=0;return}
    ions.forEach(q=>{q.p+=.007;if(q.p>1){q.p-=1;q.y=120+Math.random()*150}});els.forEach(q=>{q.p+=.004;if(q.p>1)q.p-=1});
    soc+=mode==='d'?-.0008:.0008;if(soc<=0||soc>=1){soc=Math.min(1,Math.max(0,soc));mode='p'}
    draw();raf=requestAnimationFrame(tick)
  }
  function set(m){
    if(RM&&m!=='p'){soc=Math.min(1,Math.max(0,soc+(m==='d'?-.1:.1)));mode=m;draw();mode='p';$('#s1t').textContent=txt[m];return}
    mode=m;if(m!=='p'&&!raf)raf=requestAnimationFrame(tick);draw()
  }
  $('#s1d').addEventListener('click',()=>set('d'));$('#s1c').addEventListener('click',()=>set('c'));$('#s1p').addEventListener('click',()=>set('p'));
  $('#s1soc').addEventListener('input',e=>{soc=e.target.value/100;draw()});
  draw();
});

/* ---------- S2 circuito equivalente ---------- */
safe(()=>{
  const g=$('#s2c');let st=null;
  function run(){
    const E=+$('#s2E').value,R=$('#s2R').value/1000,I=+$('#s2I').value;
    const V=E-I*R,Pu=V*I,Ph=I*I*R,Isc=E/R;
    $('#s2Eo').textContent=f(E,2)+' V';$('#s2Ro').textContent=$('#s2R').value+' mΩ';$('#s2Io').textContent=f(I,1)+' A';
    $('#s2v').textContent=f(Math.max(V,0),2)+' V';$('#s2p').textContent=f(Math.max(Pu,0),1)+' W';$('#s2h').textContent=f(Ph,1)+' W';$('#s2e').textContent=I>0?f(Math.max(0,V/E*100),0)+' %':'—';
    $('#t2R').textContent='R = '+$('#s2R').value+' mΩ';$('#t2V').textContent=f(Math.max(V,0),2)+' V';$('#t2I').textContent=f(I,1)+' A';
    const xs=[],pu=[],ph=[];for(let k=0;k<=120;k++){const i=Isc*k/120;xs.push(i);pu.push(E*i-i*i*R);ph.push(i*i*R)}
    const hm=Math.max(...pu)*1.3;st={xs,ys:[pu,ph.map(v=>v>hm?NaN:v)],mk:[{x:Math.min(I,Isc),y:Math.max(0,E*Math.min(I,Isc)-Math.min(I,Isc)**2*R),c:'mk1'}]};
    draw()
  }
  function draw(){if(st)chart(g,st.xs,st.ys,{lo:0,fy:v=>f(v,0),fx:v=>f(v,0),xu:'A',cls:['s0','s2'],mk:st.mk,refs:[]})}
  reg(g,draw);['#s2E','#s2R','#s2I'].forEach(s=>$(s).addEventListener('input',run));run();
});

/* ---------- S3 constructor xSyP ---------- */
safe(()=>{
  const CH={li:{n:3.6,max:4.2,min:3.0},lfp:{n:3.2,max:3.65,min:2.5},nimh:{n:1.2,max:1.45,min:1.0}};
  function run(){
    const c=CH[$('#s3c').value],Q=Math.max(0,+$('#s3q').value||0),R=Math.max(0,+$('#s3r').value||0),Im=Math.max(0,+$('#s3i').value||0);
    const S=+$('#s3s').value,P=+$('#s3p').value;$('#s3so').textContent=S;$('#s3po').textContent=P;
    const V=S*c.n,Ah=P*Q;
    const it=[[S+'S'+P+'P',S*P+' celdas'],[f(V,1)+' V','tensión nominal'],[f(S*c.max,1)+' V','lleno'],[f(S*c.min,1)+' V','vacío'],[f(Ah,1)+' Ah','capacidad'],[f(V*Ah,0)+' Wh','energía'],[f(S*R/P,0)+' mΩ','resistencia del pack'],[f(P*Im,0)+' A','corriente máxima'],[f(V*P*Im/1000,1)+' kW','potencia máxima aprox.'],[String(S+1),'cables de balanceo']];
    $('#s3t').innerHTML=it.map(([a,b])=>`<div><b>${a}</b><span>${b}</span></div>`).join('');
    const px=46,py=36,y0=48,inner=(S-1)*px,W=Math.max(380,inner+120),ox=(W-inner)/2,yb=y0+(P-1)*py,yB=yb+70,H=yB+52;
    let g='';const cx=k=>ox+k*px;
    for(let k=0;k<S-1;k++){const top=k%2===0;g+=`<rect class="lnk" x="${cx(k)}" y="${top?y0-32:yb+24}" width="${px}" height="8" rx="3"/>`}
    for(let k=0;k<S;k++){g+=`<rect class="grp" x="${cx(k)-20}" y="${y0-22}" width="40" height="${(P-1)*py+44}" rx="10"/>`;
      for(let j=0;j<P;j++)g+=`<circle class="cel" cx="${cx(k)}" cy="${y0+j*py}" r="14"/><circle class="celt" cx="${cx(k)}" cy="${y0+j*py}" r="5"/>`}
    const taps=[];taps.push({x:cx(0),y:yb+24,t:'−'});
    for(let k=0;k<S-1;k++){const top=k%2===0;taps.push({x:cx(k)+px/2,y:top?y0-24:yb+32})}
    const lastTop=S===1?true:(S-2)%2!==0;taps.push({x:cx(S-1),y:lastTop?y0-24:yb+24,t:'+'});
    if(S===1){taps[0].x=cx(0)-8;taps[1].x=cx(0)+8}
    const bx0=Math.min(...taps.map(t=>t.x))-14,bx1=Math.max(...taps.map(t=>t.x))+14,bw=Math.max(bx1-bx0,240),bxs=(bx0+bx1)/2-bw/2;
    for(const t of taps)g+=`<line class="tap" x1="${t.x}" y1="${t.y}" x2="${t.x}" y2="${yB}"/>`;
    g+=`<rect class="bms" x="${bxs}" y="${yB}" width="${bw}" height="38" rx="8"/><text class="dl" x="${bxs+bw/2}" y="${yB+25}" text-anchor="middle">BMS ${S}S · ${S+1} cables</text>`;
    g+=`<text class="dl" x="${cx(0)-30}" y="${yb+34}" text-anchor="middle" style="font-size:24px">−</text><text class="dl" x="${cx(S-1)+30}" y="${lastTop?y0-18:yb+34}" text-anchor="middle" style="font-size:24px">+</text>`;
    const sv=$('#s3d');sv.setAttribute('viewBox',`0 0 ${W} ${H}`);sv.innerHTML=g;
  }
  ['#s3c','#s3q','#s3r','#s3i','#s3s','#s3p'].forEach(s=>$(s).addEventListener('input',run));run();
});

/* ---------- S4 curvas de química ---------- */
safe(()=>{
  const K={
    nmc:{T:[[0,3.0],[.05,3.35],[.1,3.5],[.2,3.6],[.4,3.7],[.6,3.8],[.8,3.95],[.9,4.05],[1,4.2]],min:3.0,max:4.2,dC:.09,d:2,t:'Litio NMC/NCA: la tensión baja de forma clara y continua. Mirando el voltímetro en reposo sabes bastante bien cuánto queda, y el BMS ve las diferencias entre celdas en casi todo el recorrido.'},
    lfp:{T:[[0,2.5],[.03,2.9],[.08,3.15],[.15,3.22],[.3,3.26],[.5,3.29],[.7,3.31],[.85,3.33],[.95,3.37],[1,3.5]],min:2.5,max:3.65,dC:.05,d:2,t:'LiFePO₄: casi plana en el centro. Muy estable para el aparato, pero por tensión casi no se distingue un 30 % de un 80 %. Más segura y con muchos más ciclos, a cambio de menos energía por kilo.'},
    nimh:{T:[[0,1.0],[.05,1.13],[.12,1.2],[.3,1.24],[.6,1.27],[.9,1.32],[1,1.40]],min:1.0,max:1.45,dC:.03,d:2,t:'NiMH (pilas recargables): también bastante plana, en torno a 1,2–1,3 V. En serie, la más débil se invierte si se vacía del todo: por eso los aparatos cortan sobre 1 V por pila.'},
    pb:{T:[[0,11.65],[.2,11.95],[.5,12.25],[.8,12.5],[1,12.72]],min:10.5,max:14.4,dC:.6,d:1,t:'Plomo 12 V (6 vasos): la tensión en reposo baja casi en línea recta, unos 0,1 V por cada 10 %. Sufre mucho con descargas profundas: mejor no bajar del 50 % si quieres que dure.'}
  };
  let st=null;const g=$('#s4g');
  function run(){
    const k=root.querySelector('input[name=s4k]:checked').value,c=K[k],s=$('#s4s').value/100,C=+$('#s4i').value;
    $('#s4so').textContent=Math.round(s*100)+' %';$('#s4io').textContent=f(C,1)+' C';
    const load=x=>lerpT(c.T,x)-C*c.dC*(1+2*Math.pow(1-x,3));
    const xs=[],r=[],l=[];for(let i=0;i<=200;i++){const x=i/200;xs.push(x*100);r.push(lerpT(c.T,x));const v=load(x);l.push(v<c.min-(c.max-c.min)*.25?NaN:v)}
    let cut=0;for(let x=1;x>=0;x-=.001){if(load(x)<c.min){cut=x;break}}
    $('#s4v').textContent=f(lerpT(c.T,s),c.d+1)+' V';$('#s4l').textContent=f(load(s),c.d+1)+' V';
    const dv=lerpT(c.T,.8)-lerpT(c.T,.2);$('#s4d2').textContent=k==='pb'?f(dv,2)+' V':f(dv*1000,0)+' mV';
    $('#s4u').textContent=f((1-cut)*100,0)+' %';$('#s4t').textContent=c.t;
    st={xs,ys:[r,l],mk:[{x:s*100,y:lerpT(c.T,s),c:'mk0'},{x:s*100,y:load(s),c:'mk1'}],refs:[{v:c.min,t:'corte '+f(c.min,c.d)+' V'}].concat(k==='pb'?[]:[{v:c.max,t:'máx '+f(c.max,2)+' V'}]),d:c.d};draw()
  }
  function draw(){if(st)chart(g,st.xs,st.ys,{fy:v=>f(v,st.d),fx:v=>f(v,0),xu:'%',mk:st.mk,refs:st.refs})}
  reg(g,draw);$$('input[name=s4k]').forEach(e=>e.addEventListener('change',run));['#s4s','#s4i'].forEach(s=>$(s).addEventListener('input',run));run();
});

/* ---------- S5 dos baterías ---------- */
safe(()=>{
  const nm=['A','B'];
  function read(){return{conn:root.querySelector('input[name=conn]:checked').value,dir:root.querySelector('input[name=dir]:checked').value,I:+$('#cur').value,prot:$('#prot').checked,cells:[{Q:+$('#aQ').value,R:+$('#aR').value,S:+$('#aS').value},{Q:+$('#bQ').value,R:+$('#bR').value,S:+$('#bS').value}]}}
  function sim(p){
    const c=p.cells.map(x=>({Q:x.Q,R:x.R/1000,s:x.S/100,heat:0,vmin:99,vmax:-99,imax:0,smax:-9,rev:0}));
    const sg=p.dir==='des'?1:-1,I=p.I,ser=p.conn==='serie';
    const T=I>0?1.7*(ser?Math.max(c[0].Q,c[1].Q):c[0].Q+c[1].Q)/I:1;
    const N=3000,dt=T/N;let t=0,E=0,reason='fin',who=-1;
    const o={t:[],v:[[],[]],s:[[],[]],i:[[],[]]};
    const rec=(Vt,Ii)=>{o.t.push(t);for(let j=0;j<2;j++){o.v[j].push(Vt[j]);o.s[j].push(c[j].s*100);o.i[j].push(Ii[j])}};
    for(let k=0;k<=N;k++){
      let Ii,Vt;
      if(ser){Ii=[sg*I,sg*I];Vt=c.map((x,j)=>ocv(x.s)-Ii[j]*x.R)}
      else{const e=c.map(x=>ocv(x.s)),G=1/c[0].R+1/c[1].R,V=(e[0]/c[0].R+e[1]/c[1].R-sg*I)/G;Ii=e.map((v,j)=>(v-V)/c[j].R);Vt=[V,V]}
      c.forEach((x,j)=>{x.vmin=Math.min(x.vmin,Vt[j]);x.vmax=Math.max(x.vmax,Vt[j]);x.imax=Math.max(x.imax,Math.abs(Ii[j]));x.smax=Math.max(x.smax,x.s);x.rev=Math.max(x.rev,-sg*Ii[j])});
      let stop=false;
      if(I>0){
        if(sg>0){if(p.prot){const j=Vt.findIndex(v=>v<3.0);if(j>=0){who=j;reason='vacia';stop=true}}else if(ser?Vt[0]+Vt[1]<6:Vt[0]<3){reason='aparato';stop=true}}
        else{if(p.prot||!ser){const j=c.findIndex(x=>x.s>=1);if(j>=0){who=j;reason='llena';stop=true}}else if(ocv(c[0].s)+ocv(c[1].s)>=8.4){reason='cargador';stop=true}}
      }
      if(!stop&&c.some(x=>x.s<-.6||x.s>1.4)){reason='limite';stop=true}
      if(stop||k===N){rec(Vt,Ii);break}
      if(k%5===0)rec(Vt,Ii);
      c.forEach((x,j)=>{x.s-=Ii[j]*dt/x.Q;x.heat+=Ii[j]*Ii[j]*x.R*dt});
      E+=sg*(Vt[0]*Ii[0]+Vt[1]*Ii[1])*dt;t+=dt;
    }
    return{p,c,o,t,E,reason,who,ser,sg}
  }
  function verdict(r){
    const{c,p,reason,who,t}=r,L=[],D=[];
    if(p.I===0)L.push(r.ser?'Sin corriente no pasa nada: en serie las baterías no intercambian carga entre ellas.':'Solo las has unido, sin aparato: si tenían distinta carga, verás la corriente que pasa de una a otra hasta igualarse.');
    else if(!r.ser&&(reason==='vacia'||reason==='llena'))L.push(t<1e-6?'La protección no deja empezar: ya están en el límite.':`La tensión común llegó a ${reason==='vacia'?'3,0 V':'su máximo'} y la protección paró a los ${dur(t)}. En ese momento A estaba al ${f(c[0].s*100,0)} % y B al ${f(c[1].s*100,0)} %${Math.abs(c[0].s-c[1].s)>.05?'; en reposo, la más llena irá pasando carga a la otra hasta igualarse.':'.'}`);
    else if(reason==='vacia'){const k=1-who;L.push(t<1e-6?`La batería ${nm[who]} ya estaba por debajo de 3,0 V: la protección no deja empezar.`:`La batería ${nm[who]} llegó a 3,0 V y la protección cortó a los ${dur(t)}.`);
      if(c[k].s>.03)L.push(`A la batería ${nm[k]} todavía le quedaba un ${f(c[k].s*100,0)} % que no se ha podido usar.`);else if(t>0)L.push('Las dos han llegado casi vacías a la vez: así es como debe ser.')}
    else if(reason==='llena'){const k=1-who;L.push(t<1e-6?`La batería ${nm[who]} ya estaba llena.`:`La batería ${nm[who]} se llenó a los ${dur(t)} y la carga se paró.`);
      if(c[k].s<.97)L.push(`La batería ${nm[k]} se quedó al ${f(c[k].s*100,0)} %.`);else if(t>0)L.push('Las dos se han llenado a la vez: perfecto.')}
    else if(reason==='aparato')L.push(`Sin protección por celda, el aparato solo mira la tensión total y sigue hasta 6,0 V entre las dos (${dur(t)}).`);
    else if(reason==='cargador')L.push(`Sin protección por celda, el cargador solo mira la tensión total y sigue hasta 8,4 V entre las dos (${dur(t)}).`);
    c.forEach((x,j)=>{
      if(x.vmin<0)D.push(`¡La batería ${nm[j]} ha llegado a tensión negativa (${f(x.vmin,2)} V): polaridad invertida!`);
      else if(x.vmin<2.5&&r.sg>0)D.push(`¡La batería ${nm[j]} ha bajado a ${f(x.vmin,2)} V: sobredescarga, daño permanente!`);
      if(x.smax>1.02)D.push(`¡La batería ${nm[j]} ha pasado de 4,2 V (hasta ${f(ocv(x.smax),2)} V en reposo): sobrecarga, riesgo de incendio!`);
    });
    if(!r.ser){const j=c[0].rev>=c[1].rev?0:1;if(c[j].rev>.3)D.push(`La batería ${nm[1-j]} ha estado ${r.sg>0?'cargando':'descargando'} a la ${nm[j]}, con un pico de ${f(c[j].rev,1)} A: corriente que pasa de una batería a otra sin pasar por ${r.sg>0?'el aparato':'el cargador'}.`)}
    const h0=c[0].heat,h1=c[1].heat;if(Math.min(h0,h1)>.005){const q=h0>h1?h0/h1:h1/h0;if(q>=2)L.push(`La batería ${h0>h1?'A':'B'} se ha calentado ${f(q,1)} veces más que la otra.`)}
    return L.map(s=>`<p>${s}</p>`).join('')+D.map(s=>`<p class="hot">${s}</p>`).join('');
  }
  let last=null;
  function drawAll(){
    if(!last)return;const o=last.o,te=o.t[o.t.length-1]||0,mn=te<2,xs=o.t.map(v=>mn?v*60:v),xu=mn?'min':'h';
    chart($('#chV'),xs,o.v,{flip:1,lo:3,hi:4.2,fy:v=>f(v,1),xu,refs:[{v:4.2,t:'máx 4,2 V'},{v:3,t:'corte 3,0 V'},{v:2.5,t:'daño 2,5 V'}]});
    chart($('#chS'),xs,o.s,{lo:0,hi:100,fy:v=>f(v,0),xu});
    chart($('#chI'),xs,o.i,{lo:0,hi:0,fy:v=>f(v,1),xu});
  }
  function run(){
    const p=read();
    $('#oCur').textContent=f(p.I,1)+' A';
    [['a',0],['b',1]].forEach(([k,j])=>{$('#o'+k+'Q').textContent=f(p.cells[j].Q,1)+' Ah';$('#o'+k+'R').textContent=p.cells[j].R+' mΩ';$('#o'+k+'S').textContent=p.cells[j].S+' %'});
    const r=sim(p);last=r;$('#verdict').innerHTML=verdict(r);
    const c=r.c,row=(n,fn)=>`<tr><td>${n}</td><td class="num">${fn(c[0])}</td><td class="num">${fn(c[1])}</td></tr>`;
    $('#stats').innerHTML=`<tr><td>Duración</td><td class="num" colspan="2">${dur(r.t)}</td></tr><tr><td>${r.sg>0?'Energía entregada':'Energía cargada'}</td><td class="num" colspan="2">${f(Math.abs(r.E),1)} Wh</td></tr>`+
      row('Carga final',x=>f(x.s*100,0)+' %')+row('Tensión mínima',x=>f(x.vmin,2)+' V')+row('Tensión máxima',x=>f(x.vmax,2)+' V')+row('Pico de corriente',x=>f(x.imax,1)+' A')+row('Calor generado',x=>f(x.heat,2)+' Wh');
    drawAll();
  }
  const PRE={iguales:{conn:'serie',dir:'des',cur:2,prot:1,a:[3,30,100],b:[3,30,100]},cap:{conn:'serie',dir:'des',cur:2,prot:1,a:[3,30,100],b:[2,30,100]},res:{conn:'serie',dir:'des',cur:5,prot:1,a:[3,30,100],b:[3,150,100]},sinbms:{conn:'serie',dir:'des',cur:2,prot:0,a:[3,30,100],b:[2,30,100]},carga:{conn:'serie',dir:'car',cur:1.5,prot:0,a:[3,30,0],b:[2,30,0]},par:{conn:'paralelo',dir:'des',cur:0,prot:1,a:[3,30,90],b:[3,30,20]},parr:{conn:'paralelo',dir:'des',cur:6,prot:1,a:[3,30,100],b:[3,120,100]}};
  function apply(k){const q=PRE[k];if(!q)return;root.querySelector(`input[name=conn][value=${q.conn}]`).checked=true;root.querySelector(`input[name=dir][value=${q.dir}]`).checked=true;$('#cur').value=q.cur;$('#prot').checked=!!q.prot;['Q','R','S'].forEach((n,i)=>{$('#a'+n).value=q.a[i];$('#b'+n).value=q.b[i]});run()}
  $$('#n4 .pre button').forEach(b=>b.addEventListener('click',()=>apply(b.dataset.p)));
  ['aQ','aR','aS','bQ','bR','bS','cur'].forEach(i=>$('#'+i).addEventListener('input',run));
  $$('input[name=conn],input[name=dir],#prot').forEach(e=>e.addEventListener('change',run));
  ['#chV','#chS','#chI'].forEach(s=>reg($(s),drawAll));
  apply('cap');
});

/* ---------- S6 precarga en paralelo ---------- */
safe(()=>{
  const RP=[0,.05,.1,.22,.47,1,2.2,4.7,10],Q=3,Rw=.005;let st=null;
  function run(){
    const va=+$('#s6a').value,vb=+$('#s6b').value,Rc=$('#s6r').value/1000,Rp0=RP[+$('#s6p').value],br=$('#s6x').checked;
    $('#s6ao').textContent=f(va,2)+' V';$('#s6bo').textContent=f(vb,2)+' V';$('#s6ro').textContent=$('#s6r').value+' mΩ';$('#s6po').textContent=Rp0===0?'sin resistencia':f(Rp0,2)+' Ω';
    $('#t6a').textContent=f(va,2)+' V';$('#t6b').textContent=f(vb,2)+' V';
    let sa=inv(va),sb=inv(vb),Rp=Rp0,bridged=Rp0===0;
    const tau=(2*Rc+Rw+Rp0)*Q*3600/1.0,T=Math.max(60,Math.min(8*tau,3*86400)),N=4000,dt=T/N;
    let t=0,ipk=0,ppk=0,Ec=0,Ep=0,t10=null;const ts=[],is=[],a=[],b=[];
    for(let k=0;k<=N;k++){
      const dv=ocv(sa)-ocv(sb);
      if(!bridged&&br&&Math.abs(dv)<.05){bridged=true;Rp=0}
      const Rt=2*Rc+Rw+Rp,I=dv/Rt;
      ipk=Math.max(ipk,Math.abs(I));ppk=Math.max(ppk,I*I*Rp);
      if(t10===null&&Math.abs(dv)<.01)t10=t;
      if(k%10===0||k===N){ts.push(t);is.push(I);a.push(ocv(sa)-I*Rc);b.push(ocv(sb)+I*Rc)}
      Ec+=I*I*(2*Rc+Rw)*dt/3600;Ep+=I*I*Rp*dt/3600;
      sa-=I*dt/3600/Q;sb+=I*dt/3600/Q;t+=dt;
    }
    $('#s6k').textContent=f(ipk,ipk<10?2:0)+' A';$('#s6w').textContent=Rp0===0?'—':f(ppk,ppk<10?2:0)+' W';
    $('#s6t').textContent=t10===null?'> '+durS(T):durS(t10);$('#s6e').textContent=f((Ec+Ep)*1000,0)+' mWh';
    $('#t6il').textContent='pico '+f(ipk,ipk<10?1:0)+' A';
    $('#t6res').style.opacity=Rp0===0?'.25':'1';$('#t6br').style.display=Rp0===0?'none':'';$('#t6rl').textContent=Rp0===0?'unión directa':'precarga '+f(Rp0,2)+' Ω';
    const u=tunit(T);st={xs:ts.map(v=>v/u.k),is,a,b,u:u.u};draw()
  }
  function draw(){if(!st)return;chart($('#s6g1'),st.xs,[st.is],{lo:0,fy:v=>f(v,Math.abs(v)<1&&v!==0?2:0),xu:st.u});chart($('#s6g2'),st.xs,[st.a,st.b],{fy:v=>f(v,2),xu:st.u})}
  reg($('#s6g1'),draw);reg($('#s6g2'),draw);['#s6a','#s6b','#s6r','#s6p'].forEach(s=>$(s).addEventListener('input',run));$('#s6x').addEventListener('change',run);run();
});

/* ---------- S7 barras en paralelo ---------- */
safe(()=>{
  function solve(A,b){const n=b.length;for(let i=0;i<n;i++){let p=i;for(let r=i+1;r<n;r++)if(Math.abs(A[r][i])>Math.abs(A[p][i]))p=r;[A[i],A[p]]=[A[p],A[i]];[b[i],b[p]]=[b[p],b[i]];for(let r=i+1;r<n;r++){const m=A[r][i]/A[i][i];if(!m)continue;for(let c=i;c<n;c++)A[r][c]-=m*A[i][c];b[r]-=m*b[i]}}const x=Array(n).fill(0);for(let i=n-1;i>=0;i--){let s=b[i];for(let c=i+1;c<n;c++)s-=A[i][c]*x[c];x[i]=s/A[i][i]}return x}
  function net(N,Rc,r,I,diag){
    const E=3.7,g=1/r,gc=1/Rc,n=2*N,A=Array.from({length:n},()=>Array(n).fill(0)),b=Array(n).fill(0),T=i=>i,B=i=>N+i,bo=diag?N-1:0;
    for(let i=0;i<N;i++){
      for(const j of[i-1,i+1])if(j>=0&&j<N){A[T(i)][T(i)]-=g;A[T(i)][T(j)]+=g}
      A[T(i)][T(i)]-=gc;A[T(i)][B(i)]+=gc;b[T(i)]-=E*gc;if(i===0)b[T(i)]+=I;
      if(i===bo){A[B(i)][B(i)]=1;continue}
      for(const j of[i-1,i+1])if(j>=0&&j<N){A[B(i)][B(i)]-=g;A[B(i)][B(j)]+=g}
      A[B(i)][B(i)]-=gc;A[B(i)][T(i)]+=gc;b[B(i)]+=E*gc;
    }
    const x=solve(A,b);return Array.from({length:N},(_,i)=>(E-x[T(i)]+x[B(i)])*gc)
  }
  function run(){
    const N=+$('#s7n').value,Rc=$('#s7r').value/1000,r=$('#s7b2').value/1000,I=+$('#s7i').value,diag=root.querySelector('input[name=s7m]:checked').value==='diag';
    $('#s7no').textContent=N;$('#s7ro').textContent=$('#s7r').value+' mΩ';$('#s7bo').textContent=f(+$('#s7b2').value,1)+' mΩ';$('#s7io').textContent=I+' A';
    const same=net(N,Rc,r,I,false),dg=net(N,Rc,r,I,true),cur=diag?dg:same,mx=Math.max(...same,...dg);
    const px=64,ox=70,W=ox*2+(N-1)*px,yT=46,yBt=226,H=262;let g='';
    g+=`<line class="busb" x1="${ox}" y1="${yT}" x2="${ox+(N-1)*px}" y2="${yT}"/><line class="busb" x1="${ox}" y1="${yBt}" x2="${ox+(N-1)*px}" y2="${yBt}"/>`;
    cur.forEach((v,i)=>{const x=ox+i*px,h=110*Math.max(0,v)/mx;g+=`<line class="inks" stroke-width="4" x1="${x}" y1="${yT}" x2="${x}" y2="${yT+32}"/><line class="inks" stroke-width="4" x1="${x}" y1="${yBt-32}" x2="${x}" y2="${yBt}"/><rect class="cbox" x="${x-20}" y="${yT+30}" width="40" height="120" rx="8"/><rect class="cfill" x="${x-17}" y="${yT+147-h}" width="34" height="${h}" rx="5"/>`});
    const bx=diag?ox+(N-1)*px:ox;
    g+=`<line class="busb" x1="${ox-44}" y1="${yT}" x2="${ox}" y2="${yT}" style="stroke:var(--hot)"/><circle cx="${ox-44}" cy="${yT}" r="9" fill="var(--hot)"/><text class="dl" x="${ox-44}" y="${yT-16}" text-anchor="middle" style="font-size:24px">+</text>`;
    const ex=diag?bx+44:ox-44;g+=`<line class="busb" x1="${ex}" y1="${yBt}" x2="${bx}" y2="${yBt}" style="stroke:var(--hot)"/><circle cx="${ex}" cy="${yBt}" r="9" fill="var(--hot)"/><text class="dl" x="${ex}" y="${yBt+32}" text-anchor="middle" style="font-size:24px">−</text>`;
    const sv=$('#s7d');sv.setAttribute('viewBox',`0 0 ${W} ${H}`);sv.innerHTML=g;
    $('#s7c').innerHTML=cur.map((v,i)=>`<span>Celda ${i+1}: <strong>${f(v,1)} A</strong></span>`).join('');
    const rat=a=>Math.max(...a)/Math.min(...a),hot=a=>Math.max(...a)**2*Rc;
    $('#s7v').innerHTML=`<p><strong>Mismo lado:</strong> de ${f(Math.min(...same),1)} a ${f(Math.max(...same),1)} A; la más cargada trabaja ${f(rat(same),2)} veces más que la que menos (y se calienta ${f(rat(same)**2,1)} veces más).</p><p><strong>En diagonal:</strong> de ${f(Math.min(...dg),1)} a ${f(Math.max(...dg),1)} A, ${f(rat(dg),2)} veces.</p><p class="sm">Ideal: ${f(I/N,1)} A cada una.</p>`;
  }
  $$('input[name=s7m]').forEach(e=>e.addEventListener('change',run));['#s7n','#s7r','#s7b2','#s7i'].forEach(s=>$(s).addEventListener('input',run));run();
});

/* ---------- BMS dibujo: celdas ---------- */
safe(()=>{let g='';for(let i=0;i<4;i++){const x=30+i*80;g+=`<rect x="${x}" y="50" width="70" height="36" rx="8" fill="var(--a)"/><rect x="${x+70}" y="61" width="6" height="14" rx="2" fill="#c3c8cf"/><text x="${x+35}" y="74" text-anchor="middle" style="fill:#fff;font:700 15px Barlow,sans-serif">3,7 V</text>`;if(i<3)g+=`<path d="M${x+76} 68h4" stroke="var(--ink)" stroke-width="4"/>`}
  for(let i=0;i<5;i++){const x=i===0?30:i===4?340:30+i*80-2;g+=`<path d="M${x} ${i===0||i===4?68:86}V150" stroke="var(--b)" stroke-width="2"/>`}
  $('#bmsCells').innerHTML=g});

/* ---------- S8 deriva por ciclos ---------- */
safe(()=>{
  let res=null;const NC=300,TB=1;
  function simMode(mode,Q0,sd,days,ib){
    const Q=Q0.slice(),q=Q0.slice(),use=[],ends=[];
    for(let cy=0;cy<=NC;cy++){
      const D=Math.max(0,Math.min(...q));use.push(D);for(let i=0;i<4;i++)q[i]-=D;
      let dl=Math.min(...q.map((v,i)=>Q[i]-v));for(let i=0;i<4;i++)q[i]+=dl;
      if(mode>0){const steps=24,amt=(mode===1?ib:1)*TB/steps;
        for(let s=0;s<steps;s++){const h=q.map((v,i)=>Q[i]-v),hm=Math.max(...h);
          if(hm<1e-6)break;
          if(mode===1){for(let i=0;i<4;i++)if(h[i]<hm-1e-9)q[i]-=Math.min(amt,hm-h[i])}
          else{const i0=h.indexOf(Math.min(...h)),i1=h.indexOf(hm);const m=Math.min(amt,(hm-h[i0])/2);q[i0]-=m;q[i1]+=.9*m}
          dl=Math.min(...q.map((v,i)=>Q[i]-v));for(let i=0;i<4;i++)q[i]+=dl}}
      ends.push(q.map((v,i)=>v/Q[i]));
      for(let i=0;i<4;i++)q[i]=Math.max(0,q[i]-sd[i]/100*Q[i]*days/30);
      for(let i=0;i<4;i++){Q[i]*=.9997;q[i]=Math.min(q[i],Q[i])}
    }
    return{use,ends,Qmin:Math.min(...Q0)}
  }
  function run(){
    const dc=+$('#s8c').value,ds=+$('#s8s').value,days=+$('#s8d').value,ib=$('#s8b').value/1000;
    $('#s8co').textContent=f(dc,1)+' %';$('#s8so').textContent=f(ds,1)+' %/mes';$('#s8do').textContent=days+' días';$('#s8bo').textContent=$('#s8b').value+' mA';
    const Q0=[.5,-.5,.17,-.17].map(k=>3*(1+dc/100*k)),sd=[0,1,.33,.67].map(k=>2+ds*k);
    res=[0,1,2].map(m=>simMode(m,Q0,sd,days,ib));res.Q0=Q0;
    ['s8r0','s8r1','s8r2'].forEach((id,m)=>$('#'+id).textContent=f(res[m].use[NC],2)+' Ah');
    draw();bars()
  }
  function draw(){if(!res)return;const xs=res[0].use.map((_,i)=>i),qm=xs.map(i=>Math.min(...res.Q0)*Math.pow(.9997,i));chart($('#s8g'),xs,[res[0].use,res[1].use,res[2].use,qm],{lo:0,hi:3.2,fy:v=>f(v,1),fx:v=>f(v,0),xu:'ciclos',cls:['s2','s0','s1','s3']})}
  function bars(){if(!res)return;const m=+root.querySelector('input[name=s8m]:checked').value,k=+$('#s8k').value;$('#s8ko').textContent=k;
    const e=res[m].ends[k];let g='';e.forEach((v,i)=>{const x=40+i*90,h=150*Math.max(0,Math.min(1,v)),col=v<.9?'var(--hot)':'var(--a)';g+=`<rect class="cbar" x="${x}" y="40" width="60" height="150" rx="8"/><rect x="${x+3}" y="${187-h+3}" width="54" height="${Math.max(0,h-6)}" rx="6" fill="${col}"/><text class="dl" x="${x+30}" y="30" text-anchor="middle">${f(Math.max(0,Math.min(1,v))*100,0)} %</text><text class="dls" x="${x+30}" y="216" text-anchor="middle">Celda ${i+1}</text>`});
    $('#s8bars').innerHTML=g}
  reg($('#s8g'),draw);['#s8c','#s8s','#s8d','#s8b'].forEach(s=>$(s).addEventListener('input',run));$('#s8k').addEventListener('input',bars);$$('input[name=s8m]').forEach(e=>e.addEventListener('change',bars));run();
});

/* ---------- S9 pulso ---------- */
safe(()=>{
  let st=null;
  function run(){
    const R0=$('#s9a').value/1000,R1=$('#s9b').value/1000,tau=+$('#s9t').value,I=+$('#s9i').value,tp=+$('#s9p').value;
    $('#s9ao').textContent=$('#s9a').value+' mΩ';$('#s9bo').textContent=$('#s9b').value+' mΩ';$('#s9to').textContent=tau+' s';$('#s9io').textContent=f(I,1)+' A';$('#s9po').textContent=tp+' s';
    const E=3.7,T=5+tp+Math.max(20,4*tau),dt=.05,xs=[],ys=[];let v1=0,vEnd=E;
    for(let t=0;t<=T+1e-9;t+=dt){const on=t>=5&&t<5+tp,i=on?I:0;const V=E-i*R0-v1;if(Math.round(t/dt)%4===0){xs.push(+t.toFixed(2));ys.push(V)}if(on)vEnd=V;v1+=dt*(i/(tau/Math.max(R1,1e-9))*1-v1/tau)*(R1>0?1:0);if(R1===0)v1=0}
    $('#s9r0').textContent=f(R0*1000,0)+' mΩ';$('#s9r1').textContent=f((E-vEnd)/I*1000,0)+' mΩ';
    st={xs,ys,tp};draw()
  }
  function draw(){if(st)chart($('#s9g'),st.xs,[st.ys],{fy:v=>f(v,2),xu:'s'})}
  reg($('#s9g'),draw);['#s9a','#s9b','#s9t','#s9i','#s9p'].forEach(s=>$(s).addEventListener('input',run));run();
});

/* ---------- S10 N celdas en paralelo ---------- */
safe(()=>{
  const TT=[[0,2.70],[.01,3.05],[.03,3.30],[.05,3.42],[.1,3.53],[.2,3.60],[.3,3.65],[.4,3.69],[.5,3.74],[.6,3.81],[.7,3.89],[.8,3.97],[.9,4.07],[1,4.18]];
  const EE=z=>z<0?2.70+35*z:lerpT(TT,z),Rz=(R0,z)=>R0*(1+.6*Math.exp(-Math.max(z,0)/.08));
  const PRE={lig:[[3,30],[2.85,36],[3.1,28],[2.95,32],[3.05,29],[2.9,34]],ig:Array(6).fill([3,30]),vie:[[3,30],[3,30],[3,30],[3,30],[3,30],[3,30]],rq:[[3,30],[2.85,90/2.85],[3.1,90/3.1],[2.95,90/2.95],[3.05,90/3.05],[2.9,90/2.9]]};
  let cells=PRE.lig.map(([Q,R])=>({Q,R})),st=null,pend=0;
  const L='ABCDEF';
  function jacobi(A){const n=A.length,a=A.map(r=>r.slice());for(let sw=0;sw<60;sw++){let off=0;for(let p=0;p<n;p++)for(let q=p+1;q<n;q++)off+=a[p][q]**2;if(off<1e-22)break;
    for(let p=0;p<n;p++)for(let q=p+1;q<n;q++){if(Math.abs(a[p][q])<1e-16)continue;const th=(a[q][q]-a[p][p])/(2*a[p][q]),t=Math.sign(th||1)/(Math.abs(th)+Math.sqrt(th*th+1)),c=1/Math.sqrt(t*t+1),s=t*c;
      for(let k=0;k<n;k++){const x=a[k][p],y=a[k][q];a[k][p]=c*x-s*y;a[k][q]=s*x+c*y}
      for(let k=0;k<n;k++){const x=a[p][k],y=a[q][k];a[p][k]=c*x-s*y;a[q][k]=s*x+c*y}}}
    return a.map((r,i)=>r[i]).sort((x,y)=>x-y)}
  function renderCells(){
    const N=+$('#nN').value;let h='';
    for(let i=0;i<N;i++){const c=cells[i];h+=`<div style="border-color:var(--c${i})"><h4 style="color:var(--c${i})">Celda ${L[i]}</h4>
      <div class="rng"><div><label for="nq${i}">Capacidad</label><output id="nqo${i}">${f(c.Q,2)} Ah</output></div><input type="range" id="nq${i}" min="1.5" max="4" step="0.05" value="${c.Q}"></div>
      <div class="rng"><div><label for="nr${i}">Resistencia</label><output id="nro${i}">${f(c.R,1)} mΩ</output></div><input type="range" id="nr${i}" min="15" max="80" step="0.5" value="${c.R}"></div></div>`}
    $('#nC').innerHTML=h;
    for(let i=0;i<N;i++){$('#nq'+i).addEventListener('input',e=>{cells[i].Q=+e.target.value;$('#nqo'+i).textContent=f(cells[i].Q,2)+' Ah';later()});
      $('#nr'+i).addEventListener('input',e=>{cells[i].R=+e.target.value;$('#nro'+i).textContent=f(cells[i].R,1)+' mΩ';later()})}
    $('#nL').innerHTML=Array.from({length:N},(_,i)=>`<span><i style="border-top-color:var(--c${i})"></i>Celda ${L[i]}</span>`).join('');
  }
  function later(){if(!pend)pend=requestAnimationFrame(()=>{pend=0;run()})}
  function run(){
    const N=+$('#nN').value,P=+$('#nP').value;$('#nNo').textContent=N;$('#nPo').textContent=P+' W';
    const C=cells.slice(0,N),Qc=C.map(c=>c.Q*3600),R0=C.map(c=>c.R/1000),z=Array(N).fill(1),heat=Array(N).fill(0);
    const dt=.5,tA=[],IA=C.map(()=>[]),DA=C.map(()=>[]);let t=0,reason='corte',I0=null,maxd=0,mid=null;
    const solve=PP=>{const e=z.map(EE),R=R0.map((r,i)=>Rz(r,z[i])),g=R.map(r=>1/r),G=g.reduce((s,x)=>s+x,0),Eq=e.reduce((s,x,i)=>s+x*g[i],0)/G,Rq=1/G;
      let I=0;if(PP>0){const d=Eq*Eq-4*Rq*PP;if(d<0)return null;I=(Eq-Math.sqrt(d))/(2*Rq)}const V=Eq-Rq*I;return{V,I:e.map((x,i)=>(x-V)*g[i]),R,e}};
    let k=0;
    while(t<6*3600){const s=solve(P);if(!s){reason='colapso';break}if(s.V<2.5)break;
      if(!I0)I0=s.I.slice();
      if(k%20===0){tA.push(t/60);const zm=z.reduce((a,b)=>a+b,0)/N;for(let i=0;i<N;i++){IA[i].push(s.I[i]);DA[i].push((z[i]-zm)*100)}}
      for(let i=0;i<N;i++){z[i]-=s.I[i]*dt/Qc[i];heat[i]+=s.I[i]*s.I[i]*s.R[i]*dt}
      const zm=z.reduce((a,b)=>a+b,0)/N;for(let i=0;i<N;i++)maxd=Math.max(maxd,Math.abs(z[i]-zm));
      if(!mid&&zm<.5){const em=s.e.reduce((a,b)=>a+b,0)/N;mid={I:s.I.slice(),off:s.e.map(x=>(x-em)*1000)}}
      t+=dt;k++}
    const tc=t,rT=[],rI=C.map(()=>[]);
    for(let tr=0;tr<=300;tr+=dt){const s=solve(0);if(Math.round(tr/dt)%4===0){rT.push(tr);for(let i=0;i<N;i++)rI[i].push(s.I[i]*1000)}for(let i=0;i<N;i++)z[i]-=s.I[i]*dt/Qc[i]}
    // modos
    const g=R0.map(r=>1/r),G=g.reduce((a,b)=>a+b,0),Ep=(EE(.6)-EE(.4))/.2,cs=Qc.map(q=>Math.sqrt(q/Ep));
    const M=g.map((gi,i)=>g.map((gj,j)=>((i===j?gi:0)-gi*gj/G)/(cs[i]*cs[j])));const lam=jacobi(M).filter(l=>l>1e-9).map(l=>1/l);
    const sQ=C.reduce((a,c)=>a+c.Q,0),RQ=C.map(c=>c.R/1000*c.Q),sI0=I0?I0.reduce((a,b)=>a+b,0):1,sIm=mid?mid.I.reduce((a,b)=>a+b,0):1;
    $('#nT').textContent=reason==='colapso'?'colapso':f(tc/60,1)+' min';$('#nE').textContent=f(P*tc/3600,1)+' Wh';
    $('#nTau').textContent=lam.length?lam.slice(0,3).map(x=>f(x,0)).join(' · ')+' s'+(lam.length>3?'…':''):'—';$('#nD').textContent=f(maxd*100,2)+' %';
    $('#nTb').innerHTML=C.map((c,i)=>`<tr><td style="color:var(--c${i});font-weight:700">${L[i]} · ${f(c.Q,2)} Ah · ${f(c.R,1)} mΩ</td><td class="num">${f(RQ[i]*1000,1)} mΩ·Ah</td><td class="num">${f(I0?I0[i]/sI0*100:0,1)} %</td><td class="num">${f(c.Q/sQ*100,1)} %</td><td class="num">${mid?f(mid.I[i]/sIm*100,1)+' %':'—'}</td><td class="num">${mid?(mid.off[i]>=0?'+':'')+f(mid.off[i],1)+' mV':'—'}</td><td class="num">${f(heat[i]/3.6,0)} mWh</td></tr>`).join('');
    const ord=RQ.map((v,i)=>i).sort((a,b)=>RQ[b]-RQ[a]);
    const giver=rI.map(a=>a[0]).reduce((b,v,i,arr)=>v>arr[b]?i:b,0),hmax=heat.indexOf(Math.max(...heat)),hmin=heat.indexOf(Math.min(...heat));
    let v='';
    if(reason==='colapso')v+=`<p class="hot">La potencia pedida supera la máxima que puede dar el grupo (E²/4R): la tensión se hunde.</p>`;
    if(Math.max(...RQ)-Math.min(...RQ)<1e-6)v+='<p>Todas tienen el mismo producto R·Q: van exactamente al mismo estado de carga durante toda la descarga y, al parar, no circula corriente entre ellas.</p>';
    else{const mx=Math.max(...RQ),mn=Math.min(...RQ),hi=RQ.map((v,i)=>i).filter(i=>RQ[i]>mx-1e-9),lo=RQ.map((v,i)=>i).filter(i=>RQ[i]<mn+1e-9),nm=a=>a.map(i=>L[i]).join(', ');
      v+=`<p>${hi.length>1?'Las celdas '+nm(hi)+' tienen el mayor R·Q y van las más llenas':'La celda '+L[hi[0]]+' tiene el mayor R·Q y va la más llena'}; ${lo.length>1?'las '+nm(lo)+', las más vacías':'la '+L[lo[0]]+', la más vacía'}. La diferencia máxima de carga es del ${f(maxd*100,2)} %.</p>`;
      v+=`<p>Al quitar la carga, la celda ${L[giver]} entrega ${f(rI[giver][0],0)} mA a las demás; en un minuto queda por debajo de ${f(Math.max(1,Math.abs(rI[giver][Math.min(30,rI[giver].length-1)])),0)} mA.</p>`}
    if(heat[hmin]>0&&heat[hmax]/heat[hmin]>1.04)v+=`<p>La celda ${L[hmax]} es la que más se calienta: un ${f((heat[hmax]/heat[hmin]-1)*100,0)} % más que la ${L[hmin]}.</p>`;
    $('#nV').innerHTML=v;
    st={tA,IA,DA,rT,rI,N};draw()
  }
  function draw(){if(!st)return;const cls=Array.from({length:st.N},(_,i)=>'p'+i);
    chart($('#nG1'),st.tA,st.IA,{fy:v=>f(v,1),fx:v=>f(v,0),xu:'min',cls});
    chart($('#nG2'),st.tA,st.DA,{lo:-.1,hi:.1,fy:v=>f(v,1),fx:v=>f(v,0),xu:'min',cls});
    chart($('#nG3'),st.rT,st.rI,{lo:-1,hi:1,fy:v=>f(v,0),fx:v=>f(v,0),xu:'s',cls})}
  ['#nG1','#nG2','#nG3'].forEach(s=>reg($(s),draw));
  $('#nN').addEventListener('input',()=>{renderCells();later()});$('#nP').addEventListener('input',later);
  $$('#n7 .pre button[data-n]').forEach(b=>b.addEventListener('click',()=>{const k=b.dataset.n;cells=PRE[k].map(([Q,R])=>({Q,R}));if(k==='vie'){const N=+$('#nN').value;cells[N-1]={Q:2.55,R:55}}renderCells();run()}));
  renderCells();run();
});
/* ---------- S11 paralelo con y sin diodo ---------- */
safe(()=>{
  const TT=[[0,2.70],[.01,3.05],[.03,3.30],[.05,3.42],[.1,3.53],[.2,3.60],[.3,3.65],[.4,3.69],[.5,3.74],[.6,3.81],[.7,3.89],[.8,3.97],[.9,4.07],[1,4.18]];
  const EE=z=>z<0?2.70+35*z:lerpT(TT,z);
  const NM=['Directa, sin diodo','Diodo Schottky','Diodo de silicio','Diodo ideal'],D=[null,[.32,.02],[.70,.03],[0,0]];
  const drop=(m,i)=>m===0?0:m===3?Math.max(.02,.008*i):D[m][0]+D[m][1]*i;
  function cur(m,d,R){
    if(m===0)return d/R;
    if(m===3){if(d<=.02)return 0;const i=(d-.02)/R;return .008*i<=.02?i:d/(R+.008)}
    return d<=D[m][0]?0:(d-D[m][0])/(R+D[m][1])}
  function sim(m,n,I,S,R){
    const Q=3*3600,z=S.slice(),dt=2,ts=[],A=[],B=[],Rp=R.map(r=>r*n);
    let t=0,Wh=0,loss=0,back=0,I0=null,P0=0;
    while(t<12*3600){
      const e=z.map(x=>n*EE(x));let hi=Math.max(...e),lo=Math.min(...e)-I*(Math.max(...Rp)+.05)-2;
      for(let k=0;k<40;k++){const v=(lo+hi)/2;if(cur(m,e[0]-v,Rp[0])+cur(m,e[1]-v,Rp[1])>I)lo=v;else hi=v}
      const V=(lo+hi)/2,i=[cur(m,e[0]-V,Rp[0]),cur(m,e[1]-V,Rp[1])];
      if(V<2.8*n||Math.min(z[0],z[1])<-.02)break;
      const pd=i.reduce((s,x)=>s+(x>0?drop(m,x)*x:0),0);
      if(!I0){I0=i;P0=pd}
      if(t%20===0){ts.push(t/60);A.push(i[0]);B.push(i[1])}
      back=Math.max(back,-i[0],-i[1]);Wh+=V*I*dt/3600;loss+=pd*dt/3600;
      z[0]-=i[0]*dt/Q;z[1]-=i[1]*dt/Q;t+=dt}
    return{t,Wh,loss,back,I0:I0||[0,0],P0,ts,A,B,z}
  }
  let st=null,pend=0;
  function run(){
    const m=+$('#s11m').value,n=+$('#s11n').value,I=+$('#s11i').value,S=[$('#s11sa').value/100,$('#s11sb').value/100],R=[$('#s11ra').value/1000,$('#s11rb').value/1000];
    $('#s11io').textContent=f(I,1)+' A';$('#s11sao').textContent=$('#s11sa').value+' %';$('#s11sbo').textContent=$('#s11sb').value+' %';$('#s11rao').textContent=$('#s11ra').value+' mΩ';$('#s11rbo').textContent=$('#s11rb').value+' mΩ';
    const all=[0,1,2,3].map(k=>sim(k,n,I,S,R)),r=all[m];
    $('#s11k1').textContent=f(r.I0[0],1)+' · '+f(r.I0[1],1)+' A';$('#s11k2').textContent=f(r.P0,r.P0<1?2:1)+' W';$('#s11k3').textContent=dur(r.t/3600);
    $('#s11t').innerHTML=all.map((a,k)=>`<tr${k===m?' style="font-weight:700"':''}><td>${NM[k]}</td><td class="num">${dur(a.t/3600)}</td><td class="num">${f(a.Wh,1)} Wh</td><td class="num">${k?f(a.loss,a.loss<1?2:1)+' Wh ('+f(100*a.loss/(a.Wh+a.loss||1),1)+' %)':'—'}</td><td class="num">${a.back>.005?f(a.back,2)+' A':'ninguna'}</td></tr>`).join('');
    let v='';
    const [ia,ib]=r.I0;
    if(m===0){v=r.back>.005?`<p class="hot">Sin diodo, al empezar una batería carga a la otra con hasta ${f(r.back,1)} A, además de alimentar el aparato.</p>`:'<p>Sin diodo, las dos entregan corriente desde el principio. Con estos valores ninguna llega a cargar a la otra.</p>'}
    else if(Math.min(ia,ib)<.005)v=`<p>Al empezar solo trabaja la batería ${ia>ib?'A':'B'}. La otra espera a que la tensión de la primera baje hasta la suya, sin recibir corriente.</p>`;
    else v='<p>Las dos entregan corriente desde el principio y el diodo impide cualquier retorno.</p>';
    if(m===1||m===2)v+=`<p>Los diodos se quedan con el ${f(100*r.loss/(r.Wh+r.loss||1),1)} % de la energía que sale de las baterías. Cuantas más celdas en serie, menos pesa esa caída.</p>`;
    $('#s11v').innerHTML=v;st=r;draw()
  }
  function draw(){if(st)chart($('#s11g'),st.ts,[st.A,st.B],{lo:0,fy:v=>f(v,1),fx:v=>f(v,0),xu:'min'})}
  const later=()=>{if(!pend)pend=requestAnimationFrame(()=>{pend=0;run()})};
  reg($('#s11g'),draw);['#s11m','#s11n','#s11i','#s11sa','#s11sb','#s11ra','#s11rb'].forEach(k=>$(k).addEventListener('input',later));run();
});
labelCells()
return () => { dead = true; tables.disconnect(); ro.disconnect() }
}
