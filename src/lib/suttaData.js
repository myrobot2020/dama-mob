/**
 * Single frontend data gateway.
 *
 * DO NOT put sutta data in components.
 * DO NOT hardcode SUTTA_MAPPINGS.
 * DO NOT import individual Golden Folder JSON files.
 *
 * pipeline.py generates:
 *
 *     /frontend_mapping.json
 *
 * This module is the only place the frontend talks to that manifest.
 */

let manifestPromise = null;

const MANIFEST_URL = "/frontend_mapping.json";


async function loadManifest() {
    if (!manifestPromise) {
        manifestPromise = fetch(MANIFEST_URL, {
            cache: "no-cache",
        }).then(async (response) => {
            if (!response.ok) {
                throw new Error(
                    `Could not load ${MANIFEST_URL}: ${response.status}`
                );
            }

            const data = await response.json();
            // If the manifest is an array (schema 1.0), convert to indexed object
            if (Array.isArray(data.entries)) {
                const indexed = {};
                data.entries.forEach(entry => {
                    indexed[entry.sutta_id] = entry;
                });
                return indexed;
            }
            return data;
        });
    }

    return manifestPromise;
}


/**
 * Load the complete frontend manifest.
 */
export async function getManifest() {
    return loadManifest();
}


/**
 * Get one sutta.
 *
 * Example:
 *
 *     const sutta = await getSutta("AN 1.1.1");
 */
export async function getSutta(suttaId) {
    const manifest = await loadManifest();

    return (
        manifest[suttaId] ??
        manifest[suttaId?.replace(/\./g, "_")] ??
        null
    );
}


/**
 * Get all suttas.
 */
export async function getAllSuttas() {
    const manifest = await loadManifest();

    return Object.values(manifest);
}


/**
 * Get suttas belonging to a Nikaya.
 */
export async function getSuttasByNikaya(nikaya) {
    const all = await getAllSuttas();

    return all.filter(
        (sutta) =>
            String(sutta.nikaya || "").toLowerCase() ===
            String(nikaya || "").toLowerCase()
    );
}


/**
 * Build the URL for a Golden Folder asset.
 *
 * The Python pipeline should provide relative asset paths.
 */
export function assetUrl(path) {
    if (!path) return "";

    if (
        path.startsWith("http://") ||
        path.startsWith("https://") ||
        path.startsWith("/")
    ) {
        return path;
    }

    return `/${path.replace(/^\/+/, "")}`;
}


/**
 * Audio/video URL.
 */
export function getMediaUrl(sutta) {
    if (!sutta) return "";

    return assetUrl(
        sutta.mp4 ||
        sutta.audio ||
        sutta.aud_file
    );
}


/**
 * Transcript URL.
 */
export function getTranscriptUrl(sutta) {
    if (!sutta) return "";

    return assetUrl(
        sutta.srt ||
        sutta.transcript
    );
}


/**
 * JSON URL.
 */
export function getJsonUrl(sutta) {
    if (!sutta) return "";

    return assetUrl(
        sutta.json ||
        sutta.metadata
    );
}


/**
 * Clear the cached manifest.
 *
 * Useful during development after pipeline.py
 * regenerates frontend_mapping.json.
 */
export function clearDataCache() {
    manifestPromise = null;
}


/**
 * Convenience object for older components.
 *
 * This lets us migrate the frontend gradually without
 * rewriting every component at once.
 */
export const suttaData = {
    getManifest,
    getSutta,
    getAllSuttas,
    getSuttasByNikaya,
    getMediaUrl,
    getTranscriptUrl,
    getJsonUrl,
    assetUrl,
    clearDataCache,
};
