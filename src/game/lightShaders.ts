import * as THREE from 'three';

/**
 * Lightweight, mobile-first fake-RTX / AAA custom GLSL shaders:
 * - Razor-sharp micro-relief embossed ground bump + aerial Mie sun/moon scattering
 * - True analytical ray-reflected puddle mirror (sky, horizon, clouds, sun/moon specular)
 * - Tier-scaled shader cost (`uQuality`: 0 = Hemat/HP kentang, 1 = Seimbang, 2 = Ultra)
 * - Volumetric additive Fresnel-faded flashlight air shaft (zero hard edges or lines!)
 * - Time-of-day HDR-inspired procedural PMREM environment reflections
 */

export type EnvMood = 'morning' | 'noon' | 'sunset' | 'night';

export interface GroundShaderUniforms {
  [uniform: string]: THREE.IUniform;
  uMap: THREE.IUniform<THREE.Texture | null>;
  uHasMap: THREE.IUniform<number>;
  uBaseColor: THREE.IUniform<THREE.Color>;
  uTint: THREE.IUniform<THREE.Color>;
  uUvRepeat: THREE.IUniform<number>;
  uKeyDir: THREE.IUniform<THREE.Vector3>;
  uKeyColor: THREE.IUniform<THREE.Color>;
  uHemiSky: THREE.IUniform<THREE.Color>;
  uHemiGround: THREE.IUniform<THREE.Color>;
  uFogColor: THREE.IUniform<THREE.Color>;
  uFogNear: THREE.IUniform<number>;
  uFogFar: THREE.IUniform<number>;
  uExposure: THREE.IUniform<number>;
  uContrast: THREE.IUniform<number>;
  uSaturation: THREE.IUniform<number>;
  uFlashOn: THREE.IUniform<number>;
  uFlashPos: THREE.IUniform<THREE.Vector3>;
  uFlashDir: THREE.IUniform<THREE.Vector3>;
  uFlashColor: THREE.IUniform<THREE.Color>;
  uFlashRange: THREE.IUniform<number>;
  uTime: THREE.IUniform<number>;
  uRain: THREE.IUniform<number>;
  uSkyReflectColor: THREE.IUniform<THREE.Color>;
  uHorizonGlowColor: THREE.IUniform<THREE.Color>;
  uQuality: THREE.IUniform<number>;
}

/**
 * Generate a crisp HDR-style procedural equirectangular PMREM environment map
 * tailored per time-of-day so gun steel, brass casings, scope glass, oil drums,
 * and steel target plates gleam with authentic game-engine reflections.
 */
export function createLightweightEnvTexture(
  renderer: THREE.WebGLRenderer,
  mood: EnvMood = 'sunset'
): THREE.Texture {
  const w = 256;
  const h = 128;
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d')!;

  const grad = ctx.createLinearGradient(0, 0, 0, h);
  if (mood === 'noon') {
    grad.addColorStop(0.0, '#1f64c2');
    grad.addColorStop(0.28, '#5ca8ec');
    grad.addColorStop(0.47, '#d8eefc');
    grad.addColorStop(0.51, '#f4f6f0');
    grad.addColorStop(0.55, '#6a6850');
    grad.addColorStop(1.0, '#2a2c22');
  } else if (mood === 'morning') {
    grad.addColorStop(0.0, '#447ec2');
    grad.addColorStop(0.28, '#96c8f0');
    grad.addColorStop(0.47, '#e6f4fc');
    grad.addColorStop(0.51, '#fcf8ee');
    grad.addColorStop(0.55, '#7e7a5c');
    grad.addColorStop(1.0, '#363729');
  } else if (mood === 'night') {
    grad.addColorStop(0.0, '#071122');
    grad.addColorStop(0.32, '#132544');
    grad.addColorStop(0.48, '#263e64');
    grad.addColorStop(0.52, '#172336');
    grad.addColorStop(0.58, '#0c121a');
    grad.addColorStop(1.0, '#05080d');
  } else {
    // Sunset / golden dusk
    grad.addColorStop(0.0, '#3c5375');
    grad.addColorStop(0.24, '#8b778a');
    grad.addColorStop(0.42, '#dca074');
    grad.addColorStop(0.5, '#f6be84');
    grad.addColorStop(0.54, '#563c2c');
    grad.addColorStop(1.0, '#18130f');
  }
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, w, h);

  // Subtle horizontal cloud band softboxes for elongated cinematic gun-metal specular streaks
  ctx.fillStyle =
    mood === 'night'
      ? 'rgba(130, 175, 240, 0.14)'
      : mood === 'morning' || mood === 'noon'
        ? 'rgba(255, 255, 255, 0.38)'
        : 'rgba(255, 212, 162, 0.28)';
  ctx.fillRect(w * 0.1, h * 0.34, w * 0.38, h * 0.05);
  ctx.fillRect(w * 0.52, h * 0.29, w * 0.34, h * 0.06);

  // Primary sun / moon bright specular lobe
  const sx = mood === 'night' ? w * 0.28 : mood === 'noon' ? w * 0.58 : w * 0.72;
  const sy =
    mood === 'noon' ? h * 0.16 : mood === 'morning' ? h * 0.28 : mood === 'night' ? h * 0.3 : h * 0.38;
  const sun = ctx.createRadialGradient(sx, sy, 2, sx, sy, mood === 'night' ? 32 : 46);
  if (mood === 'night') {
    sun.addColorStop(0.0, 'rgba(225, 240, 255, 0.96)');
    sun.addColorStop(0.32, 'rgba(148, 188, 242, 0.42)');
    sun.addColorStop(1.0, 'rgba(80, 120, 190, 0)');
  } else if (mood === 'noon') {
    sun.addColorStop(0.0, 'rgba(255, 255, 252, 1.0)');
    sun.addColorStop(0.28, 'rgba(244, 248, 255, 0.65)');
    sun.addColorStop(1.0, 'rgba(220, 238, 255, 0)');
  } else if (mood === 'morning') {
    sun.addColorStop(0.0, 'rgba(255, 255, 245, 1.0)');
    sun.addColorStop(0.28, 'rgba(255, 244, 214, 0.62)');
    sun.addColorStop(1.0, 'rgba(255, 232, 180, 0)');
  } else {
    sun.addColorStop(0.0, 'rgba(255, 246, 224, 0.98)');
    sun.addColorStop(0.3, 'rgba(255, 192, 124, 0.55)');
    sun.addColorStop(1.0, 'rgba(255, 152, 92, 0)');
  }
  ctx.fillStyle = sun;
  ctx.fillRect(0, 0, w, h);

  // Cool sky fill rim lobe for authentic warm-vs-cool metallic contrast
  const rx = mood === 'night' ? w * 0.76 : w * 0.22;
  const rim = ctx.createRadialGradient(rx, h * 0.24, 2, rx, h * 0.24, 40);
  rim.addColorStop(
    0.0,
    mood === 'night' ? 'rgba(110, 148, 212, 0.36)' : 'rgba(195, 226, 255, 0.7)'
  );
  rim.addColorStop(1.0, 'rgba(120, 155, 210, 0)');
  ctx.fillStyle = rim;
  ctx.fillRect(0, 0, w, h);

  const equirect = new THREE.CanvasTexture(canvas);
  equirect.colorSpace = THREE.SRGBColorSpace;
  equirect.mapping = THREE.EquirectangularReflectionMapping;

  const pmrem = new THREE.PMREMGenerator(renderer);
  pmrem.compileEquirectangularShader();
  const envTex = pmrem.fromEquirectangular(equirect).texture;
  equirect.dispose();
  pmrem.dispose();
  return envTex;
}

