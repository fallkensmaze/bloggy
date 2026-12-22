// Controles y dibujos del curso de líneas de transmisión. Trabajan solo dentro de
// `root`, y la función devuelta detiene la animación y los listeners al salir.
import {
  add, inv, reflection, dipoleImpedance, solveLNetwork, lSections, binomialSections,
  broadbandSwr, microstripEeff, microstripZ0, microstripWidth,
} from './transmissionLines.js'

const n = (v, d = 2) => v.toFixed(d).replace('.', ',')

export function mountTransmissionLineWidgets(root) {
const abort = new AbortController()
const onResize = (fn) => window.addEventListener('resize', fn, { signal: abort.signal })
const $ = (id) => root.querySelector(`[id="${id}"]`)
let frame = 0

function lam(){const f=50*Math.pow(2e8,$('f').value/1000),F=f,l=.66*299792458/F;
$('fo').textContent=F<1e6?n(F,0)+' Hz':F<1e9?n(F/1e6,1)+' MHz':n(F/1e9,2)+' GHz';
$('lam').innerHTML='λ en el cable (v<sub>f</sub>=0,66): <b>'+(l>=1000?n(l/1000,0)+' km':l>=1?n(l)+' m':n(l*100,1)+' cm')+'</b><br>Un latiguillo de 1 m es '+n(1/l,1/l<.01?6:2)+' λ → '+(1/l>.1?'<b>línea de transmisión</b>':'vale tratarlo como cable ideal')}
$('f').oninput=lam;lam();
let open=false,run=!matchMedia('(prefers-reduced-motion: reduce)').matches,t=0;
function gam(){if(open)return[1,0];const a=+$('r').value-50,b=+$('x').value,c=+$('r').value+50,m=c*c+b*b;return[(a*c+b*b)/m,(b*c-a*b)/m]}
function upd(){const[g,h]=gam(),m=Math.min(1,Math.hypot(g,h)),th=m<1e-9?0:Math.atan2(h,g);
$('ro').textContent=open?'∞':$('r').value+' Ω';$('xo').textContent=open?'—':$('x').value+' Ω';
let dm=th/(4*Math.PI);if(dm<-1e-9)dm+=.5;dm=Math.abs(dm);
const it=(k,v)=>'<div>'+k+'<b>'+v+'</b></div>';
$('out').innerHTML=it('|Γ|',n(m,3))+it('fase θ',m<1e-9?'—':n(th*180/Math.PI,1)+'°')+it('ROE',m>.9999?'∞':n((1+m)/(1-m)))+it('Potencia reflejada',n(100*m*m,1)+' %')+it('1.er máximo (desde carga)',m<1e-9?'—':n(dm,3)+' λ')+it('1.er mínimo',m<1e-9?'—':n((dm+.25)%.5,3)+' λ');draw()}
function draw(){const c=$('cv'),W=c.clientWidth,H=480,r=devicePixelRatio||1;if(c.width!=Math.round(W*r)||c.height!=Math.round(H*r)){c.width=Math.round(W*r);c.height=H*r}
const x=c.getContext('2d');x.setTransform(r,0,0,r,0,0);x.clearRect(0,0,W,H);
const s=getComputedStyle(root),col=k=>s.getPropertyValue(k),[g,h]=gam(),A=48,L=1.5,Xd=d=>W-6-(W-12)*d/L;
x.font='12px "IBM Plex Sans", system-ui, sans-serif';x.lineWidth=1;x.fillStyle=col('--mu');x.strokeStyle=col('--li');
for(let k=0;k<=6;k++){const d=k*.25;x.beginPath();x.moveTo(Xd(d),20);x.lineTo(Xd(d),455);x.stroke();x.textAlign=k==0?'right':k==6?'left':'center';x.fillText(k?n(d)+'λ':'carga',Xd(d),473)}
const inc=b=>Math.cos(t+b),ref=b=>g*Math.cos(t-b)-h*Math.sin(t-b),D=+$('d').value/1000;
function panel(y0,sg,name){x.strokeStyle=col('--li');x.lineWidth=1;x.beginPath();x.moveTo(0,y0);x.lineTo(W,y0);x.stroke();
x.fillStyle=col('--fg');x.textAlign='left';x.fillText(name,6,y0-100);
function line(fn,color,w,dash){x.strokeStyle=color;x.lineWidth=w;x.setLineDash(dash||[]);x.beginPath();for(let p=0;p<=W-12;p+=2){const d=L*(1-p/(W-12)),Y=y0-A*fn(2*Math.PI*d);p?x.lineTo(p+6,Y):x.moveTo(p+6,Y)}x.stroke();x.setLineDash([])}
const env=b=>Math.hypot(1+sg*(g*Math.cos(2*b)+h*Math.sin(2*b)),h*Math.cos(2*b)-g*Math.sin(2*b)),re=b=>sg*ref(b),sum=b=>inc(b)+re(b);
line(env,col('--fg'),1,[4,4]);line(b=>-env(b),col('--fg'),1,[4,4]);line(sum,col('--c'),5);line(inc,col('--a'),1.8,[8,6]);line(re,col('--b'),1.8,[8,6]);
x.fillStyle=col('--fg');x.beginPath();x.arc(Xd(D),y0-A*sum(2*Math.PI*D),4,0,7);x.fill()}
panel(125,1,'Tensión V');panel(345,-1,'Corriente I·Z₀');
x.strokeStyle=col('--fg');x.lineWidth=1;x.beginPath();x.moveTo(Xd(D),20);x.lineTo(Xd(D),455);x.stroke();
const b2=4*Math.PI*D,p=g*Math.cos(b2)+h*Math.sin(b2),q=h*Math.cos(b2)-g*Math.sin(b2),vm=Math.hypot(1+p,q),im=Math.hypot(1-p,q),den=(1-p)**2+q*q;
$('do').textContent=n(D,3)+' λ';
let z='→ ∞',ph='—';if(den>1e-6){const zr=50*(1-p*p-q*q)/den,zi=50*2*q/den;z=n(Math.abs(zr)<.05?0:zr,1)+(zi<-.05?' − j':' + j')+n(Math.abs(zi),1)+' Ω';if(vm>1e-3&&im>1e-3)ph=n(Math.atan2(zi,zr)*180/Math.PI,1).replace(/^-(0,0)$/,'$1')+'°'}
const html='<div>|V| / |V⁺|<b>'+n(vm)+'</b></div><div>|I|·Z₀ / |V⁺|<b>'+n(im)+'</b></div><div>Z(d) = V/I<b>'+z+'</b></div><div>Desfase V respecto a I<b>'+ph+'</b></div>';
if($('zo').dataset.h!==html){$('zo').innerHTML=html;$('zo').dataset.h=html}}
$('d').oninput=draw;$('r').oninput=$('x').oninput=()=>{open=false;upd()};
root.querySelectorAll('[data-z]').forEach(b=>b.onclick=()=>{const z=b.dataset.z;open=z=='inf';if(!open){const[a,c]=z.split(',');$('r').value=a;$('x').value=c}upd()});
$('pause').textContent=run?'Pausa':'Animar';$('pause').onclick=()=>{run=!run;$('pause').textContent=run?'Pausa':'Animar'};
let last=0;frame=requestAnimationFrame(function f(ts){if(run){t+=Math.min(ts-last,50)*.0025;draw()}last=ts;frame=requestAnimationFrame(f)});
onResize(draw);upd();

function stub(){const l=$('l').value/1000,c=$('st'),W=c.clientWidth,r=devicePixelRatio||1;c.width=W*r;c.height=220*r;
const x=c.getContext('2d'),s=getComputedStyle(root),col=k=>s.getPropertyValue(k);x.setTransform(r,0,0,r,0,0);
const X=v=>v/.5*(W-12)+6,Y=v=>100-v/200*90;x.font='12px "IBM Plex Sans", system-ui, sans-serif';x.fillStyle=col('--mu');x.strokeStyle=col('--li');
for(const v of[-200,-100,0,100,200]){x.beginPath();x.moveTo(0,Y(v));x.lineTo(W,Y(v));x.stroke();x.fillText(v,2,Y(v)-2)}
x.textAlign='center';[['λ/8',.125],['λ/4',.25],['3λ/8',.375]].forEach(a=>x.fillText(a[0],X(a[1]),214));
const sh=v=>50*Math.tan(2*Math.PI*v),op=v=>-50/Math.tan(2*Math.PI*v);
x.save();x.beginPath();x.rect(0,10,W,180);x.clip();
for(const[f,k]of[[sh,'--a'],[op,'--b']]){x.strokeStyle=col(k);x.lineWidth=2;x.beginPath();let p;for(let v=.001;v<.5;v+=.001){const y=f(v);p!==undefined&&Math.abs(y-p)<300?x.lineTo(X(v),Y(y)):x.moveTo(X(v),Y(y));p=y}x.stroke()}
x.restore();x.strokeStyle=col('--fg');x.lineWidth=1;x.beginPath();x.moveTo(X(l),10);x.lineTo(X(l),190);x.stroke();
const t=v=>Math.abs(v)>5000?'→ ∞':(v>=0?'+':'−')+'j'+n(Math.abs(v),1)+' Ω';
$('lo').textContent=n(l,3)+' λ';$('so').innerHTML='Corto: <b>'+t(sh(l))+'</b> · Abierto: <b>'+t(op(l))+'</b>'}
$('l').oninput=stub;onResize(stub);stub();

function bounce(){const Rg=+$('rg').value,RL=+$('rl').value,gl=(RL-50)/(RL+50),gg=(Rg-50)/(Rg+50),v1=10*50/(Rg+50),dB=+$('at').value,A=Math.pow(10,-dB/20),vf=A*v1*(1+gl)/(1-A*A*gl*gg);$('ao').textContent=n(dB,1)+' dB';
$('go').textContent=Rg+' Ω';$('lo4').textContent=RL+' Ω';
$('bo').innerHTML=[['Γ<sub>g</sub>',n(gg)],['Γ<sub>L</sub>',n(gl)],['1.ª onda (V<sub>s</sub> = 10 V)',n(v1)+' V'],['Valor final',n(vf)+' V']].map(a=>'<div>'+a[0]+'<b>'+a[1]+'</b></div>').join('');
const s=getComputedStyle(root),col=k=>s.getPropertyValue(k);
function cv(id,H){const c=$(id),W=c.clientWidth,r=devicePixelRatio||1;c.width=W*r;c.height=H*r;const x=c.getContext('2d');x.setTransform(r,0,0,r,0,0);x.font='12px "IBM Plex Sans", system-ui, sans-serif';return[x,W]}
function seg(x,a,b,c,d,k,dash){x.strokeStyle=col(k);x.lineWidth=1.8;x.setLineDash(dash||[]);x.beginPath();x.moveTo(a,b);x.lineTo(c,d);x.stroke();x.setLineDash([])}
let[x,W]=cv('bd',340);const xl=36,xr=W-36,Y=t=>24+t*44;
seg(x,xl,24,xl,330,'--mu');seg(x,xr,24,xr,330,'--mu');x.fillStyle=col('--mu');x.textAlign='center';x.fillText('generador',xl+20,14);x.fillText('carga',xr-8,14);
for(let k=0;k<=6;k++){x.fillStyle=col('--mu');x.textAlign=k%2?'left':'right';x.fillText(k+'T',k%2?xr+6:xl-6,Y(k)+4)}
let v=v1;const w=[];for(let k=0;k<10;k++){w.push(v);v*=A*(k%2?gg:gl)}
for(let k=0;k<7;k++){if(k<6){const kk=k%2?'--b':'--a';seg(x,k%2?xr:xl,Y(k),k%2?xl:xr,Y(k+1),kk);x.fillStyle=col(kk);x.textAlign='center';x.fillText(n(w[k],3)+' V',W/2,Y(k+.5)-9)}}
[x,W]=cv('vt',180);const X=t=>32+(W-40)*t/10;
let acc=0;const pts=[[0,0]];for(let k=0;k<5;k++){const t=2*k+1;pts.push([t,acc]);acc+=A*w[2*k]*(1+gl);pts.push([t,acc])}pts.push([10,acc]);
const mx=Math.max(vf,...pts.map(p=>p[1]))*1.1||1,V2=u=>155-u/mx*140;
for(let k=0;k<=10;k++){x.fillStyle=col('--mu');x.textAlign='center';x.fillText(k,X(k),173)}
x.textAlign='left';x.fillText(n(mx,1)+' V',0,12);seg(x,32,155,W-8,155,'--mu');seg(x,32,V2(vf),W-8,V2(vf),'--mu',[5,4]);
for(let k=1;k<pts.length;k++)seg(x,X(pts[k-1][0]),V2(pts[k-1][1]),X(pts[k][0]),V2(pts[k][1]),'--c')}
$('rg').oninput=$('rl').oninput=$('at').oninput=bounce;onResize(bounce);bounce();

function smith(){const R=+$('sr').value,X=+$('sx').value,l=+$('sl').value/1000,a=R/50,b=X/50,den=(a+1)**2+b*b,gr=(a*a-1+b*b)/den,gi=2*b/den,m=Math.hypot(gr,gi),th=Math.atan2(gi,gr);
const f=th-4*Math.PI*l,p=m*Math.cos(f),q=m*Math.sin(f);
const c=$('sm'),W=c.clientWidth,r=devicePixelRatio||1;if(W<20)return;c.style.height=W+'px';c.width=W*r;c.height=W*r;
const x=c.getContext('2d'),s=getComputedStyle(root),col=k=>s.getPropertyValue(k),O=W/2,S=W/2-8,P=(u,v)=>[O+S*u,O-S*v];x.setTransform(r,0,0,r,0,0);
function circ(u,v,rad,k,w,dash){x.strokeStyle=col(k);x.lineWidth=w||1;x.setLineDash(dash||[]);x.beginPath();x.arc(...P(u,v),rad*S,0,7);x.stroke();x.setLineDash([])}
x.save();x.beginPath();x.arc(O,O,S,0,7);x.clip();
for(const k of[.2,.5,1,2,5]){circ(k/(1+k),0,1/(1+k),'--li');circ(1,1/k,1/k,'--li');circ(1,-1/k,1/k,'--li')}
x.restore();circ(0,0,1,'--mu',1.5);x.strokeStyle=col('--li');x.beginPath();x.moveTo(O-S,O);x.lineTo(O+S,O);x.stroke();
circ(-.5,0,.5,'--fg',1,[5,4]);circ(0,0,m,'--mu',1,[2,3]);
x.fillStyle=col('--mu');x.font='11px "IBM Plex Sans", system-ui, sans-serif';x.textAlign='center';for(const k of[.2,.5,1,2,5])x.fillText(String(k).replace('.',','),P((k-1)/(k+1),0)[0],O-3);
function dot(u,v,k,hollow){x.beginPath();x.arc(...P(u,v),6,0,7);x.fillStyle=x.strokeStyle=col(k);x.lineWidth=2.5;hollow?x.stroke():x.fill()}
dot(gr,gi,'--a');dot(p,q,'--b');dot(-p,-q,'--c',true);
const d2=(1-p)**2+q*q,zr=(1-p*p-q*q)/d2,zi=2*q/d2,e2=(1+p)**2+q*q,yr=(1-p*p-q*q)/e2,yi=-2*q/e2,cx=(u,v)=>n(u)+(v<-.005?' − j':' + j')+n(Math.abs(v));
const box=a=>a.map(k=>'<div>'+k[0]+'<b>'+k[1]+'</b></div>').join('');
$('sro').textContent=R+' Ω';$('sxo').textContent=X+' Ω';$('slo').textContent=n(l,3)+' λ';
$('so5').innerHTML=box([['z entrada',cx(zr,zi)],['y entrada',cx(yr,yi)],['Z entrada (Ω)',n(50*zr,1)+(zi<0?' − j':' + j')+n(50*Math.abs(zi),1)],['|Γ| · ROE',n(m)+' · '+n((1+m)/(1-m))]]);
if(m<.005){$('st5').innerHTML=box([['Carga adaptada','No hace falta stub']]);return}
const mod=v=>((v%.5)+.5)%.5;
const sols=[1,-1].map(sg=>{const ph=sg*Math.acos(-m),d=mod((th-ph)/(4*Math.PI)),bb=-2*m*Math.sin(ph)/(1-m*m);return[d,mod(Math.atan2(1,bb)/(2*Math.PI)),bb]}).sort((u,v)=>u[0]-v[0]);
$('st5').innerHTML=box(sols.map((k,i)=>['Solución '+(i+1)+' (b = '+n(k[2])+')','d = '+n(k[0],3)+' λ<br>l<sub>s</sub> = '+n(k[1],3)+' λ']))}
$('sr').oninput=$('sx').oninput=$('sl').oninput=smith;onResize(smith);smith();

const gm=(R,X)=>Math.hypot(R-50,X)/Math.hypot(R+50,X),vs=m=>(1+m)/(1-m);
function ant(){const h=+$('h').value,f=+$('fq').value,[R,X]=dipoleImpedance(f,h),m=gm(R,X);
$('ho').textContent=n(h,1)+' cm';$('fqo').textContent=n(f,1)+' MHz';
$('ao6').innerHTML=[['Z antena',n(R,1)+(X<0?' − j':' + j')+n(Math.abs(X),1)+' Ω'],['ROE',n(vs(m))],['|S11|',n(20*Math.log10(m),1)+' dB'],['Pérdida por desadaptación',n(-10*Math.log10(1-m*m))+' dB']].map(a=>'<div>'+a[0]+'<b>'+a[1]+'</b></div>').join('');
const c=$('sw'),W=c.clientWidth,r=devicePixelRatio||1;c.width=W*r;c.height=190*r;const x=c.getContext('2d'),st=getComputedStyle(root),col=k=>st.getPropertyValue(k);x.setTransform(r,0,0,r,0,0);x.font='12px "IBM Plex Sans", system-ui, sans-serif';
const Xf=v=>24+(W-34)*(v-130)/30,Y=v=>165-(Math.min(v,6)-1)*31;x.fillStyle=col('--mu');x.strokeStyle=col('--li');
for(let v=1;v<=6;v++){x.beginPath();x.moveTo(24,Y(v));x.lineTo(W-10,Y(v));x.stroke();x.textAlign='left';x.fillText(v,6,Y(v)+4)}
x.textAlign='center';for(const v of[130,140,150,160])x.fillText(v,Math.min(Xf(v),W-14),184);
x.save();x.beginPath();x.rect(24,8,W-34,160);x.clip();x.strokeStyle=col('--c');x.lineWidth=2.5;x.beginPath();
for(let v=130;v<=160.01;v+=.25){const z=dipoleImpedance(v,h),u=vs(gm(...z)),yy=165-(Math.min(u,9)-1)*31;v==130?x.moveTo(Xf(v),yy):x.lineTo(Xf(v),yy)}x.stroke();x.restore();
x.fillStyle=col('--b');x.beginPath();x.arc(Xf(f),Y(vs(m)),5,0,7);x.fill()}
$('h').oninput=$('fq').oninput=ant;onResize(ant);ant();

function lnet(){const R=+$('mr').value,X=+$('mx').value,F=+$('mf').value,w=2*Math.PI*F*1e6;$('mro').textContent=R+' Ω';$('mxo').textContent=X+' Ω';$('mfo').textContent=F+' MHz';
const val=(react)=>react>0?'L = '+n(react/w*1e9,1)+' nH':'C = '+n(-1/(w*react)*1e12,1)+' pF';
const ser=v=>Math.abs(v)<.05?'nada (cable)':val(v),par=b=>Math.abs(b)<1e-5?'nada (abierto)':val(-1/b);
const out=[],m=R*R+X*X,G=R/m,Bl=-X/m;
if(G<=.02){const q=Math.sqrt(Math.max(0,G/50-G*G));for(const sg of q<1e-9?[1]:[1,-1]){const Bt=sg*q,B=Bt-Bl,Xs=Bt/(G*G+Bt*Bt);out.push(['Paralelo en la carga, luego serie','∥ '+par(B)+'<br>serie '+ser(Xs)])}}
if(R<=50){const q=Math.sqrt(50*R-R*R);for(const sg of q<1e-9?[1]:[1,-1]){const Xt=sg*q,Xs=Xt-X,B=Xt/(R*R+Xt*Xt);out.push(['Serie en la carga, luego paralelo','serie '+ser(Xs)+'<br>∥ '+par(B)])}}
$('ml').innerHTML=out.map((a,i)=>'<div>'+(i+1)+'. '+a[0]+'<b>'+a[1]+'</b></div>').join('')}
const roe=(R,I)=>{const m=Math.hypot(R-50,I)/Math.hypot(R+50,I);return (1+m)/(1-m)};
function zq(R,u){const Z=Math.sqrt(50*R),t=Math.tan(Math.PI/2*u),a=R,b=Z*t,c=Z,d=R*t,k=Z/(c*c+d*d);return[k*(a*c+b*d),k*(b*c-a*d)]}
function zl(R,u){const q=Math.sqrt(R/50-1),B=q/R*u,Xs=q*50*u,g=1/R,k=g*g+B*B;return[g/k,-B/k+Xs]}
function bwd(){const R=+$('br').value;$('bro').textContent=R+' Ω';
const c=$('bw'),W=c.clientWidth,r=devicePixelRatio||1;if(W<20)return;c.width=W*r;c.height=210*r;const x=c.getContext('2d'),st=getComputedStyle(root),col=k=>st.getPropertyValue(k);x.setTransform(r,0,0,r,0,0);x.font='12px "IBM Plex Sans", system-ui, sans-serif';
const Xf=u=>24+(W-36)*(u-.5),Y=v=>185-(v-1)*35;x.fillStyle=col('--mu');x.strokeStyle=col('--li');
for(let v=1;v<=6;v++){x.beginPath();x.moveTo(24,Y(v));x.lineTo(W-12,Y(v));x.stroke();x.fillText(v,6,Y(v)+4)}
x.textAlign='center';for(const u of[.5,.75,1,1.25,1.5])x.fillText(n(u),Math.min(Math.max(Xf(u),32),W-18),204);
x.save();x.beginPath();x.rect(24,5,W-36,182);x.clip();
for(const[f,k,d]of[[u=>roe(...zq(R,u)),'--a'],[u=>roe(...zl(R,u)),'--b'],[u=>R/50,'--mu',[5,4]]]){x.strokeStyle=col(k);x.lineWidth=2;x.setLineDash(d||[]);x.beginPath();for(let u=.5;u<=1.5001;u+=.005){const y=Y(Math.min(f(u),20));u==.5?x.moveTo(Xf(u),y):x.lineTo(Xf(u),y)}x.stroke()}x.restore();
const band=f=>{let lo=1,hi=1;while(lo>.01&&roe(...f(R,lo-.001))<=1.5)lo-=.001;while(hi<1.99&&roe(...f(R,hi+.001))<=1.5)hi+=.001;return n(100*(hi-lo),0)+' %'};
$('bk').innerHTML='<div>Banda con ROE ≤ 1,5 · λ/4<b>'+band(zq)+'</b></div><div>Banda con ROE ≤ 1,5 · red L<b>'+band(zl)+'</b></div>'}
$('mr').oninput=$('mx').oninput=$('mf').oninput=lnet;$('br').oninput=bwd;onResize(bwd);lnet();bwd();

let scG=[.4,.2];
function scDraw(){const c=$('sc'),W=c.clientWidth,r=devicePixelRatio||1;if(W<20)return;c.style.height=W+'px';c.width=W*r;c.height=W*r;
const x=c.getContext('2d'),st=getComputedStyle(root),col=k=>st.getPropertyValue(k),O=W/2,S=W/2-8,P=(u,v)=>[O+S*u,O-S*v];x.setTransform(r,0,0,r,0,0);
const circ=(u,v,rad,k,w,dash)=>{x.strokeStyle=col(k);x.lineWidth=w||1;x.setLineDash(dash||[]);x.beginPath();x.arc(...P(u,v),rad*S,0,7);x.stroke();x.setLineDash([])};
x.save();x.beginPath();x.arc(O,O,S,0,7);x.clip();
for(const k of[.2,.5,1,2,5]){circ(k/(1+k),0,1/(1+k),'--li');circ(1,1/k,1/k,'--li');circ(1,-1/k,1/k,'--li')}
let[u,v]=scG;const m=Math.hypot(u,v),d=(1-u)**2+v*v,R=d<1e-9?Infinity:(1-u*u-v*v)/d,X=d<1e-9?0:2*v/d;
if(isFinite(R))circ(R/(1+R),0,1/(1+R),'--a',2.5);
if(Math.abs(X)>1e-3&&isFinite(R))circ(1,1/X,1/Math.abs(X),'--b',2.5);
x.restore();circ(0,0,1,'--mu',1.5);x.strokeStyle=col(Math.abs(X)<=1e-3&&isFinite(R)?'--b':'--li');x.lineWidth=Math.abs(X)<=1e-3?2.5:1;x.beginPath();x.moveTo(O-S,O);x.lineTo(O+S,O);x.stroke();
circ(0,0,m,'--c',1.5,[5,4]);
x.fillStyle=col('--mu');x.font='11px "IBM Plex Sans", system-ui, sans-serif';x.textAlign='center';for(const k of[.2,.5,1,2,5])x.fillText(String(k).replace('.',','),P((k-1)/(k+1),0)[0],O-3);
x.fillStyle=col('--fg');x.beginPath();x.arc(...P(u,v),6,0,7);x.fill();x.strokeStyle=col('--fg');x.lineWidth=2;x.beginPath();x.arc(...P(-u,-v),6,0,7);x.stroke();
const cx=(a,b)=>!isFinite(a)?'∞':n(a)+(b<-.005?' − j':' + j')+n(Math.abs(b)),e=(1+u)**2+v*v,G=e<1e-9?Infinity:(1-u*u-v*v)/e,B=e<1e-9?0:-2*v/e;
$('sco').innerHTML=[['z = r + jx',cx(R,X)],['Z (Ω)',isFinite(R)?n(50*R,1)+(X<-.0001?' − j':' + j')+n(50*Math.abs(X),1):'∞'],['Γ',n(m,3)+' ∠ '+(m<1e-3?'—':n(Math.atan2(v,u)*180/Math.PI,1)+'°')],['ROE',m>.999?'∞':n((1+m)/(1-m))],['y = g + jb',cx(G,B)],['Tipo',m>.999?'reactancia pura (borde)':Math.abs(X)<.01?'resistiva':X>0?'inductiva':'capacitiva']].map(a=>'<div>'+a[0]+'<b>'+a[1]+'</b></div>').join('')}
$('sc').addEventListener('pointerdown',ev=>{const b=$('sc').getBoundingClientRect(),S=b.width/2-8;let u=(ev.clientX-b.left-b.width/2)/S,v=-(ev.clientY-b.top-b.width/2)/S,m=Math.hypot(u,v);if(m>1){u/=m;v/=m}scG=[u,v];scDraw()});
root.querySelectorAll('[data-p]').forEach(b=>b.onclick=()=>{const p=b.dataset.p;if(p=='inf')scG=[1,0];else{const[a,c]=p.split(',').map(Number),d=(a+1)**2+c*c;scG=[(a*a-1+c*c)/d,2*c/d]}scDraw()});
onResize(scDraw);scDraw();

const W0=2*Math.PI*145e6,cmpB=B=>B>0?'C '+n(B/W0*1e12,1)+' pF':'L '+n(-1/(W0*B)*1e9,1)+' nH',cmpX=X=>X>0?'L '+n(X/W0*1e9,1)+' nH':'C '+n(-1/(W0*X)*1e12,1)+' pF';
let zsel=0;
function zyDraw(){const RL=+$('zr').value,XL=+$('zx').value,RS=+$('zs').value,XS=+$('zt').value;
$('zro').textContent=RL+' Ω';$('zxo').textContent=XL+' Ω';$('zso').textContent=RS+' Ω';$('zto').textContent=XS+' Ω';
const ZL=[RL,XL],Zt=[RS,-XS],sol=solveLNetwork(ZL,Zt);if(zsel>=sol.length)zsel=0;
$('zbt').innerHTML=sol.map((o,i)=>'<button data-s="'+i+'" style="'+(i==zsel?'border-color:var(--a);color:var(--a)':'')+'">Solución '+(i+1)+'</button>').join('');
root.querySelectorAll('[data-s]').forEach(b=>b.onclick=()=>{zsel=+b.dataset.s;zyDraw()});
const c=$('zy'),Wd=c.clientWidth,r=devicePixelRatio||1;if(Wd<20)return;c.style.height=Wd+'px';c.width=Wd*r;c.height=Wd*r;
const x=c.getContext('2d'),st=getComputedStyle(root),col=k=>st.getPropertyValue(k),O=Wd/2,S=Wd/2-8,P=g=>[O+S*g[0],O-S*g[1]];x.setTransform(r,0,0,r,0,0);
const circ=(u,v,rad,k,w,dash,al)=>{x.globalAlpha=al||1;x.strokeStyle=col(k);x.lineWidth=w||1;x.setLineDash(dash||[]);x.beginPath();x.arc(...P([u,v]),rad*S,0,7);x.stroke();x.setLineDash([]);x.globalAlpha=1};
x.save();x.beginPath();x.arc(O,O,S,0,7);x.clip();
for(const k of[.2,.5,1,2,5]){circ(k/(1+k),0,1/(1+k),'--li');circ(1,1/k,1/k,'--li');circ(1,-1/k,1/k,'--li');circ(-k/(1+k),0,1/(1+k),'--b',1,0,.35);circ(-1,1/k,1/k,'--b',1,0,.35);circ(-1,-1/k,1/k,'--b',1,0,.35)}
const cur=sol[zsel];let Qn=0;
if(cur){Qn=Math.abs(cur.Zm[1])/cur.Zm[0];if(Qn>.02){const R0=1/Qn,rad=Math.hypot(1,R0);circ(0,R0,rad,'--c',1.5,[5,4]);circ(0,-R0,rad,'--c',1.5,[5,4])}
const pts=[];const N=60;
if(cur.t=='p'){const[G,B0]=inv(ZL),B1=B0+cur.B;for(let i=0;i<=N;i++)pts.push(reflection(inv([G,B0+(B1-B0)*i/N])));const[Rm,X0]=cur.Zm;for(let i=0;i<=N;i++)pts.push(reflection([Rm,X0+(Zt[1]-X0)*i/N]))}
else{const X1=XL+cur.X;for(let i=0;i<=N;i++)pts.push(reflection([RL,XL+(X1-XL)*i/N]));const[G,B0]=inv(cur.Zm),Bt=inv(Zt)[1];for(let i=0;i<=N;i++)pts.push(reflection(inv([G,B0+(Bt-B0)*i/N])))}
x.strokeStyle=col('--a');x.lineWidth=3.5;x.beginPath();pts.forEach((p,i)=>i?x.lineTo(...P(p)):x.moveTo(...P(p)));x.stroke();
x.fillStyle=col('--a');x.beginPath();x.arc(...P(reflection(cur.Zm)),4,0,7);x.fill()}
x.restore();circ(0,0,1,'--mu',1.5);x.strokeStyle=col('--li');x.beginPath();x.moveTo(O-S,O);x.lineTo(O+S,O);x.stroke();
x.fillStyle=col('--fg');x.beginPath();x.arc(...P(reflection(ZL)),6,0,7);x.fill();
const T=P(reflection(Zt));x.beginPath();x.moveTo(T[0],T[1]-8);x.lineTo(T[0]+8,T[1]);x.lineTo(T[0],T[1]+8);x.lineTo(T[0]-8,T[1]);x.closePath();x.fill();
if(!cur){$('zk').innerHTML='<div>Sin solución<b>—</b></div>';return}
const e1=cur.t=='p'?['1.º en paralelo (junto a la carga)',cmpB(cur.B)]:['1.º en serie (junto a la carga)',cmpX(cur.X)],e2=cur.t=='p'?['2.º en serie (hacia la fuente)',cmpX(cur.X)]:['2.º en paralelo (hacia la fuente)',cmpB(cur.B)];
const rs=u=>{const sx=cur.X>0?cur.X*u:cur.X/u,sb=cur.B>0?cur.B*u:cur.B/u;let Zi;if(cur.t=='p')Zi=add(inv(add(inv(ZL),[0,sb])),[0,sx]);else Zi=inv(add(inv(add(ZL,[0,sx])),[0,sb]));const g=Math.hypot(Zi[0]-RS,Zi[1]+XS)/Math.hypot(Zi[0]+RS,Zi[1]+XS);return(1+g)/(1-g)};
let lo=1,hi=1;while(lo>.3&&rs(lo-.001)<=1.5)lo-=.001;while(hi<1.7&&rs(hi+.001)<=1.5)hi+=.001;
$('zk').innerHTML=[e1,e2,['Q nodal',n(Qn)],['Banda con ROE ≤ 1,5',n(100*(hi-lo),1)+' %']].map(a=>'<div>'+a[0]+'<b>'+a[1]+'</b></div>').join('');
const f=$('zf'),W2=f.clientWidth;f.width=W2*r;f.height=170*r;const y=f.getContext('2d');y.setTransform(r,0,0,r,0,0);y.font='12px "IBM Plex Sans", system-ui, sans-serif';
const Xf=u=>24+(W2-36)*(u-.7)/.6,Y=v=>148-(v-1)*44;y.fillStyle=col('--mu');y.strokeStyle=col('--li');
for(let v=1;v<=4;v++){y.beginPath();y.moveTo(24,Y(v));y.lineTo(W2-12,Y(v));y.stroke();y.fillText(v,6,Y(v)+4)}
y.textAlign='center';for(const u of[.7,.85,1,1.15,1.3])y.fillText(n(u),Math.min(Math.max(Xf(u),32),W2-18),166);
y.save();y.beginPath();y.rect(24,5,W2-36,145);y.clip();y.strokeStyle=col('--a');y.lineWidth=2.5;y.beginPath();for(let u=.7;u<=1.3001;u+=.004){const p=Y(Math.min(rs(u),10));u==.7?y.moveTo(Xf(u),p):y.lineTo(Xf(u),p)}y.stroke();y.restore()}
['zr','zx','zs','zt'].forEach(i=>$(i).oninput=()=>{zsel=0;zyDraw()});onResize(zyDraw);zyDraw();
let wt='L';
function wDraw(){const RL=+$('wr').value,N=+$('wn').value;$('wro').textContent=RL+' Ω';$('wno').textContent=N;
root.querySelectorAll('[data-w]').forEach(b=>b.style.cssText=b.dataset.w==wt?'border-color:var(--a);color:var(--a)':'');
const lo0=wt=='L'?.4:.2,span=wt=='L'?1.2:1.6;
const c=$('ww'),W=c.clientWidth,r=devicePixelRatio||1;if(W<20)return;c.width=W*r;c.height=200*r;const x=c.getContext('2d'),st=getComputedStyle(root),col=k=>st.getPropertyValue(k);x.setTransform(r,0,0,r,0,0);x.font='12px "IBM Plex Sans", system-ui, sans-serif';
const Xf=u=>24+(W-36)*(u-lo0)/span,Y=v=>175-(v-1)*55;x.fillStyle=col('--mu');x.strokeStyle=col('--li');
for(let v=1;v<=4;v++){x.beginPath();x.moveTo(24,Y(v));x.lineTo(W-12,Y(v));x.stroke();x.fillText(v,6,Y(v)+4)}
x.textAlign='center';for(let k=0;k<=4;k++){const u=lo0+span*k/4;x.fillText(n(u),Math.min(Math.max(Xf(u),32),W-18),195)}
x.save();x.beginPath();x.rect(24,5,W-36,172);x.clip();
for(const[NN,k,w,d]of[[1,'--mu',1.5,[5,4]],[N,'--c',3]]){x.strokeStyle=col(k);x.lineWidth=w;x.setLineDash(d||[]);x.beginPath();for(let u=lo0;u<=lo0+span+1e-4;u+=.004){const p=Y(Math.min(broadbandSwr(wt,RL,NN,u),10));u==lo0?x.moveTo(Xf(u),p):x.lineTo(Xf(u),p)}x.stroke();x.setLineDash([])}x.restore();
const band=NN=>{let lo=1,hi=1;while(lo>.02&&broadbandSwr(wt,RL,NN,lo-.001)<=1.5)lo-=.001;while(hi<1.98&&broadbandSwr(wt,RL,NN,hi+.001)<=1.5)hi+=.001;return n(100*(hi-lo),0)+' %'};
$('wk').innerHTML='<div>Banda ROE ≤ 1,5 · N = 1<b>'+band(1)+'</b></div><div>Banda ROE ≤ 1,5 · N = '+N+'<b>'+band(N)+'</b></div>';
$('wz').innerHTML=wt=='L'?(()=>{const{Q,R}=lSections(RL,N);return 'Q por sección = '+n(Q)+' · R intermedias: '+R.map(v=>n(v,1)).join(' → ')+' Ω'})():'Impedancias de las secciones: '+binomialSections(RL,N).slice(1).map(v=>n(v,1)).join(', ')+' Ω'}
$('wr').oninput=$('wn').oninput=wDraw;root.querySelectorAll('[data-w]').forEach(b=>b.onclick=()=>{wt=b.dataset.w;wDraw()});onResize(wDraw);wDraw();

function msCalc(){const er=+$('me').value,h=+$('mh').value,td=+$('mt').value,f=+$('mf2').value*1e6,Z=+$('mz').value;$('mzo').textContent=Z+' Ω';
if(!(er>1&&h>0&&f>0)){$('mk').innerHTML='<div>Datos no válidos<b>—</b></div>';return}
const u=microstripWidth(Z,er),e=microstripEeff(er,u),lg=299792458/f/Math.sqrt(e)*1000,k0=2*Math.PI*f/299792458,ad=k0*er*(e-1)*td/(2*Math.sqrt(e)*(er-1))*8.686;
const fmt=v=>v>=1000?n(v/1000,2)+' m':n(v,1)+' mm';
$('mk').innerHTML=[['Ancho W',n(u*h,2)+' mm'],['W/h',n(u,2)],['ε<sub>eff</sub>',n(e,2)],['Z₀ comprobada',n(microstripZ0(er,u),1)+' Ω'],['λ<sub>g</sub>',fmt(lg)],['λ<sub>g</sub>/4',fmt(lg/4)],['Pérdida dieléctrica',n(ad*lg/1000,2)+' dB/λ'],['Velocidad',n(100/Math.sqrt(e),0)+' % de c']].map(a=>'<div>'+a[0]+'<b>'+a[1]+'</b></div>').join('')}
['me','mh','mt','mf2','mz'].forEach(i=>$(i).oninput=msCalc);
root.querySelectorAll('[data-sub]').forEach(b=>b.onclick=()=>{const[a,c,d]=b.dataset.sub.split(',');$('me').value=a;$('mh').value=c;$('mt').value=d;msCalc()});msCalc();

return () => { abort.abort(); cancelAnimationFrame(frame) }
}
