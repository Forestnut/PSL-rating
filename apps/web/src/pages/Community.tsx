import * as React from "react";
import { Link, useSearchParams } from "react-router";
import {
  AlertTriangle,
  ArrowRight,
  ArrowUpRight,
  BookOpen,
  Bookmark,
  CalendarClock,
  Camera,
  CheckCircle2,
  Flame,
  GitCompareArrows,
  Layers,
  Lock,
  MessageSquare,
  Search,
  Share2,
  ShieldCheck,
  Sparkles,
  TrendingUp,
  Users,
} from "lucide-react";
import { Page } from "@/components/layout/Page";
import { FeedTab } from "@/components/social/FeedTab";
import { ForumTab } from "@/components/social/ForumTab";
import { GuidesTab } from "@/components/social/GuidesTab";
import { ProductsTab } from "@/components/social/ProductsTab";
import { ReelsTab } from "@/components/social/ReelsTab";
import { Button } from "@/components/ui/Button";
import { Input, SegmentedControl, type SegmentOption } from "@/components/ui/Controls";
import { Glass } from "@/components/ui/Glass";
import { Badge, type Tone } from "@/components/ui/Indicators";
import { Callout, Panel, PanelHeader, SectionHeader } from "@/components/ui/Surfaces";
import { pickLocale, useLocale, useLocaleStore } from "@/lib/i18n";
import { buildShareUrl, type ShareCardPayload } from "@/lib/shareLink";
import { cn } from "@/lib/utils";

export const BOOKMARKS_KEY = "facelab.community.bookmarks.v1";

export type CommunityTab = "feed" | "reels" | "forum" | "guides" | "products" | "creators" | "roadmap";
export type CommunityGuideTag = "soft-maxing" | "structural" | "photo-craft";
export type CommunityGuideFilter = "all" | CommunityGuideTag | "saved";

export interface LocalizedCopy {
  en: string;
  pl: string;
}

export interface CommunityGuide {
  id: string;
  tag: CommunityGuideTag;
  actionable: boolean;
  title: LocalizedCopy;
  summary: LocalizedCopy;
  timeHorizon: LocalizedCopy;
  steps: readonly LocalizedCopy[];
  honestNote: LocalizedCopy;
  links: readonly { to: string; label: LocalizedCopy }[];
}

export interface CreatorProtocol {
  id: string;
  badge: LocalizedCopy;
  tone: Tone;
  title: LocalizedCopy;
  summary: LocalizedCopy;
  privacyGuarantee: LocalizedCopy;
  workflowSteps: readonly LocalizedCopy[];
  primaryLink: { to: string; label: LocalizedCopy };
  secondaryLink?: { to: string; label: LocalizedCopy };
  icon: "share" | "demo" | "compare" | "groups";
}

export interface RoadmapMilestone {
  id: string;
  title: LocalizedCopy;
  detail: LocalizedCopy;
  route?: string;
  routeLabel?: LocalizedCopy;
  badge: LocalizedCopy;
}

type ReadStore = Pick<Storage, "getItem">;
type WriteStore = Pick<Storage, "setItem">;

const bookmarkStorage = (): (ReadStore & WriteStore) | null => {
  try {
    return globalThis.localStorage ?? null;
  } catch {
    return null;
  }
};

/**
 * Reads bookmarked community guide IDs from localStorage, returning `[]` safely during SSR or when
 * storage is unavailable or malformed.
 */
export function readBookmarks(store: ReadStore | null = bookmarkStorage()): string[] {
  try {
    const raw = store?.getItem(BOOKMARKS_KEY);
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    const seen = new Set<string>();
    const out: string[] = [];
    for (const item of parsed) {
      if (typeof item !== "string") continue;
      const trimmed = item.trim();
      if (!trimmed || seen.has(trimmed)) continue;
      seen.add(trimmed);
      out.push(trimmed);
    }
    return out;
  } catch {
    return [];
  }
}

/** Persists unique non-empty guide IDs to localStorage without throwing in private mode. */
export function saveBookmarks(ids: readonly string[], store: WriteStore | null = bookmarkStorage()): void {
  try {
    const unique = Array.from(new Set(ids.map((id) => id.trim()).filter((id) => id.length > 0)));
    store?.setItem(BOOKMARKS_KEY, JSON.stringify(unique));
  } catch {
    // Private mode or full storage quota: bookmarks stay active in memory for this session.
  }
}

/** Returns whether a guide ID is currently bookmarked. */
export function isBookmarked(ids: readonly string[], id: string): boolean {
  return ids.includes(id);
}

/** Pure, immutable toggle returning a new array of bookmarked guide IDs. */
export function toggleBookmark(ids: readonly string[], id: string): string[] {
  const cleanId = id.trim();
  if (!cleanId) return [...ids];
  if (ids.includes(cleanId)) {
    return ids.filter((item) => item !== cleanId);
  }
  return [...ids, cleanId];
}

