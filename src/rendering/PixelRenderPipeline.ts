import {
  DepthTexture,
  HalfFloatType,
  Mesh,
  NearestFilter,
  Color,
  OrthographicCamera,
  PerspectiveCamera,
  PlaneGeometry,
  Scene,
  ShaderMaterial,
  UnsignedByteType,
  UnsignedIntType,
  Vector3,
  WebGLRenderTarget,
  type Camera,
  type WebGLRenderer,
} from 'three';
import { GraphicsLimits, QualityPresets, RenderModes, type GraphicsSettings } from '../config/GraphicsConfig';
import type { IRenderPipeline } from './IRenderPipeline';
import type { Session } from './Lighting';
import type { Weather } from '../config/WeatherConfig';
import { buildPaletteData, PALETTE_SIZE } from './shaders/Palette';
import { PixelQuantizeShader, PixelUpscaleShader } from './shaders/PixelShader';

/** How a render mode scales the user's pixel settings (relative to Pixel Broadcast). */
export const modeFactors = (settings: GraphicsSettings): { pixel: number; palette: number; outline: number } => {
  const style = RenderModes[settings.renderMode].style;
  const base = RenderModes.pixel.style!;
  if (!style) return { pixel: 1, palette: 1, outline: 1 };
  return { pixel: style.pixelSize / base.pixelSize, palette: style.paletteStrength / base.paletteStrength, outline: style.outlineStrength / base.outlineStrength };
};

/**
 * Yard Box-style pixel pipeline:
 *  A. scene → low-resolution render target (nearest filtering, depth texture, no MSAA,
 *     half-float when the GPU can render to it, RGBA8 otherwise),
 *  B. fullscreen quantize pass at art-pixel resolution (outline + OKLab palette),
 *  C. nearest-neighbour upscale to the canvas with an integer pixel scale.
 *
 * Only the 3D world is pixelated; HUD and menus are DOM elements at native resolution.
 * Positions and the camera stay continuous (no snapping), so motion remains smooth.
 */
export class PixelRenderPipeline implements IRenderPipeline {
  private sceneTarget: WebGLRenderTarget;
  private pixelTarget: WebGLRenderTarget;
  private readonly quantizeMaterial: ShaderMaterial;
  private readonly upscaleMaterial: ShaderMaterial;
  private readonly quad: Mesh;
  private readonly postScene = new Scene();
  private readonly postCamera = new OrthographicCamera(-1, 1, 1, -1, 0, 1);
  private readonly halfFloat: boolean;
  private scale = 2;
  private width = 2;
  private height = 2;
  private settings: GraphicsSettings | null = null;
  private css = { width: 1, height: 1, dpr: 1 };

  constructor(renderer: WebGLRenderer) {
    this.halfFloat = renderer.extensions.has('EXT_color_buffer_float') || renderer.extensions.has('EXT_color_buffer_half_float');
    this.sceneTarget = this.createSceneTarget(2, 2);
    this.pixelTarget = this.createPixelTarget(2, 2);

    const palette = buildPaletteData();
    const toVectors = (data: Float32Array): Vector3[] =>
      Array.from({ length: PALETTE_SIZE }, (_, i) => new Vector3(data[i * 3], data[i * 3 + 1], data[i * 3 + 2]));
    // Note: no `glslVersion: GLSL3` here. Three r187 already compiles ShaderMaterial as
    // GLSL ES 3.00 on WebGL 2 (texelFetch works) and only maps gl_FragColor when
    // glslVersion is left unset; setting GLSL3 would require declaring our own `out`.
    this.quantizeMaterial = new ShaderMaterial({
      vertexShader: PixelQuantizeShader.vertexShader,
      fragmentShader: PixelQuantizeShader.fragmentShader,
      depthTest: false,
      depthWrite: false,
      uniforms: {
        tColor: { value: this.sceneTarget.texture },
        tDepth: { value: this.sceneTarget.depthTexture },
        uPaletteLab: { value: toVectors(palette.lab) },
        uPaletteRgb: { value: toVectors(palette.srgb) },
        uPaletteCount: { value: palette.count },
        uPaletteStrength: { value: 1 },
        uOutlineStrength: { value: 0.6 },
        uLines: { value: 1 },
        uLightnessWeight: { value: 1.6 },
        uDither: { value: 0 },
        uCameraNear: { value: 0.1 },
        uCameraFar: { value: 400 },
        uOrtho: { value: 0 },
        uNight: { value: 0 },
        uTime: { value: 0 },
        uSkyTop: { value: new Color(0x5c95c9) },
        uSkyBottom: { value: new Color(0xbfe0f5) },
      },
    });
    this.upscaleMaterial = new ShaderMaterial({
      vertexShader: PixelUpscaleShader.vertexShader,
      fragmentShader: PixelUpscaleShader.fragmentShader,
      depthTest: false,
      depthWrite: false,
      uniforms: { tPixels: { value: this.pixelTarget.texture }, uScale: { value: 2 } },
    });
    this.quad = new Mesh(new PlaneGeometry(2, 2), this.quantizeMaterial);
    this.quad.frustumCulled = false;
    this.postScene.add(this.quad);
  }

