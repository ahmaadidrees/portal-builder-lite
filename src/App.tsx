import { useEffect, useRef, useState } from "react";
import PanoramaViewer, { type PanoramaViewerHandle } from "./components/PanoramaViewer";

interface PanoramaScene {
  mode: "demo" | "openai";
  title: string;
  subtitle: string;
  description: string;
  prompt: string;
  image: string;
  size: string;
}

const starterPrompts = [
  "A floating rainforest research station in 2080",
  "A moonlit harbor city in ancient Alexandria",
  "A kid-safe Mars colony built inside lava tubes",
  "A tiny medieval castle town preparing for a festival",
];

const accessCodeStorageKey = "image-explorer-access-code";

export default function App() {
  const [accessCode, setAccessCode] = useState("");
  const [isUnlocked, setIsUnlocked] = useState(false);
  const [prompt, setPrompt] = useState(starterPrompts[0]);
  const [quality, setQuality] = useState<"low" | "medium">("low");
  const [scene, setScene] = useState<PanoramaScene | null>(null);
  const [isGenerating, setIsGenerating] = useState(false);
  const [error, setError] = useState("");
  const viewerRef = useRef<HTMLDivElement | null>(null);
  const panoramaRef = useRef<PanoramaViewerHandle | null>(null);

  useEffect(() => {
    const savedCode = window.localStorage.getItem(accessCodeStorageKey);

    if (savedCode) {
      setAccessCode(savedCode);
      setIsUnlocked(true);
    }
  }, []);

  function unlockApp() {
    const code = accessCode.trim();

    if (!code) {
      setError("Enter the class access code.");
      return;
    }

    window.localStorage.setItem(accessCodeStorageKey, code);
    setAccessCode(code);
    setIsUnlocked(true);
    setError("");
  }

  function lockApp(message = "") {
    window.localStorage.removeItem(accessCodeStorageKey);
    setAccessCode("");
    setIsUnlocked(false);
    setError(message);
  }

  async function generatePanorama() {
    const worldPrompt = prompt.trim();

    if (!worldPrompt) {
      setError("Describe a world first.");
      return;
    }

    setError("");
    setIsGenerating(true);

    try {
      const response = await fetch("/api/panorama", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ prompt: worldPrompt, quality, accessCode }),
      });
      const data = (await response.json()) as PanoramaScene | { error?: string };

      if (!response.ok) {
        if (response.status === 401) {
          lockApp("Class code expired or incorrect. Enter it again.");
          return;
        }

        throw new Error("error" in data ? data.error ?? "Could not generate panorama." : "Could not generate panorama.");
      }

      setScene(data as PanoramaScene);
    } catch (caughtError) {
      setError(caughtError instanceof Error ? caughtError.message : "Could not generate panorama.");
    } finally {
      setIsGenerating(false);
    }
  }

  function requestFullscreen() {
    void viewerRef.current?.requestFullscreen?.();
  }

  if (!isUnlocked) {
    return (
      <main className="gate-shell">
        <section className="gate-card">
          <p className="eyebrow">Image Explorer</p>
          <h1>Enter your class code.</h1>
          <p>Ask your teacher for today&apos;s access code before generating 360 images.</p>
          <div className="gate-form">
            <input
              autoFocus
              value={accessCode}
              onChange={(event) => setAccessCode(event.target.value)}
              placeholder="Class code"
              type="password"
              onKeyDown={(event) => {
                if (event.key === "Enter") {
                  unlockApp();
                }
              }}
            />
            <button className="primary-button" type="button" onClick={unlockApp}>
              Unlock
            </button>
          </div>
          {error ? <p className="error-line">{error}</p> : null}
        </section>
      </main>
    );
  }

  return (
    <main className="app-shell">
      <section className="top-bar">
        <div>
          <p className="eyebrow">Image Explorer</p>
          <h1>Generate a world. Look all around.</h1>
        </div>
        <div className="top-actions">
          <button className="ghost-button" type="button" onClick={() => lockApp()} disabled={isGenerating}>
            Change Class Code
          </button>
          <button className="ghost-button" type="button" onClick={requestFullscreen} disabled={!scene?.image}>
            Full Screen
          </button>
        </div>
      </section>

      <section className="composer-strip">
        <input
          value={prompt}
          onChange={(event) => setPrompt(event.target.value)}
          placeholder="Describe a world students can inspect..."
          onKeyDown={(event) => {
            if (event.key === "Enter") {
              void generatePanorama();
            }
          }}
        />
        <div className="segmented">
          {(["low", "medium"] as const).map((value) => (
            <button
              key={value}
              className={value === quality ? "segment active" : "segment"}
              type="button"
              onClick={() => setQuality(value)}
            >
              {value === "low" ? "Fast" : "Sharp"}
            </button>
          ))}
        </div>
        <button className="primary-button" type="button" onClick={() => void generatePanorama()} disabled={isGenerating}>
          {isGenerating ? "Generating..." : "Generate"}
        </button>
      </section>

      <div className="starter-row">
        {starterPrompts.map((starter) => (
          <button key={starter} type="button" className="starter-pill" onClick={() => setPrompt(starter)}>
            {starter}
          </button>
        ))}
      </div>

      {error ? <p className="error-line">{error}</p> : null}

      <section className="single-layout">
        <article className="viewer-card" ref={viewerRef}>
          <div className="viewer-overlay">
            <div>
              <p className="eyebrow">{scene?.mode === "openai" ? "Live GPT Image 2" : "Aqua 360 Viewer"}</p>
              <h2>{scene?.title ?? "Ready when you are"}</h2>
              <p>{scene?.description ?? "Generate one 360 panorama, then drag to look around and inspect details."}</p>
            </div>
            <div className="progress-chip">{scene?.size ?? (quality === "low" ? "2048x1024" : "3072x1536")}</div>
          </div>

          {scene?.image ? (
            <>
              <PanoramaViewer ref={panoramaRef} image={scene.image} />
              <div className="viewer-controls" aria-label="Panorama controls">
                <span className="viewer-hint">Scroll over a detail to zoom there</span>
                <button type="button" onClick={() => panoramaRef.current?.zoomIn()} aria-label="Zoom in">
                  +
                </button>
                <button type="button" onClick={() => panoramaRef.current?.zoomOut()} aria-label="Zoom out">
                  -
                </button>
                <button type="button" onClick={() => panoramaRef.current?.resetView()}>
                  Reset
                </button>
              </div>
            </>
          ) : isGenerating ? (
            <div className="empty-viewer loading-state">
              <div className="loader-ring" />
              <p>Generating one equirectangular panorama...</p>
            </div>
          ) : (
            <div className="empty-viewer idle-state">
              <div className="idle-orb" />
              <p>Type a world idea above, then generate a 360 image.</p>
              <small>Students can drag to explore. There is no movement system in this simplified version.</small>
            </div>
          )}
        </article>

        <aside className="info-panel compact">
          <div>
            <p className="eyebrow">How To Use</p>
            <p>Enter a world idea, generate, then drag inside the viewer to look around. Use Full Screen for projection or group discussion.</p>
          </div>

          <div>
            <p className="eyebrow">Access</p>
            <p>This browser is unlocked with the class code. Use Change Class Code if a student needs to re-enter it.</p>
          </div>

          <div>
            <p className="eyebrow">Classroom Prompt Ideas</p>
            <p>Try a historical place, a future habitat, an ecosystem, a book setting, or the inside of a science concept.</p>
          </div>

          {scene ? (
            <div>
              <p className="eyebrow">Generated Prompt</p>
              <p>{scene.prompt}</p>
            </div>
          ) : null}
        </aside>
      </section>
    </main>
  );
}
