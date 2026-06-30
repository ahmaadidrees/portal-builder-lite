import { useEffect, useRef, useState, type CSSProperties } from "react";
import PanoramaViewer, { type PanoramaViewerHandle } from "./components/PanoramaViewer";
import {
  buildPortalLabel,
  buildPortalRequest,
  defaultPortalMode,
} from "./portalGeneration";
import {
  completeGeneratedPortal,
  createInitialPortalWorld,
  deleteNode,
  deletePortal,
  getCurrentNode,
  getPortalsForNode,
  linkExistingNode,
  markPortalFailed,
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

type PortalMode = "generate" | "link";
type PortalDraft = { yaw: number; pitch: number; x: number; y: number };
type RuntimeState = "mock" | "off" | "deploying" | "loading-model" | "warm" | "stopping" | "error";
type RuntimeStatus = {
  mode: string;
  state: RuntimeState;
  billingActive: boolean;
  canStart: boolean;
  canStop: boolean;
  endpointId?: string;
  endpointName?: string;
  modelId?: string;
  modelLabel?: string;
  gpuGroup?: string;
  cacheRoot?: string;
  cacheVolumeName?: string;
  lightningModelId?: string;
  lightningWeight?: string;
  qwenRuntimeMode?: string;
  detail?: string;
  lastReady?: {
    modelLoadSeconds?: number;
    workerId?: string;
  } | null;
  updatedAt?: string;
};

export default function App() {
  const [prompt, setPrompt] = useState(starterPrompts[0]);
  const [world, setWorld] = useState<PortalWorld | null>(null);
  const [jobsByPortalId, setJobsByPortalId] = useState<Record<string, PortalBuilderJob>>({});
  const [portalMode, setPortalMode] = useState<PortalMode>(defaultPortalMode);
  const [portalPrompt, setPortalPrompt] = useState("");
  const [selectedTargetNodeId, setSelectedTargetNodeId] = useState("");
  const [portalDraft, setPortalDraft] = useState<PortalDraft | null>(null);
  const [returnTarget, setReturnTarget] = useState<{ nodeId: string; title: string } | null>(null);
  const [isAddingPortal, setIsAddingPortal] = useState(false);
  const [isInspectorOpen, setIsInspectorOpen] = useState(false);
  const [readyNotice, setReadyNotice] = useState("");
  const [transitionPortal, setTransitionPortal] = useState<Portal | null>(null);
  const [isGenerating, setIsGenerating] = useState(false);
  const [error, setError] = useState("");
  const [runtimeStatus, setRuntimeStatus] = useState<RuntimeStatus | null>(null);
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
    let isCancelled = false;

    async function refreshRuntimeStatus() {
      try {
        const status = await getRuntimeStatus();

        if (!isCancelled) {
          setRuntimeStatus(status);
        }
      } catch {
        if (!isCancelled) {
          setRuntimeStatus(null);
        }
      }
    }

    void refreshRuntimeStatus();
    const intervalId = window.setInterval(refreshRuntimeStatus, 2_000);

    return () => {
      isCancelled = true;
      window.clearInterval(intervalId);
    };
  }, []);

  async function startRuntime() {
    setError("");

    try {
      setRuntimeStatus(await startPortalRuntime());
    } catch (caughtError) {
      setError(caughtError instanceof Error ? caughtError.message : "Could not start the Runpod GPU.");
    }
  }

  async function stopRuntime() {
    setError("");

    try {
      setRuntimeStatus(await stopPortalRuntime());
    } catch (caughtError) {
      setError(caughtError instanceof Error ? caughtError.message : "Could not stop the Runpod GPU.");
    }
  }

  async function generatePanorama() {
    const worldPrompt = prompt.trim();
    const runtimeBlocker = getGenerationBlocker(runtimeStatus);

    if (!worldPrompt) {
      setError("Describe a world first.");
      return;
    }
    if (runtimeBlocker) {
      setError(runtimeBlocker);
      return;
    }

    setError("");
    setIsGenerating(true);

    try {
      const createdJob = await createWorldJob({
        prompt: worldPrompt,
      });
      const readyJob = await pollWorldJob(createdJob.id);

      if (!readyJob.world?.panoramaUrl) {
        throw new Error(readyJob.error || "Generated world did not include a panorama.");
      }

      setWorld(
        createInitialPortalWorld(
          worldPacketToScene(readyJob.world, {
            description: worldPrompt,
            prompt: worldPrompt,
            title: buildPortalLabel(worldPrompt),
          }),
        ),
      );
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

    const runtimeBlocker = getGenerationBlocker(runtimeStatus);
    const destination = portalPrompt.trim();
    const activePortalMode: PortalMode = returnTarget ? "link" : portalMode;

    if (activePortalMode === "generate" && !destination) {
      setError("Describe what is through the portal.");
      return;
    }
    if (activePortalMode === "generate" && runtimeBlocker) {
      setError(runtimeBlocker);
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
      destination,
      portalPosition: portalDraft,
      scene,
    });
    const nextWorld = placePendingPortal(world, {
      label,
      pitch: portalDraft.pitch,
      prompt: destination,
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
      const createdJob = await createWorldJob({
        parentWorldId: sourceNodeId,
        portalId: portal.id,
        prompt: portalRequest.prompt,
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

        return completeGeneratedPortal(currentWorld, {
          portalId: portal.id,
          scene: worldPacketToScene(readyWorldPacket, {
            description: destination,
            prompt: destination,
            title: label,
          }),
        });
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
      setPortalMode(defaultPortalMode);
      setPortalPrompt("");
      setSelectedTargetNodeId("");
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

  if (isLanding) {
    return (
      <main className="landing-shell">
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
          <RuntimeControlPanel status={runtimeStatus} onStart={startRuntime} onStop={stopRuntime} />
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
          <span>{runtimeLoadingLabel(runtimeStatus)}</span>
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
              <RuntimeMiniStatus status={runtimeStatus} onStart={startRuntime} onStop={stopRuntime} />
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
                        placeholder="What is through here?"
                      />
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
                      : "Describe the destination from the placed portal."
                    : portalMode === "link"
                      ? "Select a destination, then click where the route should appear."
                      : "Place a portal in the panorama to create the next destination."}
                </p>
              </>
            ) : null}
          </div>

          <RuntimeControlPanel compact status={runtimeStatus} onStart={startRuntime} onStop={stopRuntime} />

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

function RuntimeControlPanel({
  compact = false,
  onStart,
  onStop,
  status,
}: {
  compact?: boolean;
  onStart: () => void;
  onStop: () => void;
  status: RuntimeStatus | null;
}) {
  const view = describeRuntimeStatus(status);

  return (
    <section className={compact ? "runtime-panel compact" : "runtime-panel"} aria-label="Runpod runtime controls">
      <div className="runtime-status-row">
        <span className={`runtime-dot ${view.tone}`} />
        <div>
          <strong>{view.title}</strong>
          <small>{view.subtitle}</small>
        </div>
      </div>
      <div className="runtime-actions">
        <button type="button" onClick={onStart} disabled={!status?.canStart}>
          Turn On
        </button>
        <button type="button" onClick={onStop} disabled={!status?.canStop}>
          Turn Off
        </button>
      </div>
      {status?.modelLabel || status?.modelId ? (
        <p className="runtime-detail">Model: {status.modelLabel || status.modelId}</p>
      ) : null}
      {status?.gpuGroup ? <p className="runtime-detail">GPU: {status.gpuGroup}</p> : null}
      {status?.cacheVolumeName ? (
        <p className="runtime-detail">Cache: persistent volume {status.cacheVolumeName}</p>
      ) : null}
      {status?.lightningModelId ? <p className="runtime-detail">Accelerator: SDXL Lightning 4-step</p> : null}
      {status?.qwenRuntimeMode ? <p className="runtime-detail">Load mode: {status.qwenRuntimeMode}</p> : null}
      {status?.detail ? <p className="runtime-detail">{status.detail}</p> : null}
      {status?.lastReady?.modelLoadSeconds ? (
        <p className="runtime-detail">Last model load: {status.lastReady.modelLoadSeconds.toFixed(1)}s</p>
      ) : null}
    </section>
  );
}

function RuntimeMiniStatus({
  onStart,
  onStop,
  status,
}: {
  onStart: () => void;
  onStop: () => void;
  status: RuntimeStatus | null;
}) {
  const view = describeRuntimeStatus(status);
  const canStart = Boolean(status?.canStart);
  const canStop = Boolean(status?.canStop);

  return (
    <div className="runtime-mini" aria-label={`Runpod runtime: ${view.title}`}>
      <span className={`runtime-dot ${view.tone}`} />
      <span>{view.title}</span>
      <button type="button" onClick={canStop ? onStop : onStart} disabled={!canStart && !canStop}>
        {canStop ? "Off" : "On"}
      </button>
    </div>
  );
}

async function getRuntimeStatus() {
  return fetchJson<RuntimeStatus>("/api/runtime");
}

async function startPortalRuntime() {
  return fetchJson<RuntimeStatus>("/api/runtime/start", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
  });
}

async function stopPortalRuntime() {
  return fetchJson<RuntimeStatus>("/api/runtime/stop", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
  });
}

async function createWorldJob(input: {
  prompt: string;
  parentWorldId?: string;
  portalId?: string;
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

function getGenerationBlocker(status: RuntimeStatus | null) {
  if (!status || status.mode !== "runpod-queue") {
    return "";
  }

  if (status.state === "warm") {
    return "";
  }

  if (status.state === "off") {
    return "GPU is off. Turn it on and wait for Warm before generating on the paid path.";
  }

  if (status.state === "deploying" || status.state === "loading-model") {
    return "GPU/model is still warming. Wait for Warm - billing active before generating.";
  }

  if (status.state === "stopping") {
    return "GPU is stopping. Wait for Off, then turn it on again if you want another paid generation.";
  }

  if (status.state === "error") {
    return status.detail || "Runpod runtime is in an error state. Stop/start it before generating.";
  }

  return "";
}

function describeRuntimeStatus(status: RuntimeStatus | null) {
  if (!status) {
    return {
      title: "Checking GPU",
      subtitle: "Loading runtime status",
      tone: "waiting",
    };
  }

  if (status.state === "mock") {
    return {
      title: "Mock mode",
      subtitle: "No Runpod billing",
      tone: "off",
    };
  }

  if (status.state === "off") {
    return {
      title: "GPU off",
      subtitle: "No billing",
      tone: "off",
    };
  }

  if (status.state === "deploying") {
    return {
      title: "Deploying GPU",
      subtitle: "Billing starts as the endpoint comes online",
      tone: "warming",
    };
  }

  if (status.state === "loading-model") {
    return {
      title: "Loading model",
      subtitle: "Billing active",
      tone: "warming",
    };
  }

  if (status.state === "warm") {
    return {
      title: "Warm",
      subtitle: "Billing active",
      tone: "warm",
    };
  }

  if (status.state === "stopping") {
    return {
      title: "Stopping GPU",
      subtitle: "Billing may continue until off",
      tone: "warming",
    };
  }

  return {
    title: "Runtime error",
    subtitle: "Check setup",
    tone: "error",
  };
}

function runtimeLoadingLabel(status: RuntimeStatus | null) {
  if (!status || status.mode !== "runpod-queue") {
    return "Preparing Portal Builder job";
  }

  if (status.state === "warm") {
    return "Sending job to warm GPU";
  }

  if (status.state === "deploying" || status.state === "loading-model") {
    return "Waiting for GPU and model";
  }

  return "Preparing Portal Builder job";
}
