import { forwardRef, useEffect, useImperativeHandle, useRef, useState } from "react";
import * as THREE from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import type { Portal } from "../portalWorld";

interface PanoramaViewerProps {
  image: string;
  isAddingPortal?: boolean;
  portals?: Portal[];
  onPlacePortal?: (position: { yaw: number; pitch: number; x: number; y: number; referenceImage?: string }) => void;
  onActivatePortal?: (portal: Portal) => void;
  onCancelPortalPlacement?: () => void;
  onTogglePortalPlacement?: () => void;
}

export interface PanoramaViewerHandle {
  resetView: () => void;
  resize: () => void;
  rotate: (yawDelta: number, pitchDelta: number) => void;
  zoomIn: () => void;
  zoomOut: () => void;
}

const defaultFov = 76;
const minFov = 38;
const maxFov = 92;
const cameraDistance = 0.01;
const cursorZoomFocus = 0.8;
const portalDistance = 480;
const portalSize = 34;
const dragClickThreshold = 7;

interface PortalVisual {
  group: THREE.Group;
  hitMesh: THREE.Mesh;
  rings: THREE.Mesh[];
  core: THREE.Mesh;
  spinner: THREE.Mesh;
}

const PanoramaViewer = forwardRef<PanoramaViewerHandle, PanoramaViewerProps>(function PanoramaViewer(
  {
    image,
    isAddingPortal = false,
    portals = [],
    onActivatePortal,
    onCancelPortalPlacement,
    onPlacePortal,
    onTogglePortalPlacement,
  },
  ref,
) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const cameraRef = useRef<THREE.PerspectiveCamera | null>(null);
  const controlsRef = useRef<OrbitControls | null>(null);
  const resizeRef = useRef<() => void>(() => undefined);
  const isAddingPortalRef = useRef(isAddingPortal);
  const portalsRef = useRef(portals);
  const onActivatePortalRef = useRef(onActivatePortal);
  const onCancelPortalPlacementRef = useRef(onCancelPortalPlacement);
  const onPlacePortalRef = useRef(onPlacePortal);
  const onTogglePortalPlacementRef = useRef(onTogglePortalPlacement);
  const [aimPosition, setAimPosition] = useState({ x: 0, y: 0, isInside: false });

  useEffect(() => {
    isAddingPortalRef.current = isAddingPortal;
    portalsRef.current = portals;
    onActivatePortalRef.current = onActivatePortal;
    onCancelPortalPlacementRef.current = onCancelPortalPlacement;
    onPlacePortalRef.current = onPlacePortal;
    onTogglePortalPlacementRef.current = onTogglePortalPlacement;
  }, [isAddingPortal, onActivatePortal, onCancelPortalPlacement, onPlacePortal, onTogglePortalPlacement, portals]);

  useImperativeHandle(ref, () => ({
    resetView() {
      const camera = cameraRef.current;
      const controls = controlsRef.current;

      if (!camera || !controls) {
        return;
      }

      camera.fov = defaultFov;
      camera.position.set(0, 0, cameraDistance);
      camera.updateProjectionMatrix();
      controls.reset();
    },
    resize() {
      resizeRef.current();
    },
    rotate(yawDelta: number, pitchDelta: number) {
      rotateCamera(yawDelta, pitchDelta);
    },
    zoomIn() {
      setFov(-10);
    },
    zoomOut() {
      setFov(10);
    },
  }));

  function setFov(delta: number) {
    const camera = cameraRef.current;

    if (!camera) {
      return;
    }

    camera.fov = THREE.MathUtils.clamp(camera.fov + delta, minFov, maxFov);
    camera.updateProjectionMatrix();
  }

  function rotateCamera(yawDelta: number, pitchDelta: number) {
    const camera = cameraRef.current;
    const controls = controlsRef.current;

    if (!camera || !controls) {
      return;
    }

    const offset = camera.position.clone().sub(controls.target);
    const spherical = new THREE.Spherical().setFromVector3(offset);
    spherical.theta += yawDelta;
    spherical.phi = THREE.MathUtils.clamp(
      spherical.phi + pitchDelta,
      controls.minPolarAngle,
      controls.maxPolarAngle,
    );
    camera.position.copy(controls.target).add(new THREE.Vector3().setFromSpherical(spherical));
    controls.update();
  }

  useEffect(() => {
    const container = containerRef.current;
    if (!container) {
      return;
    }

    const renderer = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    renderer.setSize(container.clientWidth, container.clientHeight);
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    container.appendChild(renderer.domElement);

    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(
      defaultFov,
      container.clientWidth / container.clientHeight,
      0.1,
      1000,
    );
    camera.position.set(0, 0, cameraDistance);
    cameraRef.current = camera;

    const controls = new OrbitControls(camera, renderer.domElement);
    controls.enablePan = false;
    controls.enableZoom = false;
    controls.rotateSpeed = -0.32;
    controls.enableDamping = false;
    controls.minDistance = cameraDistance;
    controls.maxDistance = cameraDistance;
    controls.minPolarAngle = 0.08;
    controls.maxPolarAngle = Math.PI - 0.08;
    controlsRef.current = controls;

    const geometry = new THREE.SphereGeometry(500, 96, 64);
    geometry.scale(-1, 1, 1);

    const texture = new THREE.TextureLoader().load(image);
    texture.colorSpace = THREE.SRGBColorSpace;
    texture.wrapS = THREE.RepeatWrapping;
    texture.wrapT = THREE.ClampToEdgeWrapping;

    const material = new THREE.MeshBasicMaterial({ map: texture });
    const sphere = new THREE.Mesh(geometry, material);
    scene.add(sphere);

    const raycaster = new THREE.Raycaster();
    const pointer = new THREE.Vector2();
    const portalGroup = new THREE.Group();
    const portalMeshes = new Map<string, PortalVisual>();
    scene.add(portalGroup);
    let frameId = 0;
    let lastFrameTime = performance.now();
    let pointerStart: { x: number; y: number } | null = null;
    let lastPointer: { clientX: number; clientY: number; isInside: boolean } | null = null;
    const pressedKeys = new Set<string>();
    const keyVelocity = { yaw: 0, pitch: 0, zoom: 0 };

    const setRaycastPointer = (clientX: number, clientY: number) => {
      const rect = renderer.domElement.getBoundingClientRect();
      pointer.x = ((clientX - rect.left) / rect.width) * 2 - 1;
      pointer.y = -(((clientY - rect.top) / rect.height) * 2 - 1);
      raycaster.setFromCamera(pointer, camera);

      return rect;
    };

    const findPortalAtPointer = (clientX: number, clientY: number) => {
      setRaycastPointer(clientX, clientY);
      const portalHit = raycaster.intersectObjects(
        [...portalMeshes.values()].map((visual) => visual.hitMesh),
        false,
      )[0];

      if (!portalHit?.object.userData.portalId) {
        return null;
      }

      return portalsRef.current.find((item) => item.id === portalHit.object.userData.portalId) ?? null;
    };

    const placePortalAtPointer = (clientX: number, clientY: number) => {
      const rect = setRaycastPointer(clientX, clientY);
      const sphereHit = raycaster.intersectObject(sphere, false)[0];

      if (!sphereHit) {
        return false;
      }

      const { yaw, pitch } = vectorToYawPitch(sphereHit.point.clone().normalize());
      onPlacePortalRef.current?.({
        yaw,
        pitch,
        x: clientX - rect.left,
        y: clientY - rect.top,
        referenceImage: capturePortalReference(renderer.domElement, clientX, clientY),
      });

      return true;
    };

    const applyKeyboardMotion = (deltaSeconds: number) => {
      const yawTarget =
        ((pressedKeys.has("a") ? 1 : 0) - (pressedKeys.has("d") ? 1 : 0)) * 1.25;
      const pitchTarget =
        ((pressedKeys.has("w") ? 1 : 0) - (pressedKeys.has("s") ? 1 : 0)) * 1.05;
      const zoomTarget =
        ((pressedKeys.has("arrowdown") ? 1 : 0) - (pressedKeys.has("arrowup") ? 1 : 0)) * 76;
      const blend = Math.min(1, deltaSeconds * 10);

      keyVelocity.yaw += (yawTarget - keyVelocity.yaw) * blend;
      keyVelocity.pitch += (pitchTarget - keyVelocity.pitch) * blend;
      keyVelocity.zoom += (zoomTarget - keyVelocity.zoom) * blend;

      if (Math.abs(keyVelocity.yaw) > 0.001 || Math.abs(keyVelocity.pitch) > 0.001) {
        rotateCamera(keyVelocity.yaw * deltaSeconds, keyVelocity.pitch * deltaSeconds);
      }

      if (Math.abs(keyVelocity.zoom) > 0.01) {
        setFov(keyVelocity.zoom * deltaSeconds);
      }
    };

    const renderFrame = () => {
      const now = performance.now();
      const deltaSeconds = Math.min((now - lastFrameTime) / 1000, 0.05);
      lastFrameTime = now;
      applyKeyboardMotion(deltaSeconds);
      syncPortalMeshes(portalGroup, portalMeshes, portalsRef.current);
      controls.update();
      renderer.render(scene, camera);
      frameId = window.requestAnimationFrame(renderFrame);
    };

    const onResize = () => {
      if (!container) {
        return;
      }

      const width = Math.max(container.clientWidth, 1);
      const height = Math.max(container.clientHeight, 1);
      camera.aspect = width / height;
      camera.updateProjectionMatrix();
      renderer.setSize(width, height);
    };
    resizeRef.current = onResize;

    const onWheel = (event: WheelEvent) => {
      event.preventDefault();

      const rect = renderer.domElement.getBoundingClientRect();
      const pointerX = ((event.clientX - rect.left) / rect.width) * 2 - 1;
      const pointerY = -(((event.clientY - rect.top) / rect.height) * 2 - 1);
      const previousFov = camera.fov;

      setFov(THREE.MathUtils.clamp(event.deltaY * 0.04, -8, 8));

      if (event.deltaY < 0 && camera.fov < previousFov) {
        const zoomAmount = (previousFov - camera.fov) / previousFov;
        const offset = camera.position.clone().sub(controls.target);
        const spherical = new THREE.Spherical().setFromVector3(offset);

        spherical.theta -= pointerX * zoomAmount * cursorZoomFocus;
        spherical.phi = THREE.MathUtils.clamp(
          spherical.phi + pointerY * zoomAmount * cursorZoomFocus,
          controls.minPolarAngle,
          controls.maxPolarAngle,
        );

        camera.position.copy(controls.target).add(new THREE.Vector3().setFromSpherical(spherical));
        controls.update();
      }
    };

    const onPointerDown = (event: PointerEvent) => {
      pointerStart = { x: event.clientX, y: event.clientY };
      lastPointer = { clientX: event.clientX, clientY: event.clientY, isInside: true };
    };

    const onPointerMove = (event: PointerEvent) => {
      lastPointer = { clientX: event.clientX, clientY: event.clientY, isInside: true };

      if (!isAddingPortalRef.current) {
        return;
      }

      const rect = renderer.domElement.getBoundingClientRect();
      setAimPosition({
        x: event.clientX - rect.left,
        y: event.clientY - rect.top,
        isInside: true,
      });
    };

    const onPointerLeave = () => {
      if (lastPointer) {
        lastPointer = { ...lastPointer, isInside: false };
      }
      setAimPosition((current) => ({ ...current, isInside: false }));
    };

    const onPointerUp = (event: PointerEvent) => {
      if (!pointerStart) {
        return;
      }

      const distance = Math.hypot(event.clientX - pointerStart.x, event.clientY - pointerStart.y);
      pointerStart = null;

      if (distance > dragClickThreshold) {
        return;
      }

      setRaycastPointer(event.clientX, event.clientY);

      const portalHit = raycaster.intersectObjects(
        [...portalMeshes.values()].map((visual) => visual.hitMesh),
        false,
      )[0];
      if (portalHit?.object.userData.portalId) {
        const portal = portalsRef.current.find((item) => item.id === portalHit.object.userData.portalId);

        if (portal?.status === "ready") {
          onActivatePortalRef.current?.(portal);
        }
        return;
      }

      if (!isAddingPortalRef.current) {
        return;
      }

      placePortalAtPointer(event.clientX, event.clientY);
    };

    const onKeyDown = (event: KeyboardEvent) => {
      const target = event.target;
      if (
        target instanceof HTMLInputElement ||
        target instanceof HTMLTextAreaElement ||
        target instanceof HTMLSelectElement ||
        event.metaKey ||
        event.ctrlKey ||
        event.altKey
      ) {
        return;
      }

      const key = event.key.toLowerCase();
      if (key === " ") {
        event.preventDefault();
        if (!lastPointer?.isInside || !placePortalAtPointer(lastPointer.clientX, lastPointer.clientY)) {
          onTogglePortalPlacementRef.current?.();
        }
        return;
      }

      if (key === "escape") {
        event.preventDefault();
        onCancelPortalPlacementRef.current?.();
        return;
      }

      if (key === "enter") {
        const focusedPortal = lastPointer?.isInside
          ? findPortalAtPointer(lastPointer.clientX, lastPointer.clientY)
          : null;

        if (focusedPortal?.status === "ready") {
          event.preventDefault();
          onActivatePortalRef.current?.(focusedPortal);
        }
        return;
      }

      if (["w", "a", "s", "d", "arrowup", "arrowdown"].includes(key)) {
        event.preventDefault();
        pressedKeys.add(key);
      }
    };

    const onKeyUp = (event: KeyboardEvent) => {
      pressedKeys.delete(event.key.toLowerCase());
    };

    window.addEventListener("resize", onResize);
    document.addEventListener("fullscreenchange", onResize);
    const resizeObserver = new ResizeObserver(onResize);
    resizeObserver.observe(container);
    renderer.domElement.addEventListener("wheel", onWheel, { passive: false });
    renderer.domElement.addEventListener("pointerdown", onPointerDown);
    renderer.domElement.addEventListener("pointermove", onPointerMove);
    renderer.domElement.addEventListener("pointerleave", onPointerLeave);
    renderer.domElement.addEventListener("pointerup", onPointerUp);
    document.addEventListener("keydown", onKeyDown);
    document.addEventListener("keyup", onKeyUp);
    renderFrame();

    return () => {
      window.removeEventListener("resize", onResize);
      document.removeEventListener("fullscreenchange", onResize);
      resizeObserver.disconnect();
      renderer.domElement.removeEventListener("wheel", onWheel);
      renderer.domElement.removeEventListener("pointerdown", onPointerDown);
      renderer.domElement.removeEventListener("pointermove", onPointerMove);
      renderer.domElement.removeEventListener("pointerleave", onPointerLeave);
      renderer.domElement.removeEventListener("pointerup", onPointerUp);
      document.removeEventListener("keydown", onKeyDown);
      document.removeEventListener("keyup", onKeyUp);
      window.cancelAnimationFrame(frameId);
      controls.dispose();
      controlsRef.current = null;
      cameraRef.current = null;
      texture.dispose();
      geometry.dispose();
      material.dispose();
      for (const visual of portalMeshes.values()) {
        disposePortalVisual(visual);
      }
      renderer.dispose();
      renderer.domElement.remove();
    };
  }, [image]);

  return (
    <div className={isAddingPortal ? "viewer-canvas placing-portal" : "viewer-canvas"} ref={containerRef}>
      {isAddingPortal && aimPosition.isInside ? (
        <div
          className="portal-aim-reticle"
          style={{
            left: aimPosition.x,
            top: aimPosition.y,
          }}
        />
      ) : null}
    </div>
  );
});

