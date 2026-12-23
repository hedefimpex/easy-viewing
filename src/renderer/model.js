import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';

const LOADERS = {
  obj: ['OBJLoader', () => import('three/addons/loaders/OBJLoader.js')],
  fbx: ['FBXLoader', () => import('three/addons/loaders/FBXLoader.js')],
  gltf: ['GLTFLoader', () => import('three/addons/loaders/GLTFLoader.js')],
  glb: ['GLTFLoader', () => import('three/addons/loaders/GLTFLoader.js')],
  stl: ['STLLoader', () => import('three/addons/loaders/STLLoader.js')],
  ply: ['PLYLoader', () => import('three/addons/loaders/PLYLoader.js')],
  dae: ['ColladaLoader', () => import('three/addons/loaders/ColladaLoader.js')],
  '3ds': ['TDSLoader', () => import('three/addons/loaders/TDSLoader.js')],
  '3mf': ['ThreeMFLoader', () => import('three/addons/loaders/3MFLoader.js')],
  wrl: ['VRMLLoader', () => import('three/addons/loaders/VRMLLoader.js')],
  vrml: ['VRMLLoader', () => import('three/addons/loaders/VRMLLoader.js')],
  usd: ['USDLoader', () => import('three/addons/loaders/USDLoader.js')],
  usda: ['USDLoader', () => import('three/addons/loaders/USDLoader.js')],
  usdc: ['USDLoader', () => import('three/addons/loaders/USDLoader.js')],
  usdz: ['USDLoader', () => import('three/addons/loaders/USDLoader.js')],
  amf: ['AMFLoader', () => import('three/addons/loaders/AMFLoader.js')],
  kmz: ['KMZLoader', () => import('three/addons/loaders/KMZLoader.js')],
};

const material = () => new THREE.MeshStandardMaterial({ color: 0x9fb4cc, metalness: 0.15, roughness: 0.55, side: THREE.DoubleSide });

// STEP/IGES: OpenCascade (WebAssembly) ile üçgenlenir. Kütüphane eval kullandığı için
// sayfanın güvenlik politikasının dışında, kendi worker'ında çalışır.
async function loadCad(ctx) {
  const format = { stp: 'step', step: 'step', igs: 'iges', iges: 'iges', brep: 'brep' }[ctx.info.ext];
  const buffer = await ctx.bytes();
  const worker = new Worker('ev://app/occt-import-js-worker.js');
  ctx.onCleanup(() => worker.terminate());
  const result = await new Promise((resolve, reject) => {
    worker.onmessage = (event) => resolve(event.data);
    worker.onerror = () => reject(new Error('CAD dosyası okunamadı'));
    worker.postMessage({ format, buffer, params: null });
  });
  worker.terminate();
  if (!result?.success) throw new Error('CAD dosyası okunamadı');
  const group = new THREE.Group();
  for (const mesh of result.meshes) {
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.Float32BufferAttribute(mesh.attributes.position.array, 3));
    geometry.setIndex(mesh.index.array);
    geometry.computeVertexNormals();
    group.add(new THREE.Mesh(geometry, material()));
  }
  return group;
}

async function load(ctx) {
  const entry = LOADERS[ctx.info.ext];
  if (!entry) return loadCad(ctx);
  const Loader = (await entry[1]())[entry[0]];
  const loaded = await new Loader().loadAsync(ctx.url);
  if (loaded.isBufferGeometry) {
    if (ctx.info.ext === 'ply' && !loaded.index && !loaded.attributes.normal) {
      return new THREE.Points(loaded, new THREE.PointsMaterial({ size: 1, sizeAttenuation: false, vertexColors: !!loaded.attributes.color }));
    }
    if (!loaded.attributes.normal) loaded.computeVertexNormals();
    const mat = material();
    if (loaded.attributes.color) { mat.vertexColors = true; mat.color.set(0xffffff); }
    return new THREE.Mesh(loaded, mat);
  }
  const object = loaded.scene || loaded;
  if (ctx.info.ext === 'obj') object.traverse((n) => { if (n.isMesh) n.material = material(); });
  return object;
}

export async function showModel(ctx) {
  const object = await load(ctx);
  const holder = ctx.page();
  const renderer = new THREE.WebGLRenderer({ antialias: true });
  renderer.setPixelRatio(devicePixelRatio);
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  holder.append(renderer.domElement);

  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0x26282d);
  scene.environment = new THREE.PMREMGenerator(renderer).fromScene(new RoomEnvironment(), 0.04).texture;
  scene.add(object);

  const box = new THREE.Box3().setFromObject(object);
  if (box.isEmpty()) throw new Error('Modelde görünür geometri yok');
  const center = box.getCenter(new THREE.Vector3());
  const radius = box.getSize(new THREE.Vector3()).length() / 2 || 1;
  const camera = new THREE.PerspectiveCamera(40, 1, radius / 100, radius * 100);
  camera.position.copy(center).add(new THREE.Vector3(1, 0.7, 1.3).normalize().multiplyScalar(radius * 3));
  const controls = new OrbitControls(camera, renderer.domElement);
  controls.target.copy(center);
  controls.zoomToCursor = true;
  holder.dataset.zoom = 'own';

  const resize = () => {
    const { clientWidth: w, clientHeight: h } = holder;
    if (!w || !h) return;
    renderer.setSize(w, h);
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
  };
  const observer = new ResizeObserver(resize);
  observer.observe(holder);
  resize();
  renderer.setAnimationLoop(() => { controls.update(); renderer.render(scene, camera); });
  ctx.onCleanup(() => {
    observer.disconnect();
    renderer.setAnimationLoop(null);
    controls.dispose();
    renderer.dispose();
    renderer.forceContextLoss();
  });
}
