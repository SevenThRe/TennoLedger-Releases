import {useEffect,useRef,useState,type PointerEvent as ReactPointerEvent} from 'react';
import * as THREE from 'three';
import {
  computeCursorZoomPan,
  computePlanetFocusPose3D,
  STAR_CHART_3D_OVERVIEW,
  STAR_CHART_ORBIT_RADII_3D,
  STAR_CHART_PAN_LIMIT_X,
  STAR_CHART_PAN_LIMIT_Z,
  STAR_CHART_PLANET_BY_KEY,
  STAR_CHART_PLANETS,
  STAR_CHART_RADIAL_ANGLES,
  type Camera3DPose,
  type PlanetMapNode3D,
  type PlanetNodeMap3D,
  type StarChartPlanetDef,
} from './starChartModel';

export type PlanetBadgeSummary = {
  remaining: number;
  total: number;
  allChecked: boolean;
  hasLiveFissure?: boolean;
  hasLiveInvasion?: boolean;
};

type Props = {
  en: boolean;
  reducedMotion: boolean;
  activePlanetKey: string | null;
  selectedNodeId: string | null;
  inspectorPinned: boolean;
  planetNodeMap: PlanetNodeMap3D | null;
  planetBadges: ReadonlyMap<string, PlanetBadgeSummary>;
  onSelectPlanet: (planetKey: string) => void;
  onExitPlanet: () => void;
  onHoverPlanet: (planetKey: string | null, clientX: number, clientY: number) => void;
  onSelectNode: (nodeId: string | null) => void;
  onHoverNode: (node: PlanetMapNode3D | null, screenX: number, screenY: number) => void;
  formatNodeLabel: (node: PlanetMapNode3D, planetLabel: string) => string;
  zoomCommandRef?: React.MutableRefObject<((action: 'in' | 'out' | 'reset') => void) | null>;
};

// Procedural radial glow texture for Sol & flare streaks
function makeSolGlowTexture(wide: boolean): THREE.CanvasTexture {
  const w = wide ? 512 : 256;
  const h = wide ? 64 : 256;
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d')!;
  if (wide) {
    const grad = ctx.createLinearGradient(0, h / 2, w, h / 2);
    grad.addColorStop(0, 'rgba(248, 190, 96, 0)');
    grad.addColorStop(0.28, 'rgba(248, 198, 114, 0.25)');
    grad.addColorStop(0.45, 'rgba(255, 232, 174, 0.72)');
    grad.addColorStop(0.5, 'rgba(255, 252, 240, 1)');
    grad.addColorStop(0.55, 'rgba(255, 232, 174, 0.72)');
    grad.addColorStop(0.72, 'rgba(248, 198, 114, 0.25)');
    grad.addColorStop(1, 'rgba(248, 190, 96, 0)');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, w, h);
    // Vertical soft falloff
    ctx.globalCompositeOperation = 'destination-in';
    const vgrad = ctx.createLinearGradient(0, 0, 0, h);
    vgrad.addColorStop(0, 'rgba(0,0,0,0)');
    vgrad.addColorStop(0.42, 'rgba(0,0,0,0.85)');
    vgrad.addColorStop(0.5, 'rgba(0,0,0,1)');
    vgrad.addColorStop(0.58, 'rgba(0,0,0,0.85)');
    vgrad.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = vgrad;
    ctx.fillRect(0, 0, w, h);
  } else {
    const grad = ctx.createRadialGradient(w / 2, h / 2, 0, w / 2, h / 2, w / 2);
    grad.addColorStop(0, 'rgba(255, 252, 236, 1)');
    grad.addColorStop(0.14, 'rgba(255, 214, 132, 0.92)');
    grad.addColorStop(0.38, 'rgba(218, 136, 54, 0.36)');
    grad.addColorStop(0.72, 'rgba(156, 80, 24, 0.08)');
    grad.addColorStop(1, 'rgba(120, 60, 16, 0)');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, w, h);
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

// Procedural translucent planetary ring texture (Saturn golden Cassini gap OR Uranus pale-cyan bands)
function makePlanetaryRingTexture(kind: 'saturn' | 'uranus'): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 16;
  const ctx = canvas.getContext('2d')!;
  const grad = ctx.createLinearGradient(0, 0, 512, 0);
  if (kind === 'saturn') {
    grad.addColorStop(0.0, 'rgba(210, 185, 145, 0)');
    grad.addColorStop(0.12, 'rgba(214, 186, 138, 0.48)');
    grad.addColorStop(0.28, 'rgba(240, 214, 166, 0.82)');
    grad.addColorStop(0.48, 'rgba(224, 192, 140, 0.65)');
    grad.addColorStop(0.56, 'rgba(90, 72, 48, 0.08)'); // Cassini division
    grad.addColorStop(0.62, 'rgba(232, 206, 160, 0.72)');
    grad.addColorStop(0.84, 'rgba(202, 174, 132, 0.42)');
    grad.addColorStop(1.0, 'rgba(190, 162, 124, 0)');
  } else {
    grad.addColorStop(0.0, 'rgba(145, 224, 248, 0)');
    grad.addColorStop(0.2, 'rgba(162, 232, 252, 0.52)');
    grad.addColorStop(0.45, 'rgba(198, 244, 255, 0.78)');
    grad.addColorStop(0.62, 'rgba(140, 216, 244, 0.22)');
    grad.addColorStop(0.78, 'rgba(176, 238, 255, 0.62)');
    grad.addColorStop(1.0, 'rgba(145, 224, 248, 0)');
  }
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 512, 16);
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

// Soft interior atmospheric scatter shader (no harsh cartoon outline ring!)
function makeAtmosphereMaterial(hexColor: string, intensity: number): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: {
      uColor: { value: new THREE.Color(hexColor) },
      uIntensity: { value: intensity },
      uOpacity: { value: 1.0 },
    },
    vertexShader: `
      varying vec3 vNormal;
      varying vec3 vViewPos;
      void main() {
        vNormal = normalize(normalMatrix * normal);
        vec4 mvPosition = modelViewMatrix * vec4(position, 1.0);
        vViewPos = -mvPosition.xyz;
        gl_Position = projectionMatrix * mvPosition;
      }
    `,
    fragmentShader: `
      uniform vec3 uColor;
      uniform float uIntensity;
      uniform float uOpacity;
      varying vec3 vNormal;
      varying vec3 vViewPos;
      void main() {
        vec3 viewDir = normalize(vViewPos);
        float ndv = max(0.0, dot(viewDir, normalize(vNormal)));
        float rim = 1.0 - ndv;
        // Soft edge fade prevents a hard circular stroke around the sphere silhouette
        float edgeFade = smoothstep(0.0, 0.24, ndv);
        float glow = pow(rim, 3.4) * edgeFade * uIntensity * uOpacity;
        gl_FragColor = vec4(uColor, glow);
      }
    `,
    transparent: true,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    side: THREE.FrontSide,
  });
}

function createRingGeometryUV(innerR: number, outerR: number, segments = 72): THREE.RingGeometry {
  const geo = new THREE.RingGeometry(innerR, outerR, segments);
  const pos = geo.attributes.position;
  const uv = geo.attributes.uv;
  const v3 = new THREE.Vector3();
  for (let i = 0; i < pos.count; i++) {
    v3.fromBufferAttribute(pos, i);
    const r = v3.length();
    const u = (r - innerR) / Math.max(0.001, outerR - innerR);
    uv.setXY(i, u, 0.5);
  }
  return geo;
}

type PlanetObjectBundle = {
  def: StarChartPlanetDef;
  group: THREE.Group;
  spinMesh: THREE.Object3D;
  cloudMesh?: THREE.Mesh;
  atmoMat?: THREE.ShaderMaterial;
  hitMesh: THREE.Mesh;
  fadeMaterials: THREE.Material[];
};

