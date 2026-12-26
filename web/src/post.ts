import * as THREE from 'three'
import { FullScreenQuad } from 'three/examples/jsm/postprocessing/Pass.js'
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js'

const ACROSS = new THREE.Vector2(1, 0), DOWN = new THREE.Vector2(0, 1)

/** From the scene to the screen: smooth edges, glow, tone, colour. The picture is the one that three's composer gives with RenderPass, UnrealBloomPass and OutputPass, and the glow is still made by that pass's own shaders. Only where it is laid on differs: here, while the picture is toned anyway. Blended into the many-sampled buffer, as the pass does it by itself, the largest buffer there is was loaded, stored and resolved a second time in every frame. Its depth is not kept either, nothing reads it afterwards. */
export class Post {
  readonly bloom = new UnrealBloomPass(new THREE.Vector2(2, 2), 0, 0.55, 0.85)
  private target: THREE.WebGLRenderTarget
  private quad = new FullScreenQuad()
  private dark = new THREE.DataTexture(new Uint8Array(4), 1, 1)
  private was = new THREE.Color()
  private out = new THREE.RawShaderMaterial({ uniforms: { tScene: { value: null }, tGlow: { value: null }, toneMappingExposure: { value: 1 } }, depthTest: false, depthWrite: false,
    vertexShader: 'precision highp float; attribute vec3 position; attribute vec2 uv; varying vec2 vUv; void main(){ vUv=uv; gl_Position=vec4(position.xy,0.0,1.0); }',
    fragmentShader: `precision highp float; uniform sampler2D tScene,tGlow; varying vec2 vUv;
#include <tonemapping_pars_fragment>
#include <colorspace_pars_fragment>
void main(){ gl_FragColor=texture2D(tScene,vUv); gl_FragColor.rgb+=texture2D(tGlow,vUv).rgb; gl_FragColor.rgb=ACESFilmicToneMapping(gl_FragColor.rgb); gl_FragColor=sRGBTransferOETF(gl_FragColor); }` })

  constructor(samples: number) {
    this.target = new THREE.WebGLRenderTarget(2, 2, { type: THREE.HalfFloatType, samples, resolveDepthBuffer: false, storeMultisampledDepthBuffer: false })
    this.dark.needsUpdate = true
  }

  /** `glow`: how much of the width the glow is worked out at. A soft glow does not need every pixel. */
  setSize(w: number, h: number, samples: number, glow: number) {
    if (this.target.samples !== samples) { this.target.samples = samples; this.target.dispose() }
    this.target.setSize(w, h); this.bloom.setSize(w * glow, h * glow)
  }

  render(gl: THREE.WebGLRenderer, scene: THREE.Scene, cam: THREE.Camera) {
    const b = this.bloom, u = this.out.uniforms
    gl.setRenderTarget(this.target); gl.render(scene, cam)
    if (b.enabled) this.glow(gl)
    u.tScene.value = this.target.texture; u.tGlow.value = b.enabled ? b.renderTargetsHorizontal[0].texture : this.dark; u.toneMappingExposure.value = gl.toneMappingExposure
    this.quad.material = this.out; gl.setRenderTarget(null); this.quad.render(gl)
  }

  /** The steps of UnrealBloomPass.render, all but its last one. */
  private glow(gl: THREE.WebGLRenderer) {
    const b = this.bloom, q = this.quad, auto = gl.autoClear, alpha = gl.getClearAlpha(), high = b.highPassUniforms as Record<string, THREE.IUniform>
    gl.getClearColor(this.was); gl.autoClear = false; gl.setClearColor(b.clearColor, 0)
    high.tDiffuse.value = this.target.texture; high.luminosityThreshold.value = b.threshold
    q.material = b.materialHighPassFilter; gl.setRenderTarget(b.renderTargetBright); gl.clear(); q.render(gl)
    let from = b.renderTargetBright
    for (let i = 0; i < b.nMips; i++) {
      const m = b.separableBlurMaterials[i], x = b.renderTargetsHorizontal[i], y = b.renderTargetsVertical[i]
      q.material = m
      m.uniforms.colorTexture.value = from.texture; m.uniforms.direction.value = ACROSS; gl.setRenderTarget(x); gl.clear(); q.render(gl)
      m.uniforms.colorTexture.value = x.texture; m.uniforms.direction.value = DOWN; gl.setRenderTarget(y); gl.clear(); q.render(gl)
      from = y
    }
    const c = b.compositeMaterial
    c.uniforms.bloomStrength.value = b.strength; c.uniforms.bloomRadius.value = b.radius; c.uniforms.bloomTintColors.value = b.bloomTintColors
    q.material = c; gl.setRenderTarget(b.renderTargetsHorizontal[0]); gl.clear(); q.render(gl)
    gl.setClearColor(this.was, alpha); gl.autoClear = auto
  }
}
