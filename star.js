import * as THREE from 'three'
import { formationAt } from './formation.js'
import { noiseGLSL, noiseVolume } from './noise.js'
import { randomStream } from './planet-data.js'

let noiseMap, rayMap, ejecta

function makeTexture(bytes, width, height, repeat = false, type = THREE.UnsignedByteType) {
  const tex = new THREE.DataTexture(bytes, width, height, THREE.RedFormat, type)
  tex.magFilter = tex.minFilter = THREE.LinearFilter
  if (repeat) tex.wrapS = tex.wrapT = THREE.RepeatWrapping
  tex.needsUpdate = true
  return tex
}

function makeNoise() {
  let seed = 721331
  return makeTexture(
    Uint8Array.from({ length: 256 * 256 }, () => {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0
      return seed >>> 24
    }),
    256,
    256,
    true,
  )
}

// Cache null geodesics in a Schwarzschild spacetime. Each column traces a
// different impact parameter. Rows store inverse radius at successive angles.
function traceRays() {
  const w = 1024,
    h = 512
  const data = new Uint16Array(w * h)
  const saturated = THREE.DataUtils.toHalfFloat(0.5)
  const step = (2 * Math.PI) / (h - 1)
  for (let x = 0; x < w; x++) {
    const b = ((x + 0.5) * 20) / w
    let u = 0,
      velocity = 1 / b
    for (let y = 1; y < h; y++) {
      velocity += step * (1.5 * u - 1) * u
      u += velocity * step
      if (u <= 0) break
      // Keep captured rays saturated so bilinear filtering at the boundary
      // never makes a second, spurious image of the disk.
      if (u >= 0.5) {
        for (; y < h; y++) data[y * w + x] = saturated
        break
      }
      data[y * w + x] = THREE.DataUtils.toHalfFloat(u)
    }
  }
  return makeTexture(data, w, h, false, THREE.HalfFloatType)
}

