import * as T from 'three'
import { randomStream } from './planet-data.js'
import { noiseGLSL } from './noise.js'

// Expand only the seeds being drawn. Keep the same landforms at both
// quality settings and when a mesh is reused for a different system.
export function surfaceProfile(seed) {
  const draw = randomStream('geography:' + seed)
  return {
    origin: [64 * draw(), 64 * draw(), 64 * draw()],
    scale: 1.15 + 1.65 * draw(),
    warp: .36 + .84 * draw(),
    relief: draw(),
    seaLevel: .43 + .14 * draw(),
    cloudCover: draw(),
    warmth: draw(),
    activity: draw(),
  }
}

// Follow contacts between three competing regions on a
// warped sphere. A second, finer field splits the crust near some faults.
// The same coordinates locate hot ejecta in the plume vertex shader.
const faults = `
  uniform vec3 origin;
  uniform float regionScale, warp, activityLevel;
  vec3 fractures(vec3 p) {
    vec3 q=p*regionScale+origin;
    vec4 bend=field(q*1.61);
    vec4 grain=field(q*6.7);
    vec4 grit=field(q*23.1);
    vec3 offset=(bend.xyz-.5)*.49*warp+(grain.xyz-.5)*.078+(grit.xyz-.5)*.023;
    vec3 v=q+offset;
    vec4 rock=field(v*1.47)+.22*field(v*3.6);
    float high=max(rock.x,rock.y);
    float next=max(min(rock.x,rock.y),min(high,rock.z));
    float gap=max(high,rock.z)-next;
    float heat=.55*bend.w+.30*grain.w+.15*grit.w+.19*(activityLevel-.5);
    float branch=abs(rock.w-.61)+.35*max(0.,gap-.075);
    return vec3(gap,branch,heat);
  }
`

// Use the same body-fixed vents for surface deposits and erupting particles.
const vents = `
  vec3 vent(float i) {
    vec2 site=field(vec3(seed,i*13.,i+7.)).xy;
    float y=1.88*site.x-.94;
    float a=site.y*6.283185;
    return vec3(cos(a)*sqrt(1.-y*y),y,sin(a)*sqrt(1.-y*y));
  }
`

export const geology = `
  uniform int activity;
  uniform float ruggedness, seaLevel, cloudCover, warmth;
  ${faults}
  ${vents}

  // A bowl and a raised, weathered rim in each occupied cell. Sample the
  // eight surrounding centres in 3D to avoid a seam or polar pinching.
  float basins(vec3 p) {
    vec3 base=floor(p);
    float height=0.;
    for(int i=0;i<8;i++){
      vec3 cell=base+vec3(i%2,(i/2)%2,i/4);
      float size=hash(cell);
      if(size<.48) continue;
      vec3 offset=vec3(hash(cell+11.),hash(cell-8.),hash(cell+23.))-.5;
      float d=length(p-cell-.6*offset)/(.09+.36*size*size);
      height+=.38*exp(-90.*(d-.89)*(d-.89))-.49*(1.-smoothstep(.5,.88,d));
    }
    return height;
  }

  vec3 glacier(vec3 p,vec3 tint,float relief) {
    vec3 q=p*regionScale*1.7+origin;
    float fault=abs(layers(q+.12*relief)-.5);
    float hairline=abs(layers(q*2.7+.25*relief)-.49);
    float cracks=.69*(1.-smoothstep(.0,.021,fault))+.36*(1.-smoothstep(.0,.016,hairline));
    vec3 snow=mix(tint,vec3(.92,.98,1.),smoothstep(.2,.71,relief));
    return mix(snow*(.78+.31*relief),vec3(.09,.24,.35),cracks);
  }

  // Integrate narrow seams over roughly one pixel, including at the limb.
  float seam(float gap,float width,float pixel) {
    return (1.-smoothstep(max(0.,width-pixel),width+pixel,gap))*min(1.,width/pixel);
  }
  vec3 eruptions(vec3 p,vec3 rgb) {
    if(activity==0) return rgb;
    if(activity==1) {
      vec3 rift=fractures(p);
      float heat=smoothstep(.31,.72,rift.z);
      float width=.003+.019*heat*heat;
      float pixel=max(.001,.64*length(fwidth(p))*regionScale);
      float flow=seam(rift.x,width,pixel);
      float branch=seam(rift.y,width*.55,pixel)*smoothstep(.32,.84,heat);
      float hot=max(flow,branch)*(.18+.82*heat);
      float border=exp(-19.*rift.x)+.42*exp(-32.*rift.y);
      float glow=border*heat*heat;
      rgb*=1.-.54*min(1.,border);
      rgb+=vec3(.70,.088,.012)*glow+vec3(1.24,.29,.023)*hot;
      return rgb+vec3(.46,.51,.17)*hot*hot*heat;
    }
    for(int i=0;i<6;i++){
      vec3 axis=vent(float(i));
      float d=length(p-axis);
      if(d>.65) continue;
      float grain=layers(p*15.+seed);
      float caldera=d/(.61+.65*fract(axis.y*17.))+.11*(grain-.5);
      float cone=1.-smoothstep(.015,.18,caldera);
      float rim=exp(-100.*abs(caldera-.064));
      vec3 deposit=activity==2 ? vec3(.83,.59,.24) : vec3(.76,.95,1.);
      rgb=mix(rgb,deposit,cone*grain*.68)+deposit*rim*.24;
      rgb*=.54+.46*smoothstep(.024,.055,caldera);
    }
    return rgb;
  }
`