export const COMMUNITY_GUIDES: readonly CommunityGuide[] = [
  {
    id: "skin-barrier-retinoid-spf",
    tag: "soft-maxing",
    actionable: true,
    title: {
      en: "Skin barrier, daily SPF 50 & steady retinoid routine",
      pl: "Bariera skórna, codzienne SPF 50 i konsekwentny retinoid",
    },
    summary: {
      en: "Even tone, calm texture, and UV protection lift perceived facial health more reliably than harsh scrubs or 10-step trends.",
      pl: "Równy koloryt, spokojna tekstura i ochrona UV podnoszą odbiór twarzy pewniej niż agresywne peelingi czy modne zestawy z 10 kroków.",
    },
    timeHorizon: { en: "6–16 weeks", pl: "6–16 tygodni" },
    steps: [
      {
        en: "Morning: gentle non-stripping cleanser (or water rinse) + broad-spectrum SPF 50 every day, rain or shine.",
        pl: "Rano: łagodne mycie (lub sama woda) + szerokopasmowy krem SPF 50 codziennie, niezależnie od pogody.",
      },
      {
        en: "Evening: start an adapalene or mild retinol 2–3 nights/week over moisturizer before increasing frequency.",
        pl: "Wieczorem: zacznij od adapalenu lub łagodnego retinolu 2–3 razy w tygodniu na krem nawilżający, stopniowo zwiększając częstość.",
      },
      {
        en: "Pause exfoliating acids whenever stinging, flaking, or redness appears — barrier repair comes first.",
        pl: "Odstaw kwasy złuszczające przy pieczeniu, łuszczeniu lub zaczerwienieniu — odbudowa bariery ma pierwszeństwo.",
      },
    ],
    honestNote: {
      en: "Improves clarity, redness, and fine surface texture (Features tab). It will not erase deep indented scars or alter underlying bone structure.",
      pl: "Poprawia czystość cery, zaczerwienienia i drobną teksturę (zakładka Cechy). Nie usunie głębokich blizn zanikowych i nie zmieni budowy kości.",
    },
    links: [
      { to: "/progress", label: { en: "Track daily SPF habit", pl: "Śledź nawyk SPF" } },
      { to: "/guides", label: { en: "Skin metrics glossary", pl: "Słownik metryk skóry" } },
    ],
  },
  {
    id: "lean-cheek-jaw-definition",
    tag: "soft-maxing",
    actionable: true,
    title: {
      en: "Lean cheek & jawline definition via body composition",
      pl: "Wyrazistość policzków i linii żuchwy przez redukcję tkanki tłuszczowej",
    },
    summary: {
      en: "Submental and buccal softness hides existing mandibular edges. Gradual fat loss and steady hydration uncover your real contour.",
      pl: "Tkanka podbródkowa i policzkowa zasłania naturalną linię żuchwy. Stopniowa redukcja i stabilne nawodnienie odsłaniają prawdziwy kontur.",
    },
    timeHorizon: { en: "8–24 weeks", pl: "8–24 tygodnie" },
    steps: [
      {
        en: "Aim for a modest 300–450 kcal daily deficit with high protein and 3–4 resistance sessions per week.",
        pl: "Celuj w umiarkowany deficyt 300–450 kcal dziennie z wysoką podażą białka i 3–4 treningami siłowymi w tygodniu.",
      },
      {
        en: "Keep water and sodium intake consistent from day to day instead of crash dehydrating before photos.",
        pl: "Utrzymuj stałe nawodnienie i podaż sodu z dnia na dzień zamiast gwałtownego odwadniania przed zdjęciem.",
      },
      {
        en: "Re-scan every 14 days in identical morning lighting to track true soft-tissue change in Compare.",
        pl: "Rób skan kontrolny co 14 dni w tym samym porannym świetle, aby śledzić realne zmiany w Porównaniu.",
      },
    ],
    honestNote: {
      en: "Reveals your underlying gonial angle and cheekbone shadow; fat loss cannot widen a narrow jawbone or lengthen a short chin.",
      pl: "Odsłania istniejący kąt żuchwy i cień pod kością jarzmową; redukcja nie poszerzy wąskiej żuchwy ani nie wydłuży krótkiej brody.",
    },
    links: [
      { to: "/progress", label: { en: "Open Progress tracker", pl: "Otwórz tracker Postępów" } },
      { to: "/new", label: { en: "Take baseline scan", pl: "Zrób skan bazowy" } },
    ],
  },
  {
    id: "posture-neck-alignment",
    tag: "soft-maxing",
    actionable: true,
    title: {
      en: "Cervical posture, neck alignment & submental support",
      pl: "Postawa szyi, ustawienie głowy i podparcie okolicy podbródkowej",
    },
    summary: {
      en: "Forward-head desk posture compresses the throat-chin angle and artificially lowers lateral profile scores even in lean faces.",
      pl: "Wysunięta do przodu głowa przy biurku załamuje kąt szyjno-bródkowy i sztucznie zaniża profil boczny nawet przy niskim procencie tłuszczu.",
    },
    timeHorizon: { en: "4–12 weeks", pl: "4–12 tygodni" },
    steps: [
      {
        en: "Raise screens to eye height and stack ears directly over shoulders during desk work.",
        pl: "Podnieś monitor na wysokość oczu i ustaw uszy nad linią barków podczas pracy przy biurku.",
      },
      {
        en: "Train upper-back endurance (face pulls, rows, wall angels) plus gentle chin-tuck alignment drills.",
        pl: "Wzmacniaj górę pleców (face pull, wiosłowania, przyciąganie do ściany) oraz delikatne cofanie brody (chin tucks).",
      },
      {
        en: "Keep relaxed nasal breathing and gentle palatal tongue rest without clenching molars.",
        pl: "Oddychaj spokojnie przez nos i utrzymuj lekkie spoczynkowe ułożenie języka bez zaciskania zębów.",
      },
    ],
    honestNote: {
      en: "Eliminates slouch-induced submental fold in weeks. Adult skeletal remodeling claims from aggressive 'hard mewing' or clenching lack clinical evidence and risk TMJ pain.",
      pl: "Likwiduje fałd podbródkowy wynikający z garbienia się w kilka tygodni. Twierdzenia o przebudowie kości u dorosłych przez agresywne zaciskanie nie mają dowodów i grożą bólem stawu skroniowo-żuchwowego.",
    },
    links: [
      { to: "/guides", label: { en: "See Cervicomental angle", pl: "Sprawdź kąt szyjno-bródkowy" } },
      { to: "/progress", label: { en: "Log posture habit", pl: "Zaznacz nawyk postawy" } },
    ],
  },
  {
    id: "grooming-brows-hair-framing",
    tag: "soft-maxing",
    actionable: true,
    title: {
      en: "Eyebrow framing, hairstyle volume & facial-thirds contrast",
      pl: "Oprawa brwi, objętość fryzury i równowaga tercji twarzy",
    },
    summary: {
      en: "Strategic hair silhouette and clean brow edges balance forehead height, temple width, and lower-third contrast faster than any other lever.",
      pl: "Dobrze dobrana sylwetka fryzury i czysty kontur brwi równoważą wysokość czoła, szerokość skroni i kontrast dolnej tercji najszybciej ze wszystkich metod.",
    },
    timeHorizon: { en: "1–4 weeks", pl: "1–4 tygodnie" },
    steps: [
      {
        en: "Tidy stray hairs between and below brows only — keep natural thickness and avoid thinning the lateral tail.",
        pl: "Usuwaj wyłącznie pojedyncze włoski między brwiami i pod łukiem — zachowaj naturalną gęstość i nie zwężaj końcówki brwi.",
      },
      {
        en: "Match hairstyle width to face width: avoid ultra-tight shaved sides if your lower face is already long or narrow.",
        pl: "Dopasuj objętość boków do proporcji: unikaj wygolonych bardzo wysoko boków przy wąskiej lub długiej twarzy.",
      },
      {
        en: "If wearing facial hair, keep cheek lines natural and set the neckline ~1.5 cm above the Adam's apple.",
        pl: "Jeśli nosisz zarost, zachowaj naturalną linię policzków i poprowadź linię szyi ok. 1,5 cm nad jabłkiem Adama.",
      },
    ],
    honestNote: {
      en: "Highest immediate visual ROI in soft-maxing. Hair and grooming frame proportions rather than shifting landmark coordinates.",
      pl: "Najwyższy natychmiastowy zwrot wizualny w soft-maxingu. Fryzura i zarost równoważą proporcje wizualnie, nie przesuwając punktów kostnych.",
    },
    links: [
      { to: "/guides", label: { en: "Check Facial thirds & FWHR", pl: "Zobacz tercje i FWHR" } },
      { to: "/new", label: { en: "Measure current framing", pl: "Zmierz obecne proporcje" } },
    ],
  },
  {
    id: "under-eye-sleep-recovery",
    tag: "soft-maxing",
    actionable: true,
    title: {
      en: "Sleep consistency, fluid retention & eye-area freshness",
      pl: "Regularny sen, retencja płynów i świeżość okolicy oczu",
    },
    summary: {
      en: "Consistent 7.5–8.5 h sleep schedules reduce morning eyelid edema, scleral redness, and upper-eyelid heaviness.",
      pl: "Stały rytm 7,5–8,5 h snu zmniejsza poranne obrzęki powiek, przekrwienie białkówek i efekt zmęczonej górnej powieki.",
    },
    timeHorizon: { en: "2–6 weeks", pl: "2–6 tygodni" },
    steps: [
      {
        en: "Anchor wake-up time within a 30-minute window daily and cut bright screens 45 minutes before bed.",
        pl: "Utrzymuj stałą godzinę pobudki (+/- 30 min) i odłóż jasne ekrany na 45 minut przed snem.",
      },
      {
        en: "Limit late-evening alcohol and very salty meals that trigger next-morning periorbital puffiness.",
        pl: "Ogranicz wieczorny alkohol i bardzo słone posiłki, które wywołują poranną opuchliznę wokół oczu.",
      },
      {
        en: "Use a cool compress or simple hydrating eye gel in the morning if seasonal allergies irritate eyelids.",
        pl: "Stosuj chłodny kompres lub lekki żel nawilżający rano, zwłaszcza przy sezonowych podrażnieniach alergicznych.",
      },
    ],
    honestNote: {
      en: "Clears fluid puffiness and dark fatigue shadows; structural tear-trough hollowness from flat infraorbital bone remains skeletal.",
      pl: "Usuwa obrzęki i cienie zmęczeniowe; głębokie doliny łzowe wynikające z płaskiego podłoża kostnego są cechą anatomiczną.",
    },
    links: [
      { to: "/progress", label: { en: "Track 7.5h+ sleep streak", pl: "Śledź serię snu 7,5h+" } },
      { to: "/guides", label: { en: "Eye-area glossary", pl: "Słownik okolicy oczu" } },
    ],
  },
  {
    id: "lighting-focal-length-craft",
    tag: "photo-craft",
    actionable: true,
    title: {
      en: "50–85 mm lens equivalence, 1.5 m distance & diffused light",
      pl: "Ekwiwalent 50–85 mm, dystans 1,5 m i miękkie rozproszone światło",
    },
    summary: {
      en: "Arm's-length selfies distort midface width, enlarge the nose, and hide cheekbones. Fixing focal distance fixes measurement truth.",
      pl: "Selfie z wyciągniętej ręki zniekształca szerokość środkowej części twarzy, powiększa nos i ukrywa kości jarzmowe. Zmiana dystansu przywraca prawdziwe proporcje.",
    },
    timeHorizon: { en: "Same day", pl: "Tego samego dnia" },
    steps: [
      {
        en: "Place the rear phone camera 1.5–2.0 m away on a tripod/shelf and switch to 2× or 3× optical zoom.",
        pl: "Ustaw tylny aparat telefonu 1,5–2,0 m od twarzy na statywie lub półce i użyj przybliżenia optycznego 2× lub 3×.",
      },
      {
        en: "Face a large window with soft daylight or a diffused lamp directly in front — avoid overhead ceiling downlights.",
        pl: "Stań przodem do dużego okna z miękkim światłem dziennym — unikaj ostrych lamp sufitowych rzucających cienie pod oczy.",
      },
      {
        en: "Keep camera lens at exact eye height with neutral chin pitch and relaxed expression.",
        pl: "Ustaw obiektyw dokładnie na wysokości oczu, z neutralną brodą i rozluźnionym wyrazem twarzy.",
      },
    ],
    honestNote: {
      en: "Lighting and focal distance can swing raw facial ratios by 8–15% without changing your face at all — lock capture setup before judging progress.",
      pl: "Oświetlenie i ogniskowa potrafią zmienić mierzone proporcje o 8–15% bez żadnej realnej zmiany twarzy — ustandaryzuj ujęcie przed oceną postępów.",
    },
    links: [
      {
        to: "/guides#photo-protocol",
        label: { en: "Full 4-step photo protocol", pl: "Pełny 4-krokowy protokół zdjęć" },
      },
      { to: "/compare", label: { en: "Check Photo Consistency", pl: "Sprawdź spójność ujęć" } },
    ],
  },
  {
    id: "standardized-checkin-cadence",
    tag: "photo-craft",
    actionable: true,
    title: {
      en: "14-day standardized check-in cadence (zero daily noise)",
      pl: "14-dniowy rytm zdjęć kontrolnych (bez codziennego szumu)",
    },
    summary: {
      en: "Daily photo checks amplify lighting, sleep, and water-weight noise. Bi-weekly check-ins match real skincare and fitness timelines.",
      pl: "Codzienne porównywanie zdjęć wzmacnia szum światła i retencji wody. Kontrole co 14 dni pasują do realnego tempa pielęgnacji i sylwetki.",
    },
    timeHorizon: { en: "Every 14 days", pl: "Co 14 dni" },
    steps: [
      {
        en: "Capture both straight-on front and 90° side profile against the same plain background every two weeks.",
        pl: "Wykonaj ujęcie na wprost oraz profil 90° na tym samym jednolitym tle raz na dwa tygodnie.",
      },
      {
        en: "Check FaceLab's Photo Consistency score in Compare to verify scale, roll tilt, and aspect match.",
        pl: "Sprawdź wskaźnik spójności zdjęć w Porównaniu, aby potwierdzić identyczną skalę, przechył i kadr.",
      },
      {
        en: "Review multi-week direction in Progress rather than reacting to single-day fluctuations.",
        pl: "Oceniaj kierunek zmian z kilku tygodni na ekranie Postępów zamiast reagować na pojedyncze wahania.",
      },
    ],
    honestNote: {
      en: "Consistency removes false highs and false lows so you know whether a habit actually moved your skin or jawline definition.",
      pl: "Powtarzalność eliminuje fałszywe skoki i spadki wyniku, pokazując, czy nawyk naprawdę wpłynął na cerę lub kontur żuchwy.",
    },
    links: [
      { to: "/progress", label: { en: "See 14-day countdown", pl: "Zobacz odliczanie 14 dni" } },
      { to: "/compare", label: { en: "Open Compare", pl: "Otwórz Porównaj" } },
    ],
  },
  {
    id: "bone-orbital-canthal-limits",
    tag: "structural",
    actionable: false,
    title: {
      en: "Orbital spacing, canthal tilt & midface bone proportions",
      pl: "Rozstaw oczodołów, kąt szpary powiekowej i proporcje środkowej części twarzy",
    },
    summary: {
      en: "Interpupillary ratio (IPD/ESR), orbital rim support, and midface length reflect adult craniofacial anatomy.",
      pl: "Rozstaw źrenic (IPD/ESR), podparcie oczodołów i długość środkowej części twarzy wynikają z dorosłej anatomii czaszki.",
    },
    timeHorizon: { en: "Fixed anatomy (awareness)", pl: "Stała anatomia (świadomość)" },
    steps: [
      {
        en: "Recognize that medial/lateral canthal ligament attachment and orbital bone spacing do not shift with massages or creams.",
        pl: "Pamiętaj, że przyczep więzadeł kątowych oka i rozstaw oczodołów nie przesuwają się od masaży ani kremów.",
      },
      {
        en: "Avoid 'bone-smashing' or unverified orbital exercises — they cause bruising and soft-tissue damage, not bone gains.",
        pl: "Unikaj niebezpiecznych praktyk typu 'bone-smashing' — powodują obrzęki i urazy tkanek, a nie pozytywną zmianę kości.",
      },
      {
        en: "Focus energy on clean brows, rested lids, and eyewear/hair framing that harmonize with your natural eye spacing.",
        pl: "Skup się na zadbanych brwiach, wypoczętych powiekach oraz doborze fryzury czy okularów do naturalnego rozstawu oczu.",
      },
    ],
    honestNote: {
      en: "Geometry metrics help explain why faces read differently on camera; fixed skeletal ratios are awareness signals, never daily to-do targets.",
      pl: "Metryki geometrii tłumaczą odbiór twarzy na zdjęciu; stałe proporcje kostne są informacją diagnostyczną, a nie celem codziennych ćwiczeń.",
    },
    links: [
      { to: "/guides", label: { en: "Inspect eye & midface ratios", pl: "Zobacz proporcje oczu i midface" } },
      { to: "/new", label: { en: "Check camera pitch impact", pl: "Sprawdź wpływ kąta kamery" } },
    ],
  },
  {
    id: "mandible-gonial-ramus-limits",
    tag: "structural",
    actionable: false,
    title: {
      en: "Gonial angle, ramus height & chin projection boundaries",
      pl: "Kąt żuchwy, wysokość gałęzi żuchwy i granice projekcji brody",
    },
    summary: {
      en: "Lateral jawline geometry is anchored by mandibular bone structure, while leanness, posture, and beard styling govern visible definition.",
      pl: "Geometrię żuchwy wyznacza struktura kostna, natomiast wyrazistość konturu na co dzień zależy od poziomu tłuszczu, postawy i zarostu.",
    },
    timeHorizon: { en: "Fixed anatomy (awareness)", pl: "Stała anatomia (świadomość)" },
    steps: [
      {
        en: "Separate what is fixed (gonial angle, skeletal chin projection) from what is adjustable (submental fat, neck posture, beard contour).",
        pl: "Oddziel cechy stałe (kąt żuchwy, kostna projekcja brody) od zmiennych (tkanka podbródkowa, postawa szyi, kontur zarostu).",
      },
      {
        en: "Be cautious with extreme hard-gum chewing — aggressive masseter loading frequently triggers jaw clicking and TMJ soreness.",
        pl: "Uważaj z forsownym żuciem twardych gum — nadmierne przeciążanie żwaczy często prowadzi do trzasków i bólu stawu żuchwowego.",
      },
      {
        en: "Use FaceLab's What-If simulator inside your analysis to preview how soft-tissue levers change your score honestly.",
        pl: "Sprawdź w symulatorze What-If w swojej analizie, jak realne czynniki miękkotkankowe wpływają na wynik.",
      },
    ],
    honestNote: {
      en: "No lifestyle tool reshapes adult mandibular bone angles. Honest soft-maxing maximizes contrast and sharpness within your own frame.",
      pl: "Żaden nawyk domowy nie zmieni kąta kości żuchwy u dorosłego. Uczciwy soft-maxing wydobywa maksymalną ostrość w ramach własnej budowy.",
    },
    links: [
      { to: "/guides", label: { en: "Jaw & profile reference", pl: "Referencje żuchwy i profilu" } },
      { to: "/progress", label: { en: "Build sustainable habits", pl: "Buduj realne nawyki" } },
    ],
  },
  {
    id: "symmetry-asymmetry-awareness",
    tag: "structural",
    actionable: false,
    title: {
      en: "Natural facial asymmetry vs. camera roll & head yaw",
      pl: "Naturalna asymetria twarzy a przechył i obrót głowy przed obiektywem",
    },
    summary: {
      en: "Virtually every human face has 2–4% natural left/right variance. Most dramatic 'asymmetry' in selfies comes from slight head yaw.",
      pl: "Praktycznie każda ludzka twarz ma 2–4% naturalnej różnicy między stronami. Większość widocznej 'asymetrii' na selfie wynika z lekkiego obrotu głowy.",
    },
    timeHorizon: { en: "Fixed anatomy + capture check", pl: "Stała anatomia + kontrola ujęcia" },
    steps: [
      {
        en: "Verify head yaw and roll in FaceLab's quality check before concluding one side of your jaw or brow is uneven.",
        pl: "Sprawdź kąt obrotu i przechyłu głowy w kontroli jakości FaceLab, zanim ocenisz nierówność żuchwy czy brwi.",
      },
      {
        en: "Keep asymmetric hair parting or brow grooming balanced rather than forcing stiff facial expressions.",
        pl: "Dobierz przedziałek lub regulację brwi tak, by równoważyć proporcje zamiast napinać mięśnie na zdjęciach.",
      },
      {
        en: "Treat symmetry as a minor supporting signal alongside clear skin, rested eyes, and cohesive proportions.",
        pl: "Traktuj symetrię jako sygnał poboczny obok zdrowej cery, wypoczętych oczu i spójnych proporcji.",
      },
    ],
    honestNote: {
      en: "Perfect bilateral mirror symmetry often looks uncanny rather than attractive; overall facial harmony matters far more.",
      pl: "Idealna lustrzana symetria często wygląda nienaturalnie; o wiele ważniejsza jest ogólna harmonia i zadbany wygląd.",
    },
    links: [
      { to: "/guides", label: { en: "Symmetry metric guide", pl: "Opis metryki symetrii" } },
      { to: "/compare", label: { en: "Compare roll tilt", pl: "Porównaj przechył głowy" } },
    ],
  },
];