const fragmentShader = /* glsl */ `
varying vec2 pos;
uniform float t, age, grain, front, flare;
uniform bool showPulsar;
uniform vec2 formation;
uniform int event;
uniform vec3 tint;
uniform vec2 orbit;
uniform float spin, surfaceOffset;
uniform sampler2D noiseMap, rayMap;
${noiseGLSL}
const float PI = 3.14159265;

float n(vec2 p) { return texture2D(noiseMap, p/256.).r; }
mat2 turn(float a) { float c = cos(a), s = sin(a); return mat2(c,s,-s,c); }
float gas(vec2 p) {
  mat2 m = mat2(1.66,1.24,-1.24,1.66);
  float f = .52*n(p);
  p = m*p; f += .27*n(p);
  p = m*p; f += .14*n(p);
  return f+.07*n(m*p);
}
float gaussian(float x) { return exp(-x*x); }

// Premultiplied colour with independent additive emission for plasma and glow.
vec4 sun(vec2 p, float chaos) {
  float r=length(p);
  float pixel=length(fwidth(p))/max(.8,grain);
  vec2 dir = p/max(r,.00001);
  float ts = t*.14 + chaos*age*.2;
  float limb = gas(dir*13.+ts);
  r -= (.025*grain+chaos*.13)*(limb-.5)*smoothstep(.72,1.,r);
  float core = 1.-smoothstep(.99,1.003,r);
  vec3 glow = mix(normalize(tint+.001), tint, .45);
  vec3 rgb = vec3(0.);
  if (r<1.01) {
    float z=sqrt(max(0.,1.-r*r));
    // Reconstruct the visible hemisphere, then sample in rotating stellar
    // coordinates. Active regions travel across the disk and round the limb.
    vec3 body=normalize(vec3(p,z));
    body.xy=turn(.24)*body.xy;
    body.yz=turn(.23+orbit.y)*body.yz;
    body.xz=turn(spin+orbit.x)*body.xz;
    vec3 uv=body/max(.8,grain)+surfaceOffset;
    vec4 flow=field(uv*5.);
    vec3 st=uv+.057*(flow.xyz-.5);
    vec4 activeRegion=field(st*8.5);
    float clouds=.56*activeRegion.x+.28*field(st*18.).y+.16*field(st*37.).z;
    vec4 bubbles=field(st*54.+.33*vec3(sin(ts),cos(ts),0.));
    float cells=mix(.67*bubbles.y+.33*bubbles.x,.5,smoothstep(.012,.05,pixel));
    float fine=mix(field(st*128.+.5*bubbles.xyz).x,.5,smoothstep(.005,.022,pixel));
    float spots=1.-smoothstep(.11,.24,.69*activeRegion.w+.31*flow.w+.11*(cells-.5));
    float energy = .39+clouds*.62+cells*.52+fine*.28;
    float web = pow(max(0.,1.-abs(cells-.5)*2.1),5.);
    float veins = smoothstep(.57,.82,clouds);
    energy += veins*web*.35 - (1.-smoothstep(.15,.41,clouds))*.43;
    energy = max(.2,1.05 + (energy-1.05-.56*spots)*grain);
    rgb = glow * energy * (.82+.3*z)
      + vec3(.79,.93,1.) * max(0.,energy-1.04)*.94
      + glow*(.45+chaos)*exp(-z*6.);
    rgb *= core;
  }
  float outer = max(r-1.,0.);
  float wisps = gas(dir*25.+vec2(3.*outer-ts,ts)+limb*3.);
  float flame = (.19*grain+chaos*.26)*pow(wisps*limb*3.4,1.4);
  float rim = exp(-outer/max(.01,flame))*(1.-core);
  rgb += glow*(.68*rim + .42*exp(-outer*2.6)*(1.-core)
    + .35*exp(-abs(r-1.)*26.) + .063*exp(-r*.75));
  return vec4(rgb,core);
}

// Stretch the noise into strands along the flow. Fade the finest detail
// where lensing compresses many strands into a pixel.
float filaments(float phi, float lane, float filterWeight) {
  vec2 v=vec2(cos(phi),sin(phi));
  vec2 st=vec2(lane,0.)+2.4*v;
  float curl=n(st)-.5;
  float detail=n(st*2.35+vec2(1.7*curl,0.))-.5;
  float thread=n(vec2(lane*4.+curl*2.6+detail,33.)+5.*v)-.5;
  float silk=n(vec2(lane*9.+curl*5.+detail*2.,90.)+8.*v)-.5;
  return .68*curl+.56*detail+filterWeight*(.48*thread+.36*silk);
}

// Thin disk with a zero-torque inner edge at three Schwarzschild radii.
// Use the ray's projected impact parameter for Doppler and gravitational
// shift. Compress the flux and colour range for display.
vec4 plasma(float u, float impact, float build, float turbulence) {
  float r=1./max(.04,u);
  float extent=smoothstep(3.,3.7,r)*(1.-smoothstep(7.,17.,r));
  extent*=smoothstep(0.,.35,build)*(1.-smoothstep(4.+10.*build,5.+14.*build,r));
  float shift=sqrt(max(.01,1.-1.5*u))/(1.+impact*u*sqrt(.5*u));
  float x=3.*u;
  float flux=x*x*x*max(0.,1.-sqrt(x));
  float heat=sqrt(18.*flux)*shift*shift;
  float raw=1.17*heat*exp2(2.6*turbulence);
  float brightness=raw/(.93+.62*raw);
  vec3 warm=vec3(1.66,.71,.27);
  vec3 hot=vec3(1.23,1.04,.9);
  vec3 color=mix(warm,hot,smoothstep(.08,1.68,raw));
  float alpha=extent*mix(.45,1.,build);
  return vec4(color*brightness*alpha,alpha);
}

vec4 disk(float u,float impact,float az,float build,float footprint) {
  if (u<1./17. || u>1./3.) return vec4(0.);
  // Crossfade short runs of differential rotation so the gas doesn't
  // wind into subpixel stripes. Log radius widens the outer eddies.
  float lane=-22.*log(u);
  float cycle=t*.22;
  float omega=42.*u*sqrt(u);
  float phase=az+orbit.x-.18*lane;
  float filterWeight=1.-smoothstep(.004,.048,footprint);
  float first=filaments(phase+omega*fract(cycle),lane,filterWeight);
  float second=filaments(phase+omega*fract(cycle+.5),lane,filterWeight);
  float strands=mix(second,first,.5-.5*cos(2.*PI*cycle));
  return plasma(u,impact,build,strands*(1.-smoothstep(.048,.41,footprint)));
}

vec4 blackHole(vec2 p, float build) {
  p = turn(.18+.28*sin(orbit.x))*p;
  float radius = length(p);
  float b = radius/.238;
  vec2 dir=p/max(.00001,radius);
  float incline = .24+.95*sin(orbit.y);
  if (incline < 0.) dir.y = -dir.y;
  incline=max(.035,abs(incline));
  float a = atan(tan(incline),-dir.y);
  float az=atan(cos(a),sin(a)*dir.x*cos(incline));
  float width=max(.013,.55*fwidth(b));
  float projection=dir.x*cos(incline);
  float row=(a*511./(2.*PI)+.5)/512.;
  float u=texture2D(rayMap,vec2(b*.05,row)).r;
  vec4 front=disk(u,b*projection,az,build,fwidth(1./max(.04,u)));
  // The far side can compress to less than a pixel. Integrate the
  // secondary image radially to avoid a dotted arc near the shadow.
  vec4 back=vec4(0.);
  if (b>2.25 && b<6.) {
    for(int i=0;i<9;i++){
      float ray=b+(float(i)-4.)*width*.22;
      float ub=texture2D(rayMap,vec2(ray*.05,row+255.5/512.)).r;
      if(ub>1./17. && ub<1./3.) {
        // Only broad bands survive in this image. One noise sample
        // per ray replaces the full foreground turbulence calculation.
        float bands=n(vec2(10./ub+dir.x*2.,t*.49+dir.y*3.))-.5;
        back+=plasma(ub,ray*projection,build,.76*bands)/9.;
      }
    }
  }
  const float critical=2.598076;
  float shadow=1.-smoothstep(critical-width,critical+width,b);
  vec4 col=vec4(0.,0.,0.,shadow);
  col=back+col*(1.-back.a);
  col=front+col*(1.-front.a);
  float ring=abs(b-critical);
  float arc=exp(-ring*12.)*.14+gaussian(ring/width)*min(.86,.025/width);
  float halo=(1.-shadow)*exp(-ring*1.3)*.11;
  float haze=(1.-shadow)*.25*exp(-abs(p.y+.05)*6.-radius*.55);
  col.rgb+=build*vec3(1.,.72,.5)*((halo+arc)*(1.-front.a)+haze);
  return col;
}

vec4 burst(vec2 p, float elapsed, vec3 color) {
  float r = length(p);
  float pulse = exp(-abs(elapsed)*3.8);
  float flash = 1.7*pulse*exp(-r*.66) +
    1.45*pulse*exp(-abs(p.y)*35.-abs(p.x)*.74);
  float wave = gaussian((r-elapsed*2.2)*24./(1.+max(0.,elapsed)*2.));
  return vec4((color+vec3(.47))*flash+color*wave*exp(-r*.8),0.);
}

// Synchrotron torus and jets follow the spin axis. The inclined
// magnetic poles sweep separately, producing a lighthouse pulse.
vec3 pulsar(vec2 p, float e) {
  vec2 q=turn(.58+.28*sin(orbit.x))*p;
  float r=length(q);
  float tilt=.46+orbit.y*.58;
  vec2 equator=vec2(q.x,q.y/max(.21,abs(sin(tilt))));
  float rho=length(equator);
  float ripple=gas(equator*14.-e*.17);
  float ridge=rho+.034*(ripple-.5);
  float rings=gaussian((ridge-.27)*49.)+.56*gaussian((ridge-.39)*28.);
  float wisps=pow(.5+.5*cos(56.*ridge-3.3*e+ripple*3.),3.)*gaussian((rho-.42)*4.);
  vec3 wind=vec3(.27,.6,1.)*(.55*rings+.44*wisps+.42*exp(-rho*2.9))*(.46+ripple);
  float h=abs(q.y);
  float jetWidth=.013+.066*h;
  float jetAxis=q.x+.058*q.y*sin(h*6.-.72*e)+.023*(gas(q*19.+h*7.-e*.63)-.5);
  float jets=gaussian(jetAxis/jetWidth)*exp(-h*1.56)*(1.-smoothstep(.67,1.46,h));
  wind+=vec3(.35,.62,1.08)*jets*(.6+gas(q*24.-h*4.+e));
  float phase=e*4.2+orbit.x;
  vec3 pole=vec3(.61*cos(phase),.792,.61*sin(phase));
  pole.yz=turn(tilt)*pole.yz;
  vec2 axis=normalize(pole.xy);
  float across=abs(dot(q,vec2(axis.y,-axis.x)));
  float beam=gaussian(across/(.005+.095*r))*exp(-r*5.);
  float pulse=pow(abs(pole.z),10.);
  vec3 light=vec3(.61,.84,1.)*(beam*(.43+pulse)+(.52+pulse)*exp(-r*13.));
  float z=sqrt(max(0.,1.-r*r/.0025));
  float caps=pow(abs(dot(vec3(q/.05,z),pole)),8.);
  vec3 crust=vec3(.26,.54,.9)*(.47+z*.46+gas(q*170.+phase)*.41)+caps*vec3(1.4);
  float mask=1.-smoothstep(.048,.052,r);
  return mix(wind+light,crust,mask)+vec3(.54,.78,1.)*.48*gaussian((r-.051)*170.);
}

vec4 nova(vec2 p, float e) {
  float r=length(p);
  float size=.08+min(2.46,front);
  vec2 q=turn(.15*sin(orbit.x))*p/size;
  vec2 dir=q/max(.0001,length(q));
  vec2 uv=q+.08*vec2(sin(orbit.x),orbit.y);
  float clouds=gas(uv*4.+dir*2.+.005*t);
  float detail=gas(uv*23.+dir*6.+.007*t+clouds*3.);
  float threads=gas(uv*64.+detail*3.);
  float d=length(q*vec2(1.,1.13))+(clouds-.5)*.65+(detail-.5)*.24;
  float filament=gaussian((detail+.19*threads-.61)*24.);
  float shell=gaussian((d-.78)*6.)+.56*gaussian((d-1.)*19.);
  float shock=gaussian((d-1.13)*39.)*exp(-e*.38);
  vec3 gasColor=mix(vec3(.08,.52,1.),vec3(1.37,.3,.079),smoothstep(.32,.7,clouds));
  vec3 rgb=gasColor*shell*(.18+filament*.63+threads*.4)+vec3(.28,.68,1.)*shock;
  rgb+=vec3(.15,.11,.41)*gaussian(d*1.38)*detail;
  rgb*=smoothstep(.18,.62,length(q));
  if (showPulsar) rgb+=pulsar(p,e)*smoothstep(.28,1.66,e);
  else rgb+=vec3(.64,.85,1.)*(1.65*gaussian(r*13.)+.24*exp(-r*4.));
  return vec4(rgb,0.)+burst(p,e,vec3(.75,.9,1.));
}

vec4 ignition(vec2 p) {
  float feed=formation.x;
  float ignite=formation.y;
  float swell=4.*ignite*(1.-ignite);
  float size=.09+.53*feed+.38*ignite+.08*swell;
  vec4 star=sun(p/size,0.);
  star.rgb*=mix(vec3(.7,.26,.08),vec3(1.),ignite)+.16*swell;
  star.rgb+=vec3(1.,.54,.19)*exp(-length(p)*1.46)*(.46+.32*feed)*(1.-ignite);
  float r=length(p);
  float rays=exp(-abs(p.y)*18.-abs(p.x)*.45)+.46*exp(-abs(p.x)*38.-abs(p.y));
  star.rgb+=vec3(1.,.9,.72)*flare*(3.2*exp(-.72*r)+1.55*rays);
  return star;
}

void main() {
  float r=length(pos);
  if (r>4.8) discard;
  vec4 result;
  if(event==0 && showPulsar) result=vec4(pulsar(pos,t),1.-smoothstep(.048,.052,r));
  else if(event==0) result=sun(pos,0.);
  else if(event==3) result=ignition(pos);
  else if (event==1) {
    if(age<3.15) {
      float chaos=smoothstep(0.,2.35,age);
      float size = (1.+.15*chaos+.041*chaos*sin(19.*age)) *
        (1.-smoothstep(1.9,3.16,age));
      result=sun(pos/max(size,.012),chaos);
      result.rgb *= 1.+.32*chaos+.12*chaos*sin(19.*age);
    } else {
      float growth=smoothstep(3.15,4.62,age);
      float build=smoothstep(3.36,6.8,age);
      result=blackHole(pos/max(.06,growth),build);
    }
    // Infalling envelope flattens into an equatorial stream as the
    // photosphere disappears. No outgoing supernova shock in this branch.
    if(age>1.4 && age<6.4) {
      float fallback=smoothstep(1.4,3.1,age)*(1.-smoothstep(4.,6.4,age));
      vec2 q=turn(.18)*pos;
      q.y*=1.+2.7*smoothstep(1.9,4.65,age);
      float d=length(q);
      vec2 stream=turn(3.*log(.1+d)-age*1.6)*q;
      float hot=gas(stream*3.+d*3.);
      result.rgb+=vec3(1.,.43,.14)*fallback*gaussian((d-1.27)*1.63)*hot*hot*2.9*(1.-result.a);
    }
  } else if (age < .9) {
    float infall=smoothstep(.19,.9,age);
    result=sun(pos/(1.-.91*infall),infall);
    result.rgb*=1.+.87*infall;
    result+=burst(pos,age-.9,vec3(.75,.9,1.));
  } else result=nova(pos,age-.9);
  gl_FragColor = result*(1.-smoothstep(3.15,4.8,r));
}
`