/**
 * Single-pass ultra-lightweight fake-RTX realistic terrain shader:
 * - Zero multi-pass SSR/SSAO; procedural sky/sun/cloud puddle reflection in pure ALU!
 * - Tier-scaled (`uQuality`): HP kentang skips extra taps & noise while keeping razor-sharp output
 * - GGX-lite micro-roughness specular sheen + Mie aerial perspective horizon scatter
 */
export function createSharpGroundShaderMaterial(
  baseColorHex: number,
  uvRepeat: number
): THREE.ShaderMaterial {
  const uniforms: GroundShaderUniforms = {
    uMap: { value: null },
    uHasMap: { value: 0 },
    uBaseColor: { value: new THREE.Color(baseColorHex) },
    uTint: { value: new THREE.Color(0xf0e4d8) },
    uUvRepeat: { value: uvRepeat },
    uKeyDir: { value: new THREE.Vector3(36, 18, -42).normalize() },
    uKeyColor: { value: new THREE.Color(0xe89858).multiplyScalar(1.15) },
    uHemiSky: { value: new THREE.Color(0xc28a66).multiplyScalar(0.42) },
    uHemiGround: { value: new THREE.Color(0x261d16).multiplyScalar(0.32) },
    uFogColor: { value: new THREE.Color(0x8f6b53) },
    uFogNear: { value: 22 },
    uFogFar: { value: 92 },
    uExposure: { value: 0.94 },
    uContrast: { value: 1.15 },
    uSaturation: { value: 1.18 },
    uFlashOn: { value: 0 },
    uFlashPos: { value: new THREE.Vector3() },
    uFlashDir: { value: new THREE.Vector3(0, 0, -1) },
    uFlashColor: { value: new THREE.Color(0xfff5e4) },
    uFlashRange: { value: 68 },
    uTime: { value: 0 },
    uRain: { value: 0 },
    uSkyReflectColor: { value: new THREE.Color(0x7c97b5) },
    uHorizonGlowColor: { value: new THREE.Color(0xffb87a) },
    uQuality: { value: 1 },
  };

  return new THREE.ShaderMaterial({
    uniforms,
    vertexShader: /* glsl */ `
      varying vec2 vUv;
      varying vec3 vWorldPos;
      varying float vFogDepth;
      uniform float uUvRepeat;
      void main() {
        vUv = uv * uUvRepeat;
        vec4 worldPos = modelMatrix * vec4(position, 1.0);
        vWorldPos = worldPos.xyz;
        vec4 mvPos = viewMatrix * worldPos;
        vFogDepth = -mvPos.z;
        gl_Position = projectionMatrix * mvPos;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform sampler2D uMap;
      uniform float uHasMap;
      uniform vec3 uBaseColor;
      uniform vec3 uTint;
      uniform vec3 uKeyDir;
      uniform vec3 uKeyColor;
      uniform vec3 uHemiSky;
      uniform vec3 uHemiGround;
      uniform vec3 uFogColor;
      uniform float uFogNear;
      uniform float uFogFar;
      uniform float uExposure;
      uniform float uContrast;
      uniform float uSaturation;
      uniform float uFlashOn;
      uniform vec3 uFlashPos;
      uniform vec3 uFlashDir;
      uniform vec3 uFlashColor;
      uniform float uFlashRange;
      uniform float uTime;
      uniform float uRain;
      uniform vec3 uSkyReflectColor;
      uniform vec3 uHorizonGlowColor;
      uniform float uQuality;

      varying vec2 vUv;
      varying vec3 vWorldPos;
      varying float vFogDepth;

      // Fast approximate ACES filmic tone curve
      vec3 fastACES(vec3 x) {
        return clamp((x * (2.51 * x + 0.03)) / (x * (2.43 * x + 0.59) + 0.14), 0.0, 1.0);
      }

      float hash21(vec2 p) {
        p = fract(p * vec2(123.34, 456.21));
        p += dot(p, p + 45.32);
        return fract(p.x * p.y);
      }

      float vnoise(vec2 p) {
        vec2 i = floor(p);
        vec2 f = fract(p);
        f = f * f * (3.0 - 2.0 * f);
        float a = hash21(i);
        float b = hash21(i + vec2(1.0, 0.0));
        float c = hash21(i + vec2(0.0, 1.0));
        float d = hash21(i + vec2(1.0, 1.0));
        return mix(mix(a, b, f.x), mix(c, d, f.x), f.y);
      }

      void main() {
        vec3 albedo = uBaseColor;
        float texLuma = 0.5;
        float curH = 0.5;
        float macroVar = 1.0;
        float heightDelta = 0.0;
        float bumpSelfShadow = 1.0;
        vec3 soilNormal = vec3(0.0, 1.0, 0.0);
        vec3 macroSoilNormal = vec3(0.0, 1.0, 0.0);
        float mipBias = 0.0;

        vec3 toCam = cameraPosition - vWorldPos;
        vec3 viewDir = normalize(toCam);
        float farAtten = 1.0 - smoothstep(26.0, 58.0, vFogDepth) * 0.65;
        vec2 wp = vWorldPos.xz;

        // Subtle flat concrete slab surface variation (no wavy dirt mounds!)
        {
          float gx1 = cos(wp.x * 0.92 + wp.y * 0.38);
          float mStr = 0.012;
          macroSoilNormal = vec3(-gx1 * mStr, 1.0, -gx1 * 0.42 * mStr);
        }

        if (uHasMap > 0.5) {
          vec3 s = texture2D(uMap, vUv, mipBias).rgb;
          curH = dot(s, vec3(0.299, 0.587, 0.114));

          // Fast flat concrete slab joints & aggregate relief with tight mobile distance LOD
          if (vFogDepth < 38.0) {
            if (uQuality < 0.5) {
              // Low tier: zero extra texture fetches (1-tap total!) — ultra fast on mobile GPUs
              float rawDiff = curH - 0.5;
              float diff = rawDiff * 1.15 * farAtten;
              soilNormal = normalize(vec3(diff, 1.0, -diff));
              heightDelta = clamp(rawDiff * 1.4, -0.22, 0.24);
              bumpSelfShadow = clamp(1.0 + rawDiff * 0.35 * farAtten, 0.84, 1.05);
            } else {
              // Medium/High: crisp 2-tap diagonal micro-relief (halves texture fetches vs 4-tap!)
              float tapStep = 0.0021;
              float hX = dot(texture2D(uMap, vUv + vec2(tapStep, 0.0)).rgb, vec3(0.299, 0.587, 0.114));
              float hZ = dot(texture2D(uMap, vUv + vec2(0.0, tapStep)).rgb, vec3(0.299, 0.587, 0.114));
              float dx = curH - hX;
              float dz = hZ - curH;
              float bumpStr = (uQuality > 1.5 ? 4.8 : 3.8) * farAtten;
              soilNormal = normalize(vec3(dx * bumpStr, 1.0, dz * bumpStr));
              float hAvg = (hX + hZ) * 0.5;
              heightDelta = clamp((curH - hAvg) * 5.0, -0.26, 0.28);
              float sunRise = (-dx) * uKeyDir.x + (-dz) * uKeyDir.z;
              bumpSelfShadow = clamp(1.0 - sunRise * 4.0 * farAtten, 0.76, 1.08);
            }
          }

          soilNormal = normalize(vec3(soilNormal.x + macroSoilNormal.x, 1.0, soilNormal.z + macroSoilNormal.z));

          // sRGB -> linear
          albedo = s * s;
          texLuma = dot(albedo, vec3(0.299, 0.587, 0.114));

          // Zero-texture macro variation (breaks tiling cleanly with zero vnoise cost)
          float macro1 = sin(wp.x * 0.19 + wp.y * 0.13) * 0.5 + 0.5;
          float macro2 = cos(wp.x * 0.075 - wp.y * 0.11 + 1.4) * 0.5 + 0.5;
          float microTone = sin(wp.x * 1.15 - wp.y * 0.92) * 0.04;
          macroVar = 0.87 + macro1 * 0.14 + macro2 * 0.09 + microTone;
          albedo *= macroVar;
        }

        // Dry natural terrain (all puddles live ONLY on the parking lot concrete deck!)
        albedo *= uTint * (0.97 + heightDelta * 0.14);

        vec3 surfaceNormal = soilNormal;

        // Balanced height-based micro-relief crevice AO
        float relief = clamp(0.72 + texLuma * 0.56 + heightDelta * 0.44, 0.48, 1.38);

        float ndl = max(dot(surfaceNormal, uKeyDir), 0.0);
        float ndv = max(dot(surfaceNormal, viewDir), 0.0);
        float oneMinusNdv = 1.0 - ndv;
        float rim2 = oneMinusNdv * oneMinusNdv;
        float soilRim = rim2 * rim2 * 0.18;

        // Fast multiply-based specular glint (zero pow() ALU stall!)
        vec3 hKey = normalize(uKeyDir + viewDir);
        float nh = max(dot(surfaceNormal, hKey), 0.0);
        float nh2 = nh * nh;
        float nh4 = nh2 * nh2;
        float nh16 = nh4 * nh4 * nh4 * nh4;
        float dryPeakMask = clamp(heightDelta + 0.28, 0.0, 1.0);
        float drySpec = nh16 * (0.05 + texLuma * 0.08 + dryPeakMask * 0.06);

        vec3 directKey = uKeyColor * (ndl * relief * bumpSelfShadow + soilRim * 0.22 + drySpec);
        vec3 lightSum = (uHemiSky * (0.88 + 0.12 * surfaceNormal.y) + uHemiGround * 0.46) * relief + directKey;

        // Analytical tactical weapon flashlight cone (sculpts crisp 3D pebble relief at night!)
        if (uFlashOn > 0.5) {
          vec3 toP = vWorldPos - uFlashPos;
          float dist = length(toP);
          if (dist < uFlashRange) {
            vec3 dir = toP / max(dist, 0.001);
            float cosAng = dot(dir, uFlashDir);
            float spotCore = smoothstep(0.82, 0.965, cosAng);
            float spotWide = smoothstep(0.64, 0.92, cosAng) * 0.48;
            float att = clamp(1.0 - dist / uFlashRange, 0.0, 1.0);
            att = pow(att, 1.62);
            float coneAmt = (spotCore * 1.48 + spotWide) * att;
            float flashNdl = clamp(dot(surfaceNormal, -dir) * 2.15 + 0.16, 0.16, 1.75);
            lightSum += uFlashColor * (coneAmt * relief * flashNdl);
          }
        }

        vec3 color = (albedo * lightSum) * uExposure;

        // Filmic contrast + vibrance punch + fast ACES curve
        float lum = dot(color, vec3(0.2126, 0.7152, 0.0722));
        color = mix(vec3(lum), color, uSaturation);
        color = pow(max(color, vec3(0.0)), vec3(uContrast));
        color = fastACES(color);

        // Linear -> approx sRGB
        color = sqrt(max(color, vec3(0.0)));

        // Aerial perspective fog with fast multiply Mie sun/moon forward scatter
        float fogF = smoothstep(uFogNear, uFogFar, vFogDepth);
        float mDot = max(dot(-viewDir, uKeyDir), 0.0);
        float mDot2 = mDot * mDot;
        float mie = mDot2 * mDot2 * 0.34;
        vec3 scatterFog = mix(uFogColor, uHorizonGlowColor, mie * fogF);
        color = mix(color, scatterFog, fogF);

        gl_FragColor = vec4(color, 1.0);
      }
    `,
    depthWrite: true,
    fog: false,
  });
}

