import {
  Component,
  Suspense,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ComponentRef,
  type DragEvent,
  type ReactNode,
} from 'react';
import * as THREE from 'three';
import { Canvas, useLoader, useThree, type ThreeEvent } from '@react-three/fiber';
import {
  GizmoHelper,
  GizmoViewcube,
  Grid,
  Html,
  Line,
  OrbitControls,
  OrthographicCamera,
  PerspectiveCamera,
} from '@react-three/drei';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { STLLoader } from 'three/examples/jsm/loaders/STLLoader.js';
import { apiFetch } from '../sidecar';
import { resolveAssetUrl, round3, type Pin3D, type Source3D, type Vec3 } from '../types';

function arrayBufferToBase64(buf: ArrayBuffer): string {
  const bytes = new Uint8Array(buf);
  const chunk = 0x8000;
  let binary = '';
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

export interface Stage3DProps {
  source: Source3D;
  pins: Pin3D[];
  selectedPinId: string | null;
  onChangeSource: (src: Source3D) => void;
  onAddPin: (pin: Omit<Pin3D, 'id'>) => void;
  onSelectPin: (id: string | null, shouldFocus?: boolean) => void;
  onStatus: (msg: string) => void;
}

interface HoverFace {
  meshName: string;
  hitPoint: Vec3;
  faceNormal: Vec3;
  bboxSize: Vec3;
  triangle: [Vec3, Vec3, Vec3] | null;
}

interface SceneBounds {
  center: Vec3;
  radius: number;
}

const DEFAULT_BOUNDS: SceneBounds = {
  center: [0, 2, 0],
  radius: 8,
};

function extractFaceHit(e: ThreeEvent<MouseEvent | PointerEvent>, normalOffset: number): HoverFace | null {
  const obj = e.object;
  if (!(obj instanceof THREE.Mesh) || !e.face) return null;

  obj.updateWorldMatrix(true, false);
  const hitPoint: Vec3 = [round3(e.point.x), round3(e.point.y), round3(e.point.z)];

  const normalMatrix = new THREE.Matrix3().getNormalMatrix(obj.matrixWorld);
  const worldNormal = e.face.normal.clone().applyMatrix3(normalMatrix).normalize();
  const faceNormal: Vec3 = [round3(worldNormal.x), round3(worldNormal.y), round3(worldNormal.z)];

  const box = new THREE.Box3().setFromObject(obj);
  const size = new THREE.Vector3();
  box.getSize(size);
  const bboxSize: Vec3 = [round3(size.x), round3(size.y), round3(size.z)];

  let triangle: [Vec3, Vec3, Vec3] | null = null;
  const posAttr = obj.geometry.getAttribute('position');
  if (posAttr) {
    const offset = worldNormal.clone().multiplyScalar(normalOffset);
    const readVertex = (idx: number): Vec3 => {
      const v = new THREE.Vector3().fromBufferAttribute(posAttr, idx);
      v.applyMatrix4(obj.matrixWorld).add(offset);
      return [v.x, v.y, v.z];
    };
    triangle = [readVertex(e.face.a), readVertex(e.face.b), readVertex(e.face.c)];
  }

  return {
    meshName: obj.name || 'UnnamedMesh',
    hitPoint,
    faceNormal,
    bboxSize,
    triangle,
  };
}

class ModelErrorBoundary extends Component<
  { onError: (msg: string) => void; children: ReactNode },
  { hasError: boolean }
> {
  constructor(props: { onError: (msg: string) => void; children: ReactNode }) {
    super(props);
    this.state = { hasError: false };
  }
  static getDerivedStateFromError() {
    return { hasError: true };
  }
  componentDidCatch(error: Error) {
    this.props.onError(`3D 模型載入失敗：${error.message}`);
  }
  render() {
    return this.state.hasError ? null : this.props.children;
  }
}

function DemoAssembly({
  onHover,
  onLeave,
  onPick,
  onBounds,
}: {
  onHover: (e: ThreeEvent<PointerEvent>) => void;
  onLeave: () => void;
  onPick: (e: ThreeEvent<MouseEvent>) => void;
  onBounds: (bounds: SceneBounds) => void;
}) {
  useEffect(() => {
    onBounds(DEFAULT_BOUNDS);
  }, [onBounds]);

  return (
    <group>
      <mesh
        name="Base_Plate"
        position={[0, 0.75, 0]}
        castShadow
        receiveShadow
        onPointerMove={onHover}
        onPointerOut={onLeave}
        onClick={onPick}
      >
        <boxGeometry args={[10, 1.5, 7]} />
        <meshStandardMaterial color="#475569" roughness={0.45} metalness={0.35} />
      </mesh>

      <mesh
        name="Top_Housing"
        position={[-1.8, 3.2, 0]}
        castShadow
        receiveShadow
        onPointerMove={onHover}
        onPointerOut={onLeave}
        onClick={onPick}
      >
        <boxGeometry args={[4.2, 3.4, 4.4]} />
        <meshStandardMaterial color="#3b82f6" roughness={0.35} metalness={0.25} />
      </mesh>

      <mesh
        name="Drive_Shaft"
        position={[2.4, 3.3, 0]}
        castShadow
        receiveShadow
        onPointerMove={onHover}
        onPointerOut={onLeave}
        onClick={onPick}
      >
        <cylinderGeometry args={[1.35, 1.35, 3.6, 36]} />
        <meshStandardMaterial color="#cbd5e1" roughness={0.3} metalness={0.65} />
      </mesh>

      <mesh
        name="Angled_Bracket"
        position={[0.4, 2.3, 2.7]}
        rotation={[0.45, 0, 0]}
        castShadow
        receiveShadow
        onPointerMove={onHover}
        onPointerOut={onLeave}
        onClick={onPick}
      >
        <boxGeometry args={[2.8, 1.6, 0.8]} />
        <meshStandardMaterial color="#f59e0b" roughness={0.4} metalness={0.3} />
      </mesh>
    </group>
  );
}

function GltfModel({
  url,
  onHover,
  onLeave,
  onPick,
  onBounds,
}: {
  url: string;
  onHover: (e: ThreeEvent<PointerEvent>) => void;
  onLeave: () => void;
  onPick: (e: ThreeEvent<MouseEvent>) => void;
  onBounds: (bounds: SceneBounds) => void;
}) {
  const gltf = useLoader(GLTFLoader, resolveAssetUrl(url));
  const { cloned, bounds } = useMemo(() => {
    const scene = gltf.scene.clone(true);
    let idx = 1;
    scene.traverse((child) => {
      if (child instanceof THREE.Mesh) {
        if (!child.name) child.name = `Mesh_${idx++}`;
        child.castShadow = true;
        child.receiveShadow = true;
      }
    });
    const box = new THREE.Box3().setFromObject(scene);
    const sphere = new THREE.Sphere();
    box.getBoundingSphere(sphere);
    const r = Number.isFinite(sphere.radius) && sphere.radius > 0.001 ? sphere.radius : 8;
    const c: Vec3 = Number.isFinite(sphere.center.x)
      ? [sphere.center.x, sphere.center.y, sphere.center.z]
      : [0, 0, 0];
    return { cloned: scene, bounds: { center: c, radius: r } };
  }, [gltf.scene]);

  useEffect(() => {
    onBounds(bounds);
  }, [bounds, onBounds]);

  return (
    <primitive
      object={cloned}
      onPointerMove={onHover}
      onPointerOut={onLeave}
      onClick={onPick}
    />
  );
}

function StlModel({
  url,
  label,
  onHover,
  onLeave,
  onPick,
  onBounds,
}: {
  url: string;
  label: string;
  onHover: (e: ThreeEvent<PointerEvent>) => void;
  onLeave: () => void;
  onPick: (e: ThreeEvent<MouseEvent>) => void;
  onBounds: (bounds: SceneBounds) => void;
}) {
  const rawGeo = useLoader(STLLoader, resolveAssetUrl(url));
  const { geometry, bounds } = useMemo(() => {
    const geo = rawGeo.clone();
    geo.computeVertexNormals();
    geo.computeBoundingSphere();
    const sphere = geo.boundingSphere;
    const r = sphere && Number.isFinite(sphere.radius) && sphere.radius > 0.001 ? sphere.radius : 8;
    const c: Vec3 =
      sphere && Number.isFinite(sphere.center.x)
        ? [sphere.center.x, sphere.center.y, sphere.center.z]
        : [0, 0, 0];
    return { geometry: geo, bounds: { center: c, radius: r } };
  }, [rawGeo]);

  useEffect(() => {
    onBounds(bounds);
  }, [bounds, onBounds]);

  return (
    <mesh
      name={label.replace(/\.stl$/i, '') || 'STL_Part'}
      geometry={geometry}
      castShadow
      receiveShadow
      onPointerMove={onHover}
      onPointerOut={onLeave}
      onClick={onPick}
    >
      <meshStandardMaterial color="#94a3b8" roughness={0.4} metalness={0.45} />
    </mesh>
  );
}

function FaceHighlight({ hover, arrowLen }: { hover: HoverFace; arrowLen: number }) {
  const triGeo = useMemo(() => {
    if (!hover.triangle) return null;
    const geo = new THREE.BufferGeometry();
    const verts = new Float32Array([
      ...hover.triangle[0],
      ...hover.triangle[1],
      ...hover.triangle[2],
    ]);
    geo.setAttribute('position', new THREE.BufferAttribute(verts, 3));
    return geo;
  }, [hover.triangle]);

  useEffect(() => {
    return () => triGeo?.dispose();
  }, [triGeo]);

  const tip: Vec3 = [
    hover.hitPoint[0] + hover.faceNormal[0] * arrowLen,
    hover.hitPoint[1] + hover.faceNormal[1] * arrowLen,
    hover.hitPoint[2] + hover.faceNormal[2] * arrowLen,
  ];

  return (
    <group>
      {triGeo && (
        <mesh geometry={triGeo}>
          <meshBasicMaterial color="#38bdf8" transparent opacity={0.45} side={THREE.DoubleSide} />
        </mesh>
      )}
      <Line points={[hover.hitPoint, tip]} color="#38bdf8" lineWidth={2} />
    </group>
  );
}

function PinMarker3D({
  pin,
  selected,
  markerScale,
  onSelect,
}: {
  pin: Pin3D;
  selected: boolean;
  markerScale: number;
  onSelect: () => void;
}) {
  const arrowLen = markerScale * 2.2;
  const sphereRadius = markerScale * 0.16;
  const tip: Vec3 = [
    pin.hitPoint[0] + pin.faceNormal[0] * arrowLen,
    pin.hitPoint[1] + pin.faceNormal[1] * arrowLen,
    pin.hitPoint[2] + pin.faceNormal[2] * arrowLen,
  ];
  const color = selected ? '#fbbf24' : '#f43f5e';

  return (
    <group>
      <mesh position={pin.hitPoint}>
        <sphereGeometry args={[sphereRadius, 16, 16]} />
        <meshBasicMaterial color={color} />
      </mesh>
      <Line points={[pin.hitPoint, tip]} color={color} lineWidth={2.5} />
      <Html position={tip} center>
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            onSelect();
          }}
          className={`flex h-6 min-w-6 items-center justify-center rounded-full px-1.5 font-mono text-[11px] font-bold shadow-lg ring-2 transition ${
            selected
              ? 'scale-110 bg-amber-400 text-slate-950 ring-white'
              : 'bg-rose-500 text-white ring-slate-950 hover:scale-110'
          }`}
        >
          {pin.id}
        </button>
      </Html>
    </group>
  );
}