// A fixed shell of seeds fans out through the supernova remnant. The same
// seeds spiral back into the photosphere during gravitational collapse.
function makeEjecta() {
  const geometry = new THREE.BufferGeometry()
  const count = 2100
  const seeds = new Float32Array(count * 3)
  for (let i = 0; i < count; i++) {
    const z = (2 * (i + 0.5)) / count - 1
    const xy = Math.sqrt(1 - z * z)
    seeds.set([xy * Math.cos(i * 2.39996), xy * Math.sin(i * 2.39996), z], i * 3)
  }
  geometry.setAttribute('position', new THREE.BufferAttribute(seeds, 3))
  geometry.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 4.8)
  return geometry
}

function makeSparks(uniforms) {
  ejecta ??= makeEjecta()
  const sparks = new THREE.Points(
    ejecta,
    new THREE.ShaderMaterial({
      uniforms,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      vertexShader: `
      uniform int event;
      uniform vec2 orbit;
      uniform float age, t, front;
      uniform vec3 tint;
      varying vec3 c;
      float rand(float x) { return fract(sin(x)*28707.38); }
      void main(){
        float seed = rand(position.z*271.0);
        float w = rand(position.x*243.1);
        vec3 axis = position;
        float angle = orbit.x*.5, a = 0.;
        float dist;
        if(event == 2) {
          float seconds = max(0.,age-.9);
          dist = (.22+.42*seed+.36*w*w)*min(front,3.8);
          a = (.21+.65*w) * (1.-smoothstep(.4,6.,seconds)*.77);
          c = mix(vec3(.31,.7,1.),vec3(1.,.45,.15),seed);
        } else {
          float pct = smoothstep(.24,3.15,age);
          float fall = smoothstep(1.85+seed*.65,3.15,age);
          dist = (1.+seed*pct*2.8)*(1.-fall);
          angle += pct*(2.+4.*w);
          a = smoothstep(.45,1.95,age) * (1.-fall) * (.14+.69*w);
          c = tint + vec3(.28);
        }
        c *= a*(.72+.28*cos(t*5.+seed*75.));
        axis.xz = mat2(cos(angle),sin(angle),-sin(angle),cos(angle))*axis.xz;
        vec4 mv = modelViewMatrix * vec4(axis*dist,1.);
        gl_Position = projectionMatrix*mv;
        float size = length(modelViewMatrix[0].xyz)*projectionMatrix[1][1]/gl_Position.w;
        c *= smoothstep(.035,.21,size);
        gl_PointSize = .93 + 2.*w*w;
      }`,
      fragmentShader: `
      varying vec3 c;
      void main(){
        vec2 q = gl_PointCoord*2.-1.;
        gl_FragColor = vec4(c,exp(-3.*dot(q,q)));
      }`,
    }),
  )
  sparks.renderOrder = 31
  return sparks
}