const DEMO_SHARE_PAYLOAD: ShareCardPayload = {
  v: 1,
  scaleLabel: "PSL 0–10",
  scaleMin: 0,
  scaleMax: 10,
  decimals: 2,
  display: 6.42,
  tier: "Above Average",
  partial: false,
  note: "Zero-photo creator card — numbers encoded in #fragment only",
  theme: "glass",
  pillars: [
    { id: "harmony", label: "Harmony", score: 78 },
    { id: "angularity", label: "Angularity", score: 74 },
    { id: "dimorphism", label: "Dimorphism", score: 72 },
    { id: "features", label: "Features", score: 81 },
  ],
  createdAt: 1_760_000_000_000,
};

const DEMO_SHARE_HREF = buildShareUrl(DEMO_SHARE_PAYLOAD, "");

export const CREATOR_PROTOCOLS: readonly CreatorProtocol[] = [
  {
    id: "share-card-9-16",
    badge: { en: "Zero photos in URL", pl: "Zero zdjęć w linku" },
    tone: "accent",
    title: {
      en: "9:16 Share Card & interactive score link",
      pl: "Karta 9:16 i interaktywny link do wyniku",
    },
    summary: {
      en: "Share verified score breakdowns on TikTok, Shorts, or Reels without leaking raw portraits or hitting any server database.",
      pl: "Publikuj podsumowania wyników na TikToku, Shorts lub Reels bez wysyłania zdjęć na serwer i bez wycieku surowego portretu.",
    },
    privacyGuarantee: {
      en: "Only numeric scores, tier, and pillar bars live inside the URL #fragment — photos never travel in /share links.",
      pl: "W fragmencie URL # zapisywane są wyłącznie liczby, poziom i słupki obszarów — zdjęcia nigdy nie trafiają do linku /share.",
    },
    workflowSteps: [
      {
        en: "Open Share Card inside any analysis (/analysis/:id/card) and pick Glass, Obsidian, Cobalt, or Emerald.",
        pl: "Otwórz Kartę do udostępnienia w analizie (/analysis/:id/card) i wybierz motyw Glass, Obsidian, Cobalt lub Emerald.",
      },
      {
        en: "Keep the analysis name hidden by default and optionally preview your device-only photo thumbnail before screenshotting.",
        pl: "Pozostaw nazwę ukrytą domyślnie i ewentualnie włącz podgląd lokalnego zdjęcia wyłącznie na ekranie swojego urządzenia.",
      },
      {
        en: "Copy the /share link or export a crisp PNG/SVG asset ready for vertical 9:16 overlays.",
        pl: "Skopiuj link /share albo pobierz plik PNG/SVG gotowy do nałożenia na pionowy format 9:16.",
      },
    ],
    primaryLink: { to: DEMO_SHARE_HREF, label: { en: "Open live /share demo", pl: "Otwórz demo /share" } },
    secondaryLink: { to: "/new", label: { en: "Analyze a face to export", pl: "Analizuj, aby wyeksportować" } },
    icon: "share",
  },
  {
    id: "live-landmark-demo",
    badge: { en: "Safe public walkthrough", pl: "Bezpieczna prezentacja" },
    tone: "measured",
    title: {
      en: "Live Landmark Demo for tutorials & reactions",
      pl: "Interaktywne demo punktów do poradników",
    },
    summary: {
      en: "Walk viewers through facial thirds, eye spacing, and gonial angle using FaceLab's illustrated SVG face before touching any user photo.",
      pl: "Tłumacz widzom tercje twarzy, rozstaw oczu i kąt żuchwy na ilustrowanej twarzy FaceLab bez pokazywania cudzych zdjęć.",
    },
    privacyGuarantee: {
      en: "Uses an illustrated vector face with zero third-party likenesses or copyright/publicity risks.",
      pl: "Korzysta z ilustrowanej twarzy wektorowej — zero ryzyka naruszenia wizerunku osób trzecich i praw autorskich.",
    },
    workflowSteps: [
      {
        en: "Open /welcome and scroll to the interactive probe face to toggle Thirds, Eye spacing, and Jaw angle live.",
        pl: "Otwórz /welcome i przełączaj na żywo punkty pomiarowe: Tercje, Rozstaw oczu oraz Kąt żuchwy.",
      },
      {
        en: "Pair the visual lines with Beginner ↔ Pro definitions on /guides when explaining ratios to newcomers.",
        pl: "Połącz linie na ekranie z przełącznikiem Początkujący ↔ Pro w /guides, tłumacząc pojęcia nowym widzom.",
      },
    ],
    primaryLink: { to: "/welcome#interactive-demo", label: { en: "Open /welcome demo", pl: "Otwórz demo /welcome" } },
    secondaryLink: { to: "/guides", label: { en: "Browse /guides", pl: "Przeglądaj /guides" } },
    icon: "demo",
  },
  {
    id: "before-after-consistency",
    badge: { en: "Anti-distortion proof", pl: "Ochrona przed zniekształceniem" },
    tone: "good",
    title: {
      en: "Before/After Consistency check & photo-free card",
      pl: "Kontrola spójności Przed/Po i karta bez zdjęć",
    },
    summary: {
      en: "Prove your transformation comparison isn't a lens-distance or head-tilt trick before sharing results with followers.",
      pl: "Udowodnij, że porównanie zmian nie wynika z innej ogniskowej ani przechyłu głowy przed publikacją dla obserwujących.",
    },
    privacyGuarantee: {
      en: "The exported 1080×1080 SVG/PNG Before/After comparison card is 100% photo-free — only verified deltas and consistency score.",
      pl: "Eksportowana karta porównania 1080×1080 SVG/PNG nie zawiera żadnych zdjęć — wyłącznie zmierzone delty i wynik spójności.",
    },
    workflowSteps: [
      {
        en: "Select baseline and follow-up snapshots in /compare to audit face scale, roll angle, aspect ratio, and view overlap.",
        pl: "Wybierz skan bazowy i kontrolny w /compare, aby sprawdzić skalę twarzy, przechył głowy, proporcje kadru i ujęcia.",
      },
      {
        en: "Export the photo-free Before/After Card (SVG or PNG) showing overall delta and Photo Consistency grade.",
        pl: "Wyeksportuj kartę Przed/Po bez zdjęć (SVG lub PNG) z deltą wyniku oraz oceną spójności fotograficznej.",
      },
    ],
    primaryLink: { to: "/compare", label: { en: "Open /compare", pl: "Otwórz /compare" } },
    secondaryLink: { to: "/progress", label: { en: "View 14-day schedule", pl: "Zobacz rytm 14 dni" } },
    icon: "compare",
  },
  {
    id: "invite-only-friend-groups",
    badge: { en: "Private · Invite-only", pl: "Prywatne · Na zaproszenie" },
    tone: "manual",
    title: {
      en: "Invite-Only Friend Groups & pairwise calibration",
      pl: "Prywatne Grupy Znajomych i porównania w parach",
    },
    summary: {
      en: "Run closed feedback rounds with friends or coaching cohorts using explicit consent checkboxes and revocable 7-day codes.",
      pl: "Prowadź zamknięte rundy porównań ze znajomymi lub grupą z wyraźną zgodą na każde zdjęcie i odwołalnym kodem na 7 dni.",
    },
    privacyGuarantee: {
      en: "Authenticated storage downloads expire cleanly when you unshare a photo or leave the group — zero public feed exposure.",
      pl: "Pobrania wymagają uwierzytelnienia RLS, a cofnięcie zgody lub opuszczenie grupy natychmiast usuwa dostęp do zdjęcia.",
    },
    workflowSteps: [
      {
        en: "Create a group in /groups, generate an 8-character invite code, and share it directly with trusted participants.",
        pl: "Utwórz grupę w /groups, wygeneruj 8-znakowy kod zaproszenia i przekaż go wyłącznie zaufanym osobom.",
      },
      {
        en: "Vote in head-to-head pairs (never on your own photo) to compute Bradley–Terry relative scores inside the circle.",
        pl: "Głosuj w parach (nigdy na własne zdjęcie), aby wyliczyć ranking Bradleya–Terry'ego wewnątrz grupy.",
      },
    ],
    primaryLink: { to: "/groups", label: { en: "Open /groups", pl: "Otwórz /groups" } },
    secondaryLink: { to: "/rate", label: { en: "Try /rate pairs", pl: "Sprawdź pary /rate" } },
    icon: "groups",
  },
];