/**
 * Ultra-fast realistic sky dome shader with atmospheric Mie sun/moon glow scattering.
 */
export function createSharpSkyShaderMaterial(initialHex: number): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: {
      uMap: { value: null },
      uHasMap: { value: 0 },
      uTint: { value: new THREE.Color(initialHex) },
      uContrast: { value: 1.12 },
      uSaturation: { value: 1.16 },
      uKeyDir: { value: new THREE.Vector3(36, 18, -42).normalize() },
      uGlowColor: { value: new THREE.Color(0xffb878) },
      uGlowStrength: { value: 0.32 },
    },
    vertexShader: /* glsl */ `
      varying vec2 vUv;
      varying vec3 vWorldDir;
      void main() {
        vUv = uv;
        vec4 wp = modelMatrix * vec4(position, 1.0);
        vWorldDir = normalize(wp.xyz);
        gl_Position = projectionMatrix * viewMatrix * wp;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform sampler2D uMap;
      uniform float uHasMap;
      uniform vec3 uTint;
      uniform float uContrast;
      uniform float uSaturation;
      uniform vec3 uKeyDir;
      uniform vec3 uGlowColor;
      uniform float uGlowStrength;
      varying vec2 vUv;
      varying vec3 vWorldDir;
      void main() {
        vec3 col = uTint;
        if (uHasMap > 0.5) {
          vec3 s = texture2D(uMap, vUv).rgb * uTint;
          float lum = dot(s, vec3(0.2126, 0.7152, 0.0722));
          s = mix(vec3(lum), s, uSaturation);
          col = pow(max(s, vec3(0.0)), vec3(uContrast));
        }
        // Fast Mie sun/moon horizon bloom without expensive pow()
        vec3 dir = normalize(vWorldDir);
        float sunDot = max(dot(dir, uKeyDir), 0.0);
        float sd2 = sunDot * sunDot;
        float sd4 = sd2 * sd2;
        float sd8 = sd4 * sd4;
        float horizonMask = 1.0 - smoothstep(0.0, 0.72, abs(dir.y));
        float halo = sd8 * sd2 * 0.65 + sd2 * sunDot * horizonMask * 0.35;
        col += uGlowColor * (halo * uGlowStrength);
        gl_FragColor = vec4(clamp(col, 0.0, 1.0), 1.0);
      }
    `,
    side: THREE.BackSide,
    depthWrite: false,
    fog: false,
  });
}