// Jets follow the rotation of their parent. Ice grains and incandescent
// ejecta fall back on ballistic arcs. Gas expands and fades as it rises.
export function createPlumes(uniforms, detail) {
  const count = detail ? 1152 : 288
  const geometry = new T.BufferGeometry()
  const samples = new Float32Array(count * 3)
  const draw = randomStream('ejecta')
  for (let i = 0; i < count; i++) {
    samples.set([i % 6, draw(), draw()], 3 * i)
  }
  geometry.setAttribute('position', new T.BufferAttribute(samples, 3))
  const material = new T.ShaderMaterial({
    uniforms,
    transparent: true,
    depthWrite: false,
    vertexShader: `
      uniform float seed, clock;
      uniform int activity;
      varying vec4 shade;
      ${noiseGLSL}
      ${faults}
      ${vents}
      void main(){
        vec3 axis=vent(position.x);
        if(activity==1) {
          float y=position.z*2.-1.;
          float phi=position.y*6.283185;
          axis=vec3(cos(phi)*sqrt(1.-y*y),y,sin(phi)*sqrt(1.-y*y));
          vec3 rift=fractures(axis);
          if(rift.x>.014 || rift.z<.54) {
            gl_Position=vec4(2.,2.,2.,1.);
            gl_PointSize=1.;
            return;
          }
        }
        vec3 east=normalize(cross(vec3(0.,1.,0.),axis));
        float t=fract(position.y+clock*(.35+.18*position.z));
        float a=position.z*6.283+seed;
        float speed=fract(position.y*53.+position.z*13.);
        float pulse=.69+.31*sin(clock*1.4+position.x);
        bool gas=activity==2;
        float h=gas ? .42*t : (activity==3?.44:.15)*4.*t*(1.-t);
        float spread=gas ? .16 : .09;
        vec3 fan=east*cos(a)+cross(axis,east)*sin(a);
        vec3 point=axis*(1.01+h*(.55+.45*speed)*pulse)+fan*(.012+spread*t)*speed;
        if(gas) point+=east*t*t*.12;
        vec4 mv=modelViewMatrix*vec4(point,1.);
        gl_Position=projectionMatrix*mv;
        float projected=length(modelViewMatrix[0].xyz)*projectionMatrix[1][1]/gl_Position.w;
        gl_PointSize=clamp(projected*(gas ? 13.+t*29. : activity==3 ? 9.+t*5. : 3.),1.,52.);
        vec3 tint=gas ? vec3(.93,.83,.68) : activity==3 ? vec3(.74,.92,1.) : vec3(1.,.39,.055);
        shade=vec4(tint,(gas?.115:.68)*(1.-smoothstep(.3,1.,t))*smoothstep(.012,.07,projected));
      }`,
    fragmentShader: `
      varying vec4 shade;
      void main() {
        vec2 q=gl_PointCoord*2.-1.;
        gl_FragColor=vec4(shade.rgb,shade.a*exp(-3.8*dot(q,q)));
      }`,
  })
  const plume = new T.Points(geometry, material)
  plume.frustumCulled = false
  return plume
}