function syncPortalMeshes(group: THREE.Group, meshes: Map<string, PortalVisual>, portals: Portal[]) {
  const activeIds = new Set(portals.map((portal) => portal.id));
  const time = performance.now() * 0.001;

  for (const [id, visual] of meshes) {
    if (!activeIds.has(id)) {
      group.remove(visual.group);
      disposePortalVisual(visual);
      meshes.delete(id);
    }
  }

  for (const portal of portals) {
    let visual = meshes.get(portal.id);

    if (!visual) {
      visual = createPortalVisual(portal);
      group.add(visual.group);
      meshes.set(portal.id, visual);
    }

    updatePortalVisual(visual, portal, time);

    const direction = yawPitchToVector(portal.yaw, portal.pitch);
    visual.group.position.copy(direction.multiplyScalar(portalDistance));
    visual.group.lookAt(0, 0, 0);
  }
}

function createPortalVisual(portal: Portal): PortalVisual {
  const group = new THREE.Group();
  const palette = getPortalPalette(portal);
  const rings = [
    new THREE.Mesh(
      new THREE.RingGeometry(portalSize * 0.72, portalSize, 96),
      new THREE.MeshBasicMaterial({ color: palette.outer, opacity: 0.88, side: THREE.DoubleSide, transparent: true }),
    ),
    new THREE.Mesh(
      new THREE.RingGeometry(portalSize * 0.48, portalSize * 0.64, 96),
      new THREE.MeshBasicMaterial({ color: palette.inner, opacity: 0.62, side: THREE.DoubleSide, transparent: true }),
    ),
    new THREE.Mesh(
      new THREE.RingGeometry(portalSize * 0.92, portalSize * 1.08, 96),
      new THREE.MeshBasicMaterial({ color: palette.glow, opacity: 0.28, side: THREE.DoubleSide, transparent: true }),
    ),
  ];
  const core = new THREE.Mesh(
    new THREE.CircleGeometry(portalSize * 0.44, 64),
    new THREE.MeshBasicMaterial({ color: palette.core, opacity: 0.24, side: THREE.DoubleSide, transparent: true }),
  );
  const spinner = new THREE.Mesh(
    new THREE.TorusGeometry(portalSize * 0.83, 2.2, 8, 56, Math.PI * 1.38),
    new THREE.MeshBasicMaterial({ color: palette.spinner, opacity: 0.92, transparent: true }),
  );
  const hitMesh = new THREE.Mesh(
    new THREE.CircleGeometry(portalSize * 1.34, 32),
    new THREE.MeshBasicMaterial({ opacity: 0, transparent: true, side: THREE.DoubleSide }),
  );

  hitMesh.userData.portalId = portal.id;
  group.add(core, ...rings, spinner, hitMesh);

  return { group, hitMesh, rings, core, spinner };
}

