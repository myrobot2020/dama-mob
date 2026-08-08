import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { useEffect, useMemo, useState, useSyncExternalStore, memo } from "react";
import { ScreenHeader } from "@/components/ScreenHeader";
import { CorpusHeaderNav } from "@/components/CorpusHeaderNav";
import { NextSuttaStrip } from "@/components/NextSuttaStrip";
import { CanonQuote } from "@/components/CanonQuote";
import { AudioPlayer } from "@/components/AudioPlayer";
import { an148Quiz } from "@/data/an148Quiz";
import mettaInfographic from "@/assets/an1116-metta-infographic.png";
import {
  clearSuttaRead,
  markSuttaRead,
  readReadingProgress,
  recordSuttaOpened,
  subscribeReadingProgress,
} from "@/lib/readingProgress";
import { trackUxEvent } from "@/lib/uxLog";
import { readSettings, subscribeSettings } from "@/lib/settings";
import {
  Bookmark,
  Check,
  Circle,
  Hexagon,
  Languages,
  Shuffle,
  LayoutGrid,
} from "lucide-react";

import {
  anBookFromSuttaId,
  canonIndexSubtitle,
  getCorpusAudSrc,
  getItem,
  getRandomSutta,
  isAn1116Sutta,
  itemDisplayHeading,
  ItemDetail,
} from "@/lib/damaApi";
import { transformKnowledgeGraph, type GraphNode } from "@/lib/knowledgeGraph";
import { getPracticeForItem, getPracticeMode } from "@/lib/practice";

/**
 * Reusable Section UI
 */
function CollapsibleSection({
  title,
  isOpen,
  onToggle,
  children,
  isEmpty = false,
  openLabel = "Open +",
  closeLabel = "Close —",
  className = "",
}: {
  title: string;
  isOpen: boolean;
  onToggle: () => void;
  children: React.ReactNode;
  isEmpty?: boolean;
  openLabel?: string;
  closeLabel?: string;
  className?: string;
}) {
  return (
    <section className={className}>
      <button
        onClick={onToggle}
        className="flex items-center justify-between w-full rounded-2xl border paper-rule px-5 py-4 transition-all active:scale-[0.99] group bg-background/40"
      >
        <div className="label-mono text-foreground font-bold uppercase tracking-widest text-[11px]">
          {title}
        </div>
        <div className="text-primary text-xs font-mono uppercase tracking-tighter group-hover:underline">
          {isOpen ? closeLabel : openLabel}
        </div>
      </button>
      {isOpen && (
        <div className="mt-4 animate-in fade-in slide-in-from-top-2 duration-300">
          {isEmpty ? (
            <div className="py-4 px-6 border border-destructive/30 rounded-xl bg-destructive/5 text-destructive font-mono text-[10px] uppercase tracking-widest flex items-center gap-2">
              <Hexagon size={10} className="fill-destructive" />
              Source Asset Missing in Repository
            </div>
          ) : (
            children
          )}
        </div>
      )}
    </section>
  );
}

/**
 * Knowledge Tree Node UI
 */
function TreeNode({ node, isRoot = false }: { node: GraphNode; isRoot?: boolean }) {
  return (
    <div className="relative ml-4">
      {!isRoot && (
        <div className="absolute -left-4 top-4 w-4 border-t border-primary/30" />
      )}
      <div className="flex items-start gap-2 py-2">
        <div className={`px-4 py-2 rounded-xl border paper-rule bg-background/60 shadow-sm ${isRoot ? 'ring-2 ring-primary/20 font-bold text-primary' : 'text-foreground/90'}`}>
          {node.label}
        </div>
      </div>
      {node.children && (
        <div className="ml-2 border-l border-primary/30 pl-2">
          {node.children.map((child, idx) => (
            <TreeNode key={idx} node={child} />
          ))}
        </div>
      )}
    </div>
  );
}