export const ROADMAP_LIVE: readonly RoadmapMilestone[] = [
  {
    id: "live-groups",
    title: { en: "Invite-only Friend Groups voting", pl: "Prywatne głosowanie w Grupach Znajomych" },
    detail: {
      en: "Closed 8-character invite codes, explicit per-photo consent, and instant photo removal on leave.",
      pl: "Zamknięte 8-znakowe kody zaproszeń, wyraźna zgoda dla każdego zdjęcia i natychmiastowe usunięcie przy wyjściu.",
    },
    route: "/groups",
    routeLabel: { en: "Open /groups", pl: "Otwórz /groups" },
    badge: { en: "Live · Free", pl: "Działa · Gratis" },
  },
  {
    id: "live-rate",
    title: { en: "Bradley–Terry pairwise comparisons", pl: "Porównania par Bradley–Terry" },
    detail: {
      en: "Adaptive pair selection and separate male/female Bradley–Terry scaling without single-voter bias.",
      pl: "Adaptacyjny dobór par i osobna kalibracja Bradley–Terry bez skrzywienia pojedynczą oceną.",
    },
    route: "/rate",
    routeLabel: { en: "Open /rate", pl: "Otwórz /rate" },
    badge: { en: "Live · Free", pl: "Działa · Gratis" },
  },
  {
    id: "live-share",
    title: { en: "Interactive zero-photo Share Cards", pl: "Interaktywne karty /share bez zdjęć" },
    detail: {
      en: "3D-tilt result cards encoded solely in the URL #fragment plus PNG/SVG download.",
      pl: "Karty 3D kodowane wyłącznie w fragmencie URL # oraz eksport PNG/SVG bez wysyłania zdjęć.",
    },
    route: DEMO_SHARE_HREF,
    routeLabel: { en: "Preview /share", pl: "Podgląd /share" },
    badge: { en: "Live · Free", pl: "Działa · Gratis" },
  },
  {
    id: "live-guides",
    title: { en: "Beginner ↔ Pro glossary & photo rules", pl: "Słownik Beginner ↔ Pro i protokół zdjęć" },
    detail: {
      en: "18+ metric guides, soft-maxing vs bone explanations, and 4-step camera distance protocol.",
      pl: "18+ haseł metryk, oddzielenie soft-maxingu od kości oraz 4-krokowy protokół dystansu kamery.",
    },
    route: "/guides",
    routeLabel: { en: "Open /guides", pl: "Otwórz /guides" },
    badge: { en: "Live · Free", pl: "Działa · Gratis" },
  },
  {
    id: "live-progress",
    title: { en: "Glow-Up habit & score trajectory tracker", pl: "Tracker nawyków Glow-Up i trendu wyników" },
    detail: {
      en: "Local daily habit streaks, weekly consistency %, 14-day photo check-in countdown, and score trendline.",
      pl: "Lokalne serie nawyków, tygodniowa konsekwencja %, odliczanie 14 dni do skanu i wykres trendu.",
    },
    route: "/progress",
    routeLabel: { en: "Open /progress", pl: "Otwórz /progress" },
    badge: { en: "Live · Free", pl: "Działa · Gratis" },
  },
];

