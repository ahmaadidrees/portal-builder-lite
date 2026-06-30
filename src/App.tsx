import { useEffect, useRef, useState, type CSSProperties } from "react";
import PanoramaViewer, { type PanoramaViewerHandle } from "./components/PanoramaViewer";
import {
  buildPortalLabel,
  buildPortalRequest,
  defaultPortalMode,
} from "./portalGeneration";
import {
  addReturnPortal,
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
  type Portal,
  type PortalWorld,
} from "./portalWorld";
import {
  statusLabel,
  worldPacketToScene,
  type PortalBuilderJob,
  type WorldPacketStatus,
} from "./portalJobs";

const starterPrompts = [
  "Floating rainforest lab",
  "Moonlit Alexandria harbor",
  "Mars lava-tube colony",
  "Medieval festival town",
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
  const [jobsByPortalId, setJobsByPortalId] = useState<Record<string, PortalBuilderJob>>({});
  const [portalMode, setPortalMode] = useState<PortalMode>(defaultPortalMode);
  const [portalPrompt, setPortalPrompt] = useState("");
  const [selectedTargetNodeId, setSelectedTargetNodeId] = useState("");
  const [portalDraft, setPortalDraft] = useState<PortalDraft | null>(null);
  const [useViewReference, setUseViewReference] = useState(true);
  const [returnTarget, setReturnTarget] = useState<{ nodeId: string; title: string } | null>(null);
  const [isAddingPortal, setIsAddingPortal] = useState(false);
  const [isInspectorOpen, setIsInspectorOpen] = useState(false);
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
  const portalBuilderStatus = returnTarget
    ? `Return route to ${returnTarget.title}`
    : portalDraft
      ? "Destination anchor selected"
      : portalMode === "link"
        ? "Connect an existing place"
        : "Create a destination";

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
      void warmPortalBuilder();
      const createdJob = await createWorldJob({
        prompt: worldPrompt,
        metadata: {
          accessCode,
          quality,
          role: "root",
        },
      });
      const readyJob = await pollWorldJob(createdJob.id);

      if (!readyJob.world?.panoramaUrl) {
        throw new Error(readyJob.error || "Generated world did not include a panorama.");
      }

      setWorld(createInitialPortalWorld(worldPacketToScene(readyJob.world)));
      setJobsByPortalId({});
      setPortalDraft(null);
      setPortalPrompt("");
      setSelectedTargetNodeId("");
      setReturnTarget(null);
      setReadyNotice("Root world ready");
      setIsAddingPortal(false);
      setIsInspectorOpen(false);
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
      setPortalMode(defaultPortalMode);
      setError("");
      return;
    }

    const sourceNodeId = world.currentNodeId;
    const label = buildPortalLabel(destination);
    const portalRequest = buildPortalRequest({
      accessCode,
      destination,
      portalPosition: portalDraft,
      quality,
      referenceImage: portalDraft.referenceImage,
      scene,
      useReference: shouldUseReference,
    });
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
      void warmPortalBuilder();
      const createdJob = await createWorldJob({
        parentWorldId: sourceNodeId,
        portalId: portal.id,
        prompt: portalRequest.prompt,
        metadata: {
          accessCode,
          label,
          quality: portalRequest.quality,
          referenceImage: portalRequest.referenceImage,
        },
      });
      setJobsByPortalId((currentJobs) => ({ ...currentJobs, [portal.id]: createdJob }));
      const readyJob = await pollWorldJob(createdJob.id, (job) => {
        setJobsByPortalId((currentJobs) => ({ ...currentJobs, [portal.id]: job }));
      });

      if (!readyJob.world?.panoramaUrl) {
        throw new Error(readyJob.error || "Generated portal did not include a panorama.");
      }
      const readyWorldPacket = readyJob.world;

      setWorld((currentWorld) => {
        if (!currentWorld || !currentWorld.portals.some((candidate) => candidate.id === portal.id)) {
          return currentWorld;
        }

        const readyWorld = markPortalReady(currentWorld, {
          portalId: portal.id,
          scene: worldPacketToScene(readyWorldPacket),
        });
        const readyPortal = readyWorld.portals.find((candidate) => candidate.id === portal.id);

        return readyPortal?.targetNodeId
          ? addReturnPortal(readyWorld, {
              childNodeId: readyPortal.targetNodeId,
              parentNodeId: sourceNodeId,
            })
          : readyWorld;
      });
      setReadyNotice(`Portal ready: ${label}`);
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
        setIsInspectorOpen(true);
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
      setIsInspectorOpen(true);
      setReadyNotice(`Return route added: ${returnTarget.title}`);
      return;
    }

    setPortalMode(defaultPortalMode);
    setPortalDraft(position);
    setIsAddingPortal(false);
    setIsInspectorOpen(false);
  }

  function togglePortalPlacement() {
    if (!scene?.image) {
      return;
    }

    if (returnTarget) {
      setIsAddingPortal(true);
      setIsInspectorOpen(true);
      return;
    }

    setPortalMode(defaultPortalMode);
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
    setJobsByPortalId((currentJobs) => {
      const { [portalId]: _removedJob, ...remainingJobs } = currentJobs;
      return remainingJobs;
    });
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
          <h1>Class access</h1>
          <p>Enter the access code to open the 360 workspace.</p>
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
              Enter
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
          <h1>Build a 360 world</h1>
          <div className="chat-composer">
            <input
              autoFocus
              value={prompt}
              onChange={(event) => setPrompt(event.target.value)}
              placeholder="Describe a place..."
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
          <span>Preparing Portal Builder job</span>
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
      <section className="immersive-layout">
        <article className="viewer-card immersive-viewer" ref={viewerRef}>
          {transitionPortal ? <div className="portal-transition" aria-hidden="true" /> : null}
          <div className={isInspectorOpen ? "viewer-topbar panel-open" : "viewer-topbar"}>
            <div className="viewer-title-block">
              <p className="eyebrow">Portal Builder Lite</p>
              <div className="viewer-title-row">
                <strong>{scene?.title ?? "Portal world"}</strong>
                {world ? (
                  <span className="viewer-meta">
                    {world.nodes.length} pano{world.nodes.length === 1 ? "" : "s"} · {world.portals.length} portal{world.portals.length === 1 ? "" : "s"}
                  </span>
                ) : null}
              </div>
            </div>
            <div className="viewer-topbar-actions">
              <button
                className="viewer-panel-button"
                type="button"
                onClick={() => setIsInspectorOpen((value) => !value)}
                aria-controls="portal-inspector"
                aria-expanded={isInspectorOpen}
              >
                {isInspectorOpen ? "Hide" : "Portals"}
              </button>
              <button className="viewer-fullscreen-button" type="button" onClick={requestFullscreen} disabled={!scene?.image}>
                Full
              </button>
            </div>
          </div>
          <button
            className="viewer-map-button"
            type="button"
            onClick={() => setIsInspectorOpen(true)}
            aria-label="Open places and portals"
          >
            ◌
          </button>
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
              <div className={isInspectorOpen ? "viewer-controls panel-open" : "viewer-controls"} aria-label="Panorama controls">
                <span className="viewer-hint">
                  {returnTarget && isAddingPortal
                    ? `Click where Back to ${returnTarget.title} should go`
                    : isAddingPortal
                      ? "Place portal"
                      : "Explore"}
                </span>
                <button
                  type="button"
                  className={isAddingPortal ? "portal-gun-button active-control" : "portal-gun-button"}
                  onClick={togglePortalPlacement}
                >
                  <span className="portal-gun-icon" />
                  <span>{returnTarget ? "Back" : "New Portal"}</span>
                </button>
                <button type="button" onClick={() => panoramaRef.current?.zoomIn()} aria-label="Zoom in">
                  +
                </button>
                <button type="button" onClick={() => panoramaRef.current?.zoomOut()} aria-label="Zoom out">
                  -
                </button>
                <button type="button" onClick={() => panoramaRef.current?.resetView()} aria-label="Reset view">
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

        <button
          className={isInspectorOpen ? "inspector-rail open" : "inspector-rail"}
          type="button"
          onClick={() => setIsInspectorOpen((value) => !value)}
          aria-controls="portal-inspector"
          aria-expanded={isInspectorOpen}
        >
          <span>{isInspectorOpen ? "Close" : "Open"}</span>
          <strong>Portals</strong>
        </button>

        <aside
          id="portal-inspector"
          className={isInspectorOpen ? "portal-inspector floating-panel open" : "portal-inspector floating-panel"}
          aria-hidden={!isInspectorOpen}
          inert={!isInspectorOpen}
        >
          <div className="inspector-header">
            <div>
              <p className="eyebrow">Portal Map</p>
              <h2>{scene?.title ?? "World"}</h2>
            </div>
            <button className="inspector-close-button" type="button" onClick={() => setIsInspectorOpen(false)} aria-label="Close portal panel">
              ×
            </button>
          </div>

          <div className={returnTarget ? "builder-card return-panel" : "builder-card"}>
            <div className="builder-card-header">
              <span className="builder-status-dot" />
              <strong>{portalBuilderStatus}</strong>
            </div>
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
              <div className="portal-action-stack">
                <button
                  className={portalMode === "generate" ? "primary-button wide-button active" : "primary-button wide-button"}
                  type="button"
                  onClick={() => {
                    setPortalMode(defaultPortalMode);
                    setPortalDraft(null);
                    setIsAddingPortal(true);
                    setIsInspectorOpen(false);
                  }}
                  disabled={!scene}
                >
                  New Portal
                </button>
                <button
                  className={portalMode === "link" ? "ghost-button wide-button active" : "ghost-button wide-button"}
                  type="button"
                  onClick={() => {
                    setPortalMode("link");
                    setPortalDraft(null);
                    setIsAddingPortal(true);
                  }}
                  disabled={!scene || linkableNodes.length === 0}
                >
                  Connect
                </button>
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
                    ? portalMode === "link"
                      ? "Select a destination, then place the route in the panorama."
                      : useViewReference
                        ? "A small view reference keeps the next pano visually connected."
                        : "Describe the destination from the placed portal."
                    : portalMode === "link"
                      ? "Select a destination, then click where the route should appear."
                      : "Place a portal in the panorama to create the next destination."}
                </p>
              </>
            ) : null}
          </div>

          {world ? (
            <section className="inspector-section">
              <div className="section-heading">
                <p className="eyebrow">Routes</p>
                <span>{activePortals.length}</span>
              </div>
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
                            ? statusLabel(jobsByPortalId[portal.id]?.status ?? "queued")
                            : portal.status === "ready"
                              ? portal.kind === "return"
                                ? "Back"
                                : "Open"
                              : "Failed"}
                        </small>
                      </button>
                      {portal.status === "pending" ? (
                        <span
                          className="job-meter"
                          style={
                            {
                              "--job-progress": `${jobProgress(jobsByPortalId[portal.id]?.status)}%`,
                            } as CSSProperties
                          }
                        />
                      ) : null}
                      <button className="delete-button" type="button" onClick={() => removePortal(portal.id)} aria-label={`Delete ${portal.label}`}>
                        ×
                      </button>
                    </div>
                  ))
                ) : (
                  <p>No routes from this pano yet.</p>
                )}
              </div>
            </section>
          ) : null}

          {world ? (
            <section className="inspector-section">
              <div className="section-heading">
                <p className="eyebrow">Places</p>
                <span>{world.nodes.length}</span>
              </div>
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
            </section>
          ) : null}

        </aside>
      </section>
    </main>
  );
}

