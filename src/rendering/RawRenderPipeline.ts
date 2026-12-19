import type { Camera, Scene, WebGLRenderer } from 'three';
import type { GraphicsSettings } from '../config/GraphicsConfig';
import type { IRenderPipeline } from './IRenderPipeline';

/** Full-resolution, anti-aliased rendering: the comparison mode for the pixel pipeline. */
export class RawRenderPipeline implements IRenderPipeline {
  private width = 1;
  private height = 1;

  get cameraAspect(): number {
    return this.width / this.height;
  }

  get internalWidth(): number {
    return this.width;
  }

  get internalHeight(): number {
    return this.height;
  }

  resize(cssWidth: number, cssHeight: number, dpr: number): void {
    this.width = Math.max(1, Math.round(cssWidth * dpr));
    this.height = Math.max(1, Math.round(cssHeight * dpr));
  }

  applySettings(_settings: GraphicsSettings): void {
    // Raw 3D has no pixel-art parameters.
  }

  render(renderer: WebGLRenderer, scene: Scene, camera: Camera): void {
    renderer.setRenderTarget(null);
    renderer.render(scene, camera);
  }

  dispose(): void {
    // Nothing allocated.
  }
}
