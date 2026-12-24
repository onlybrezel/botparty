import { ShaderPass } from 'three/examples/jsm/postprocessing/ShaderPass.js';

/** Pulls the picture outwards at high speed and on explosions, with darker corners. */
export function lensPass(): ShaderPass {
  return new ShaderPass({
    uniforms: { tDiffuse: { value: null }, pull: { value: 0 }, dark: { value: 0.3 } },
    vertexShader: `
      varying vec2 at;
      void main() {
        at = uv;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }`,
    fragmentShader: `
      uniform sampler2D tDiffuse;
      uniform float pull, dark;
      varying vec2 at;
      void main() {
        vec2 away = at - 0.5;
        float edge = dot(away, away);
        vec3 color = texture2D(tDiffuse, at).rgb;
        if (pull > 0.002) {
          vec3 sum = vec3(0.0);
          for (int i = 0; i < 7; i++) {
            float step = float(i) / 6.0 * pull * edge * 1.6;
            sum.r += texture2D(tDiffuse, at - away * step * 1.25).r;
            sum.g += texture2D(tDiffuse, at - away * step).g;
            sum.b += texture2D(tDiffuse, at - away * step * 0.8).b;
          }
          color = sum / 7.0;
        }
        gl_FragColor = vec4(color * (1.0 - dark * smoothstep(0.12, 0.62, edge) * 1.6), 1.0);
      }`,
  });
}