  get cameraAspect(): number {
    return this.width / this.height;
  }

  get internalWidth(): number {
    return this.width;
  }

  get internalHeight(): number {
    return this.height;
  }

  /** Device pixels per art pixel. */
  get pixelScale(): number {
    return this.scale;
  }

  /** Whether the GPU supports the half-float colour target (otherwise RGBA8 fallback). */
  get usingHalfFloat(): boolean {
    return this.halfFloat;
  }

  /** Sky colours (linear) and night details for the post pass. */
  setSession(session: Session, weather: Weather = 'clear'): void {
    const rain = weather === 'rain';
    const u = this.quantizeMaterial.uniforms;
    u.uNight!.value = session === 'night' ? 1 : 0;
    (u.uSkyTop!.value as Color).set(session === 'night' ? 0x0a1418 : rain ? 0x66747f : 0x5c95c9);
    (u.uSkyBottom!.value as Color).set(session === 'night' ? 0x1b3640 : rain ? 0xa3afb6 : 0xbfe0f5);
  }

  applySettings(settings: GraphicsSettings): void {
    this.settings = settings;
    const k = modeFactors(settings);
    const u = this.quantizeMaterial.uniforms;
    u.uPaletteStrength!.value = settings.paletteStrength * k.palette;
    u.uOutlineStrength!.value = settings.outlineStrength * k.outline;
    u.uLines!.value = settings.outlineStrength > 0 ? 1 : 0;
    u.uLightnessWeight!.value = settings.lightnessWeight;
    u.uDither!.value = settings.dithering ? 1 : 0;
    this.resize(this.css.width, this.css.height, this.css.dpr);
  }

  resize(cssWidth: number, cssHeight: number, dpr: number): void {
    this.css = { width: cssWidth, height: cssHeight, dpr };
    const settings = this.settings;
    const baseSize = settings ? settings.pixelSize * modeFactors(settings).pixel : 2;
    const deviceWidth = Math.max(1, Math.round(cssWidth * dpr));
    const deviceHeight = Math.max(1, Math.round(cssHeight * dpr));
    let scale = Math.max(1, Math.round(baseSize * dpr));
    const maxHeight = settings ? QualityPresets[settings.quality].maxInternalHeight : 800;
    if (deviceHeight / scale > maxHeight) scale = Math.ceil(deviceHeight / maxHeight);
    while (scale > 1 && deviceHeight / scale < GraphicsLimits.minInternalHeight) scale--;
    this.scale = scale;
    this.width = Math.max(1, Math.ceil(deviceWidth / scale));
    this.height = Math.max(1, Math.ceil(deviceHeight / scale));
    if (this.sceneTarget.width !== this.width || this.sceneTarget.height !== this.height) {
      this.sceneTarget.setSize(this.width, this.height);
      this.pixelTarget.setSize(this.width, this.height);
    }
    this.upscaleMaterial.uniforms.uScale!.value = scale;
  }

  render(renderer: WebGLRenderer, scene: Scene, camera: Camera): void {
    const u = this.quantizeMaterial.uniforms;
    if (camera instanceof PerspectiveCamera || camera instanceof OrthographicCamera) {
      u.uCameraNear!.value = camera.near;
      u.uCameraFar!.value = camera.far;
    }
    u.uOrtho!.value = camera instanceof OrthographicCamera ? 1 : 0;
    u.uTime!.value = performance.now() / 1000;
    renderer.setRenderTarget(this.sceneTarget);
    renderer.clear();
    renderer.render(scene, camera);

    this.quad.material = this.quantizeMaterial;
    renderer.setRenderTarget(this.pixelTarget);
    renderer.render(this.postScene, this.postCamera);

    this.quad.material = this.upscaleMaterial;
    renderer.setRenderTarget(null);
    renderer.render(this.postScene, this.postCamera);
  }

  /** Draws the scene for the graphics card only: nothing of it reaches the screen. */
  rehearse(renderer: WebGLRenderer, scene: Scene, camera: Camera): void {
    renderer.setRenderTarget(this.sceneTarget);
    renderer.render(scene, camera);
    renderer.setRenderTarget(null);
  }

  dispose(): void {
    this.sceneTarget.depthTexture?.dispose();
    this.sceneTarget.dispose();
    this.pixelTarget.dispose();
    this.quantizeMaterial.dispose();
    this.upscaleMaterial.dispose();
    this.quad.geometry.dispose();
  }

  private createSceneTarget(w: number, h: number): WebGLRenderTarget {
    const depth = new DepthTexture(w, h);
    depth.type = UnsignedIntType;
    return new WebGLRenderTarget(w, h, {
      type: this.halfFloat ? HalfFloatType : UnsignedByteType,
      minFilter: NearestFilter,
      magFilter: NearestFilter,
      generateMipmaps: false,
      depthBuffer: true,
      depthTexture: depth,
      samples: 0,
    });
  }

  private createPixelTarget(w: number, h: number): WebGLRenderTarget {
    return new WebGLRenderTarget(w, h, {
      type: UnsignedByteType,
      minFilter: NearestFilter,
      magFilter: NearestFilter,
      generateMipmaps: false,
      depthBuffer: false,
    });
  }
}