function SuttaPanelImage({
  src,
  variant,
  className = "",
  onClick,
}: {
  src: string;
  variant: number;
  className?: string;
  onClick?: () => void;
}) {
  const styles = [
    "h-40 border-y paper-rule",
    "w-full h-52 rounded-[22px] border paper-rule",
    "ml-auto h-56 w-[72%] rounded-[1.35rem] border paper-rule",
    "mx-auto h-60 w-[76%] rounded-[1.35rem] border paper-rule",
  ];
  return (
    <div className={`${styles[variant]} overflow-hidden bg-background ${className}`}>
      <img
        src={src}
        alt=""
        className={`h-full w-full object-cover object-center ink-panel ${onClick ? "cursor-zoom-in" : ""}`}
        loading="lazy"
        onClick={onClick}
      />
    </div>
  );
}

function normalizeParam(raw: string | undefined): string {
  if (raw == null || raw === "") return "";
  try { return decodeURIComponent(raw); } catch { return String(raw); }
}

function suttaHash(suttaId: string): number {
  let h = 0;
  for (let i = 0; i < suttaId.length; i += 1) h = (h * 31 + suttaId.charCodeAt(i)) >>> 0;
  return h;
}

const BOOK_ONE_PANELS = [
  "/panels/buddha-square-01.png",
  "/panels/buddha-scene-01.png",
  "/panels/buddha-scene-02.png",
  "/panels/buddha-tall-01.png",
] as const;

function getBookOnePanel(suttaId: string): { src: string; variant: number } | null {
  if (anBookFromSuttaId(suttaId) !== 1) return null;
  const h = suttaHash(suttaId);
  const lastSegment = suttaId.replace(/^AN\s+/i, "").split(".").map(p => parseInt(p, 10)).filter(Number.isFinite).at(-1);
  return {
    src: BOOK_ONE_PANELS[h % BOOK_ONE_PANELS.length],
    variant: (lastSegment ?? h) % 4,
  };
}

export const Route = createFileRoute("/sutta/$suttaId")({
  component: SuttaByIdScreen,
  head: ({ params }) => ({
    meta: [{ title: `DAMA — ${decodeURIComponent(params.suttaId ?? "sutta")}` }],
  }),
});