/**
 * Silky-smooth volumetric flashlight air beam shaft (1 additive draw call, ZERO hard edges or lines!).
 * Fades softly to 0 at grazing silhouette edges (`ndv^2.2`) AND near/far ends.
 */
export function createVolumetricShaftMaterial(): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: {
      uColor: { value: new THREE.Color(0xfff1d6) },
      uOpacity: { value: 0.14 },
    },
    vertexShader: /* glsl */ `
      varying vec2 vUv;
      varying vec3 vNormalV;
      varying vec3 vViewDir;
      void main() {
        vUv = uv;
        vec4 mv = modelViewMatrix * vec4(position, 1.0);
        vNormalV = normalize(normalMatrix * normal);
        vViewDir = normalize(-mv.xyz);
        gl_Position = projectionMatrix * mv;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform vec3 uColor;
      uniform float uOpacity;
      varying vec2 vUv;
      varying vec3 vNormalV;
      varying vec3 vViewDir;
      void main() {
        // vUv.y = 1 at narrow emitter origin, 0 at wide far end
        float along = vUv.y;
        float distFade = smoothstep(0.0, 0.58, along);
        float emitterSoft = smoothstep(1.0, 0.84, along);
        float edge = pow(abs(dot(normalize(vNormalV), normalize(vViewDir))), 2.15);
        float a = distFade * emitterSoft * edge * uOpacity;
        if (a < 0.002) discard;
        gl_FragColor = vec4(uColor, a);
      }
    `,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    side: THREE.FrontSide,
    fog: false,
  });
}

/**
 * Razor-fast realistic Fresnel glass shader replacing expensive MeshPhysicalMaterial(clearcoat: 1.0).
 */
export function createFastGlassShaderMaterial(): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: {
      uColor: { value: new THREE.Color(0x9fdce8) },
      uLightDir: { value: new THREE.Vector3(36, 18, -42).normalize() },
      uOpacity: { value: 0.28 },
    },
    vertexShader: /* glsl */ `
      varying vec3 vNormalW;
      varying vec3 vWorldPos;
      varying vec2 vUv;
      void main() {
        vUv = uv;
        vec4 wp = modelMatrix * vec4(position, 1.0);
        vWorldPos = wp.xyz;
        vNormalW = normalize(mat3(modelMatrix) * normal);
        gl_Position = projectionMatrix * viewMatrix * wp;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform vec3 uColor;
      uniform vec3 uLightDir;
      uniform float uOpacity;
      varying vec3 vNormalW;
      varying vec3 vWorldPos;
      varying vec2 vUv;
      void main() {
        vec3 n = normalize(vNormalW);
        vec3 v = normalize(cameraPosition - vWorldPos);
        float ndv = abs(dot(n, v));
        float fresnel = pow(1.0 - ndv, 2.8);

        vec3 h = normalize(uLightDir + v);
        float spec = pow(max(abs(dot(n, h)), 0.0), 48.0) * 0.85;
        float streak = smoothstep(0.06, 0.0, abs((vUv.x + vUv.y * 0.65) - 0.82)) * 0.14;

        float edge = max(
          smoothstep(0.04, 0.0, min(vUv.x, 1.0 - vUv.x)),
          smoothstep(0.04, 0.0, min(vUv.y, 1.0 - vUv.y))
        ) * 0.35;

        vec3 col = uColor * (0.55 + fresnel * 0.9 + edge) + vec3(1.0, 0.96, 0.9) * (spec + streak);
        float alpha = clamp(uOpacity + fresnel * 0.34 + spec * 0.55 + edge * 0.4, 0.0, 0.9);
        gl_FragColor = vec4(col, alpha);
      }
    `,
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
  });
}

