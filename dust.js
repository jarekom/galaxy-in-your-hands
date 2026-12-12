import * as T from 'three'
import { densityMap, m31, milkyWay } from './morphology.js'

// Bake the fine structure of the interstellar medium once. The independent
// particle layers provide depth when the viewer flies through the disk.
export function makeDust(renderer, uniforms, milky, tracks) {
  const ridges = new T.DataTexture(densityMap(tracks, 512), 512, 512, T.RedFormat)
  ridges.magFilter = ridges.minFilter = T.LinearFilter
  ridges.needsUpdate = true
  const noise = new T.DataTexture(seedNoise(), 512, 512, T.RedFormat)
  noise.magFilter = noise.minFilter = T.LinearFilter
  noise.wrapS = noise.wrapT = T.RepeatWrapping
  noise.needsUpdate = true
  const surface = new T.WebGLRenderTarget(2560, 2560, {
    depthBuffer: false,
    minFilter: T.LinearMipmapLinearFilter,
    generateMipmaps: true,
  })
  const bake = new T.Mesh(
    new T.PlaneGeometry(2, 2),
    new T.ShaderMaterial({
      uniforms: { noise: { value: noise }, ridges: { value: ridges } },
      vertexShader: `
      varying vec2 coord;
      void main(){
        coord=position.xy*80.;
        gl_Position=vec4(position,1.);
      }`,
      fragmentShader: `
      uniform sampler2D noise, ridges;
      varying vec2 coord;
      float n(vec2 p){ return texture2D(noise,p/512.).r; }
      float fbm(vec2 p){
        const mat2 rot=mat2(1.65,1.21,-1.21,1.65);
        float sum=0.; float f=.38;
        for(int i=0;i<7;i++){sum+=f*n(p); p=rot*p+7.2; f*=.645;}
        return sum;
      }
      mat2 turn(float a){return mat2(cos(a),sin(a),-sin(a),cos(a));}
      float sq(float n){return n*n;}
      void main(){
        vec2 p=coord;
        float r=length(p)+.001;
        vec2 warp=vec2(fbm(p*.16),fbm(p*.18+7.))-.5;
        float arm=texture2D(ridges,.5+(p+warp*3.2)/160.).r;
        float clouds=fbm(p*.21+warp*2.);
        float flecks=fbm(p*1.1+warp*4.);
        float grain=n(p*16.);
        float dust=fbm(p*.73+warp*2.5);
        float gas=fbm(p*.15+warp*3.);
        float falloff=1.-smoothstep(37.,69.,r);
        float luminous=max(.08,1.+(clouds-.5)*4.+(flecks-.5)*2.2+(grain-.5)*.56);
        float lane=smoothstep(.39,.71,dust+.52*(clouds-.5)+.2*(flecks-.5));
        float absorb=smoothstep(2.,12.,r)*lane;
        float halo=exp(-r/11.5);
        vec3 stars=mix(vec3(1.,.79,.59),vec3(.62,.75,.97),smoothstep(5.,26.,r+6.*warp.y));
        vec3 light=stars*(.035+halo*.44)*(.65+.35*luminous);
        light+=vec3(.48,.67,.95)*arm*(.19*luminous+.24*smoothstep(.59,.86,flecks));
        light+=vec3(1.,.24,.34)*arm*smoothstep(.64,.86,gas+.54*(flecks-.53)+.11*(grain-.5))*.56;
        light+=vec3(.38,.29,.21)*exp(-r*.23);
        ${milky ? `vec2 bar=turn(${milkyWay.barAngle})*p*${milkyWay.kpcPerUnit};
        light+=vec3(.52,.38,.23)*exp(-sq(bar.x/3.8)-sq(bar.y/1.))* (1.-smoothstep(4.,${milkyWay.barRadius.toFixed(1)},abs(bar.x))); ` : ''}
        light*=mix(vec3(1.),vec3(.24,.14,.095),absorb);
        light+=vec3(.13,.12,.15)*halo;
        // Preserve colour ratios when the brightest parts exceed the
        // range of the baked 8-bit texture.
        light/=max(1.,max(light.r,max(light.g,light.b)));
        gl_FragColor=vec4(light*falloff,1.);
      }`,
    }),
  )
  renderer.setRenderTarget(surface)
  renderer.render(bake, new T.Camera())
  renderer.setRenderTarget(null)
  bake.geometry.dispose()
  bake.material.dispose()
  noise.dispose()
  ridges.dispose()
  const disk = new T.Mesh(
    new T.PlaneGeometry(160, 160),
    new T.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      side: T.DoubleSide,
      forceSinglePass: true,
      blending: T.AdditiveBlending,
      uniforms: { medium: { value: surface.texture }, fade: uniforms.fade, detail: uniforms.detail },
      vertexShader: `
      varying vec2 coord; varying float z;
      void main(){
        vec4 mv=modelViewMatrix*vec4(position,1.);
        z=-mv.z;
        coord=uv;
        gl_Position=projectionMatrix*mv;
      }`,
      fragmentShader: `
      varying vec2 coord; varying float z;
      uniform sampler2D medium;
      uniform float fade, detail;
      void main(){
        gl_FragColor=vec4(texture2D(medium,coord).rgb,fade*(1.-.6*detail)*smoothstep(.6,14.,z));
      }`,
    }),
  )
  return disk
}

// Project the M31 bulge separately from its highly inclined disk. A
// spherical Sérsic profile (Courteau et al. 2011, n=2.2, Re=1 kpc)
// with a compressed display range keeps the nuclear light unresolved.
export function makeBulge(uniforms) {
  return new T.Mesh(
    new T.PlaneGeometry(48, 48),
    new T.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      blending: T.AdditiveBlending,
      uniforms: { fade: uniforms.fade, detail: uniforms.detail },
      vertexShader: `
        varying vec2 offset;
        varying float z;
        void main() {
          vec4 centre=modelViewMatrix*vec4(0.,0.,0.,1.);
          z=-centre.z;
          offset=position.xy;
          gl_Position=projectionMatrix*(centre+vec4(offset,0.,0.));
        }`,
      fragmentShader: `
        varying vec2 offset;
        varying float z;
        uniform float fade, detail;
        void main() {
          float r=length(offset)*${m31.kpcPerUnit};
          float intensity=exp(-4.07*(pow(r,1./2.2)-1.));
          float light=pow(intensity/(1.+intensity),.48)*(1.-smoothstep(6.,10.,r));
          gl_FragColor=vec4(vec3(.82,.62,.44)*light,fade*(1.-.85*detail)*smoothstep(5.,30.,z));
        }`,
    }),
  )
}

function seedNoise() {
  const data = new Uint8Array(512 * 512)
  let seed = 123456
  for (let i = 0; i < data.length; i++) {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0
    data[i] = seed >>> 24
  }
  return data
}