/**
 * Autodesk Inventor 導覽手勢 + 依模型真實包圍盒自動對焦鏡頭（不更動原始頂點座標）
 */
function InventorCameraControls({ bounds, homeTick }: { bounds: SceneBounds; homeTick: number }) {
  const controlsRef = useRef<ComponentRef<typeof OrbitControls> | null>(null);
  const { camera, gl } = useThree();
  const [shiftDown, setShiftDown] = useState(false);

  const resetHome = useCallback(() => {
    const dist = Math.max(0.5, bounds.radius * 2.6);
    camera.position.set(
      bounds.center[0] + dist * 0.72,
      bounds.center[1] + dist * 0.56,
      bounds.center[2] + dist * 0.72,
    );
    camera.near = Math.max(0.001, dist * 0.001);
    camera.far = Math.max(2000, dist * 60);
    if (camera instanceof THREE.OrthographicCamera) {
      camera.zoom = Math.max(0.2, 220 / Math.max(1, bounds.radius));
    }
    camera.updateProjectionMatrix();

    if (controlsRef.current) {
      controlsRef.current.target.set(...bounds.center);
      controlsRef.current.update();
    }
  }, [camera, bounds]);

  useEffect(() => {
    resetHome();
  }, [homeTick, resetHome]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Shift') setShiftDown(true);
      if (e.key === 'Home') {
        const t = e.target as HTMLElement | null;
        if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA')) return;
        e.preventDefault();
        resetHome();
      }
    };
    const onKeyUp = (e: KeyboardEvent) => {
      if (e.key === 'Shift') setShiftDown(false);
    };
    const onBlur = () => setShiftDown(false);

    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    window.addEventListener('blur', onBlur);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
      window.removeEventListener('blur', onBlur);
    };
  }, [resetHome]);

  useEffect(() => {
    const dom = gl.domElement;
    let lastMid = 0;
    const onMouseDown = (e: MouseEvent) => {
      if (e.button === 1) {
        e.preventDefault();
        const now = Date.now();
        if (now - lastMid < 320) {
          resetHome();
          lastMid = 0;
        } else {
          lastMid = now;
        }
      }
    };
    dom.addEventListener('mousedown', onMouseDown);
    return () => dom.removeEventListener('mousedown', onMouseDown);
  }, [gl.domElement, resetHome]);

  return (
    <OrbitControls
      ref={controlsRef}
      makeDefault
      enableDamping
      dampingFactor={0.12}
      screenSpacePanning
      target={bounds.center}
      mouseButtons={{
        LEFT: undefined,
        MIDDLE: shiftDown ? THREE.MOUSE.ROTATE : THREE.MOUSE.PAN,
        RIGHT: undefined,
      }}
    />
  );
}