export function createStar() {
  noiseMap ??= makeNoise()
  rayMap ??= traceRays()
  const uniforms = {
    lattice: { value: noiseVolume() },
    spin: { value: 0 },
    surfaceOffset: { value: 0 },
    noiseMap: { value: noiseMap },
    rayMap: { value: rayMap },
    tint: { value: new THREE.Color(1, 0.5, 0.19) },
    orbit: { value: new THREE.Vector2() },
    event: { value: 0 },
    grain: { value: 1 },
    front: { value: 0 },
    formation: { value: new THREE.Vector2() },
    flare: { value: 0 },
    showPulsar: { value: false },
    age: { value: 0 },
    t: { value: 0 },
  }
  const object = new THREE.Group()
  const material = new THREE.ShaderMaterial({
    uniforms,
    transparent: true,
    depthWrite: false,
    premultipliedAlpha: true,
    vertexShader: `
      varying vec2 pos;
      void main() {
        pos=position.xy;
        gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);
      }`,
    fragmentShader,
  })
  const mesh = new THREE.Mesh(new THREE.PlaneGeometry(9.6, 9.6), material)
  mesh.renderOrder = 30
  const sparks = makeSparks(uniforms)
  sparks.visible = false
  object.add(mesh, sparks)
  let identity, spinRate
  function update({ id = '', time, mode, age, color, view, grain = 1, front = 0, showPulsar = false, reduced = false }) {
    if (id !== identity) {
      identity = id
      const draw = randomStream('photosphere:' + id)
      uniforms.surfaceOffset.value = 64 * draw()
      spinRate = .083 + .075 * draw()
    }
    uniforms.spin.value = reduced ? 0 : (time * spinRate) % (2 * Math.PI)
    uniforms.front.value = front
    uniforms.showPulsar.value = showPulsar
    if (mode === 'birth') {
      const {feed,ignite,flare} = formationAt(age)
      uniforms.flare.value = reduced ? 0 : flare
      uniforms.formation.value.set(feed,ignite)
    }
    uniforms.grain.value = grain
    uniforms.t.value = reduced ? 0 : time
    uniforms.age.value = age
    uniforms.event.value = mode === 'collapse' ? 1 : mode === 'nova' ? 2 : mode === 'birth' ? 3 : 0
    sparks.visible =
      (mode === 'collapse' && age > 0.45 && age < 3.15) ||
      (mode === 'nova' && age > 0.9)
    if (view) uniforms.orbit.value.copy(view)
    else uniforms.orbit.value.set(0, 0)
    if (color) uniforms.tint.value.copy(color)
  }
  return { object, update }
}
