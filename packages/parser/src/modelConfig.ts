// The viewer runs this module in the browser too, so it cannot use node:path.
import { parseYamlSource } from "./yamlSource.js";
import { readableStatusConfig } from "./sliceStatus.js";
import type { ModelConfig } from "./types.js";

type RawConfig = {
  language?: string;
  slice_statuses?: unknown;
  paths?: {
    event_model_dir?: string;
    features_dir?: string;
    slice_extension?: string;
    events_file?: string;
    actors_file?: string;
    stories_dir?: string;
  };
};

/** A plain object lists number-like keys such as "2" first, so the written order is read into a Map. */
function writtenStatuses(content: string): unknown {
  return (parseYamlSource(".event-modeling/config.yaml", content, { mapAsMap: true }) as Map<unknown, unknown>).get("slice_statuses");
}

/** Keeps a leading slash, so that an absolute path never matches a file of an imported folder. */
export function normalizePath(filePath: string): string {
  const parts: string[] = [];
  for (const part of filePath.split("/")) {
    if (!part || part === ".") continue;
    if (part === ".." && parts.length > 0 && parts.at(-1) !== "..") parts.pop();
    else parts.push(part);
  }
  return (filePath.startsWith("/") ? "/" : "") + parts.join("/");
}

/** Named after the model directory alone: the file has no configuration key of its own. */
export function businessMapPath(config: { paths: Pick<ModelConfig["paths"], "eventModelDir"> }): string {
  return normalizePath([config.paths.eventModelDir.replaceAll("\\", "/"), "business-map.yaml"].filter(Boolean).join("/"));
}

export function parseConfig(content: string): ModelConfig & { paths: { actorsFile: string } } {
  const raw = parseYamlSource(".event-modeling/config.yaml", content) as RawConfig | null;
  const eventModelDir = raw?.paths?.event_model_dir ?? "event-model";
  const inModelDir = (name: string) => normalizePath([eventModelDir, name].filter(Boolean).join("/"));

  return {
    language: raw?.language,
    ...(raw?.slice_statuses === undefined ? {} : { sliceStatuses: readableStatusConfig(writtenStatuses(content)) }),
    paths: {
      eventModelDir,
      featuresDir: raw?.paths?.features_dir ?? "src/features",
      sliceExtension: raw?.paths?.slice_extension ?? ".slice.yaml",
      eventsFile: raw?.paths?.events_file ?? inModelDir("events.yaml"),
      actorsFile: normalizePath(raw?.paths?.actors_file ?? inModelDir("actors.yaml")),
      storiesDir: raw?.paths?.stories_dir ?? inModelDir("stories")
    }
  };
}