export const ROADMAP_PLANNED: readonly RoadmapMilestone[] = [
  {
    id: "stage5-topic-threads",
    title: {
      en: "Moderated topic threads (jawline, skin, hair)",
      pl: "Moderowane wątki tematyczne (żuchwa, cera, włosy)",
    },
    detail: {
      en: "Structured Q&A threads gated by server-verified AdminGuard, report quarantine queue, and audit logs before opening public posts.",
      pl: "Uporządkowane wątki Q&A uruchamiane dopiero po wdrożeniu AdminGuard, kolejki zgłoszeń z kwarantanną i audytu moderacji.",
    },
    badge: { en: "Stage 5+ · Moderation first", pl: "Etap 5+ · Po moderacji" },
  },
  {
    id: "stage5-creator-clips",
    title: {
      en: "18+ moderated creator clips & routines",
      pl: "Moderowane klipy 18+ i rutyny twórców",
    },
    detail: {
      en: "Client-side 9:16 OffscreenCanvas / MediaRecorder clip exports and curated creator routines gated behind verified 18+ biometric consent.",
      pl: "Lokalny eksport wideo 9:16 przez OffscreenCanvas / MediaRecorder oraz rutyny twórców dostępne wyłącznie po weryfikacji zgody 18+.",
    },
    badge: { en: "Stage 5+ · 18+ consent gate", pl: "Etap 5+ · Bramka 18+" },
  },
  {
    id: "stage5-reference-protocols",
    title: {
      en: "Verified vector reference protocols (no celebrity photos)",
      pl: "Zweryfikowane wektorowe profile referencyjne (bez zdjęć osób trzecich)",
    },
    detail: {
      en: "Anonymized landmark vectors, averaged metric ranges, and synthetic 2D/3D silhouettes only — zero unlicensed third-party or celebrity images.",
      pl: "Wyłącznie zanonimizowane wektory punktów, uśrednione zakresy i syntetyczne sylwetki 2D/3D — zero cudzych zdjęć bez licencji.",
    },
    badge: { en: "Stage 5+ · Vector-only IP safe", pl: "Etap 5+ · Wektory bez zdjęć" },
  },
];

const TAG_BADGE: Record<CommunityGuideTag, { tone: Tone; label: LocalizedCopy }> = {
  "soft-maxing": {
    tone: "good",
    label: { en: "Soft-Maxing (Actionable)", pl: "Soft-Maxing (Działanie)" },
  },
  "photo-craft": {
    tone: "accent",
    label: { en: "Photo-Craft (Actionable)", pl: "Fotografia (Działanie)" },
  },
  structural: {
    tone: "warn",
    label: { en: "Structural (Fixed / Awareness)", pl: "Struktura (Stałe / Świadomość)" },
  },
};

export function filterCommunityGuides(
  guides: readonly CommunityGuide[],
  options: {
    query?: string;
    filter?: CommunityGuideFilter;
    bookmarkedIds?: readonly string[];
  } = {},
): CommunityGuide[] {
  const q = (options.query ?? "").trim().toLowerCase();
  const filter = options.filter ?? "all";
  const saved = new Set(options.bookmarkedIds ?? []);

  return guides.filter((guide) => {
    if (filter === "saved" && !saved.has(guide.id)) return false;
    if (filter !== "all" && filter !== "saved" && guide.tag !== filter) return false;
    if (!q) return true;
    const haystack = [
      guide.title.en,
      guide.title.pl,
      guide.summary.en,
      guide.summary.pl,
      guide.honestNote.en,
      guide.honestNote.pl,
      ...guide.steps.flatMap((step) => [step.en, step.pl]),
    ]
      .join(" ")
      .toLowerCase();
    return haystack.includes(q);
  });
}

const protocolIcon = (kind: CreatorProtocol["icon"]) => {
  switch (kind) {
    case "share":
      return <Share2 className="h-4 w-4 text-accent" aria-hidden />;
    case "demo":
      return <Layers className="h-4 w-4 text-measured" aria-hidden />;
    case "compare":
      return <GitCompareArrows className="h-4 w-4 text-good" aria-hidden />;
    case "groups":
      return <Users className="h-4 w-4 text-manual" aria-hidden />;
  }
};