function updatePortalVisual(visual: PortalVisual, portal: Portal, time: number) {
  const palette = getPortalPalette(portal);
  const pulse = 1 + Math.sin(time * (portal.status === "pending" ? 6.2 : 3.2)) * 0.075;

  visual.group.scale.setScalar(portal.status === "failed" ? 0.9 : pulse);
  visual.rings.forEach((ring, index) => {
    const material = ring.material instanceof THREE.MeshBasicMaterial ? ring.material : null;
    if (!material) {
      return;
    }

    material.color.set(index === 0 ? palette.outer : index === 1 ? palette.inner : palette.glow);
    material.opacity = portal.status === "pending" ? [0.72, 0.54, 0.36][index] ?? 0.5 : [0.94, 0.66, 0.32][index] ?? 0.5;
    ring.rotation.z = time * (index % 2 === 0 ? 0.7 : -0.45) + index;
  });

  const coreMaterial = visual.core.material instanceof THREE.MeshBasicMaterial ? visual.core.material : null;
  if (coreMaterial) {
    coreMaterial.color.set(palette.core);
    coreMaterial.opacity = portal.status === "ready" ? 0.32 : portal.status === "pending" ? 0.22 : 0.12;
  }

  const spinnerMaterial = visual.spinner.material instanceof THREE.MeshBasicMaterial ? visual.spinner.material : null;
  if (spinnerMaterial) {
    spinnerMaterial.color.set(palette.spinner);
    spinnerMaterial.opacity = portal.status === "pending" ? 0.98 : portal.status === "ready" ? 0.62 : 0.2;
  }
  visual.spinner.visible = portal.status !== "failed";
  visual.spinner.rotation.z = time * (portal.status === "pending" ? 4.6 : 1.6);
}

