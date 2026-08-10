/**
 * Stable TypeScript wrapper for the root suttaData.js gateway.
 */
import { suttaData } from "./suttaData";
import { ensureEnglishSuttaSuffix } from "./suttaTitle";

export { ensureEnglishSuttaSuffix };

export type NikayaId = "AN" | "SN" | "DN" | "MN" | "KN";

export type ItemSummary = {
  suttaid: string;
  title?: string;
  nikaya: NikayaId | string;
  book: string;
  has_commentary?: boolean;
  has_audio?: boolean;
  has_graph?: boolean;
  has_practice?: boolean;
};

export const NIKAYA_OPTIONS: { value: NikayaId; label: string; title: string }[] = [
  { value: "AN", label: "Aṅguttara", title: "Aṅguttara Nikāya" },
  { value: "SN", label: "Saṁyutta", title: "Saṁyutta Nikāya" },
  { value: "DN", label: "Dīgha", title: "Dīgha Nikāya" },
  { value: "MN", label: "Majjhima", title: "Majjhima Nikāya" },
  { value: "KN", label: "Khuddaka", title: "Khuddaka Nikāya" },
];

export const DEFAULT_SUTTA_ID = "5.4.40";

export type ItemDetail = {
  suttaid: string;
  title?: string;
  sutta_name_en?: string;
  sutta: string;
  commentary?: string;
  commentry?: string;
  sc_url?: string;
  aud_file?: string;
  aud_start_s?: number;
  aud_end_s?: number;
  image_url?: string;
  knowledge_graph?: any;
  mcq?: any;
  quiz?: any;
  valid?: boolean;
};

export async function getItems(
  params?: { q?: string; book?: string },
  signal?: AbortSignal,
): Promise<{ items: ItemSummary[] }> {
  const all = await suttaData.getAllSuttas();

  let items: ItemSummary[] = all.map((m: any) => ({
    suttaid: m.sutta_id.replace(/_/g, "."),
    title: m.sutta_id,
    nikaya: m.nikaya,
    book: m.sutta_id.split("_")[0],
    has_audio: true,
    has_commentary: true
  }));

  if (params?.book && params.book !== "all") {
    items = items.filter(it => it.book === params.book);
  }
  if (params?.q) {
    const q = params.q.toLowerCase();
    items = items.filter(it => it.suttaid.toLowerCase().includes(q) || it.title?.toLowerCase().includes(q));
  }
  return { items };
}

export async function getItem(
  suttaid: string,
  lang = "en",
  signal?: AbortSignal,
): Promise<ItemDetail> {
  const entry = await suttaData.getSutta(suttaid);
  if (!entry) throw new Error(`Sutta ${suttaid} not found`);

  const url = suttaData.getJsonUrl(entry);
  const r = await fetch(url, { signal });
  if (!r.ok) throw new Error(`Sutta file ${url} not found`);
  const data = await r.json();

  return {
    suttaid: data.sutta_id,
    sutta_name_en: data.names?.official || data.sutta_id,
    sutta: data.transcript || data.sutta || "",
    commentary: data.content?.bhante_commentary || data.commentary || "",
    aud_file: entry.mp4,
    aud_start_s: 0,
    aud_end_s: 0,
    valid: true,
    ...data
  };
}

export async function getRandomSutta(signal?: AbortSignal): Promise<ItemSummary | null> {
  const all = await suttaData.getAllSuttas();
  if (!all.length) return null;
  const entry = all[Math.floor(Math.random() * all.length)];
  return {
      suttaid: entry.sutta_id.replace(/_/g, "."),
      title: entry.sutta_id,
      nikaya: entry.nikaya,
      book: entry.sutta_id.split("_")[0]
  };
}

export const getCorpusAudSrc = suttaData.getMediaUrl;
export const canonIndexSubtitle = (id: string) => id;
export const itemDisplayHeading = (item: ItemDetail) => item.sutta_name_en || item.suttaid;
export const isAn1116Sutta = (id: string) => false;
export const stripTranscriptNoise = (text: string) => text;
