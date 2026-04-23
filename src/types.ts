export type SceneDirection = "front" | "right" | "back" | "left";
export type CubeDirection = SceneDirection | "top" | "bottom";

export interface ScenePalette {
  sky: string;
  horizon: string;
  accent: string;
  ground: string;
}

export interface SceneImages extends Partial<Record<SceneDirection, string>> {
  panorama?: string;
}

export interface ScenePayload {
  mode: "demo" | "openai";
  projection: "equirectangular" | "cubemap";
  title: string;
  eraLabel: string;
  synopsis: string;
  ambience: string;
  plannerNote: string;
  palette: ScenePalette;
  prompts: Record<SceneDirection, string>;
  panoramaPrompt: string;
  captions: Record<SceneDirection, string>;
  images: SceneImages;
  suggestions: string[];
}