function getPortalPalette(portal: Portal) {
  if (portal.status === "failed") {
    return { outer: 0xfb7185, inner: 0xffc4d0, glow: 0xbe123c, core: 0x4c0519, spinner: 0xffffff };
  }

  if (portal.status === "pending") {
    return { outer: 0xef4444, inner: 0xf97316, glow: 0xfb923c, core: 0x450a0a, spinner: 0xffedd5 };
  }

  if (portal.kind === "return") {
    return { outer: 0x34d399, inner: 0xfbbf24, glow: 0x86efac, core: 0x064e3b, spinner: 0xfef3c7 };
  }

  return { outer: 0x22c55e, inner: 0x38bdf8, glow: 0x86efac, core: 0x052e16, spinner: 0xdbeafe };
}

function disposePortalVisual(visual: PortalVisual) {
  visual.group.traverse((object) => {
    if (object instanceof THREE.Mesh) {
      object.geometry.dispose();
      disposeMaterial(object.material);
    }
  });
}

function yawPitchToVector(yaw: number, pitch: number) {
  const yawRad = THREE.MathUtils.degToRad(yaw);
  const pitchRad = THREE.MathUtils.degToRad(pitch);
  return new THREE.Vector3(
    Math.sin(yawRad) * Math.cos(pitchRad),
    Math.sin(pitchRad),
    -Math.cos(yawRad) * Math.cos(pitchRad),
  );
}