export interface CommunityPageProps {
  initialTab?: CommunityTab;
}

const VALID_COMMUNITY_TABS = new Set<CommunityTab>([
  "feed",
  "reels",
  "forum",
  "guides",
  "products",
  "creators",
  "roadmap",
]);

function resolveInitialTab(searchParams: URLSearchParams, fallback: CommunityTab): CommunityTab {
  const fromQuery = searchParams.get("tab") as CommunityTab | null;
  if (fromQuery && VALID_COMMUNITY_TABS.has(fromQuery)) return fromQuery;
  return fallback;
}

export default function CommunityPage({ initialTab = "feed" }: CommunityPageProps = {}) {
  const locale = useLocale();
  const L = <T,>(copy: { en: T; pl: T }): T => pickLocale(locale, copy);
  const [searchParams, setSearchParams] = useSearchParams();

  const [tab, setTab] = React.useState<CommunityTab>(() => resolveInitialTab(searchParams, initialTab));
  const [filter, setFilter] = React.useState<CommunityGuideFilter>("all");
  const [query, setQuery] = React.useState("");
  const [bookmarks, setBookmarks] = React.useState<string[]>([]);

  React.useEffect(() => {
    useLocaleStore.getState().hydrate();
    setBookmarks(readBookmarks());
  }, []);

  React.useEffect(() => {
    const fromQuery = searchParams.get("tab") as CommunityTab | null;
    if (fromQuery && VALID_COMMUNITY_TABS.has(fromQuery) && fromQuery !== tab) {
      setTab(fromQuery);
    }
  }, [searchParams, tab]);

  const handleTabChange = React.useCallback(
    (next: CommunityTab) => {
      setTab(next);
      setSearchParams(
        (prev) => {
          const copy = new URLSearchParams(prev);
          copy.set("tab", next);
          return copy;
        },
        { replace: true },
      );
    },
    [setSearchParams],
  );

  const filteredGuides = React.useMemo(
    () => filterCommunityGuides(COMMUNITY_GUIDES, { query, filter, bookmarkedIds: bookmarks }),
    [query, filter, bookmarks],
  );

  const handleToggleBookmark = React.useCallback((id: string) => {
    setBookmarks((current) => {
      const next = toggleBookmark(current, id);
      saveBookmarks(next);
      return next;
    });
  }, []);

  const tabOptions: readonly SegmentOption<CommunityTab>[] = [
    {
      value: "feed",
      label: L({ en: "Feed", pl: "Tablica" }),
      hint: L({
        en: "Posts, before/after check-ins & zero-photo scan shares",
        pl: "Posty, porównania Przed/Po i skany bez zdjęć",
      }),
    },
    {
      value: "reels",
      label: L({ en: "Reels", pl: "Rolki" }),
      hint: L({
        en: "Embed-first YouTube Shorts, TikTok, Vimeo & short clips",
        pl: "Embed-first YouTube Shorts, TikTok, Vimeo i krótkie klipy",
      }),
    },
    {
      value: "forum",
      label: L({ en: "Forum", pl: "Forum" }),
      hint: L({
        en: "7 Q&A categories, search, upvotes & accepted solutions",
        pl: "7 kategorii Q&A, wyszukiwanie, głosy i rozwiązania",
      }),
    },
    {
      value: "guides",
      label: L({ en: "Soft-Maxing Guides", pl: "Poradniki Soft-Maxing" }),
      hint: L({
        en: "Actionable routines, checklists vs. honest skeletal boundaries",
        pl: "Praktyczne nawyki, checklisty vs. uczciwe granice anatomii",
      }),
    },
    {
      value: "products",
      label: L({ en: "Products", pl: "Produkty" }),
      hint: L({
        en: "Curated basics by budget ($0 / low / moderate) & reviews",
        pl: "Sprawdzone podstawy wg budżetu (0 zł / niski / średni) i recenzje",
      }),
    },
    {
      value: "creators",
      label: L({ en: "Creator Protocols", pl: "Protokoły twórców" }),
      hint: L({
        en: "Zero-photo share cards, live demo & consistency workflows",
        pl: "Karty bez zdjęć, demo na żywo i spójność Przed/Po",
      }),
    },
    {
      value: "roadmap",
      label: L({ en: "Forum & Reels Roadmap", pl: "Plan Forum i Reels" }),
      hint: L({
        en: "What works free today vs. Stage 5+ moderated rollout",
        pl: "Co działa dziś za darmo vs. Etap 5+ po wdrożeniu moderacji",
      }),
    },
  ];

  const filterChips: readonly { id: CommunityGuideFilter; label: string }[] = [
    { id: "all", label: L({ en: "All guides", pl: "Wszystkie" }) },
    { id: "soft-maxing", label: L({ en: "Soft-Maxing", pl: "Soft-Maxing" }) },
    { id: "photo-craft", label: L({ en: "Photo-Craft", pl: "Fotografia" }) },
    { id: "structural", label: L({ en: "Structural limits", pl: "Granice struktury" }) },
    {
      id: "saved",
      label: L({
        en: `Saved (${bookmarks.length})`,
        pl: `Zapisane (${bookmarks.length})`,
      }),
    },
  ];

  return (
    <Page className="gap-6 pb-16" data-testid="community-page">
      <Glass className="p-5 sm:p-6">
        <div className="flex flex-col gap-5 lg:flex-row lg:items-end lg:justify-between">
          <div className="max-w-2xl space-y-2.5">
            <div className="flex flex-wrap items-center gap-2">
              <Badge tone="accent">
                <Flame className="h-3 w-3" aria-hidden />
                {L({ en: "Community & Soft-Maxing Hub", pl: "Centrum Społeczności i Soft-Maxingu" })}
              </Badge>
              <Badge tone="good">
                {L({ en: "Honest · Zero fake posts", pl: "Uczciwie · Zero fałszywych postów" })}
              </Badge>
            </div>
            <h1 className="text-2xl font-semibold tracking-tight text-ink sm:text-3xl">
              {L({
                en: "Actionable routines, creator workflows & transparent roadmap",
                pl: "Praktyczne nawyki, protokoły twórców i przejrzysty plan rozwoju",
              })}
            </h1>
            <p className="text-md leading-relaxed text-muted">
              {L({
                en: "Share lighting-matched progress updates, watch embed-first reels, ask the forum, and explore bilingual guides and budget-filtered essentials — offline in Local Sandbox or synced via Cloud.",
                pl: "Udostępniaj postępy w spójnym świetle, oglądaj rolki embed-first, pytaj na forum i korzystaj z dwujęzycznych poradników oraz katalogu produktów — offline lub w trybie Chmury.",
              })}
            </p>
          </div>

          <div className="flex flex-col gap-3 lg:items-end">
            <div data-testid="community-tabs" className="max-w-full">
              <SegmentedControl value={tab} onChange={handleTabChange} wrap options={tabOptions} />
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <Link
                to="/progress"
                className="focusring inline-flex h-8 items-center gap-1.5 rounded-lg border border-line bg-raised px-3 text-sm font-medium text-ink transition-colors hover:border-faint/60"
              >
                <TrendingUp className="h-3.5 w-3.5 text-accent" aria-hidden />
                {L({ en: "Habit tracker", pl: "Tracker nawyków" })}
              </Link>
              <Link
                to="/guides"
                className="focusring inline-flex h-8 items-center gap-1.5 rounded-lg border border-line bg-raised px-3 text-sm font-medium text-ink transition-colors hover:border-faint/60"
              >
                <BookOpen className="h-3.5 w-3.5 text-muted" aria-hidden />
                {L({ en: "Glossary & photo rules", pl: "Słownik i protokół" })}
              </Link>
              <Link
                to="/new"
                className="focusring inline-flex h-8 items-center gap-1.5 rounded-lg bg-ink px-3.5 text-sm font-medium text-canvas transition-colors hover:bg-ink/85"
              >
                {L({ en: "Start analysis", pl: "Nowa analiza" })}
                <ArrowUpRight className="h-3.5 w-3.5" aria-hidden />
              </Link>
            </div>
          </div>
        </div>
      </Glass>

      {/* Tab: Live Feed */}
      <section
        role="tabpanel"
        aria-label={L({ en: "Feed", pl: "Tablica" })}
        hidden={tab !== "feed"}
        className={cn("space-y-5", tab !== "feed" && "hidden")}
        data-testid="community-panel-feed"
      >
        <FeedTab />
      </section>

      {/* Tab: Embed-first Reels */}
      <section
        role="tabpanel"
        aria-label={L({ en: "Reels", pl: "Rolki" })}
        hidden={tab !== "reels"}
        className={cn("space-y-5", tab !== "reels" && "hidden")}
        data-testid="community-panel-reels"
      >
        <ReelsTab />
      </section>

      {/* Tab: Forum */}
      <section
        role="tabpanel"
        aria-label={L({ en: "Forum", pl: "Forum" })}
        hidden={tab !== "forum"}
        className={cn("space-y-5", tab !== "forum" && "hidden")}
        data-testid="community-panel-forum"
      >
        <ForumTab />
      </section>

      {/* Tab: Curated Products */}
      <section
        role="tabpanel"
        aria-label={L({ en: "Products", pl: "Produkty" })}
        hidden={tab !== "products"}
        className={cn("space-y-5", tab !== "products" && "hidden")}
        data-testid="community-panel-products"
      >
        <ProductsTab />
      </section>

      {/* Tab: Soft-Maxing Guides */}
      <section
        role="tabpanel"
        aria-label={L({ en: "Soft-Maxing Guides", pl: "Poradniki Soft-Maxing" })}
        hidden={tab !== "guides"}
        className={cn("space-y-5", tab !== "guides" && "hidden")}
        data-testid="community-panel-guides"
      >
        <GuidesTab />
        <Panel className="space-y-3 p-4">
          <div className="flex flex-col gap-3 md:flex-row md:items-center md:justify-between">
            <div className="relative w-full md:max-w-sm">
              <Search
                className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-faint"
                aria-hidden
              />
              <Input
                data-testid="community-search"
                type="search"
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                placeholder={L({
                  en: "Search guides (e.g. retinoid, SPF, posture, 50 mm)…",
                  pl: "Szukaj poradników (np. retinoid, SPF, postawa, 50 mm)…",
                })}
                aria-label={L({ en: "Search community guides", pl: "Szukaj poradników społeczności" })}
                className="h-9 pl-9"
              />
            </div>
            <div className="flex flex-wrap items-center gap-3 text-sm text-muted">
              <span>
                {L({
                  en: `Showing ${filteredGuides.length} of ${COMMUNITY_GUIDES.length} playbooks`,
                  pl: `Pokazano ${filteredGuides.length} z ${COMMUNITY_GUIDES.length} poradników`,
                })}
              </span>
              <span className="text-faint">·</span>
              <span>
                {L({
                  en: `${bookmarks.length} saved locally`,
                  pl: `${bookmarks.length} zapisanych lokalnie`,
                })}
              </span>
            </div>
          </div>

          <div
            className="no-scrollbar flex flex-wrap items-center gap-1.5"
            role="group"
            aria-label={L({ en: "Filter guides by type", pl: "Filtruj poradniki według typu" })}
          >
            {filterChips.map((chip) => {
              const active = filter === chip.id;
              return (
                <button
                  key={chip.id}
                  type="button"
                  aria-pressed={active}
                  onClick={() => setFilter(chip.id)}
                  className={cn(
                    "focusring rounded-full border px-3 py-1 text-sm font-medium transition-colors",
                    active
                      ? "border-ink bg-ink text-canvas"
                      : "border-line bg-raised/60 text-muted hover:border-faint/60 hover:text-ink",
                  )}
                >
                  {chip.label}
                </button>
              );
            })}
          </div>
        </Panel>

        {filteredGuides.length > 0 ? (
          <div className="grid gap-4 md:grid-cols-2">
            {filteredGuides.map((guide) => {
              const saved = isBookmarked(bookmarks, guide.id);
              const badgeMeta = TAG_BADGE[guide.tag];
              return (
                <Panel key={guide.id} as="article" className="flex flex-col justify-between gap-4 p-5">
                  <div className="space-y-3">
                    <div className="flex items-start justify-between gap-2">
                      <div className="flex min-w-0 flex-wrap items-center gap-1.5">
                        <Badge tone={badgeMeta.tone}>{L(badgeMeta.label)}</Badge>
                        <Badge tone="neutral">
                          <CalendarClock className="h-3 w-3" aria-hidden />
                          {L(guide.timeHorizon)}
                        </Badge>
                      </div>
                      <Button
                        type="button"
                        size="xs"
                        variant={saved ? "primary" : "outline"}
                        aria-pressed={saved}
                        data-testid={`bookmark-${guide.id}`}
                        onClick={() => handleToggleBookmark(guide.id)}
                        leadingIcon={<Bookmark className="h-3.5 w-3.5" aria-hidden />}
                      >
                        {saved ? L({ en: "Saved", pl: "Zapisano" }) : L({ en: "Bookmark", pl: "Zapisz" })}
                      </Button>
                    </div>

                    <div>
                      <h2 className="text-lg font-semibold leading-snug text-ink">{L(guide.title)}</h2>
                      <p className="mt-1.5 text-base leading-relaxed text-muted">{L(guide.summary)}</p>
                    </div>

                    <ul className="space-y-1.5 text-sm leading-relaxed text-ink">
                      {guide.steps.map((step, index) => (
                        <li key={index} className="flex items-start gap-2">
                          <CheckCircle2
                            className={cn("mt-0.5 h-3.5 w-3.5 shrink-0", guide.actionable ? "text-good" : "text-muted")}
                            aria-hidden
                          />
                          <span>{L(step)}</span>
                        </li>
                      ))}
                    </ul>

                    <div className="panel-inset flex items-start gap-2 px-3 py-2.5 text-xs leading-relaxed text-muted">
                      <AlertTriangle
                        className={cn("mt-0.5 h-3.5 w-3.5 shrink-0", guide.actionable ? "text-accent" : "text-warn")}
                        aria-hidden
                      />
                      <div>
                        <span className="font-semibold text-ink">
                          {L({ en: "Honest expectation: ", pl: "Uczciwe oczekiwania: " })}
                        </span>
                        {L(guide.honestNote)}
                      </div>
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-2 border-t border-line pt-3 text-xs font-medium">
                    <div className="flex flex-wrap items-center gap-3">
                      {guide.links.map((item) => (
                        <Link
                          key={item.to}
                          to={item.to}
                          className="inline-flex items-center gap-1 text-accent hover:underline"
                        >
                          {L(item.label)}
                          <ArrowUpRight className="h-3.5 w-3.5" aria-hidden />
                        </Link>
                      ))}
                    </div>
                    <Link to="/new" className="text-muted hover:text-ink">
                      {L({ en: "New scan", pl: "Nowy skan" })}
                    </Link>
                  </div>
                </Panel>
              );
            })}
          </div>
        ) : (
          <Callout tone="neutral" title={L({ en: "No guides match this filter", pl: "Brak pasujących poradników" })}>
            <div className="flex flex-wrap items-center justify-between gap-3">
              <span>
                {filter === "saved"
                  ? L({
                      en: "You have no saved guides yet. Click Bookmark on any card to pin it to this browser.",
                      pl: "Nie masz jeszcze zapisanych poradników. Kliknij Zapisz na dowolnej karcie, aby przypiąć ją lokalnie.",
                    })
                  : L({
                      en: "Try clearing the search query or switching back to All guides.",
                      pl: "Wyczyść wyszukiwanie lub przełącz filtr z powrotem na Wszystkie.",
                    })}
              </span>
              <Button
                size="sm"
                variant="secondary"
                onClick={() => {
                  setQuery("");
                  setFilter("all");
                }}
              >
                {L({ en: "Reset filters", pl: "Resetuj filtry" })}
              </Button>
            </div>
          </Callout>
        )}
      </section>

      {/* Tab 2: Creator Protocols */}
      <section
        role="tabpanel"
        aria-label={L({ en: "Creator Protocols", pl: "Protokoły twórców" })}
        hidden={tab !== "creators"}
        className={cn("space-y-5", tab !== "creators" && "hidden")}
        data-testid="community-panel-creators"
      >
        <SectionHeader
          eyebrow={L({ en: "Creator & Looksmaxer workflows", pl: "Narzędzia twórców i recenzentów" })}
          title={L({
            en: "Show real geometry without exposing raw photos",
            pl: "Pokazuj prawdziwą geometrię bez publikowania surowych zdjęć",
          })}
          description={L({
            en: "Every creator workflow keeps portraits on your device by default and relies on URL-fragment cards, vector demos, consistency proofs, or invite-only friend groups.",
            pl: "Każdy protokół trzyma zdjęcia lokalnie na urządzeniu i opiera się na kartach w fragmencie URL, demonstracjach wektorowych, testach spójności albo zamkniętych grupach.",
          })}
        />

        <div className="grid gap-4 md:grid-cols-2" data-testid="creator-protocols-grid">
          {CREATOR_PROTOCOLS.map((protocol) => (
            <Panel key={protocol.id} as="article" className="flex flex-col justify-between gap-4 p-5">
              <div className="space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <Badge tone={protocol.tone}>{L(protocol.badge)}</Badge>
                  {protocolIcon(protocol.icon)}
                </div>

                <div>
                  <h2 className="text-lg font-semibold text-ink">{L(protocol.title)}</h2>
                  <p className="mt-1.5 text-base leading-relaxed text-muted">{L(protocol.summary)}</p>
                </div>

                <ul className="space-y-1.5 text-sm leading-relaxed text-ink">
                  {protocol.workflowSteps.map((step, index) => (
                    <li key={index} className="flex items-start gap-2">
                      <Sparkles className="mt-0.5 h-3.5 w-3.5 shrink-0 text-accent" aria-hidden />
                      <span>{L(step)}</span>
                    </li>
                  ))}
                </ul>

                <div className="panel-inset flex items-start gap-2 px-3 py-2.5 text-xs leading-relaxed text-muted">
                  <Lock className="mt-0.5 h-3.5 w-3.5 shrink-0 text-good" aria-hidden />
                  <span>{L(protocol.privacyGuarantee)}</span>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2 border-t border-line pt-3">
                <Link to={protocol.primaryLink.to}>
                  <Button size="sm" variant="primary" trailingIcon={<ArrowRight className="h-3.5 w-3.5" aria-hidden />}>
                    {L(protocol.primaryLink.label)}
                  </Button>
                </Link>
                {protocol.secondaryLink && (
                  <Link to={protocol.secondaryLink.to}>
                    <Button size="sm" variant="secondary">
                      {L(protocol.secondaryLink.label)}
                    </Button>
                  </Link>
                )}
              </div>
            </Panel>
          ))}
        </div>

        <Callout
          tone="accent"
          icon={<Camera className="h-4 w-4 text-accent" aria-hidden />}
          title={L({
            en: "Client-side 9:16 animated exports coming in Creator tier",
            pl: "Animowane eksporty 9:16 po stronie przeglądarki w planie Creator",
          })}
        >
          {L({
            en: "As documented in our architecture plan, upcoming 1080×1920 rotating 3D mesh clips will render locally in your browser via OffscreenCanvas and MediaRecorder — keeping video processing zero-cost and off external servers. No paid checkout is active yet.",
            pl: "Zgodnie z architekturą produktu nadchodzące animacje 1080×1920 z obracaną siatką 3D będą renderowane lokalnie w przeglądarce (OffscreenCanvas i MediaRecorder), bez wysyłania wideo na serwer. Płatny checkout nie jest jeszcze aktywny.",
          })}
        </Callout>
      </section>

      {/* Tab 3: Forum & Reels Roadmap */}
      <section
        role="tabpanel"
        aria-label={L({ en: "Forum & Reels Roadmap", pl: "Plan Forum i Reels" })}
        hidden={tab !== "roadmap"}
        className={cn("space-y-5", tab !== "roadmap" && "hidden")}
        data-testid="community-panel-roadmap"
      >
        <SectionHeader
          eyebrow={L({ en: "Transparent release status", pl: "Przejrzysty status funkcji" })}
          title={L({
            en: "What works live today vs. Stage 5+ community rollout",
            pl: "Co działa na żywo dzisiaj vs. moduły społecznościowe Etapu 5+",
          })}
          description={L({
            en: "We never ship fake comment threads, simulated likes, or unmoderated uploads. Public discussions and creator clips wait until server-enforced moderation and 18+ consent verification are live.",
            pl: "Nie umieszczamy fałszywych komentarzy, sztucznych polubień ani niekontrolowanych publikacji. Publiczne wątki i klipy ruszą dopiero po wdrożeniu serwerowej moderacji oraz weryfikacji zgody 18+.",
          })}
        />

        <div className="grid gap-4 lg:grid-cols-2" data-testid="roadmap-columns">
          <Panel className="overflow-hidden">
            <PanelHeader
              title={
                <span className="inline-flex items-center gap-2">
                  <CheckCircle2 className="h-4 w-4 text-good" aria-hidden />
                  {L({ en: "Live today (100% free)", pl: "Działa już dziś (100% za darmo)" })}
                </span>
              }
              subtitle={L({
                en: "Real features you can open and test right now — local-first or opt-in private cloud.",
                pl: "Prawdziwe funkcje gotowe do użycia od razu — lokalnie lub w prywatnej chmurze po zalogowaniu.",
              })}
            />
            <div className="divide-y divide-line">
              {ROADMAP_LIVE.map((item) => (
                <div key={item.id} className="flex flex-col gap-2 p-4">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <h3 className="text-md font-semibold text-ink">{L(item.title)}</h3>
                    <Badge tone="good">{L(item.badge)}</Badge>
                  </div>
                  <p className="text-sm leading-relaxed text-muted">{L(item.detail)}</p>
                  {item.route && item.routeLabel && (
                    <div>
                      <Link
                        to={item.route}
                        className="inline-flex items-center gap-1 text-xs font-medium text-accent hover:underline"
                      >
                        {L(item.routeLabel)}
                        <ArrowUpRight className="h-3.5 w-3.5" aria-hidden />
                      </Link>
                    </div>
                  )}
                </div>
              ))}
            </div>
          </Panel>

          <Panel className="overflow-hidden">
            <PanelHeader
              title={
                <span className="inline-flex items-center gap-2">
                  <MessageSquare className="h-4 w-4 text-warn" aria-hidden />
                  {L({
                    en: "Coming in Stage 5+ (after moderation & 18+ safety rollout)",
                    pl: "Nadchodzi w Etapie 5+ (po wdrożeniu moderacji i ochrony 18+)",
                  })}
                </span>
              }
              subtitle={L({
                en: "Gated behind server-side AdminGuard, quarantine reporting, and GDPR Art. 9 biometric consent logs.",
                pl: "Uruchamiane dopiero po stronie serwera z AdminGuard, kwarantanną zgłoszeń i rejestrem zgód RODO art. 9.",
              })}
            />
            <div className="divide-y divide-line">
              {ROADMAP_PLANNED.map((item) => (
                <div key={item.id} className="flex flex-col gap-2 p-4">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <h3 className="text-md font-semibold text-ink">{L(item.title)}</h3>
                    <Badge tone="warn">{L(item.badge)}</Badge>
                  </div>
                  <p className="text-sm leading-relaxed text-muted">{L(item.detail)}</p>
                </div>
              ))}
            </div>
          </Panel>
        </div>

        <Callout
          tone="measured"
          icon={<ShieldCheck className="h-4 w-4 text-measured" aria-hidden />}
          title={L({
            en: "Why Stage 5+ moderation & 18+ gating come first",
            pl: "Dlaczego najpierw wdrażamy moderację i bramkę 18+",
          })}
        >
          <div className="flex flex-col gap-2">
            <p>
              {L({
                en: "Public facial communities require non-consensual upload protection, instant minor-suspected quarantine, audit trails, and explicit GDPR Article 9 biometric consent records before any open feed launches.",
                pl: "Publiczna społeczność wokół wizerunku wymaga ochrony przed publikacją bez zgody, natychmiastowej kwarantanny zgłoszeń, dziennika audytu i wyraźnych zgód biometrycznych z art. 9 RODO przed startem otwartego feedu.",
              })}
            </p>
            <div className="flex flex-wrap items-center gap-4 text-xs font-medium">
              <Link to="/privacy" className="inline-flex items-center gap-1 text-accent hover:underline">
                {L({ en: "Read Privacy & RODO notice", pl: "Przeczytaj Politykę prywatności i RODO" })}
                <ArrowUpRight className="h-3.5 w-3.5" aria-hidden />
              </Link>
              <Link to="/terms" className="inline-flex items-center gap-1 text-accent hover:underline">
                {L({ en: "Read 18+ Terms of Service", pl: "Przeczytaj Regulamin 18+" })}
                <ArrowUpRight className="h-3.5 w-3.5" aria-hidden />
              </Link>
            </div>
          </div>
        </Callout>
      </section>
    </Page>
  );
}
