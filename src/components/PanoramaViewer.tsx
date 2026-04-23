import { forwardRef, useEffect, useImperativeHandle, useRef } from "react";
import * as THREE from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";

interface PanoramaViewerProps {
  image: string;
}

export interface PanoramaViewerHandle {
  resetView: () => void;
  zoomIn: () => void;
  zoomOut: () => void;
}

const defaultFov = 76;
const minFov = 38;
const maxFov = 92;
const cameraDistance = 0.01;
const cursorZoomFocus = 0.8;

const PanoramaViewer = forwardRef<PanoramaViewerHandle, PanoramaViewerProps>(function PanoramaViewer({ image }, ref) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const cameraRef = useRef<THREE.PerspectiveCamera | null>(null);
  const controlsRef = useRef<OrbitControls | null>(null);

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

  useEffect(() => {
    const container = containerRef.current;
    if (!container) {
      return;
    }

    const renderer = new THREE.WebGLRenderer({ antialias: true });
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

    let frameId = 0;

    const renderFrame = () => {
      controls.update();
      renderer.render(scene, camera);
      frameId = window.requestAnimationFrame(renderFrame);
    };

    const onResize = () => {
      if (!container) {
        return;
      }

      camera.aspect = container.clientWidth / container.clientHeight;
      camera.updateProjectionMatrix();
      renderer.setSize(container.clientWidth, container.clientHeight);
    };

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

    window.addEventListener("resize", onResize);
    renderer.domElement.addEventListener("wheel", onWheel, { passive: false });
    renderFrame();

    return () => {
      window.removeEventListener("resize", onResize);
      renderer.domElement.removeEventListener("wheel", onWheel);
      window.cancelAnimationFrame(frameId);
      controls.dispose();
      controlsRef.current = null;
      cameraRef.current = null;
      texture.dispose();
      geometry.dispose();
      material.dispose();
      renderer.dispose();
      renderer.domElement.remove();
    };
  }, [image]);

  return <div className="viewer-canvas" ref={containerRef} />;
});

export default PanoramaViewer;
