import { Mesh, PlaneGeometry, ShaderMaterial, Vector2, type Texture } from 'three';

/** Size of the picture the players are drawn into, in art pixels. Set by the renderer. */
export const drawnAt = { value: new Vector2(640, 360) };

const QUAD = new PlaneGeometry(1, 1);

/**
 * A back number that never breaks up: it is not painted on the shirt but printed over it, each dot of
 * the 3×5 digits on exactly one art pixel (or two, or three, close up), wherever the player runs and
 * however he turns. It shows while his back is turned to the camera, and arms in front of it hide it.
 */
const material = (map: Texture, width: number, height: number): ShaderMaterial =>
  new ShaderMaterial({
    uniforms: { map: { value: map }, uDots: { value: new Vector2(width, height) }, uDrawnAt: drawnAt },
    vertexShader: /* glsl */ `
      uniform vec2 uDots;
      uniform vec2 uDrawnAt;
      varying vec2 vUv;
      void main() {
        vUv = uv;
        vec4 at = modelMatrix * vec4(0.0, 0.0, 0.0, 1.0);
        vec3 back = normalize(mat3(modelMatrix) * vec3(-1.0, 0.0, 0.0));
        vec3 toEye = normalize(cameraPosition - at.xyz);
        vec4 clip = projectionMatrix * viewMatrix * at;
        // Two digits need a broader back than one.
        if (dot(back, toEye) < (uDots.x > 3.5 ? 0.6 : 0.42) || clip.w <= 0.0) {
          gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
          return;
        }
        float perMetre = projectionMatrix[1][1] * uDrawnAt.y * 0.5 / clip.w;
        // As big as the back has room for; from far away two digits have none.
        vec2 size = uDots * max(1.0, floor(perMetre * 0.038));
        if (size.x > perMetre * 0.46) {
          gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
          return;
        }
        vec2 corner = floor((clip.xy / clip.w * 0.5 + 0.5) * uDrawnAt - size * 0.5 + 0.5);
        // Clear of every fold of his own shirt, yet behind an arm or a man who comes between him and the camera.
        vec4 depth = projectionMatrix * viewMatrix * vec4(at.xyz + toEye * 0.24, 1.0);
        gl_Position = vec4(((corner + uv * size) / uDrawnAt * 2.0 - 1.0) * clip.w, depth.z / depth.w * clip.w, clip.w);
      }
    `,
    fragmentShader: /* glsl */ `
      uniform sampler2D map;
      varying vec2 vUv;
      void main() {
        vec4 dot = texture2D(map, vUv);
        if (dot.a < 0.5) discard;
        // Marked as a player's pixel, and as a flat one: no shading line is drawn through a digit.
        gl_FragColor = vec4(dot.rgb, 0.7);
        #include <colorspace_fragment>
      }
    `,
  });

export const shirtNumber = (map: Texture): Mesh => {
  const { width, height } = map.image as { readonly width: number; readonly height: number };
  const mesh = new Mesh(QUAD, material(map, width, height));
  // Its corners are only known on the graphics card.
  mesh.frustumCulled = false;
  return mesh;
};