export default function StarChart3DCanvas({
  en,
  reducedMotion,
  activePlanetKey,
  selectedNodeId,
  inspectorPinned,
  planetNodeMap,
  planetBadges,
  onSelectPlanet,
  onExitPlanet,
  onHoverPlanet,
  onSelectNode,
  onHoverNode,
  formatNodeLabel,
  zoomCommandRef,
}: Props) {
  const viewportRef = useRef<HTMLDivElement | null>(null);
  const mountRef = useRef<HTMLDivElement | null>(null);
  const backdropRef = useRef<HTMLDivElement | null>(null);
  const planetLabelRefs = useRef<Map<string, HTMLButtonElement>>(new Map());
  const nodeLabelRefs = useRef<Map<string, HTMLButtonElement>>(new Map());
  const headingRef = useRef<HTMLDivElement | null>(null);
  const hoverRingRef = useRef<HTMLDivElement | null>(null);
  const hoveredPlanetTagRef = useRef<string | null>(null);

  const [hoveredPlanetLocal, setHoveredPlanetLocal] = useState<string | null>(null);

  // Refs synced with latest React props so the 60fps Three.js loop never tears down on prop updates
  const propsRef = useRef({
    activePlanetKey,
    inspectorPinned,
    reducedMotion,
    planetNodeMap,
    onSelectPlanet,
    onExitPlanet,
    onHoverPlanet,
  });
  propsRef.current = {
    activePlanetKey,
    inspectorPinned,
    reducedMotion,
    planetNodeMap,
    onSelectPlanet,
    onExitPlanet,
    onHoverPlanet,
  };

  // Interactive camera state (managed smoothly inside Three.js rAF loop)
  const camStateRef = useRef({
    pos: new THREE.Vector3(
      STAR_CHART_3D_OVERVIEW.camX,
      STAR_CHART_3D_OVERVIEW.camY,
      STAR_CHART_3D_OVERVIEW.camZ,
    ),
    look: new THREE.Vector3(
      STAR_CHART_3D_OVERVIEW.lookX,
      STAR_CHART_3D_OVERVIEW.lookY,
      STAR_CHART_3D_OVERVIEW.lookZ,
    ),
    renderedPos: new THREE.Vector3(
      STAR_CHART_3D_OVERVIEW.camX,
      STAR_CHART_3D_OVERVIEW.camY,
      STAR_CHART_3D_OVERVIEW.camZ,
    ),
    renderedLook: new THREE.Vector3(
      STAR_CHART_3D_OVERVIEW.lookX,
      STAR_CHART_3D_OVERVIEW.lookY,
      STAR_CHART_3D_OVERVIEW.lookZ,
    ),
    fromPos: new THREE.Vector3(
      STAR_CHART_3D_OVERVIEW.camX,
      STAR_CHART_3D_OVERVIEW.camY,
      STAR_CHART_3D_OVERVIEW.camZ,
    ),
    fromLook: new THREE.Vector3(
      STAR_CHART_3D_OVERVIEW.lookX,
      STAR_CHART_3D_OVERVIEW.lookY,
      STAR_CHART_3D_OVERVIEW.lookZ,
    ),
    targetPos: new THREE.Vector3(
      STAR_CHART_3D_OVERVIEW.camX,
      STAR_CHART_3D_OVERVIEW.camY,
      STAR_CHART_3D_OVERVIEW.camZ,
    ),
    targetLook: new THREE.Vector3(
      STAR_CHART_3D_OVERVIEW.lookX,
      STAR_CHART_3D_OVERVIEW.lookY,
      STAR_CHART_3D_OVERVIEW.lookZ,
    ),
    animProgress: 1,
    zoomMult: 1,
    targetZoomMult: 1,
    panX: 0,
    targetPanX: 0,
    panZ: 0,
    targetPanZ: 0,
    orbitYaw: 0,
    orbitPitch: 0,
  });

  const dragRef = useRef<{
    pointerId: number;
    startX: number;
    startY: number;
    startPanX: number;
    startPanZ: number;
    startYaw: number;
    startPitch: number;
    moved: boolean;
  } | null>(null);
  const suppressClickRef = useRef(false);
  const prevPlanetKeyRef = useRef<string | null>(activePlanetKey);
  const hoveredPlanetKeyRef = useRef<string | null>(null);
  const [webglError, setWebglError] = useState<'unsupported' | 'context-lost' | null>(null);

  // Trigger smooth 3D camera flight whenever activePlanetKey or inspectorPinned changes
  useEffect(() => {
    const cs = camStateRef.current;
    const planetChanged = prevPlanetKeyRef.current !== activePlanetKey;
    prevPlanetKeyRef.current = activePlanetKey;
    cs.fromPos.copy(cs.renderedPos);
    cs.fromLook.copy(cs.renderedLook);
    cs.pos.copy(cs.renderedPos);
    cs.look.copy(cs.renderedLook);
    if (planetChanged) {
      dragRef.current = null;
      suppressClickRef.current = false;
      cs.zoomMult = 1;
      cs.targetZoomMult = 1;
      cs.panX = 0;
      cs.targetPanX = 0;
      cs.panZ = 0;
      cs.targetPanZ = 0;
      cs.orbitYaw = 0;
      cs.orbitPitch = 0;
      if (activePlanetKey) {
        hoveredPlanetTagRef.current = null;
        hoveredPlanetKeyRef.current = null;
      }
      if (viewportRef.current) {
        viewportRef.current.dataset.camZoom = '1.000';
        viewportRef.current.dataset.camPan = '0.00,0.00';
      }
    }

    let pose: Camera3DPose;
    if (activePlanetKey) {
      const def = STAR_CHART_PLANET_BY_KEY.get(activePlanetKey);
      pose = def
        ? computePlanetFocusPose3D(def, inspectorPinned)
        : {
            camX: STAR_CHART_3D_OVERVIEW.camX,
            camY: STAR_CHART_3D_OVERVIEW.camY,
            camZ: STAR_CHART_3D_OVERVIEW.camZ,
            lookX: STAR_CHART_3D_OVERVIEW.lookX,
            lookY: STAR_CHART_3D_OVERVIEW.lookY,
            lookZ: STAR_CHART_3D_OVERVIEW.lookZ,
          };
    } else {
      pose = {
        camX: STAR_CHART_3D_OVERVIEW.camX,
        camY: STAR_CHART_3D_OVERVIEW.camY,
        camZ: STAR_CHART_3D_OVERVIEW.camZ,
        lookX: STAR_CHART_3D_OVERVIEW.lookX,
        lookY: STAR_CHART_3D_OVERVIEW.lookY,
        lookZ: STAR_CHART_3D_OVERVIEW.lookZ,
      };
    }

    cs.targetPos.set(pose.camX, pose.camY, pose.camZ);
    cs.targetLook.set(pose.lookX, pose.lookY, pose.lookZ);
    cs.animProgress = reducedMotion ? 1 : 0;
    if (reducedMotion) {
      cs.pos.copy(cs.targetPos);
      cs.look.copy(cs.targetLook);
    }
  }, [activePlanetKey, inspectorPinned, reducedMotion]);

  // Ref holding the 3D scene group for curved white planet node paths
  const nodeLinesGroupRef = useRef<THREE.Group | null>(null);

  const rebuildNodeLines = (
    group: THREE.Group | null,
    planetKey: string | null,
    nodeMap: PlanetNodeMap3D | null,
  ) => {
    if (!group) return;

    while (group.children.length > 0) {
      const child = group.children[0] as THREE.Line;
      child.geometry.dispose();
      if (Array.isArray(child.material)) child.material.forEach(m => m.dispose());
      else child.material.dispose();
      group.remove(child);
    }

    if (!planetKey || !nodeMap) return;
    const planetDef = STAR_CHART_PLANET_BY_KEY.get(planetKey);
    if (!planetDef) return;

    group.position.set(planetDef.x, planetDef.y, planetDef.z);
    const r = planetDef.radius3d;
    const nodeById = new Map(nodeMap.nodes.map(n => [n.id, n]));

    for (const edge of nodeMap.edges) {
      const a = nodeById.get(edge.from);
      const b = nodeById.get(edge.to);
      if (!a || !b) continue;
      const p0 = new THREE.Vector3(a.lx * r, a.ly * r, a.lz * r);
      const p2 = new THREE.Vector3(b.lx * r, b.ly * r, b.lz * r);
      const mid = p0.clone().add(p2).multiplyScalar(0.5);
      // Lift midpoint slightly along sphere normal so curves hug the 3D globe seamlessly!
      const liftR = edge.junction ? Math.max(mid.length(), r * 1.24) : Math.max(mid.length() * 1.07, r * 1.09);
      if (mid.lengthSq() > 0.0001) {
        mid.normalize().multiplyScalar(liftR);
      }
      const curve = new THREE.QuadraticBezierCurve3(p0, mid, p2);
      const pts = curve.getPoints(20);
      const geo = new THREE.BufferGeometry().setFromPoints(pts);
      const mat = new THREE.LineBasicMaterial({
        color: edge.active ? 0x6cebff : 0xeef6fc,
        transparent: true,
        opacity: edge.active ? 0.85 : edge.junction ? 0.56 : 0.62,
        depthWrite: false,
      });
      group.add(new THREE.Line(geo, mat));

      // Extend Junction solar rails outward into deep space (exact Warframe Star Chart detail!)
      if (edge.junction) {
        const juncNode = a.kind === 'junction' ? a : b.kind === 'junction' ? b : null;
        if (juncNode) {
          const jPos = new THREE.Vector3(juncNode.lx * r, juncNode.ly * r, juncNode.lz * r);
          const dir = jPos.clone().normalize();
          const tailEnd = jPos.clone().add(dir.multiplyScalar(r * 2.2));
          const tailGeo = new THREE.BufferGeometry().setFromPoints([jPos, tailEnd]);
          const tailMat = new THREE.LineBasicMaterial({
            color: 0xe2f0f8,
            transparent: true,
            opacity: 0.34,
            depthWrite: false,
          });
          group.add(new THREE.Line(tailGeo, tailMat));
        }
      }
    }
  };

  // Rebuild 3D curved spherical-arc white lines whenever zoomed planet node map changes
  useEffect(() => {
    rebuildNodeLines(nodeLinesGroupRef.current, activePlanetKey, planetNodeMap);
  }, [activePlanetKey, planetNodeMap]);

  // Main Three.js Scene Initialization & Render Loop
  useEffect(() => {
    const container = mountRef.current;
    if (!container) return;

    const width = Math.max(320, container.clientWidth);
    const height = Math.max(240, container.clientHeight);

    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(STAR_CHART_3D_OVERVIEW.fov, width / height, 0.1, 400);
    camera.position.copy(camStateRef.current.pos);
    camera.lookAt(camStateRef.current.look);

    let renderer: THREE.WebGLRenderer;
    let contextLost = false;
    try {
      renderer = new THREE.WebGLRenderer({
        antialias: true,
        alpha: true,
        powerPreference: 'high-performance',
      });
      setWebglError(null);
    } catch {
      setWebglError('unsupported');
      return;
    }
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    renderer.setSize(width, height);
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.12;
    renderer.domElement.className = 'scWebglCanvas';
    container.appendChild(renderer.domElement);

    const loader = new THREE.TextureLoader();
    const disposables: { dispose: () => void }[] = [];
    const track = <T extends { dispose: () => void }>(obj: T): T => {
      disposables.push(obj);
      return obj;
    };

    // Lighting: Real Central Sol PointLight + Atmospheric Teal Hemisphere + Front-Left Key Fill
    const hemi = new THREE.HemisphereLight(0x9bd4ee, 0x162632, 0.92);
    scene.add(hemi);
    const sunLight = new THREE.PointLight(0xffe0b0, 3.2, 200, 0.25);
    sunLight.position.set(0, 1.5, 0);
    scene.add(sunLight);
    const keyLight = new THREE.DirectionalLight(0xd8ecfa, 0.95);
    keyLight.position.set(-28, 36, 48);
    scene.add(keyLight);

    // 1. 3D Cosmic Starfield Dust (far skybox shell r=115..220 so no star ever passes near camera lens!)
    const starCount = 750;
    const starPositions = new Float32Array(starCount * 3);
    for (let i = 0; i < starCount; i++) {
      const r = 115 + ((i * 7919) % 105);
      const theta = ((i * 2654435761) % 3600) * ((Math.PI * 2) / 3600);
      const phi = (((i * 1597334677) % 1000) / 1000 - 0.5) * Math.PI * 0.85;
      starPositions[i * 3] = Math.cos(phi) * Math.cos(theta) * r;
      starPositions[i * 3 + 1] = Math.sin(phi) * r * 0.72;
      starPositions[i * 3 + 2] = Math.cos(phi) * Math.sin(theta) * r;
    }
    const starGeo = track(new THREE.BufferGeometry());
    starGeo.setAttribute('position', new THREE.BufferAttribute(starPositions, 3));
    const starDotCanvas = document.createElement('canvas');
    starDotCanvas.width = 32;
    starDotCanvas.height = 32;
    const sctx = starDotCanvas.getContext('2d')!;
    const sgrad = sctx.createRadialGradient(16, 16, 0, 16, 16, 16);
    sgrad.addColorStop(0, 'rgba(255,255,255,1)');
    sgrad.addColorStop(0.4, 'rgba(214,238,248,0.65)');
    sgrad.addColorStop(1, 'rgba(214,238,248,0)');
    sctx.fillStyle = sgrad;
    sctx.fillRect(0, 0, 32, 32);
    const starDotTex = track(new THREE.CanvasTexture(starDotCanvas));
    const starMat = track(
      new THREE.PointsMaterial({
        map: starDotTex,
        color: 0xd6eef8,
        size: 1.15,
        transparent: true,
        opacity: 0.58,
        sizeAttenuation: true,
        depthWrite: false,
      }),
    );
    const starPoints = new THREE.Points(starGeo, starMat);
    scene.add(starPoints);

    // 2. Authentic 3D Origin System Celestial Grid (12 Radial Spokes + 6 Dotted 3D Orbital Rings + Ceres Asteroid Belt + Central Sol)
    const systemGuides = new THREE.Group();
    const guideMaterials: THREE.Material[] = [];
    scene.add(systemGuides);

    // Dotted concentric 3D orbital rings on y = 0
    for (const r of STAR_CHART_ORBIT_RADII_3D) {
      const segs = 128;
      const pts: THREE.Vector3[] = [];
      for (let i = 0; i <= segs; i++) {
        const a = (i / segs) * Math.PI * 2;
        pts.push(new THREE.Vector3(Math.cos(a) * r, 0, Math.sin(a) * r));
      }
      const geo = track(new THREE.BufferGeometry().setFromPoints(pts));
      const mat = track(
        new THREE.LineDashedMaterial({
          color: 0xbfe4f0,
          dashSize: 0.36,
          gapSize: 0.64,
          transparent: true,
          opacity: 0.24,
          depthWrite: false,
        }),
      );
      guideMaterials.push(mat);
      const line = new THREE.Line(geo, mat);
      line.computeLineDistances();
      systemGuides.add(line);
    }

    // 12 radial sector spokes from central Sol
    for (const deg of STAR_CHART_RADIAL_ANGLES) {
      const rad = (deg * Math.PI) / 180;
      const geo = track(
        new THREE.BufferGeometry().setFromPoints([
          new THREE.Vector3(0, 0, 0),
          new THREE.Vector3(Math.cos(rad) * 52, 0, Math.sin(rad) * 52),
        ]),
      );
      const mat = track(
        new THREE.LineBasicMaterial({
          color: 0xb6deec,
          transparent: true,
          opacity: 0.14,
          depthWrite: false,
        }),
      );
      guideMaterials.push(mat);
      systemGuides.add(new THREE.Line(geo, mat));
    }

    // 3D Ceres Asteroid Belt specks (upper-left arc)
    const rockCount = 90;
    const rockPos = new Float32Array(rockCount * 3);
    for (let i = 0; i < rockCount; i++) {
      const ang = -Math.PI * 0.88 + ((i * 37) % 100) * 0.0062;
      const rad = 16.5 + ((i * 53) % 100) * 0.065;
      rockPos[i * 3] = Math.cos(ang) * rad;
      rockPos[i * 3 + 1] = (((i * 29) % 100) / 100 - 0.5) * 1.4;
      rockPos[i * 3 + 2] = Math.sin(ang) * rad;
    }
    const rockGeo = track(new THREE.BufferGeometry());
    rockGeo.setAttribute('position', new THREE.BufferAttribute(rockPos, 3));
    const rockMat = track(
      new THREE.PointsMaterial({
        color: 0x3b4852,
        size: 0.42,
        transparent: true,
        opacity: 0.72,
        sizeAttenuation: true,
        depthWrite: false,
      }),
    );
    guideMaterials.push(rockMat);
    systemGuides.add(new THREE.Points(rockGeo, rockMat));

    // Central Sol glowing sphere + wide horizontal anamorphic lens flare (exact match to StarChartU44.1.4.1)
    const solCoreTex = track(makeSolGlowTexture(false));
    const solFlareTex = track(makeSolGlowTexture(true));
    const solCoreMat = track(
      new THREE.SpriteMaterial({
        map: solCoreTex,
        transparent: true,
        opacity: 0.96,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      }),
    );
    const solFlareMat = track(
      new THREE.SpriteMaterial({
        map: solFlareTex,
        transparent: true,
        opacity: 0.88,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      }),
    );
    guideMaterials.push(solCoreMat, solFlareMat);
    const solCore = new THREE.Sprite(solCoreMat);
    solCore.scale.set(11.5, 11.5, 1);
    const solFlare = new THREE.Sprite(solFlareMat);
    solFlare.scale.set(22, 2.6, 1);
    systemGuides.add(solCore, solFlare);

    // 3. All 19 Real 3D Warframe Origin System Bodies
    const saturnRingTex = track(makePlanetaryRingTexture('saturn'));
    const uranusRingTex = track(makePlanetaryRingTexture('uranus'));
    const bundles: PlanetObjectBundle[] = [];
    const hitMeshes: THREE.Mesh[] = [];

    for (const def of STAR_CHART_PLANETS) {
      const group = new THREE.Group();
      group.position.set(def.x, def.y, def.z);
      scene.add(group);

      const fadeMaterials: THREE.Material[] = [];
      let spinMesh: THREE.Object3D;
      let cloudMesh: THREE.Mesh | undefined;
      let atmoMat: THREE.ShaderMaterial | undefined;

      if (def.kind === 'sphere') {
        const tex = track(loader.load(def.textureUrl));
        tex.colorSpace = THREE.SRGBColorSpace;
        tex.wrapS = THREE.RepeatWrapping;
        tex.anisotropy = 4;

        const geo = track(new THREE.SphereGeometry(def.radius3d, 48, 32));
        const mat = track(
          new THREE.MeshStandardMaterial({
            map: tex,
            roughness: 0.82,
            metalness: 0.05,
            transparent: true,
            opacity: 1,
          }),
        );
        mat.userData.baseOpacity = 1;
        fadeMaterials.push(mat);

        const sphere = new THREE.Mesh(geo, mat);
        sphere.rotation.z = def.axialTilt;
        group.add(sphere);
        spinMesh = sphere;

        // Earth's real 3D rotating translucent clouds!
        if (def.cloudsUrl) {
          const cloudTex = track(loader.load(def.cloudsUrl));
          cloudTex.colorSpace = THREE.SRGBColorSpace;
          cloudTex.wrapS = THREE.RepeatWrapping;
          const cloudGeo = track(new THREE.SphereGeometry(def.radius3d * 1.018, 44, 28));
          const cloudMat = track(
            new THREE.MeshStandardMaterial({
              map: cloudTex,
              alphaMap: cloudTex,
              transparent: true,
              opacity: 0.44,
              depthWrite: false,
              roughness: 0.9,
            }),
          );
          cloudMat.userData.baseOpacity = 0.44;
          fadeMaterials.push(cloudMat);
          cloudMesh = new THREE.Mesh(cloudGeo, cloudMat);
          cloudMesh.rotation.z = def.axialTilt;
          group.add(cloudMesh);
        }

        // Soft interior atmospheric scatter (exact photographic sphere edge!)
        atmoMat = track(makeAtmosphereMaterial(def.atmosphereColor, def.atmosphereIntensity));
        const atmoGeo = track(new THREE.SphereGeometry(def.radius3d * 1.015, 36, 24));
        const atmoMesh = new THREE.Mesh(atmoGeo, atmoMat);
        group.add(atmoMesh);

        // Real 3D tilted Saturn rings
        if (def.hasSaturnRing) {
          const rGeo = track(createRingGeometryUV(def.radius3d * 1.32, def.radius3d * 2.42, 72));
          const rMat = track(
            new THREE.MeshBasicMaterial({
              map: saturnRingTex,
              transparent: true,
              opacity: 0.86,
              side: THREE.DoubleSide,
              depthWrite: false,
            }),
          );
          rMat.userData.baseOpacity = 0.86;
          fadeMaterials.push(rMat);
          const ring = new THREE.Mesh(rGeo, rMat);
          ring.rotation.x = Math.PI * 0.44;
          ring.rotation.y = 0.24;
          group.add(ring);
        }

        // Real 3D vertical Uranus cyan ice rings
        if (def.hasUranusRing) {
          const rGeo = track(createRingGeometryUV(def.radius3d * 1.35, def.radius3d * 1.94, 64));
          const rMat = track(
            new THREE.MeshBasicMaterial({
              map: uranusRingTex,
              transparent: true,
              opacity: 0.78,
              side: THREE.DoubleSide,
              depthWrite: false,
            }),
          );
          rMat.userData.baseOpacity = 0.78;
          fadeMaterials.push(rMat);
          const ring = new THREE.Mesh(rGeo, rMat);
          ring.rotation.y = Math.PI * 0.38;
          ring.rotation.x = 0.22;
          group.add(ring);
        }
      } else {
        // Void Rift / Zariman Void Tear / Kuva Fortress (crisp official Warframe luminous 3D sprites)
        const tex = track(loader.load(def.textureUrl));
        tex.colorSpace = THREE.SRGBColorSpace;
        const isAdditive = def.kind === 'void-rift' || def.kind === 'zariman-tear';
        const sMat = track(
          new THREE.SpriteMaterial({
            map: tex,
            transparent: true,
            opacity: 1,
            blending: isAdditive ? THREE.AdditiveBlending : THREE.NormalBlending,
            depthWrite: false,
          }),
        );
        sMat.userData.baseOpacity = 1;
        fadeMaterials.push(sMat);
        const sprite = new THREE.Sprite(sMat);
        if (def.kind === 'void-rift') {
          sprite.scale.set(def.radius3d * 4.4, def.radius3d * 2.2, 1);
        } else if (def.kind === 'zariman-tear') {
          sprite.scale.set(def.radius3d * 2.9, def.radius3d * 2.9, 1);
        } else {
          sprite.scale.set(def.radius3d * 2.4, def.radius3d * 2.4, 1);
        }
        group.add(sprite);
        spinMesh = sprite;
      }

      // Generous invisible raycast collider sphere for effortless clicking/hovering
      const hitGeo = track(new THREE.SphereGeometry(Math.max(def.radius3d * 1.32, 2.2), 14, 12));
      const hitMat = track(new THREE.MeshBasicMaterial({ visible: false }));
      const hitMesh = new THREE.Mesh(hitGeo, hitMat);
      hitMesh.userData.planetKey = def.key;
      group.add(hitMesh);
      hitMeshes.push(hitMesh);

      bundles.push({
        def,
        group,
        spinMesh,
        cloudMesh,
        atmoMat,
        hitMesh,
        fadeMaterials,
      });
    }

    // 4. Dedicated Group for Zoomed-In Planet 3D Curved Mission Lines
    const nodeLinesGroup = new THREE.Group();
    scene.add(nodeLinesGroup);
    nodeLinesGroupRef.current = nodeLinesGroup;
    // Immediately populate lines if mounted already focused on a planet (e.g. Workflow -> 3D Planet jump)
    rebuildNodeLines(nodeLinesGroup, propsRef.current.activePlanetKey, propsRef.current.planetNodeMap);

    const raycaster = new THREE.Raycaster();
    const pointerNdc = new THREE.Vector2(-9, -9);
    const eclipticPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);
    const probeCam = new THREE.PerspectiveCamera(STAR_CHART_3D_OVERVIEW.fov, camera.aspect, 0.1, 420);
    const probeLook = new THREE.Vector3();
    const probeOffset = new THREE.Vector3();
    const worldBefore = new THREE.Vector3();
    const worldAfter = new THREE.Vector3();
    let lastHoveredKey: string | null = null;
    const viewportEl = viewportRef.current;

    const syncCamDataset = () => {
      if (!viewportEl) return;
      const cs = camStateRef.current;
      viewportEl.dataset.camZoom = cs.targetZoomMult.toFixed(3);
      viewportEl.dataset.camPan = `${cs.targetPanX.toFixed(2)},${cs.targetPanZ.toFixed(2)}`;
    };

    const raycastEcliptic = (
      ndcX: number,
      ndcY: number,
      zoomMult: number,
      panX: number,
      panZ: number,
      out: THREE.Vector3,
    ): boolean => {
      const cs = camStateRef.current;
      probeCam.aspect = camera.aspect;
      probeCam.updateProjectionMatrix();
      probeLook.set(cs.targetLook.x + panX, cs.targetLook.y, cs.targetLook.z + panZ);
      probeOffset.copy(cs.targetPos).sub(cs.targetLook).multiplyScalar(zoomMult);
      probeCam.position.copy(probeLook).add(probeOffset);
      probeCam.lookAt(probeLook);
      probeCam.updateMatrixWorld();
      pointerNdc.set(ndcX, ndcY);
      raycaster.setFromCamera(pointerNdc, probeCam);
      return raycaster.ray.intersectPlane(eclipticPlane, out) !== null;
    };

    const pickPlanetAt = (clientX: number, clientY: number): string | null => {
      if (propsRef.current.activePlanetKey) return null;
      const rect = renderer.domElement.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) return null;
      pointerNdc.x = ((clientX - rect.left) / rect.width) * 2 - 1;
      pointerNdc.y = -((clientY - rect.top) / rect.height) * 2 + 1;
      raycaster.setFromCamera(pointerNdc, camera);
      const hits = raycaster.intersectObjects(hitMeshes, false);
      if (hits.length > 0) {
        return (hits[0].object.userData.planetKey as string) ?? null;
      }
      return null;
    };

    const onPointerMoveCanvas = (e: PointerEvent) => {
      if (dragRef.current?.moved) return;
      const hit = pickPlanetAt(e.clientX, e.clientY);
      if (hit !== hoveredPlanetKeyRef.current) {
        hoveredPlanetKeyRef.current = hit;
        setHoveredPlanetLocal(hit);
        renderer.domElement.style.cursor = hit ? 'pointer' : dragRef.current ? 'grabbing' : 'grab';
      }
      if (hit) {
        propsRef.current.onHoverPlanet(hit, e.clientX, e.clientY);
      } else if (!propsRef.current.activePlanetKey) {
        propsRef.current.onHoverPlanet(null, e.clientX, e.clientY);
      }
    };

    const onPointerLeaveCanvas = (e: PointerEvent) => {
      const related = e.relatedTarget as HTMLElement | null;
      if (related?.closest('.sc3dPlanetTag')) return;
      hoveredPlanetKeyRef.current = null;
      setHoveredPlanetLocal(null);
      renderer.domElement.style.cursor = 'grab';
      propsRef.current.onHoverPlanet(null, 0, 0);
    };

    const onContextLost = (e: Event) => {
      e.preventDefault();
      contextLost = true;
      setWebglError('context-lost');
    };

    const onContextRestored = () => {
      contextLost = false;
      setWebglError(null);
    };

    const onClickCanvas = (e: MouseEvent) => {
      if (suppressClickRef.current) return;
      const hit = pickPlanetAt(e.clientX, e.clientY);
      if (hit) {
        propsRef.current.onSelectPlanet(hit);
      }
    };

    const onWheelViewport = (e: WheelEvent) => {
      e.preventDefault();
      const cs = camStateRef.current;
      const zoomingIn = e.deltaY < 0;

      if (!propsRef.current.activePlanetKey) {
        const hitPlanet = pickPlanetAt(e.clientX, e.clientY) ?? hoveredPlanetTagRef.current;
        if (hitPlanet && zoomingIn) {
          propsRef.current.onHoverPlanet(null, e.clientX, e.clientY);
          propsRef.current.onSelectPlanet(hitPlanet);
          return;
        }

        const rect = renderer.domElement.getBoundingClientRect();
        if (rect.width <= 0 || rect.height <= 0) return;
        const ndcX = ((e.clientX - rect.left) / rect.width) * 2 - 1;
        const ndcY = -((e.clientY - rect.top) / rect.height) * 2 + 1;
        const factor = zoomingIn ? 0.85 : 1.17;
        const nextZoom = Math.max(0.36, Math.min(1.5, cs.targetZoomMult * factor));

        if (Math.abs(nextZoom - cs.targetZoomMult) > 1e-4) {
          const hitBefore = raycastEcliptic(ndcX, ndcY, cs.targetZoomMult, cs.targetPanX, cs.targetPanZ, worldBefore);
          const hitAfter = raycastEcliptic(ndcX, ndcY, nextZoom, cs.targetPanX, cs.targetPanZ, worldAfter);
          if (hitBefore && hitAfter) {
            const shifted = computeCursorZoomPan({
              currentPanX: cs.targetPanX,
              currentPanZ: cs.targetPanZ,
              worldBeforeX: worldBefore.x,
              worldBeforeZ: worldBefore.z,
              worldAfterX: worldAfter.x,
              worldAfterZ: worldAfter.z,
              nextZoom,
              zoomingOut: !zoomingIn,
            });
            cs.targetPanX = shifted.panX;
            cs.targetPanZ = shifted.panZ;
          }
          cs.targetZoomMult = nextZoom;
          syncCamDataset();
        }
        return;
      }

      const factor = zoomingIn ? 0.88 : 1.15;
      const nextZoom = Math.max(0.62, Math.min(1.42, cs.targetZoomMult * factor));
      if (!zoomingIn && nextZoom > 1.24) {
        propsRef.current.onExitPlanet();
        return;
      }
      cs.targetZoomMult = nextZoom;
      syncCamDataset();
    };

    const wheelTarget: HTMLElement = viewportEl ?? renderer.domElement;
    renderer.domElement.addEventListener('pointermove', onPointerMoveCanvas);
    renderer.domElement.addEventListener('pointerleave', onPointerLeaveCanvas);
    renderer.domElement.addEventListener('click', onClickCanvas);
    wheelTarget.addEventListener('wheel', onWheelViewport, { passive: false });
    renderer.domElement.addEventListener('webglcontextlost', onContextLost);
    renderer.domElement.addEventListener('webglcontextrestored', onContextRestored);

    if (zoomCommandRef) {
      zoomCommandRef.current = (action: 'in' | 'out' | 'reset') => {
        const cs = camStateRef.current;
        if (action === 'reset') {
          cs.targetZoomMult = 1;
          cs.targetPanX = 0;
          cs.targetPanZ = 0;
          cs.orbitYaw = 0;
          cs.orbitPitch = 0;
          syncCamDataset();
          if (propsRef.current.activePlanetKey) {
            propsRef.current.onExitPlanet();
          }
          return;
        }
        const factor = action === 'in' ? 0.8 : 1.24;
        const minZoom = propsRef.current.activePlanetKey ? 0.62 : 0.36;
        const maxZoom = propsRef.current.activePlanetKey ? 1.42 : 1.5;
        const nextZoom = Math.max(minZoom, Math.min(maxZoom, cs.targetZoomMult * factor));
        if (propsRef.current.activePlanetKey && nextZoom > 1.24 && action === 'out') {
          propsRef.current.onExitPlanet();
          return;
        }
        if (!propsRef.current.activePlanetKey && action === 'out' && nextZoom >= 1.02) {
          const shifted = computeCursorZoomPan({
            currentPanX: cs.targetPanX,
            currentPanZ: cs.targetPanZ,
            worldBeforeX: 0,
            worldBeforeZ: 0,
            worldAfterX: 0,
            worldAfterZ: 0,
            nextZoom,
            zoomingOut: true,
          });
          cs.targetPanX = shifted.panX;
          cs.targetPanZ = shifted.panZ;
        }
        cs.targetZoomMult = nextZoom;
        syncCamDataset();
      };
    }

    // ResizeObserver keeps WebGL crisp at any window size or sidebar toggle
    const ro = new ResizeObserver(() => {
      const w = Math.max(320, container.clientWidth);
      const h = Math.max(240, container.clientHeight);
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
      renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
      renderer.setSize(w, h);
    });
    ro.observe(container);

    // Reusable temp vectors for zero-GC 60fps projection loop
    const tmpVec = new THREE.Vector3();
    const desiredCam = new THREE.Vector3();
    const desiredLook = new THREE.Vector3();
    const offsetVec = new THREE.Vector3();
    let prevTime = performance.now();
    let rafId = 0;

    const animate = (now: number) => {
      rafId = requestAnimationFrame(animate);
      const dt = Math.min(0.05, (now - prevTime) / 1000);
      prevTime = now;

      const { activePlanetKey: curPlanetKey, reducedMotion: isReduced, planetNodeMap: curNodeMap } = propsRef.current;
      const cs = camStateRef.current;

      // 1. Advance smooth 3D camera flight (720ms quartic ease-out)
      if (cs.animProgress < 1) {
        cs.animProgress = Math.min(1, cs.animProgress + dt / 0.72);
        const eased = 1 - Math.pow(1 - cs.animProgress, 4);
        cs.pos.lerpVectors(cs.fromPos, cs.targetPos, eased);
        cs.look.lerpVectors(cs.fromLook, cs.targetLook, eased);
      }

      // Smoothly damp interactive wheel zoom & cursor-anchored pan
      const damp = isReduced ? 1 : 1 - Math.exp(-dt * 12);
      cs.zoomMult += (cs.targetZoomMult - cs.zoomMult) * damp;
      cs.panX += (cs.targetPanX - cs.panX) * damp;
      cs.panZ += (cs.targetPanZ - cs.panZ) * damp;

      // Apply interactive zoom multiplier + pan/orbit gently on top of camera pose
      desiredLook.copy(cs.look);
      if (!curPlanetKey) {
        desiredLook.x += cs.panX;
        desiredLook.z += cs.panZ;
        offsetVec.copy(cs.pos).sub(cs.look).multiplyScalar(cs.zoomMult);
        desiredCam.copy(desiredLook).add(offsetVec);
      } else {
        offsetVec.copy(cs.pos).sub(cs.look).multiplyScalar(cs.zoomMult);
        // Apply gentle 3D orbit tilt around the zoomed-in planet
        offsetVec.applyAxisAngle(new THREE.Vector3(0, 1, 0), cs.orbitYaw);
        offsetVec.applyAxisAngle(new THREE.Vector3(1, 0, 0), cs.orbitPitch);
        desiredCam.copy(desiredLook).add(offsetVec);
      }

      cs.renderedPos.copy(desiredCam);
      cs.renderedLook.copy(desiredLook);
      camera.position.copy(desiredCam);
      camera.lookAt(desiredLook);

      // Subtle nebula backdrop parallax coupled to 3D camera motion
      if (backdropRef.current) {
        const bgShiftX = Math.max(-24, Math.min(24, -desiredLook.x * 0.45));
        const bgShiftY = Math.max(-18, Math.min(18, -desiredLook.z * 0.35));
        const bgScale = curPlanetKey ? 1.14 : 1.04;
        backdropRef.current.style.transform = `translate3d(${bgShiftX.toFixed(1)}px, ${bgShiftY.toFixed(1)}px, 0) scale(${bgScale})`;
      }

      // 2. Rotate 3D planets & smoothly fade non-focused bodies/guides when zoomed in
      const guideTargetOpacity = curPlanetKey ? 0.04 : 1.0;
      for (const gm of guideMaterials) {
        const baseOp =
          gm === solCoreMat ? 0.96 : gm === solFlareMat ? 0.88 : gm === rockMat ? 0.72 : gm instanceof THREE.LineDashedMaterial ? 0.24 : 0.14;
        const targetOp = baseOp * guideTargetOpacity;
        gm.opacity += (targetOp - gm.opacity) * Math.min(1, dt * 7);
      }

      if (!isReduced) {
        starPoints.rotation.y += dt * 0.004;
      }

      for (const b of bundles) {
        const isFocused = curPlanetKey === b.def.key;
        const isReceded = curPlanetKey !== null && !isFocused;
        const targetAlpha = isReceded ? 0.05 : 1.0;

        if (!isReduced && b.def.kind === 'sphere') {
          b.spinMesh.rotation.y += dt * b.def.rotationSpeed;
          if (b.cloudMesh) {
            b.cloudMesh.rotation.y += dt * (b.def.rotationSpeed * 1.35);
          }
        }

        const activeHoverKey = lastHoveredKey ?? hoveredPlanetTagRef.current ?? hoveredPlanetKeyRef.current;
        const targetScale = !curPlanetKey && activeHoverKey === b.def.key ? 1.12 : 1.0;
        b.group.scale.x += (targetScale - b.group.scale.x) * Math.min(1, dt * 10);
        b.group.scale.y = b.group.scale.x;
        b.group.scale.z = b.group.scale.x;

        for (const fm of b.fadeMaterials) {
          const maxOp = typeof fm.userData.baseOpacity === 'number' ? fm.userData.baseOpacity : 1.0;
          const desired = maxOp * targetAlpha;
          fm.opacity += (desired - fm.opacity) * Math.min(1, dt * 7);
        }
        if (b.atmoMat) {
          const curOp = b.atmoMat.uniforms.uOpacity.value as number;
          b.atmoMat.uniforms.uOpacity.value = curOp + (targetAlpha - curOp) * Math.min(1, dt * 7);
        }
      }

      if (!contextLost) {
        renderer.render(scene, camera);

        // 3. Project 3D positions -> crisp 2D screen coordinates (zero React re-renders!)
        const cw = renderer.domElement.clientWidth;
        const ch = renderer.domElement.clientHeight;

        if (!curPlanetKey) {
          for (const b of bundles) {
            const el = planetLabelRefs.current.get(b.def.key);
            if (!el) continue;
            // Anchor wide-tracked planet title cleanly above the 3D sphere's top rim!
            const topLift = b.def.hasUranusRing
              ? b.def.radius3d * 2.05
              : b.def.kind === 'zariman-tear'
                ? b.def.radius3d * 1.45
                : b.def.radius3d * 1.38;
            tmpVec.set(b.def.x, b.def.y + topLift, b.def.z);
            tmpVec.project(camera);
            const visible = tmpVec.z > -1 && tmpVec.z < 1;
            if (!visible) {
              el.style.opacity = '0';
              el.style.pointerEvents = 'none';
              continue;
            }
            const sx = (tmpVec.x * 0.5 + 0.5) * cw;
            const sy = (-tmpVec.y * 0.5 + 0.5) * ch;
            el.style.transform = `translate3d(${sx.toFixed(1)}px, ${sy.toFixed(1)}px, 0) translate(-50%, -100%)`;
            el.style.opacity = '1';
            el.style.pointerEvents = 'auto';
          }
          const activeHoverKey = lastHoveredKey ?? hoveredPlanetTagRef.current;
          if (hoverRingRef.current) {
            const hoveredKey = activeHoverKey ?? hoveredPlanetKeyRef.current;
            const hoveredBundle = hoveredKey ? bundles.find(x => x.def.key === hoveredKey) : null;
            if (hoveredBundle) {
              tmpVec.set(hoveredBundle.def.x, hoveredBundle.def.y, hoveredBundle.def.z);
              tmpVec.project(camera);
              const sx = (tmpVec.x * 0.5 + 0.5) * cw;
              const sy = (-tmpVec.y * 0.5 + 0.5) * ch;
              hoverRingRef.current.style.transform = `translate3d(${sx.toFixed(1)}px, ${sy.toFixed(1)}px, 0) translate(-50%, -50%)`;
              hoverRingRef.current.style.opacity = '1';
            } else {
              hoverRingRef.current.style.opacity = '0';
            }
          }
        } else if (curNodeMap) {
          if (hoverRingRef.current) hoverRingRef.current.style.opacity = '0';
          const pDef = STAR_CHART_PLANET_BY_KEY.get(curPlanetKey);
          if (pDef) {
            // Project Planet North-Pole wide-tracked heading
            if (headingRef.current) {
              tmpVec.set(pDef.x, pDef.y + pDef.radius3d * 1.18, pDef.z);
              tmpVec.project(camera);
              const sx = (tmpVec.x * 0.5 + 0.5) * cw;
              const sy = (-tmpVec.y * 0.5 + 0.5) * ch;
              headingRef.current.style.transform = `translate3d(${sx.toFixed(1)}px, ${sy.toFixed(1)}px, 0) translate(-50%, -100%)`;
            }

            // Project each 3D surface node & Junction gate onto screen space
            const r = pDef.radius3d;
            for (const node of curNodeMap.nodes) {
              const el = nodeLabelRefs.current.get(node.id);
              if (!el) continue;
              tmpVec.set(pDef.x + node.lx * r, pDef.y + node.ly * r, pDef.z + node.lz * r);
              tmpVec.project(camera);
              const sx = (tmpVec.x * 0.5 + 0.5) * cw;
              const sy = (-tmpVec.y * 0.5 + 0.5) * ch;
              const rightSide = node.lx >= 0;
              const iconHalf = node.active ? 11 : node.kind === 'junction' ? 10 : 5;
              el.style.transform = rightSide
                ? `translate3d(${sx.toFixed(1)}px, ${sy.toFixed(1)}px, 0) translate(${-iconHalf}px, -50%)`
                : `translate3d(${sx.toFixed(1)}px, ${sy.toFixed(1)}px, 0) translate(calc(-100% + ${iconHalf}px), -50%)`;
              const nodeVisible = tmpVec.z > -1 && tmpVec.z < 1;
              el.style.opacity = nodeVisible ? '1' : '0';
              el.style.pointerEvents = nodeVisible ? 'auto' : 'none';
            }
          }
        }
      }
    };

    rafId = requestAnimationFrame(animate);

    return () => {
      cancelAnimationFrame(rafId);
      ro.disconnect();
      renderer.domElement.removeEventListener('pointermove', onPointerMoveCanvas);
      renderer.domElement.removeEventListener('pointerleave', onPointerLeaveCanvas);
      renderer.domElement.removeEventListener('click', onClickCanvas);
      wheelTarget.removeEventListener('wheel', onWheelViewport);
      renderer.domElement.removeEventListener('webglcontextlost', onContextLost);
      renderer.domElement.removeEventListener('webglcontextrestored', onContextRestored);
      if (zoomCommandRef) zoomCommandRef.current = null;
      rebuildNodeLines(nodeLinesGroup, null, null);
      nodeLinesGroupRef.current = null;
      hoveredPlanetKeyRef.current = null;
      for (const d of disposables) d.dispose();
      renderer.dispose();
      if (renderer.domElement.parentNode === container) {
        container.removeChild(renderer.domElement);
      }
    };
  }, [zoomCommandRef]);

  // Pointer drag handlers for 3D Pan (System View) & 3D Orbit Tilt (Planet View)
  const onPointerDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    const target = e.target as HTMLElement;
    if (target.closest('button')) return;
    const cs = camStateRef.current;
    dragRef.current = {
      pointerId: e.pointerId,
      startX: e.clientX,
      startY: e.clientY,
      startPanX: cs.panX,
      startPanZ: cs.panZ,
      startYaw: cs.orbitYaw,
      startPitch: cs.orbitPitch,
      moved: false,
    };
    suppressClickRef.current = false;
  };

  const onPointerMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    const d = dragRef.current;
    if (!d || d.pointerId !== e.pointerId) return;
    const dx = e.clientX - d.startX;
    const dy = e.clientY - d.startY;
    if (!d.moved && Math.hypot(dx, dy) < 5) return;
    if (!d.moved) {
      d.moved = true;
      suppressClickRef.current = true;
      try {
        e.currentTarget.setPointerCapture(e.pointerId);
      } catch {
        // Ignore capture error
      }
    }
    const cs = camStateRef.current;
    if (!activePlanetKey) {
      const nextPanX = Math.max(-STAR_CHART_PAN_LIMIT_X, Math.min(STAR_CHART_PAN_LIMIT_X, d.startPanX - dx * 0.075 * cs.zoomMult));
      const nextPanZ = Math.max(-STAR_CHART_PAN_LIMIT_Z, Math.min(STAR_CHART_PAN_LIMIT_Z, d.startPanZ - dy * 0.075 * cs.zoomMult));
      cs.panX = nextPanX;
      cs.targetPanX = nextPanX;
      cs.panZ = nextPanZ;
      cs.targetPanZ = nextPanZ;
      if (viewportRef.current) {
        viewportRef.current.dataset.camPan = `${nextPanX.toFixed(2)},${nextPanZ.toFixed(2)}`;
      }
    } else {
      cs.orbitYaw = Math.max(-0.46, Math.min(0.46, d.startYaw - dx * 0.0045));
      cs.orbitPitch = Math.max(-0.32, Math.min(0.32, d.startPitch - dy * 0.0038));
    }
  };

  const onPointerUp = (e: ReactPointerEvent<HTMLDivElement>) => {
    const d = dragRef.current;
    if (!d || d.pointerId !== e.pointerId) return;
    dragRef.current = null;
    if (d.moved) {
      try {
        if (e.currentTarget.hasPointerCapture(e.pointerId)) {
          e.currentTarget.releasePointerCapture(e.pointerId);
        }
      } catch {
        // Ignore capture release error
      }
      window.setTimeout(() => {
        suppressClickRef.current = false;
      }, 0);
    }
  };

  const activePlanetDef = activePlanetKey ? STAR_CHART_PLANET_BY_KEY.get(activePlanetKey) ?? null : null;

  return (
    <div
      ref={viewportRef}
      className={'sc3dViewport' + (activePlanetKey ? ' is-zoomed' : '')}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onPointerCancel={onPointerUp}
      onContextMenu={e => {
        e.preventDefault();
        if (activePlanetKey) onExitPlanet();
      }}
      onClick={e => {
        if (suppressClickRef.current) return;
        const target = e.target as HTMLElement;
        if (activePlanetKey && !target.closest('button')) {
          onSelectNode(null);
        }
      }}
    >
      {/* Real Warframe Volumetric Cosmic Nebula + Subtle Kneeling Tenno Silhouette Backdrop */}
      <div ref={backdropRef} className="scNebulaBackdrop" aria-hidden="true" />

      {/* Three.js WebGL 3D Scene Canvas */}
      <div ref={mountRef} className="scWebglMount" />

      {webglError && (
        <div className="sc3dWebglFallback" role="status">
          <strong>
            {webglError === 'context-lost'
              ? en
                ? '3D Star Chart graphics context was interrupted'
                : '3D 星图图形上下文已中断'
              : en
                ? '3D Star Chart requires WebGL support'
                : '3D 星图需要 WebGL 图形支持'}
          </strong>
          <span>
            {en
              ? 'Switch to Workflow view to manage farming stops without WebGL.'
              : '可切换至工作流视图继续规划与管理刷取站点。'}
          </span>
        </div>
      )}

      {/* Crisp Projected 2D Screen-Space Warframe Labels & Interactive Nodes */}
      {!webglError && (
      <div className="scProjectedOverlay">
        {/* Warframe Double-Ring Crisp White Planet Hover Reticle (from real game recording!) */}
        <div ref={hoverRingRef} className="sc3dHoverReticle" aria-hidden="true">
          <span className="sc3dHoverReticleInner" />
        </div>
        {/* SYSTEM VIEW: Wide-tracked planet titles ABOVE each 3D rotating sphere (NO dashed circles!) */}
        {!activePlanetKey &&
          STAR_CHART_PLANETS.map(planet => {
            const badge = planetBadges.get(planet.key);
            const hasTargets = Boolean(badge && badge.total > 0);
            const isHovered = hoveredPlanetLocal === planet.key;
            const title = en ? planet.en.toUpperCase() : planet.zh;
            return (
              <button
                key={planet.key}
                ref={el => {
                  if (el) planetLabelRefs.current.set(planet.key, el);
                  else planetLabelRefs.current.delete(planet.key);
                }}
                type="button"
                className={
                  'sc3dPlanetTag' +
                  (hasTargets ? ' is-target' : '') +
                  (badge?.allChecked ? ' is-done' : '') +
                  (isHovered ? ' is-hovered' : '')
                }
                aria-label={`${en ? planet.en : planet.zh}${hasTargets ? ` (${badge!.remaining})` : ''}`}
                onClick={e => {
                  e.stopPropagation();
                  onSelectPlanet(planet.key);
                }}
                onMouseEnter={e => {
                  hoveredPlanetKeyRef.current = planet.key;
                  hoveredPlanetTagRef.current = planet.key;
                  setHoveredPlanetLocal(planet.key);
                  onHoverPlanet(planet.key, e.clientX, e.clientY);
                }}
                onMouseLeave={e => {
                  if (hoveredPlanetKeyRef.current === planet.key) hoveredPlanetKeyRef.current = null;
                  if (hoveredPlanetTagRef.current === planet.key) {
                    hoveredPlanetTagRef.current = null;
                  }
                  setHoveredPlanetLocal(curr => (curr === planet.key ? null : curr));
                  onHoverPlanet(null, e.clientX, e.clientY);
                }}
              >
                <span className="sc3dPlanetName">{title}</span>
                {hasTargets && (
                  <span
                    className={
                      'sc3dTargetDiamond' +
                      (badge!.allChecked ? ' is-done' : '') +
                      (badge!.hasLiveFissure && !badge!.allChecked ? ' is-fissure' : '')
                    }
                  >
                    <i>{badge!.allChecked ? '✓' : badge!.remaining}</i>
                  </span>
                )}
              </button>
            );
          })}

        {/* ZOOMED-IN PLANET VIEW: Wide-tracked Planet Header + Deduplicated Surface Mission Nodes & TO <PLANET> Junctions */}
        {activePlanetDef && planetNodeMap && (
          <>
            <div ref={headingRef} className="sc3dZoomHeading" aria-hidden="true">
              {en ? activePlanetDef.en.toUpperCase() : activePlanetDef.zh}
            </div>

            {planetNodeMap.nodes.map(node => {
              const pName = en ? activePlanetDef.en : activePlanetDef.zh;
              const fullLabel = formatNodeLabel(node, pName);
              const baseLabel = fullLabel.split(' (')[0];
              const rightSide = node.lx >= 0;
              const isSelected = selectedNodeId === node.id;

              if (node.kind === 'junction' && node.targetPlanetKey) {
                const neighborBadge = planetBadges.get(node.targetPlanetKey);
                return (
                  <button
                    key={node.id}
                    ref={el => {
                      if (el) nodeLabelRefs.current.set(node.id, el);
                      else nodeLabelRefs.current.delete(node.id);
                    }}
                    type="button"
                    className={
                      'sc3dNodeBtn is-junction' +
                      (rightSide ? ' is-right' : ' is-left') +
                      (neighborBadge && !neighborBadge.allChecked ? ' is-target-neighbor' : '')
                    }
                    onClick={e => {
                      e.stopPropagation();
                      onSelectPlanet(node.targetPlanetKey!);
                    }}
                    onMouseEnter={e => onHoverNode(node, e.clientX, e.clientY)}
                    onMouseLeave={e => onHoverNode(null, e.clientX, e.clientY)}
                  >
                    <img src="/starchart/nodes/junction.png" alt="" className="sc3dNodeIcon" />
                    <span className="sc3dNodeLabel">{en ? fullLabel.toUpperCase() : fullLabel}</span>
                  </button>
                );
              }

              if (!node.active) {
                return (
                  <button
                    key={node.id}
                    ref={el => {
                      if (el) nodeLabelRefs.current.set(node.id, el);
                      else nodeLabelRefs.current.delete(node.id);
                    }}
                    type="button"
                    className={'sc3dNodeBtn is-ambient' + (rightSide ? ' is-right' : ' is-left')}
                    onClick={e => {
                      e.stopPropagation();
                      onSelectNode(null);
                    }}
                    onMouseEnter={e => onHoverNode(node, e.clientX, e.clientY)}
                    onMouseLeave={e => onHoverNode(null, e.clientX, e.clientY)}
                  >
                    {node.kind === 'landscape' ? (
                      <img src="/starchart/nodes/landscape.png" alt="" className="sc3dNodeIcon is-sm" />
                    ) : node.kind === 'assassination' ? (
                      <img src="/starchart/nodes/boss.png" alt="" className="sc3dNodeIcon is-sm" />
                    ) : (
                      <span className="sc3dWhiteDiamond" aria-hidden="true" />
                    )}
                    <span className="sc3dNodeLabel">{en ? baseLabel.toUpperCase() : baseLabel}</span>
                  </button>
                );
              }

              const rem = node.itemIds.length - node.checkedCount;
              const isLiveFissure = Boolean(node.liveFissure && !node.allChecked);
              const isLiveInvasion = Boolean(node.liveInvasion && !node.allChecked);
              const fissureTierLabel = (() => {
                const t = (node.liveFissure?.tier ?? '').toLowerCase();
                if (en) return t ? `${t.toUpperCase()} FISSURE` : 'FISSURE';
                if (t === 'lith') return '古纪裂缝';
                if (t === 'meso') return '前纪裂缝';
                if (t === 'neo') return '中纪裂缝';
                if (t === 'axi') return '后纪裂缝';
                if (t === 'requiem') return '安魂裂缝';
                if (t === 'omnia') return '全能裂缝';
                return '虚空裂缝';
              })();
              return (
                <button
                  key={node.id}
                  ref={el => {
                    if (el) nodeLabelRefs.current.set(node.id, el);
                    else nodeLabelRefs.current.delete(node.id);
                  }}
                  type="button"
                  data-live-fissure={isLiveFissure ? 'true' : undefined}
                  className={
                    'sc3dNodeBtn is-active' +
                    (rightSide ? ' is-right' : ' is-left') +
                    (isSelected ? ' is-selected' : '') +
                    (isLiveFissure ? ' is-fissure-live' : '') +
                    (isLiveInvasion ? ' is-invasion-live' : '') +
                    (node.allChecked ? ' is-done' : ' is-uncompleted')
                  }
                  onClick={e => {
                    e.stopPropagation();
                    onSelectNode(isSelected ? null : node.id);
                  }}
                  onMouseEnter={e => onHoverNode(node, e.clientX, e.clientY)}
                  onMouseLeave={e => onHoverNode(null, e.clientX, e.clientY)}
                >
                  {node.allChecked ? (
                    node.kind === 'landscape' ? (
                      <img src="/starchart/nodes/landscape.png" alt="" className="sc3dNodeIcon is-sm" />
                    ) : node.kind === 'assassination' ? (
                      <img src="/starchart/nodes/boss.png" alt="" className="sc3dNodeIcon is-sm" />
                    ) : (
                      <span className="sc3dWhiteDiamond is-cleared" aria-hidden="true" />
                    )
                  ) : isLiveFissure ? (
                    <span className="sc3dFissureBadge" aria-hidden="true">
                      <span className="sc3dFissureGlow" />
                      <img src="/starchart/nodes/fissure.png" alt="" className="sc3dNodeIcon is-fissure" />
                    </span>
                  ) : (
                    <span className="sc3dBlueDiamond" aria-hidden="true">
                      <span className="sc3dBlueDiamondGlow" />
                      {node.kind === 'landscape' ? (
                        <img src="/starchart/nodes/landscape.png" alt="" />
                      ) : node.kind === 'assassination' ? (
                        <img src="/starchart/nodes/boss.png" alt="" />
                      ) : (
                        <span className="sc3dBlueDiamondCore" />
                      )}
                    </span>
                  )}
                  <span className="sc3dActiveLabelStack">
                    <span className="sc3dNodeLabel">{en ? baseLabel.toUpperCase() : baseLabel}</span>
                    <em className="sc3dNodeSub">
                      {node.allChecked
                        ? en
                          ? 'DONE'
                          : '已完成'
                        : isLiveFissure
                          ? `${fissureTierLabel}${node.liveFissure?.steelPath ? (en ? ' · SP' : ' · 钢铁') : ''}`
                          : isLiveInvasion
                            ? `${en ? 'INVASION' : '入侵'}${
                                typeof node.liveInvasion?.progressPercent === 'number'
                                  ? ` · ${Math.round(node.liveInvasion.progressPercent)}%`
                                  : ''
                              }`
                            : `${rem} ${en ? (rem === 1 ? 'DROP' : 'DROPS') : '项掉落'}${
                                node.rotations.length > 0 ? ` · ${node.rotations.join('/')}` : ''
                              }`}
                    </em>
                  </span>
                </button>
              );
            })}
          </>
        )}
      </div>
      )}
    </div>
  );
}