async function warmPortalBuilder() {
  await fetchJson<unknown>("/api/warm", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
  });
}

async function createWorldJob(input: {
  prompt: string;
  parentWorldId?: string;
  portalId?: string;
  metadata?: Record<string, unknown>;
}) {
  const job = await fetchJson<PortalBuilderJob>("/api/worlds", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(input),
  });

  if (!job.id) {
    throw new Error("Portal Builder API did not return a job id.");
  }

  return job;
}

async function pollWorldJob(jobId: string, onUpdate?: (job: PortalBuilderJob) => void) {
  const deadline = Date.now() + 45_000;

  while (Date.now() < deadline) {
    const job = await fetchJson<PortalBuilderJob>(`/api/jobs/${encodeURIComponent(jobId)}`);
    onUpdate?.(job);

    if (job.status === "ready" || job.status === "failed") {
      return job;
    }

    await delay(400);
  }

  throw new Error("Portal Builder job timed out.");
}

async function fetchJson<T>(input: RequestInfo | URL, init?: RequestInit): Promise<T> {
  const response = await fetch(input, init);
  const payload = (await response.json().catch(() => ({}))) as T & { error?: string };

  if (!response.ok) {
    throw new Error(payload.error || `Request failed with status ${response.status}.`);
  }

  return payload;
}

function delay(ms: number) {
  return new Promise((resolve) => window.setTimeout(resolve, ms));
}

function jobProgress(status: WorldPacketStatus | undefined) {
  return status === "warming" ? 34 : status === "generating" ? 68 : status === "ready" ? 100 : 12;
}