function vectorToYawPitch(vector: THREE.Vector3) {
  return {
    yaw: THREE.MathUtils.radToDeg(Math.atan2(vector.x, -vector.z)),
    pitch: THREE.MathUtils.radToDeg(Math.asin(vector.y)),
  };
}

function capturePortalReference(canvas: HTMLCanvasElement, clientX: number, clientY: number) {
  const rect = canvas.getBoundingClientRect();
  const pixelRatioX = canvas.width / Math.max(rect.width, 1);
  const pixelRatioY = canvas.height / Math.max(rect.height, 1);
  const centerX = (clientX - rect.left) * pixelRatioX;
  const centerY = (clientY - rect.top) * pixelRatioY;
  const cropSize = Math.min(canvas.width, canvas.height, 720);
  const sourceX = THREE.MathUtils.clamp(centerX - cropSize / 2, 0, Math.max(canvas.width - cropSize, 0));
  const sourceY = THREE.MathUtils.clamp(centerY - cropSize / 2, 0, Math.max(canvas.height - cropSize, 0));
  const output = document.createElement("canvas");

  output.width = 320;
  output.height = 320;
  output
    .getContext("2d")
    ?.drawImage(canvas, sourceX, sourceY, cropSize, cropSize, 0, 0, output.width, output.height);

  return output.toDataURL("image/jpeg", 0.72);
}

function disposeMaterial(material: THREE.Material | THREE.Material[]) {
  if (Array.isArray(material)) {
    material.forEach((item) => item.dispose());
    return;
  }

  material.dispose();
}

export default PanoramaViewer;
