import { useEffect, useRef, useState } from "react";
import PanoramaViewer, { type PanoramaViewerHandle } from "./components/PanoramaViewer";
import {
  createInitialPortalWorld,
  deleteNode,
  deletePortal,
  getCurrentNode,
  getPortalsForNode,
  linkExistingNode,
  markPortalFailed,
  markPortalReady,
  moveToNode,
  placePendingPortal,
  type PanoramaScene,
  type Portal,
  type PortalWorld,
} from "./portalWorld";

const starterPrompts = [
  "A floating rainforest research station in 2080",
  "A moonlit harbor city in ancient Alexandria",
  "A kid-safe Mars colony built inside lava tubes",
  "A tiny medieval castle town preparing for a festival",
];

const accessCodeStorageKey = "image-explorer-access-code";
type PortalMode = "generate" | "link";
type PortalDraft = { yaw: number; pitch: number; x: number; y: number; referenceImage?: string };

export default function App() {
  const [accessCode, setAccessCode] = useState("");
  const [isUnlocked, setIsUnlocked] = useState(false);
  const [prompt, setPrompt] = useState(starterPrompts[0]);
  const [quality, setQuality] = useState<"low" | "medium">("low");
  const [world, setWorld] = useState<PortalWorld | null>(null);
  const [portalMode, setPortalMode] = useState<PortalMode>("generate");
  const [portalPrompt, setPortalPrompt] = useState("");
  const [selectedTargetNodeId, setSelectedTargetNodeId] = useState("");
  const [portalDraft, setPortalDraft] = useState<PortalDraft | null>(null);
  const [useViewReference, setUseViewReference] = useState(true);
  const [returnTarget, setReturnTarget] = useState<{ nodeId: string; title: string } | null>(null);
  const [isAddingPortal, setIsAddingPortal] = useState(false);
  const [readyNotice, setReadyNotice] = useState("");
  const [transitionPortal, setTransitionPortal] = useState<Portal | null>(null);
  const [isGenerating, setIsGenerating] = useState(false);
  const [error, setError] = useState("");
  const viewerRef = useRef<HTMLDivElement | null>(null);
  const panoramaRef = useRef<PanoramaViewerHandle | null>(null);
  const scene = world ? getCurrentNode(world) : null;
  const activePortals = world ? getPortalsForNode(world) : [];
  const linkableNodes = world?.nodes.filter((node) => node.id !== world.currentNodeId) ?? [];
  const isLanding = !world && !isGenerating;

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

      setWorld(createInitialPortalWorld(data as PanoramaScene));
      setPortalDraft(null);
      setPortalPrompt("");
      setSelectedTargetNodeId("");
      setReturnTarget(null);
      setReadyNotice("");
      setIsAddingPortal(false);
    } catch (caughtError) {
      setError(caughtError instanceof Error ? caughtError.message : "Could not generate panorama.");
    } finally {
      setIsGenerating(false);
    }
  }

  async function createPortal() {
    if (!world || !scene || !portalDraft) {
      setError("Click a spot in the panorama for the portal first.");
      return;
    }

    const destination = portalPrompt.trim();
    const activePortalMode: PortalMode = returnTarget ? "link" : portalMode;
    const shouldUseReference = activePortalMode === "generate" && useViewReference && Boolean(portalDraft.referenceImage);

    if (activePortalMode === "generate" && !destination && !shouldUseReference) {
      setError("Describe what is through the portal, or turn on view reference.");
      return;
    }
    if (activePortalMode === "link") {
      const targetNodeId = returnTarget?.nodeId ?? selectedTargetNodeId;
      const targetNode = world.nodes.find((node) => node.id === targetNodeId);

      if (!targetNode) {
        setError("Choose an existing pano to link to.");
        return;
      }

      setWorld(
        linkExistingNode(world, {
          label: portalPrompt.trim() || (returnTarget ? `Back to ${targetNode.title}` : `To ${targetNode.title}`),
          pitch: portalDraft.pitch,
          sourceNodeId: world.currentNodeId,
          targetNodeId: targetNode.id,
          yaw: portalDraft.yaw,
        }),
      );
      setPortalDraft(null);
      setPortalPrompt("");
      setReturnTarget(null);
      setPortalMode("generate");
      setError("");
      return;
    }

    const sourceNodeId = world.currentNodeId;
    const label = destination.split(/[,.]/)[0]?.trim().slice(0, 34) || "Reference Portal";
    const generationPrompt = buildPortalPrompt(scene, destination, portalDraft, shouldUseReference);
    const nextWorld = placePendingPortal(world, {
      label,
      pitch: portalDraft.pitch,
      prompt: destination || "Continue from reference view",
      sourceNodeId,
      yaw: portalDraft.yaw,
    });
    const portal = nextWorld.portals[nextWorld.portals.length - 1];

    setWorld(nextWorld);
    setPortalDraft(null);
    setPortalPrompt("");
    setIsAddingPortal(false);
    setError("");

    try {
      const response = await fetch("/api/panorama", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          prompt: generationPrompt,
          quality,
          accessCode,
          referenceImage: shouldUseReference ? portalDraft.referenceImage : undefined,
        }),
      });
      const data = (await response.json()) as PanoramaScene | { error?: string };

      if (!response.ok) {
        if (response.status === 401) {
          lockApp("Class code expired or incorrect. Enter it again.");
          return;
        }

        throw new Error("error" in data ? data.error ?? "Could not generate portal." : "Could not generate portal.");
      }

      setWorld((currentWorld) => (currentWorld ? markPortalReady(currentWorld, { portalId: portal.id, scene: data as PanoramaScene }) : currentWorld));
      setReadyNotice(`${label} is ready.`);
    } catch (caughtError) {
      setWorld((currentWorld) => (currentWorld ? markPortalFailed(currentWorld, portal.id) : currentWorld));
      setError(caughtError instanceof Error ? caughtError.message : "Could not generate portal.");
    }
  }

  function activatePortal(portal: Portal) {
    if (!portal.targetNodeId) {
      return;
    }

    const targetNode = world?.nodes.find((node) => node.id === portal.targetNodeId);
    const sourceNode = world?.nodes.find((node) => node.id === portal.sourceNodeId);
    const hasReturnRoute = world?.portals.some(
      (candidate) =>
        candidate.status === "ready" &&
        candidate.sourceNodeId === portal.targetNodeId &&
        candidate.targetNodeId === portal.sourceNodeId,
    );
    setTransitionPortal(portal);
    window.setTimeout(() => {
      setWorld((currentWorld) => (currentWorld ? moveToNode(currentWorld, portal.targetNodeId ?? "") : currentWorld));
      panoramaRef.current?.resetView();
      if (portal.kind === "generated" && targetNode && sourceNode && !hasReturnRoute) {
        setReturnTarget({ nodeId: portal.sourceNodeId, title: sourceNode.title });
        setPortalMode("link");
        setPortalPrompt("");
        setSelectedTargetNodeId(portal.sourceNodeId);
        setIsAddingPortal(true);
      }
    }, 520);
    window.setTimeout(() => setTransitionPortal(null), 980);
  }

  function requestFullscreen() {
    const target = viewerRef.current;

    if (!target || !scene?.image) {
      return;
    }

    const request =
      target.requestFullscreen ??
      (target as HTMLElement & { webkitRequestFullscreen?: () => Promise<void> | void }).webkitRequestFullscreen;

    try {
      const result = request?.call(target);

      if (result && "catch" in result) {
        void result.catch(() => setError("Fullscreen is blocked by this browser. Try the browser fullscreen shortcut."));
      }
      window.setTimeout(() => panoramaRef.current?.resize(), 80);
      window.setTimeout(() => panoramaRef.current?.resize(), 260);
    } catch {
      setError("Fullscreen is blocked by this browser. Try the browser fullscreen shortcut.");
    }
  }

  function placePortal(position: PortalDraft) {
    if (returnTarget && world) {
      setWorld(
        linkExistingNode(world, {
          label: `Back to ${returnTarget.title}`,
          pitch: position.pitch,
          sourceNodeId: world.currentNodeId,
          targetNodeId: returnTarget.nodeId,
          yaw: position.yaw,
        }),
      );
      setReturnTarget(null);
      setIsAddingPortal(false);
      setReadyNotice(`Return portal to ${returnTarget.title} added.`);
      return;
    }

    setPortalDraft(position);
    setIsAddingPortal(false);
  }

  function togglePortalPlacement() {
    if (!scene?.image) {
      return;
    }

    if (returnTarget) {
      setIsAddingPortal(true);
      return;
    }

    setPortalDraft(null);
    setIsAddingPortal((value) => !value);
  }

  function cancelPortalPlacement() {
    setPortalDraft(null);
    setIsAddingPortal(false);
    setError("");
  }

  function removePortal(portalId: string) {
    setWorld((currentWorld) => (currentWorld ? deletePortal(currentWorld, portalId) : currentWorld));
  }

  function removeNode(nodeId: string) {
    setWorld((currentWorld) => (currentWorld ? deleteNode(currentWorld, nodeId) : currentWorld));
    setPortalDraft(null);
    setReturnTarget(null);
    setIsAddingPortal(false);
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

  if (isLanding) {
    return (
      <main className="landing-shell">
        <button className="landing-code-button" type="button" onClick={() => lockApp()} disabled={isGenerating}>
          Change Class Code
        </button>
        <section className="landing-composer" aria-label="Start a world">
          <p className="eyebrow">Image Explorer</p>
          <h1>Start a world</h1>
          <div className="chat-composer">
            <input
              autoFocus
              value={prompt}
              onChange={(event) => setPrompt(event.target.value)}
              placeholder="Start a world..."
              onKeyDown={(event) => {
                if (event.key === "Enter") {
                  void generatePanorama();
                }
              }}
            />
            <button className="send-button" type="button" onClick={() => void generatePanorama()} aria-label="Generate world">
              →
            </button>
          </div>
          <div className="landing-quality">
            {(["low", "medium"] as const).map((value) => (
              <button
                key={value}
                className={value === quality ? "quality-pill active" : "quality-pill"}
                type="button"
                onClick={() => setQuality(value)}
              >
                {value === "low" ? "Fast" : "Sharp"}
              </button>
            ))}
          </div>
          {error ? <p className="error-line">{error}</p> : null}
        </section>
      </main>
    );
  }

  if (isGenerating && !world) {
    return (
      <main className="world-loading-shell">
        <div className="loading-portal" />
        <div className="loading-pill">
          <span>Generating world</span>
          <span className="mini-spinner" />
        </div>
      </main>
    );
  }

  return (
    <main className="world-shell">
      {error ? <p className="error-line">{error}</p> : null}
      {readyNotice ? (
        <button className="ready-toast" type="button" onClick={() => setReadyNotice("")}>
          {readyNotice}
        </button>
      ) : null}
      {returnTarget ? (
        <button
          className="return-placement-banner"
          type="button"
          onClick={() => {
            setIsAddingPortal(true);
            setPortalMode("link");
            setSelectedTargetNodeId(returnTarget.nodeId);
          }}
        >
          Place return portal to {returnTarget.title}
        </button>
      ) : null}

      <section className="immersive-layout">
        <article className="viewer-card immersive-viewer" ref={viewerRef}>
          {transitionPortal ? <div className="portal-transition" aria-hidden="true" /> : null}
          <button className="viewer-fullscreen-button" type="button" onClick={requestFullscreen} disabled={!scene?.image}>
            Full Screen
          </button>
          <button className="viewer-map-button" type="button" aria-label="World map">
            ◌
          </button>
          {world ? (
            <div className="viewer-status-chip">
              {world.nodes.length} pano{world.nodes.length === 1 ? "" : "s"} / {world.portals.length} portal{world.portals.length === 1 ? "" : "s"}
            </div>
          ) : null}

          {scene?.image ? (
            <>
              <PanoramaViewer
                ref={panoramaRef}
                image={scene.image}
                isAddingPortal={isAddingPortal}
                portals={[
                  ...activePortals,
                  ...(portalDraft
                    ? [
                        {
                          id: "portal-draft",
                          sourceNodeId: world?.currentNodeId ?? "",
                          label: "Draft",
                          prompt: portalPrompt,
                          yaw: portalDraft.yaw,
                          pitch: portalDraft.pitch,
                          radiusDeg: 13,
                          status: "pending" as const,
                          kind: "link" as const,
                        },
                      ]
                    : []),
                ]}
                onActivatePortal={activatePortal}
                onCancelPortalPlacement={cancelPortalPlacement}
                onPlacePortal={placePortal}
                onTogglePortalPlacement={togglePortalPlacement}
              />
              <div className="viewer-controls" aria-label="Panorama controls">
                <span className="viewer-hint">
                  {returnTarget && isAddingPortal
                    ? `Click where Back to ${returnTarget.title} should go`
                    : isAddingPortal
                      ? "Click inside the pano to place a portal"
                      : "Scroll over a detail to zoom there"}
                </span>
                <button
                  type="button"
                  className={isAddingPortal ? "portal-gun-button active-control" : "portal-gun-button"}
                  onClick={togglePortalPlacement}
                >
                  <span className="portal-gun-icon" />
                  <span>{returnTarget ? "Back" : "Portal"}</span>
                </button>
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
              {portalDraft && !returnTarget ? (
                <form
                  className="inline-portal-prompt"
                  style={{
                    left: `min(${Math.max(portalDraft.x + 24, 16)}px, calc(100% - 340px))`,
                    top: `min(${Math.max(portalDraft.y - 32, 16)}px, calc(100% - 112px))`,
                  }}
                  onSubmit={(event) => {
                    event.preventDefault();
                    void createPortal();
                  }}
                >
                  {portalMode === "link" ? (
                    <select
                      value={selectedTargetNodeId}
                      onChange={(event) => setSelectedTargetNodeId(event.target.value)}
                      disabled={linkableNodes.length === 0}
                    >
                      <option value="">Choose place</option>
                      {linkableNodes.map((node) => (
                        <option key={node.id} value={node.id}>
                          {node.title}
                        </option>
                      ))}
                    </select>
                  ) : (
                    <div className="portal-prompt-stack">
                      <input
                        autoFocus
                        value={portalPrompt}
                        onChange={(event) => setPortalPrompt(event.target.value)}
                        placeholder={useViewReference ? "Optional direction..." : "What is through here?"}
                      />
                      <label className="reference-toggle">
                        <input
                          checked={useViewReference}
                          disabled={!portalDraft.referenceImage}
                          type="checkbox"
                          onChange={(event) => setUseViewReference(event.target.checked)}
                        />
                        <span>Use view reference</span>
                      </label>
                    </div>
                  )}
                  <button type="submit" aria-label="Submit portal">
                    →
                  </button>
                </form>
              ) : null}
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
              <small>After it loads, add portals to connect more places.</small>
            </div>
          )}
        </article>

        <aside className="info-panel compact floating-panel">
          <div className={returnTarget ? "return-panel" : ""}>
            <p className="eyebrow">Portal Builder</p>
            <p>
              {returnTarget
                ? `Click in the panorama where Back to ${returnTarget.title} should appear.`
                : portalDraft
                  ? "Portal position set."
                  : "Click Portal, then click in the panorama."}
            </p>
            {returnTarget ? (
              <div className="return-actions">
                <button className="primary-button wide-button" type="button" onClick={() => setIsAddingPortal(true)}>
                  Place Return Portal
                </button>
                <button
                  className="ghost-button wide-button"
                  type="button"
                  onClick={() => {
                    setReturnTarget(null);
                    setIsAddingPortal(false);
                  }}
                >
                  Skip
                </button>
              </div>
            ) : (
              <div className="segmented portal-mode-control">
                {(["generate", "link"] as const).map((mode) => (
                  <button
                    key={mode}
                    className={portalMode === mode ? "segment active" : "segment"}
                    type="button"
                    onClick={() => setPortalMode(mode)}
                    disabled={!scene || (mode === "link" && linkableNodes.length === 0)}
                  >
                    {mode === "generate" ? "New" : "Existing"}
                  </button>
                ))}
              </div>
            )}
            {!returnTarget ? (
              <>
                {portalMode === "link" && !portalDraft ? (
                  <select
                    value={selectedTargetNodeId}
                    onChange={(event) => setSelectedTargetNodeId(event.target.value)}
                    disabled={!scene || linkableNodes.length === 0}
                  >
                    <option value="">Choose destination</option>
                    {linkableNodes.map((node) => (
                      <option key={node.id} value={node.id}>
                        {node.title}
                      </option>
                    ))}
                  </select>
                ) : null}
                <p className="panel-note">
                  {portalDraft
                    ? useViewReference
                      ? "Text is optional; the click view is sent as reference."
                      : "Use the prompt next to the portal."
                    : "Use the portal gun to pick a spot."}
                </p>
              </>
            ) : null}
          </div>

          {world ? (
            <div>
              <p className="eyebrow">Current Portals</p>
              <div className="portal-list">
                {activePortals.length ? (
                  activePortals.map((portal) => (
                    <div
                      key={portal.id}
                      className={`portal-row ${portal.status}`}
                    >
                      <button
                        className="portal-enter-button"
                        type="button"
                        onClick={() => activatePortal(portal)}
                        disabled={portal.status !== "ready"}
                      >
                        <span>{portal.label}</span>
                        <small>
                          {portal.status === "pending"
                            ? "Building"
                            : portal.status === "ready"
                              ? portal.kind === "return"
                                ? "Back"
                                : "Enter"
                              : "Failed"}
                        </small>
                      </button>
                      <button className="delete-button" type="button" onClick={() => removePortal(portal.id)} aria-label={`Delete ${portal.label}`}>
                        ×
                      </button>
                    </div>
                  ))
                ) : (
                  <p>No portals from this pano yet.</p>
                )}
              </div>
            </div>
          ) : null}

          {world ? (
            <div>
              <p className="eyebrow">Places</p>
              <div className="place-list">
                {world.nodes.map((node) => (
                  <div key={node.id} className={node.id === world.currentNodeId ? "place-row active" : "place-row"}>
                    <button type="button" onClick={() => setWorld(moveToNode(world, node.id))}>
                      {node.title}
                    </button>
                    <button
                      className="delete-button"
                      type="button"
                      onClick={() => removeNode(node.id)}
                      disabled={world.nodes.length <= 1}
                      aria-label={`Delete ${node.title}`}
                    >
                      ×
                    </button>
                  </div>
                ))}
              </div>
            </div>
          ) : null}

        </aside>
      </section>
    </main>
  );
}

function buildPortalPrompt(
  scene: PanoramaScene,
  destination: string,
  portalPosition: { yaw: number; pitch: number },
  includesReferenceImage: boolean,
) {
  return `
Continue this explorable 360 panorama world with a connected destination.

Current world:
- Title: ${scene.title}
- Description: ${scene.description}
- Existing prompt: ${scene.prompt}

The user placed a portal at yaw ${Math.round(portalPosition.yaw)} degrees and pitch ${Math.round(portalPosition.pitch)} degrees.
${includesReferenceImage ? "A cropped reference image from the exact clicked view is attached. Use it as visual continuity for materials, lighting, style, and spatial direction." : ""}
Generate the place beyond that portal:
${destination || "Continue naturally from the attached reference view beyond the portal."}

Keep the same visual style, lighting logic, setting continuity, and classroom-safe tone. Make this a new true 2:1 equirectangular 360 panorama from a natural pause point beyond the portal.
  `.trim();
}