/**
 * Inject crisp filmic contrast, saturation punch & highlight roll-off into MeshStandardMaterial
 * via onBeforeCompile (zero extra texture fetches, sharp AAA tone separation!).
 */
export function applyCrispShaderGrade(
  mat: THREE.MeshStandardMaterial,
  contrast = 1.12,
  saturation = 1.14
): void {
  const key = `crisp_v2_${contrast.toFixed(2)}_${saturation.toFixed(2)}`;
  mat.customProgramCacheKey = () => key;
  mat.onBeforeCompile = (shader) => {
    shader.fragmentShader = shader.fragmentShader.replace(
      '#include <tonemapping_fragment>',
      /* glsl */ `
      {
        // Soft highlight roll-off stops bright flashlight beams from blowing out to flat white
        gl_FragColor.rgb = gl_FragColor.rgb / (vec3(1.0) + max(gl_FragColor.rgb - vec3(0.60), vec3(0.0)) * 0.82);
        // Subtle crisp Fresnel edge catchlight for unmistakable 3D silhouette read
        vec3 _crN = normalize(normal);
        vec3 _crV = normalize(vViewPosition);
        float _crF = pow(1.0 - max(dot(_crN, _crV), 0.0), 3.6);
        float _crLit = clamp(dot(gl_FragColor.rgb, vec3(0.3, 0.59, 0.11)) * 1.9 + 0.08, 0.08, 1.0);
        gl_FragColor.rgb += gl_FragColor.rgb * (_crF * 0.24 * _crLit);
        float _crispLum = dot(gl_FragColor.rgb, vec3(0.2126, 0.7152, 0.0722));
        gl_FragColor.rgb = mix(vec3(_crispLum), gl_FragColor.rgb, ${saturation.toFixed(3)});
        gl_FragColor.rgb = pow(max(gl_FragColor.rgb, vec3(0.0)), vec3(${contrast.toFixed(3)}));
      }
      #include <tonemapping_fragment>
      `
    );
  };
  mat.needsUpdate = true;
}

/**
 * Lightweight fake-RTX metallic rim & sky-bounce shader grade for hero guns, steel plates & oil drums.
 */
export function applyAAAMetalShaderGrade(
  mat: THREE.MeshStandardMaterial,
  contrast = 1.14,
  saturation = 1.14,
  rimBoost = 0.28
): void {
  const key = `aaametal_${contrast.toFixed(2)}_${saturation.toFixed(2)}_${rimBoost.toFixed(2)}`;
  mat.customProgramCacheKey = () => key;
  mat.onBeforeCompile = (shader) => {
    shader.fragmentShader = shader.fragmentShader.replace(
      '#include <tonemapping_fragment>',
      /* glsl */ `
      {
        vec3 _amN = normalize(normal);
        vec3 _amV = normalize(vViewPosition);
        float _amNdv = max(dot(_amN, _amV), 0.0);
        float _amFres = pow(1.0 - _amNdv, 3.0);
        float _amLit = clamp(dot(gl_FragColor.rgb, vec3(0.3, 0.59, 0.11)) * 2.1 + 0.16, 0.16, 1.0);
        gl_FragColor.rgb += vec3(0.84, 0.90, 0.98) * (_amFres * ${rimBoost.toFixed(3)} * _amLit);
        gl_FragColor.rgb = gl_FragColor.rgb / (vec3(1.0) + max(gl_FragColor.rgb - vec3(0.68), vec3(0.0)) * 0.72);
        float _amLum = dot(gl_FragColor.rgb, vec3(0.2126, 0.7152, 0.0722));
        gl_FragColor.rgb = mix(vec3(_amLum), gl_FragColor.rgb, ${saturation.toFixed(3)});
        gl_FragColor.rgb = pow(max(gl_FragColor.rgb, vec3(0.0)), vec3(${contrast.toFixed(3)}));
      }
      #include <tonemapping_fragment>
      `
    );
  };
  mat.needsUpdate = true;
}

/**
 * Sharp permanent wet-film shader grade for zombies (glistening moist skin & soaked clothes
 * with subtle warm subsurface bounce & anti-whiteout highlight roll-off).
 */
export function applyZombieWetShaderGrade(
  mat: THREE.MeshStandardMaterial,
  contrast = 1.16,
  saturation = 1.24,
  rimBoost = 0.16
): void {
  const key = `zombiewet_v3_${contrast.toFixed(2)}_${saturation.toFixed(2)}_${rimBoost.toFixed(2)}`;
  mat.customProgramCacheKey = () => key;
  mat.onBeforeCompile = (shader) => {
    shader.fragmentShader = shader.fragmentShader.replace(
      '#include <tonemapping_fragment>',
      /* glsl */ `
      {
        vec3 _wzN = normalize(normal);
        vec3 _wzV = normalize(vViewPosition);
        float _wzNdv = max(dot(_wzN, _wzV), 0.0);
        float _wzF = 1.0 - _wzNdv;
        float _wzFres = _wzF * _wzF * _wzF;
        float _wzLit = clamp(dot(gl_FragColor.rgb, vec3(0.3, 0.59, 0.11)) * 2.2 + 0.16, 0.16, 1.0);
        // Subtle realistic moist sky-film Fresnel edge + warm flesh undertone (dialed back from glossy plastic)
        gl_FragColor.rgb += mix(vec3(0.76, 0.85, 0.94), vec3(0.92, 0.66, 0.60), 0.22) * (_wzFres * ${rimBoost.toFixed(3)} * _wzLit);
        // Soft highlight roll-off prevents blowout while keeping wounds, stitching & fabric grain crisp
        gl_FragColor.rgb = gl_FragColor.rgb / (vec3(1.0) + max(gl_FragColor.rgb - vec3(0.58), vec3(0.0)) * 0.90);
        float _crispLum = dot(gl_FragColor.rgb, vec3(0.2126, 0.7152, 0.0722));
        gl_FragColor.rgb = mix(vec3(_crispLum), gl_FragColor.rgb, ${saturation.toFixed(3)});
        gl_FragColor.rgb = pow(max(gl_FragColor.rgb, vec3(0.0)), vec3(${contrast.toFixed(3)}));
      }
      #include <tonemapping_fragment>
      `
    );
  };
  mat.needsUpdate = true;
}