function SuttaByIdScreen() {
  const { suttaId } = Route.useParams();
  const id = useMemo(() => normalizeParam(suttaId), [suttaId]);
  const navigate = useNavigate();

  const [item, setItem] = useState<ItemDetail | null>(null);
  const [status, setStatus] = useState<"loading" | "error" | "ok">("loading");
  const [errorMsg, setErrorMsg] = useState("");

  const [expanded, setExpanded] = useState<Record<string, boolean>>({
    audio: false,
    sutta: false,
    commentary: false,
    tree: false,
    practice: false,
  });

  const toggleSection = (key: string) => setExpanded(prev => ({ ...prev, [key]: !prev[key] }));

  const transformedGraph = useMemo(() => transformKnowledgeGraph(item), [item]);
  const heroPngUrl = useMemo(() => item?.image_url?.replace(/(_hero)?\.(mp4|gif|webp)$/i, '.png'), [item?.image_url]);
  const audioSrc = useMemo(() => {
    const f = item?.aud_file?.trim();
    return f ? getCorpusAudSrc(f) : null;
  }, [item?.aud_file]);

  const [practicePicked, setPracticePicked] = useState("");
  const [practiceSubmitted, setPracticeSubmitted] = useState(false);

  const settings = useSyncExternalStore(subscribeSettings, readSettings, () => ({ language: "en" }));
  const [lang, setLang] = useState<"en" | "ja">("en");
  useEffect(() => { setLang(settings.language as any); }, [settings.language]);

  const readingProgress = useSyncExternalStore(subscribeReadingProgress, readReadingProgress, () => ({}));
  const isRead = Boolean(id && (readingProgress as any)[id]?.readAtMs);

  const showMettaInfographic = useMemo(() => isAn1116Sutta(id), [id]);
  const samplePanel = useMemo(() => getBookOnePanel(id), [id]);

  const jaData = useMemo(() => {
    if (id === "1.48" || id === "AN 1.48") return an148Quiz.japaneseAudio;
    if (item?.quiz?.japaneseAudio) return item.quiz.japaneseAudio;
    return null;
  }, [id, item]);

  useEffect(() => {
    if (!id.trim()) return;
    recordSuttaOpened(id);
    trackUxEvent("sutta_open", { suttaId: id });
  }, [id]);

  useEffect(() => {
    const ac = new AbortController();
    if (!id.trim()) { setStatus("error"); return; }
    setStatus("loading");
    getItem(id, lang, ac.signal).then(data => {
      setItem(data);
      setStatus("ok");
    }).catch(e => {
      if (!ac.signal.aborted) { setStatus("error"); setErrorMsg(e.message); }
    });
    return () => ac.abort();
  }, [id, lang]);

  const practice = useMemo(() => getPracticeForItem(id, item), [id, item]);
  const practiceMode = useMemo(() => getPracticeMode(id, item), [id, item]);

  return (
    <div className="min-h-screen dama-screen pb-64">
      <ScreenHeader
        center={<CorpusHeaderNav currentSuttaId={id} />}
        right={
          <div className="flex items-center gap-2">
            <button onClick={() => navigate({ to: "/browse" })} className="size-9 rounded-full border paper-rule bg-background/60 flex items-center justify-center text-foreground/80"><LayoutGrid size={16} /></button>
            <button onClick={async () => { const s = await getRandomSutta(); if (s) navigate({ to: "/sutta/$suttaId", params: { suttaId: s.suttaid } }); }} className="size-9 rounded-full border paper-rule bg-background/60 flex items-center justify-center text-foreground/80"><Shuffle size={16} /></button>
            <button
                onClick={() => setLang(l => l === "en" ? "ja" : "en")}
                className={`h-9 px-3 rounded-full border paper-rule text-[10px] font-bold transition-all active:scale-95 flex items-center gap-1.5 ${jaData ? 'bg-background/60 text-primary' : 'bg-background/60 text-foreground/80'}`}
                title={lang === "en" ? "日本語" : "EN"}
            >
              <Languages size={14} /> {lang === "en" ? "日本語" : "EN"}
            </button>
            <button onClick={() => isRead ? clearSuttaRead(id) : markSuttaRead(id)} className={`size-9 rounded-full border paper-rule bg-background/60 flex items-center justify-center transition-colors ${isRead ? "text-accent border-accent/70" : "text-foreground/80"}`}>
              {isRead ? <Check size={16} /> : <Bookmark size={16} />}
            </button>
          </div>
        }
      />

      <div className="px-7">
        <header className="mt-4">
          <div className="flex items-center gap-2 mb-2">
            <Hexagon size={8} className="text-primary fill-primary shrink-0" />
            <span className="font-mono text-primary text-[11px] leading-tight normal-case tracking-wide">{canonIndexSubtitle(id)}</span>
          </div>
        </header>

        {status === "loading" && <div className="mt-4 space-y-3"><div className="h-8 w-4/5 rounded-xl bg-muted/40" /><div className="mt-6 h-40 rounded-2xl bg-muted/25" /></div>}

        {status === "ok" && item && (
          <>
            <h1 className="text-reading text-[1.8rem] leading-tight mt-4 mb-2 lowercase first-letter:uppercase">
              {itemDisplayHeading(item)}
            </h1>

            {heroPngUrl ? (
              <SuttaPanelImage
                src={heroPngUrl}
                variant={1}
                className="my-4 shadow-sm"
                onClick={() => window.open(heroPngUrl, "_blank")}
              />
            ) : samplePanel && samplePanel.variant === 0 ? (
              <SuttaPanelImage src={samplePanel.src} variant={samplePanel.variant} className="mb-6" />
            ) : null}

            {!item.image_url && samplePanel && samplePanel.variant !== 0 && (
              <SuttaPanelImage src={samplePanel.src} variant={samplePanel.variant} className="my-6" />
            )}

            {showMettaInfographic && (
              <div className="mt-5 rounded-2xl overflow-hidden ring-1 ring-primary/20 bg-background/40">
                <img src={mettaInfographic} alt="Metta advantages" className="w-full h-auto object-contain block" loading="lazy" />
              </div>
            )}

            <div className="mt-7 space-y-4">
              <CollapsibleSection title="AUDIO" isOpen={expanded.audio} onToggle={() => toggleSection('audio')} openLabel="Listen +" isEmpty={!(audioSrc || (lang === "ja" && jaData))}>
                {lang === "ja" ? (
                  <div className="border-y paper-rule py-4">
                    <div className="label-mono text-primary text-xs mb-2 text-center uppercase tracking-widest">日本語オーディオ</div>
                    <audio controls src={jaData?.src} className="w-full h-10" />
                  </div>
                ) : (
                  <div className="py-2">
                    <AudioPlayer src={audioSrc!} label="Teacher audio" start={item.aud_start_s ?? 0} end={item.aud_end_s ?? 0} suttaId={id} />
                  </div>
                )}
              </CollapsibleSection>

              <CollapsibleSection title="SUTTA" isOpen={expanded.sutta} onToggle={() => toggleSection('sutta')} isEmpty={!item.sutta && (!lang || (lang === 'en' && !item.sutta) || (lang === 'ja' && !jaData))}>
                <CanonQuote text={lang === "ja" ? (jaData?.text || "JP text missing") : item.sutta} />
              </CollapsibleSection>

              <CollapsibleSection title="COMMENTARY" isOpen={expanded.commentary} onToggle={() => toggleSection('commentary')} isEmpty={!(item.commentary || item.commentry)}>
                <div className="space-y-6 px-1">
                  {(item.commentary || item.commentry || "").split("\n").filter(p => p.trim()).map((p, i) => (
                    <p key={i} className="text-reading text-[1.15rem] leading-[1.7] text-foreground/85 tracking-tight">{p}</p>
                  ))}
                </div>
              </CollapsibleSection>

              <CollapsibleSection title="TREE" isOpen={expanded.tree} onToggle={() => toggleSection('tree')} isEmpty={!transformedGraph}>
                <div className="overflow-x-auto pb-8"><TreeNode node={transformedGraph!} isRoot /></div>
              </CollapsibleSection>

              <CollapsibleSection title="PRACTICE" isOpen={expanded.practice} onToggle={() => toggleSection('practice')} isEmpty={practiceMode === "none"}>
                {practiceMode === "vow" && (
                  <div className="border-y paper-rule py-6"><div className="label-mono text-muted-foreground text-[10px] mb-2 uppercase">DAILY VOW</div><p className="text-reading text-2xl text-foreground">{practice.vow}</p></div>
                )}
                {practiceMode === "mcq" && (
                  <div className="space-y-4">
                    <p className="text-reading text-lg text-foreground/85 italic">"{practice.quiz.quote}"</p>
                    <div className="mt-4 space-y-3">
                      {practice.quiz.options.map((opt, i) => {
                        const active = practicePicked === opt.id;
                        const correct = practiceSubmitted && opt.id === practice.quiz.goldOptionId;
                        const wrong = practiceSubmitted && active && opt.id !== practice.quiz.goldOptionId;
                        return (
                          <button key={opt.id} type="button" onClick={() => { setPracticePicked(opt.id); setPracticeSubmitted(false); }}
                            className={`w-full rounded-[1.25rem] border p-4 text-left transition-colors ${correct ? "border-accent text-accent bg-accent/5" : wrong ? "border-destructive text-destructive bg-destructive/5" : active ? "border-foreground bg-foreground/5" : "paper-rule bg-background/20"}`}>
                            <div className="flex items-start gap-3">
                              <span className="mt-0.5 text-primary">{correct ? <Check size={17} /> : <Circle size={15} />}</span>
                              <span><span className="block text-sm font-semibold uppercase">{i + 1}. {opt.title}</span><span className="mt-1 block text-sm text-muted-foreground">{opt.body}</span></span>
                            </div>
                          </button>
                        );
                      })}
                    </div>
                    <button disabled={!practicePicked} onClick={() => setPracticeSubmitted(true)} className="mt-4 w-full rounded-full border border-foreground py-4 font-semibold text-foreground uppercase text-xs tracking-widest">Check Answer</button>
                  </div>
                )}
                {practiceMode === "technique" && (
                  <div className="border-y paper-rule py-6"><div className="label-mono text-muted-foreground text-[10px] mb-2 uppercase">{practice.technique.title.toUpperCase()}</div>
                    <ol className="mt-4 space-y-4">{practice.technique.steps.map((step, i) => (<li key={i} className="flex gap-4 text-base text-foreground/85"><span className="label-mono text-primary font-bold">{i + 1}</span><span>{step}</span></li>))}</ol>
                  </div>
                )}
              </CollapsibleSection>

              <section>
                <button
                    onClick={() => item.sc_url ? window.open(item.sc_url, "_blank") : toggleSection('suttacentral_error')}
                    className="flex items-center justify-between w-full rounded-2xl border paper-rule px-5 py-4 group transition-all bg-background/40"
                >
                  <div className="label-mono text-foreground font-bold uppercase tracking-widest text-[11px]">SUTTACENTRAL</div>
                  <div className={`text-primary text-xs font-mono uppercase group-hover:underline`}>{item.sc_url ? 'VIEW ↗' : 'Open +'}</div>
                </button>
                {expanded.suttacentral_error && !item.sc_url && (
                  <div className="mt-4 animate-in fade-in slide-in-from-top-2 duration-300">
                    <div className="py-4 px-6 border border-destructive/30 rounded-xl bg-destructive/5 text-destructive font-mono text-[10px] uppercase tracking-widest flex items-center gap-2">
                      <Hexagon size={10} className="fill-destructive" />
                      Source Asset Missing in Repository
                    </div>
                  </div>
                )}
              </section>

              <SuttaChatBot />
            </div>
          </>
        )}
      </div>
      <div className="fixed bottom-0 inset-x-0 z-50 px-7 pt-2 bg-background border-t paper-rule" style={{ paddingBottom: "calc(0.75rem + env(safe-area-inset-bottom, 0px))" }}>
        <NextSuttaStrip currentSuttaId={id} />
      </div>
    </div>
  );
}

