import type { Camera, Scene, WebGLRenderer } from 'three';
import type { GraphicsSettings } from '../config/GraphicsConfig';

/**
 * A strategy for turning the 3D scene into the final image. The pixel-art pipeline and
 * the raw anti-aliased pipeline are interchangeable behind this interface; the rest of
 * the renderer never knows which one is active.
 *
 * (Kept in the rendering layer rather than the domain because it speaks Three.js types.)
 */
export interface IRenderPipeline {
  /** Aspect ratio the camera must use so art pixels stay square. */
  readonly cameraAspect: number;
  /** Size of the image the scene is rendered at (art pixels, or device pixels for raw). */
  readonly internalWidth: number;
  readonly internalHeight: number;
  resize(cssWidth: number, cssHeight: number, devicePixelRatio: number): void;
  applySettings(settings: GraphicsSettings): void;
  render(renderer: WebGLRenderer, scene: Scene, camera: Camera): void;
  dispose(): void;
}