/**
 * Ultra-lightweight AAA gunsmith shader grade for hero first-person weapons (AK-74M):
 * - Pure-ALU tangent-space brushed steel grain & polymer micro-stipple (zero extra textures!)
 * - Metal-weighted micro-roughness sharpening for crisp elongated receiver/barrel HDR reflections
 * - Bevel Fresnel rim catchlight + anti-whiteout highlight roll-off across Pagi/Siang/Sore/Malam
 */
export function applyWeaponRealismShaderGrade(
  mat: THREE.MeshStandardMaterial,
  contrast = 1.13,
  saturation = 1.14
): void {
  const key = `weapon_aaa_v1_${contrast.toFixed(2)}_${saturation.toFixed(2)}`;
  mat.customProgramCacheKey = () => key;
  mat.onBeforeCompile = (shader) => {
    shader.fragmentShader = shader.fragmentShader.replace(
      '#include <common>',
      /* glsl */ `
      #include <common>
      float _wHash(vec2 p) {
        return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453);
      }
      `
    );

    shader.fragmentShader = shader.fragmentShader.replace(
      '#include <roughnessmap_fragment>',
      /* glsl */ `
      #include <roughnessmap_fragment>
      {
        float _wGrain = 0.0;
        #ifdef USE_MAP
          _wGrain = (_wHash(floor(vMapUv * 680.0)) - 0.5) * 0.055;
        #endif
        roughnessFactor = clamp(roughnessFactor + _wGrain, 0.14, 0.94);
      }
      `
    );

    shader.fragmentShader = shader.fragmentShader.replace(
      '#include <metalnessmap_fragment>',
      /* glsl */ `
      #include <metalnessmap_fragment>
      // Sharpen machined steel reflection clarity while keeping polymer furniture richly satin-matte
      roughnessFactor = mix(roughnessFactor, clamp(roughnessFactor * 0.78, 0.13, 0.86), metalnessFactor);
      `
    );

    shader.fragmentShader = shader.fragmentShader.replace(
      '#include <normal_fragment_maps>',
      /* glsl */ `
      #ifdef USE_NORMALMAP_OBJECTSPACE
        normal = texture2D( normalMap, vNormalMapUv ).xyz * 2.0 - 1.0;
        #ifdef FLIP_SIDED
          normal = - normal;
        #endif
        #ifdef DOUBLE_SIDED
          normal = normal * faceDirection;
        #endif
        normal = normalize( normalMatrix * normal );
      #elif defined( USE_NORMALMAP_TANGENTSPACE )
        vec3 mapN = texture2D( normalMap, vNormalMapUv ).xyz * 2.0 - 1.0;
        #if defined( USE_PACKED_NORMALMAP )
          mapN = vec3( mapN.xy, sqrt( saturate( 1.0 - dot( mapN.xy, mapN.xy ) ) ) );
        #endif
        // Subtle machined brushed-steel directional micro-grain + polymer grip stipple (0 texture fetches!)
        float _wgX = sin(vNormalMapUv.x * 920.0 + vNormalMapUv.y * 140.0);
        float _wgY = sin(vNormalMapUv.y * 340.0 - vNormalMapUv.x * 80.0);
        float _wMicroAmp = mix(0.055, 0.036, metalnessFactor);
        mapN.xy = mapN.xy * normalScale + vec2(_wgX * 0.65, _wgY) * _wMicroAmp;
        normal = normalize( tbn * mapN );
      #elif defined( USE_BUMPMAP )
        normal = perturbNormalArb( - vViewPosition, normal, dHdxy_fwd(), faceDirection );
      #endif
      `
    );

    shader.fragmentShader = shader.fragmentShader.replace(
      '#include <tonemapping_fragment>',
      /* glsl */ `
      {
        vec3 _wmN = normalize(normal);
        vec3 _wmV = normalize(vViewPosition);
        float _wmNdv = max(dot(_wmN, _wmV), 0.0);
        float _wmFres = pow(1.0 - _wmNdv, 2.8);
        float _wmLit = clamp(dot(gl_FragColor.rgb, vec3(0.3, 0.59, 0.11)) * 2.2 + 0.14, 0.14, 1.0);
        float _wmMetalBoost = 0.12 + 0.30 * metalnessFactor;
        // Sharp cool sky-reflecting bevel rim along receiver rails, dust cover ribs & sights
        gl_FragColor.rgb += vec3(0.84, 0.91, 1.0) * (_wmFres * _wmMetalBoost * _wmLit);
        // Anti-whiteout filmic highlight compression keeps muzzle flash & midday sun crisp
        gl_FragColor.rgb = gl_FragColor.rgb / (vec3(1.0) + max(gl_FragColor.rgb - vec3(0.70), vec3(0.0)) * 0.68);
        float _wmLum = dot(gl_FragColor.rgb, vec3(0.2126, 0.7152, 0.0722));
        gl_FragColor.rgb = mix(vec3(_wmLum), gl_FragColor.rgb, ${saturation.toFixed(3)});
        gl_FragColor.rgb = pow(max(gl_FragColor.rgb, vec3(0.0)), vec3(${contrast.toFixed(3)}));
      }
      #include <tonemapping_fragment>
      `
    );
  };
  mat.needsUpdate = true;
}

/**
 * Ultra-lightweight AAA first-person hands/arms/glove/watch shader grade:
 * - Zero extra textures: classifies bare human skin, black leather gloves/strap, and steel watch case
 *   directly from linear diffuseColor.rgb
 * - Skin: smooth fine procedural micro-pores + gentle forearm grain, warm peach-rose SSS wrap glow,
 *   delicate natural skin oil sheen & soft sky-bounce Fresnel (zero plastic/chalk look!)
 * - Gloves: pebbled leather micro-grain & stitched edge cool-sky Fresnel
 * - Watch: brushed stainless steel case reflections while keeping the bright ivory dial crisp & legible
 */