const SuttaChatBot = memo(function SuttaChatBot() {
  const [isOpen, setIsOpen] = useState(false);
  return (
    <section>
      <button onClick={() => setIsOpen(!isOpen)} className="flex items-center justify-between w-full rounded-2xl border paper-rule bg-background/40 px-5 py-4 group">
        <div className="label-mono text-foreground font-bold uppercase tracking-widest text-[11px]">REFLECT</div>
        <div className="text-primary text-xs font-mono uppercase group-hover:underline">{isOpen ? "CLOSE —" : "OPEN +"}</div>
      </button>
      <div style={{ height: isOpen ? '650px' : '0px', opacity: isOpen ? 1 : 0, visibility: isOpen ? 'visible' : 'hidden', marginTop: isOpen ? '1.5rem' : '0' }} className="border paper-rule rounded-2xl overflow-hidden bg-background/40 transition-all duration-500">
        <div className="flex items-center justify-between px-5 py-2.5 bg-muted/10 border-b paper-rule"><span className="text-[10px] font-mono text-muted-foreground uppercase">REFLECT ASSISTANT</span><a href="https://norbu-ai.org/en/norbu" target="_blank" rel="noopener noreferrer" className="text-[10px] font-mono text-primary hover:underline">OPEN IN NEW TAB ↗</a></div>
        <iframe src="https://norbu-ai.org/en/norbu" title="Reflect Chat" className="w-full h-[600px] border-none bg-white" loading="lazy" />
      </div>
    </section>
  );
});