export function Stage3D({
  source,
  pins,
  selectedPinId,
  onChangeSource,
  onAddPin,
  onSelectPin,
  onStatus,
}: Stage3DProps) {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [pathInput, setPathInput] = useState('');
  const [projection, setProjection] = useState<'perspective' | 'orthographic'>('perspective');
  const [bounds, setBounds] = useState<SceneBounds>(DEFAULT_BOUNDS);
  const [homeTick, setHomeTick] = useState(0);
  const [hoverFace, setHoverFace] = useState<HoverFace | null>(null);
  const [isDragOver, setIsDragOver] = useState(false);
  const [converting, setConverting] = useState(false);

  const markerScale = Math.max(0.05, bounds.radius / 8);

  const loadModelFile = useCallback(
    async (file: File) => {
      const lower = file.name.toLowerCase();
      const isCad = lower.endsWith('.step') || lower.endsWith('.stp') || lower.endsWith('.ipt');
      const isMesh = lower.endsWith('.glb') || lower.endsWith('.gltf') || lower.endsWith('.stl');
      if (!isCad && !isMesh) {
        onStatus('3D 版支援 .step / .stp / .ipt（亦相容 .glb / .gltf / .stl）');
        return;
      }

      if (isCad) {
        setConverting(true);
        onStatus(`正在解析 ${file.name}（${lower.endsWith('.ipt') ? 'Inventor 本機引擎' : 'STEP 幾何引擎'}）...`);
        try {
          const buf = await file.arrayBuffer();
          const dataBase64 = arrayBufferToBase64(buf);
          const res = await apiFetch('/api/convert-3d', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ filename: file.name, dataBase64 }),
          });
          const payload = (await res.json().catch(() => ({}))) as { ok?: boolean; url?: string; error?: string };
          if (!res.ok || !payload.ok || !payload.url) {
            throw new Error(payload.error || `HTTP ${res.status}`);
          }
          onChangeSource({
            type: 'gltf',
            label: file.name,
            url: payload.url,
          });
          setHomeTick((t) => t + 1);
          onStatus(`已載入 CAD 模型：${file.name}`);
        } catch (err) {
          onStatus(`CAD 解析失敗：${err instanceof Error ? err.message : String(err)}`);
        } finally {
          setConverting(false);
        }
        return;
      }

      const url = URL.createObjectURL(file);
      onChangeSource({
        type: lower.endsWith('.stl') ? 'stl' : 'gltf',
        label: file.name,
        url,
      });
      setHomeTick((t) => t + 1);
      onStatus(`已載入 3D 模型：${file.name}`);
    },
    [onChangeSource, onStatus],
  );

  const handleLoadFromPath = () => {
    const raw = pathInput.trim().replace(/^["']|["']$/g, '');
    if (!raw) return;
    const lower = raw.toLowerCase();
    if (!/\.(step|stp|ipt|glb|gltf|stl)(\?.*)?$/i.test(lower)) {
      onStatus('請輸入 .step / .stp / .ipt 模型路徑（亦相容 .glb / .stl）');
      return;
    }
    onChangeSource({
      type: lower.endsWith('.stl') ? 'stl' : 'gltf',
      label: raw,
      url: raw,
    });
    setHomeTick((t) => t + 1);
    onStatus(`正在載入 3D 模型：${raw}`);
  };

  const handleDrop = (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setIsDragOver(false);
    const file = e.dataTransfer.files?.[0];
    if (file) void loadModelFile(file);
  };

  const handleHover = useCallback(
    (e: ThreeEvent<PointerEvent>) => {
      e.stopPropagation();
      const hit = extractFaceHit(e, Math.max(0.002, markerScale * 0.025));
      setHoverFace(hit);
    },
    [markerScale],
  );

  const handleLeave = useCallback(() => {
    setHoverFace(null);
  }, []);

  const handlePick = useCallback(
    (e: ThreeEvent<MouseEvent>) => {
      if (e.button !== 0) return;
      e.stopPropagation();
      const hit = extractFaceHit(e, Math.max(0.002, markerScale * 0.025));
      if (!hit) return;
      onAddPin({
        space: '3d',
        meshName: hit.meshName,
        hitPoint: hit.hitPoint,
        faceNormal: hit.faceNormal,
        bboxSize: hit.bboxSize,
        instruction: '',
      });
      onStatus(
        `已標註 3D 面：${hit.meshName} @ [${hit.hitPoint.join(', ')}] 法向量 [${hit.faceNormal.join(', ')}]`,
      );
    },
    [markerScale, onAddPin, onStatus],
  );

  const handleBounds = useCallback((next: SceneBounds) => {
    setBounds(next);
  }, []);

  return (
    <div
      className="relative flex h-full w-full flex-col overflow-hidden bg-slate-950"
      onDragOver={(e) => {
        e.preventDefault();
        setIsDragOver(true);
      }}
      onDragLeave={() => setIsDragOver(false)}
      onDrop={handleDrop}
    >
      {/* 頂部緊湊 3D 控制列 */}
      <div className="flex flex-wrap items-center gap-1.5 border-b border-slate-800 bg-slate-900/90 px-2.5 py-1.5 text-xs">
        <input
          type="text"
          value={pathInput}
          onChange={(e) => setPathInput(e.target.value)}
          onKeyDown={(e) => e.key === 'Enter' && handleLoadFromPath()}
          placeholder="貼本機 .step / .stp / .ipt 路徑（或直接拖檔進來）"
          className="min-w-[140px] flex-1 rounded border border-slate-700 bg-slate-950 px-2 py-1 text-xs text-slate-200 placeholder-slate-500 focus:border-sky-500 focus:outline-none"
        />
        <button
          type="button"
          onClick={handleLoadFromPath}
          className="rounded bg-slate-800 px-2 py-1 text-slate-200 hover:bg-slate-700"
        >
          載入
        </button>
        <button
          type="button"
          disabled={converting}
          onClick={() => fileInputRef.current?.click()}
          className="rounded bg-slate-800 px-2 py-1 text-slate-200 hover:bg-slate-700 disabled:opacity-50"
        >
          {converting ? '解析中…' : '選檔'}
        </button>
        <input
          ref={fileInputRef}
          type="file"
          accept=".step,.stp,.ipt,.glb,.gltf,.stl"
          className="hidden"
          onChange={(e) => {
            const file = e.target.files?.[0];
            if (file) void loadModelFile(file);
            e.target.value = '';
          }}
        />
        <button
          type="button"
          onClick={() => {
            onChangeSource({ type: 'demo', label: '範例機械組件' });
            setHomeTick((t) => t + 1);
          }}
          className="rounded bg-slate-800 px-2 py-1 text-slate-300 hover:bg-slate-700"
        >
          範例
        </button>
        <button
          type="button"
          onClick={() => setProjection((p) => (p === 'perspective' ? 'orthographic' : 'perspective'))}
          className="rounded bg-slate-800 px-2 py-1 text-sky-300 hover:bg-slate-700"
          title="切換透視 / 正交投影"
        >
          {projection === 'perspective' ? '透視' : '正交'}
        </button>
        <button
          type="button"
          onClick={() => setHomeTick((t) => t + 1)}
          className="rounded bg-slate-800 px-2 py-1 text-slate-200 hover:bg-slate-700"
          title="歸位視角（Home 或連點中鍵）"
        >
          歸位
        </button>
      </div>

      {/* Three.js 畫布 */}
      <div className="relative flex-1">
        <Canvas shadows dpr={[1, 2]} onPointerMissed={() => onSelectPin(null, false)}>
          <color attach="background" args={['#0b1120']} />
          {projection === 'perspective' ? (
            <PerspectiveCamera makeDefault position={[16, 12, 16]} fov={42} near={0.05} far={5000} />
          ) : (
            <OrthographicCamera makeDefault position={[16, 12, 16]} zoom={28} near={-2000} far={5000} />
          )}

          <ambientLight intensity={0.7} />
          <directionalLight position={[14, 20, 12]} intensity={1.15} castShadow />
          <directionalLight position={[-12, 8, -10]} intensity={0.45} />

          <Grid
            args={[60, 60]}
            cellSize={Math.max(0.5, Math.round(markerScale))}
            cellThickness={0.5}
            cellColor="#1e293b"
            sectionSize={Math.max(2.5, Math.round(markerScale) * 5)}
            sectionThickness={1}
            sectionColor="#334155"
            fadeDistance={Math.max(50, bounds.radius * 8)}
            infiniteGrid
          />

          <ModelErrorBoundary key={`${source.type}:${source.url ?? 'demo'}`} onError={onStatus}>
            <Suspense fallback={null}>
              {source.type === 'demo' && (
                <DemoAssembly
                  onHover={handleHover}
                  onLeave={handleLeave}
                  onPick={handlePick}
                  onBounds={handleBounds}
                />
              )}
              {source.type === 'gltf' && source.url && (
                <GltfModel
                  url={source.url}
                  onHover={handleHover}
                  onLeave={handleLeave}
                  onPick={handlePick}
                  onBounds={handleBounds}
                />
              )}
              {source.type === 'stl' && source.url && (
                <StlModel
                  url={source.url}
                  label={source.label}
                  onHover={handleHover}
                  onLeave={handleLeave}
                  onPick={handlePick}
                  onBounds={handleBounds}
                />
              )}
            </Suspense>
          </ModelErrorBoundary>

          {hoverFace && <FaceHighlight hover={hoverFace} arrowLen={markerScale * 1.8} />}

          {pins.map((pin) => (
            <PinMarker3D
              key={pin.id}
              pin={pin}
              selected={pin.id === selectedPinId}
              markerScale={markerScale}
              onSelect={() => onSelectPin(pin.id, false)}
            />
          ))}

          <InventorCameraControls bounds={bounds} homeTick={homeTick} />

          <GizmoHelper alignment="top-right" margin={[62, 62]}>
            <GizmoViewcube
              color="#1e293b"
              textColor="#e2e8f0"
              strokeColor="#475569"
              hoverColor="#0284c7"
            />
          </GizmoHelper>
        </Canvas>

        {/* 左上即時滑鼠指到的面資訊 */}
        {hoverFace && (
          <div className="pointer-events-none absolute left-2.5 top-2.5 rounded-lg bg-slate-900/90 px-2.5 py-1 font-mono text-[10px] text-sky-300 ring-1 ring-sky-500/40">
            <div>Mesh: {hoverFace.meshName}</div>
            <div className="text-slate-300">
              Hit: [{hoverFace.hitPoint.join(', ')}] · N: [{hoverFace.faceNormal.join(', ')}]
            </div>
          </div>
        )}

        {isDragOver && (
          <div className="pointer-events-none absolute inset-3 z-40 flex items-center justify-center rounded-2xl border-2 border-dashed border-sky-400 bg-sky-950/70 text-sm font-semibold text-sky-200">
            放開即可載入 .step / .stp / .ipt 模型
          </div>
        )}

        {converting && (
          <div className="pointer-events-none absolute inset-0 z-30 flex items-center justify-center bg-slate-950/60 backdrop-blur-[1px]">
            <div className="rounded-xl border border-slate-700 bg-slate-900/95 px-4 py-2.5 text-xs font-medium text-sky-300 shadow-xl">
              正在解析 CAD 模型幾何，請稍候…
            </div>
          </div>
        )}

        <div className="pointer-events-none absolute bottom-2 left-2.5 rounded bg-slate-900/85 px-2 py-0.5 text-[10px] text-slate-400 ring-1 ring-slate-800">
          中鍵平移 · Shift+中鍵旋轉 · 滾輪縮放 · 連點中鍵歸位 · 左鍵點面插針
        </div>
      </div>
    </div>
  );
}