export function applyFPSSkinGloveShaderGrade(mat: THREE.MeshStandardMaterial): void {
  mat.customProgramCacheKey = () => 'fps_skin_glove_watch_v1';
  mat.onBeforeCompile = (shader) => {
    shader.fragmentShader = shader.fragmentShader.replace(
      '#include <common>',
      /* glsl */ `
      #include <common>
      float _skHash(vec2 p) {
        return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453);
      }
      float _skSmoothNoise(vec2 p) {
        vec2 i = floor(p);
        vec2 f = fract(p);
        f = f * f * (3.0 - 2.0 * f);
        float a = _skHash(i);
        float b = _skHash(i + vec2(1.0, 0.0));
        float c = _skHash(i + vec2(0.0, 1.0));
        float d = _skHash(i + vec2(1.0, 1.0));
        return mix(mix(a, b, f.x), mix(c, d, f.x), f.y);
      }
      `
    );

    shader.fragmentShader = shader.fragmentShader.replace(
      '#include <map_fragment>',
      /* glsl */ `
      #include <map_fragment>
      float _fpsSkLum = dot(diffuseColor.rgb, vec3(0.2126, 0.7152, 0.0722));
      float _fpsMaxC = max(diffuseColor.r, max(diffuseColor.g, diffuseColor.b));
      float _fpsMinC = min(diffuseColor.r, min(diffuseColor.g, diffuseColor.b));
      float _fpsSat = _fpsMaxC - _fpsMinC;
      // Clean color-space separation matching AK74M arm atlas (skin vs silver watch vs dark leather gloves)
      float _fpsSkMask = smoothstep(0.085, 0.145, diffuseColor.r) *
                         smoothstep(0.032, 0.075, diffuseColor.r - diffuseColor.b) *
                         smoothstep(-0.005, 0.025, diffuseColor.r - diffuseColor.g);
      float _fpsWtMask = (1.0 - _fpsSkMask) *
                         smoothstep(0.15, 0.25, _fpsSkLum) *
                         (1.0 - smoothstep(0.045, 0.095, _fpsSat));
      float _fpsGlMask = clamp(1.0 - _fpsSkMask - _fpsWtMask, 0.0, 1.0);
      `
    );

    shader.fragmentShader = shader.fragmentShader.replace(
      '#include <roughnessmap_fragment>',
      /* glsl */ `
      #include <roughnessmap_fragment>
      {
        float _skPoreR = 0.0;
        #ifdef USE_MAP
          _skPoreR = (_skSmoothNoise(vMapUv * 290.0) - 0.5) * 0.08;
        #endif
        // Skin: natural soft sheen (0.41); Leather gloves: tactile matte-satin (0.60); Watch: crisp steel (0.18)
        float _targetR = _fpsSkMask * (0.41 + _skPoreR) +
                         _fpsGlMask * (0.60 + _skPoreR * 0.75) +
                         _fpsWtMask * 0.18;
        roughnessFactor = clamp(_targetR, 0.14, 0.90);
      }
      `
    );

    shader.fragmentShader = shader.fragmentShader.replace(
      '#include <metalnessmap_fragment>',
      /* glsl */ `
      #include <metalnessmap_fragment>
      // Elevate mid-grey steel watch case/buckle to true metal while keeping bright ivory dial readable!
      float _wtSteelMask = _fpsWtMask * (1.0 - smoothstep(0.45, 0.72, _fpsSkLum));
      metalnessFactor = clamp(_wtSteelMask * 0.86 + _fpsGlMask * 0.03, 0.0, 0.90);
      `
    );

    shader.fragmentShader = shader.fragmentShader.replace(
      '#include <normal_fragment_maps>',
      /* glsl */ `
      #ifdef USE_NORMALMAP_OBJECTSPACE
        normal = texture2D( normalMap, vNormalMapUv ).xyz * 2.0 - 1.0;
        #ifdef FLIP_SIDED
          normal = - normal;
        #endif
        #ifdef DOUBLE_SIDED
          normal = normal * faceDirection;
        #endif
        normal = normalize( normalMatrix * normal );
      #elif defined( USE_NORMALMAP_TANGENTSPACE )
        vec3 mapN = texture2D( normalMap, vNormalMapUv ).xyz * 2.0 - 1.0;
        #if defined( USE_PACKED_NORMALMAP )
          mapN = vec3( mapN.xy, sqrt( saturate( 1.0 - dot( mapN.xy, mapN.xy ) ) ) );
        #endif
        mapN.xy *= normalScale;
        if (_fpsSkMask > 0.02) {
          // Fine silky human skin pores + subtle forearm crease directionality (halus tapi nyata!)
          vec2 _pUv = vNormalMapUv * 410.0;
          float _p0 = _skSmoothNoise(_pUv);
          float _pX = _skSmoothNoise(_pUv + vec2(0.45, 0.0));
          float _pY = _skSmoothNoise(_pUv + vec2(0.0, 0.45));
          // Second softer scale mimics tiny skin ridges / fine lines
          float _g0 = sin(vNormalMapUv.x * 165.0 + _p0 * 2.4) * cos(vNormalMapUv.y * 105.0 - _p0 * 1.6);
          vec2 _poreGrad = vec2(_p0 - _pX + _g0 * 0.09, _p0 - _pY - _g0 * 0.06);
          mapN.xy += _poreGrad * (0.24 * _fpsSkMask);
        } else if (_fpsGlMask > 0.02) {
          // Tactile pebbled tactical leather micro-grain
          vec2 _lUv = vNormalMapUv * 330.0;
          float _l0 = _skSmoothNoise(_lUv);
          float _lX = _skSmoothNoise(_lUv + vec2(0.42, 0.0));
          float _lY = _skSmoothNoise(_lUv + vec2(0.0, 0.42));
          mapN.xy += vec2(_l0 - _lX, _l0 - _lY) * (0.20 * _fpsGlMask);
        }
        normal = normalize( tbn * mapN );
      #elif defined( USE_BUMPMAP )
        normal = perturbNormalArb( - vViewPosition, normal, dHdxy_fwd(), faceDirection );
      #endif
      `
    );

    shader.fragmentShader = shader.fragmentShader.replace(
      '#include <tonemapping_fragment>',
      /* glsl */ `
      {
        vec3 _skN = normalize(normal);
        vec3 _skV = normalize(vViewPosition);
        float _skNdv = max(dot(_skN, _skV), 0.0);
        float _skLum = clamp(dot(gl_FragColor.rgb, vec3(0.2126, 0.7152, 0.0722)), 0.0, 2.0);
        float _skLit = clamp(_skLum * 2.0 + 0.12, 0.12, 1.0);

        if (_fpsSkMask > 0.01) {
          // Warm living subsurface scattering wrap right along the light-to-shadow terminator
          float _sssBand = smoothstep(0.04, 0.44, 1.0 - _skNdv) * smoothstep(0.04, 0.34, _skLum) * (1.0 - smoothstep(0.46, 0.95, _skLum));
          gl_FragColor.rgb += vec3(0.96, 0.36, 0.22) * (_sssBand * 0.14 * _fpsSkMask);
          // Delicate natural skin oil micro-rim & cool sky bounce
          float _skinRim = pow(1.0 - _skNdv, 3.2);
          gl_FragColor.rgb += mix(vec3(0.88, 0.90, 0.96), vec3(1.0, 0.78, 0.66), 0.55) * (_skinRim * 0.18 * _skLit * _fpsSkMask);
        }

        if (_fpsGlMask > 0.01) {
          // Subtle leather edge sheen lifts black gloves & stitching cleanly even in dark Malam
          float _glRim = pow(1.0 - _skNdv, 3.4);
          gl_FragColor.rgb += vec3(0.76, 0.84, 0.94) * (_glRim * 0.24 * _skLit * _fpsGlMask);
        }

        if (_fpsWtMask > 0.01) {
          // Crisp stainless steel & sapphire watch-glass Fresnel sparkle
          float _wtRim = pow(1.0 - _skNdv, 2.2);
          gl_FragColor.rgb += vec3(0.88, 0.94, 1.0) * (_wtRim * 0.40 * _skLit * _fpsWtMask);
        }

        // Smooth anti-whiteout highlight roll-off + rich natural skin/leather separation
        gl_FragColor.rgb = gl_FragColor.rgb / (vec3(1.0) + max(gl_FragColor.rgb - vec3(0.62), vec3(0.0)) * 0.82);
        float _endLum = dot(gl_FragColor.rgb, vec3(0.2126, 0.7152, 0.0722));
        float _satMix = mix(1.12, 1.19, _fpsSkMask);
        gl_FragColor.rgb = mix(vec3(_endLum), gl_FragColor.rgb, _satMix);
        gl_FragColor.rgb = pow(max(gl_FragColor.rgb, vec3(0.0)), vec3(1.08));
      }
      #include <tonemapping_fragment>
      `
    );
  };
  mat.needsUpdate = true;
}

/**
 * Lightweight woven ripstop fabric shader grade for first-person tactical sleeves:
 * - Zero extra textures: crisp tangent-space cross-weave micro-bump from vNormalMapUv
 * - Soft Charlie/velvet grazing microfiber rim sheen (matte real cloth, zero rubber glare!)
 */
export function applyTacticalFabricShaderGrade(mat: THREE.MeshStandardMaterial): void {
  mat.customProgramCacheKey = () => 'fps_tactical_fabric_v1';
  mat.onBeforeCompile = (shader) => {
    shader.fragmentShader = shader.fragmentShader.replace(
      '#include <normal_fragment_maps>',
      /* glsl */ `
      #ifdef USE_NORMALMAP_OBJECTSPACE
        normal = texture2D( normalMap, vNormalMapUv ).xyz * 2.0 - 1.0;
        #ifdef FLIP_SIDED
          normal = - normal;
        #endif
        #ifdef DOUBLE_SIDED
          normal = normal * faceDirection;
        #endif
        normal = normalize( normalMatrix * normal );
      #elif defined( USE_NORMALMAP_TANGENTSPACE )
        vec3 mapN = texture2D( normalMap, vNormalMapUv ).xyz * 2.0 - 1.0;
        #if defined( USE_PACKED_NORMALMAP )
          mapN = vec3( mapN.xy, sqrt( saturate( 1.0 - dot( mapN.xy, mapN.xy ) ) ) );
        #endif
        // Subtle woven cotton/ripstop cross-hatch threads (zero extra texture fetch!)
        float _fvX = sin(vNormalMapUv.x * 520.0);
        float _fvY = sin(vNormalMapUv.y * 520.0);
        mapN.xy = mapN.xy * normalScale + vec2(_fvX * 0.065, _fvY * 0.065);
        normal = normalize( tbn * mapN );
      #elif defined( USE_BUMPMAP )
        normal = perturbNormalArb( - vViewPosition, normal, dHdxy_fwd(), faceDirection );
      #endif
      `
    );

    shader.fragmentShader = shader.fragmentShader.replace(
      '#include <tonemapping_fragment>',
      /* glsl */ `
      {
        vec3 _fbN = normalize(normal);
        vec3 _fbV = normalize(vViewPosition);
        float _fbNdv = max(dot(_fbN, _fbV), 0.0);
        float _fbLit = clamp(dot(gl_FragColor.rgb, vec3(0.3, 0.59, 0.11)) * 2.2 + 0.10, 0.10, 1.0);
        // Soft microfiber velvet sheen on sleeve creases & silhouette edges
        float _velvet = pow(1.0 - _fbNdv, 3.2) * (0.20 + 0.08 * _fbNdv);
        gl_FragColor.rgb += vec3(0.84, 0.88, 0.94) * (_velvet * 0.24 * _fbLit);
        gl_FragColor.rgb = gl_FragColor.rgb / (vec3(1.0) + max(gl_FragColor.rgb - vec3(0.58), vec3(0.0)) * 0.86);
        float _fbLum = dot(gl_FragColor.rgb, vec3(0.2126, 0.7152, 0.0722));
        gl_FragColor.rgb = mix(vec3(_fbLum), gl_FragColor.rgb, 1.12);
        gl_FragColor.rgb = pow(max(gl_FragColor.rgb, vec3(0.0)), vec3(1.10));
      }
      #include <tonemapping_fragment>
      `
    );
  };
  mat.needsUpdate = true;
}
