import type {
  CuratedGuideRow,
  CuratedProductRow,
  ForumCategory,
  ForumReplyRow,
  ForumThreadRow,
  ForumVoteTarget,
  ForumVoteValue,
  GuideCategory,
  GuideDifficulty,
  ProductCategory,
  ProductReviewRow,
  PublicProfileSummary,
} from "./types";
import { LOCAL_PROFILE, LOCAL_USER_ID } from "./sandbox";
import { MAX_REPLY_BODY_LENGTH, MAX_THREAD_BODY_LENGTH, MAX_THREAD_TITLE_LENGTH } from "./forum";

export const FORUM_SANDBOX_KEY = "facelab.social.forum.v1";
export const CATALOG_SANDBOX_KEY = "facelab.social.catalog.v1";

export type ProductBudgetTier = "free" | "low" | "moderate";

export const FORUM_CATEGORIES: readonly { id: ForumCategory; en: string; pl: string }[] = [
  { id: "general", en: "General", pl: "Ogólne" },
  { id: "skincare", en: "Skincare", pl: "Pielęgnacja" },
  { id: "grooming", en: "Grooming", pl: "Grooming" },
  { id: "fitness", en: "Fitness & Posture", pl: "Sylwetka i postawa" },
  { id: "style", en: "Style & Hair", pl: "Styl i włosy" },
  { id: "mindset", en: "Mindset", pl: "Nastawienie" },
  { id: "feedback", en: "Photo & App Feedback", pl: "Opinie i zdjęcia" },
];

export const GUIDE_CATEGORIES: readonly { id: GuideCategory; en: string; pl: string }[] = [
  { id: "basics", en: "Basics", pl: "Podstawy" },
  { id: "skincare", en: "Skincare", pl: "Pielęgnacja" },
  { id: "grooming", en: "Grooming", pl: "Grooming" },
  { id: "fitness", en: "Fitness", pl: "Fitness" },
  { id: "style", en: "Style", pl: "Styl" },
  { id: "mindset", en: "Mindset", pl: "Nastawienie" },
  { id: "photography", en: "Photography", pl: "Fotografia" },
];

export const PRODUCT_BUDGET_TIERS: readonly { id: ProductBudgetTier; en: string; pl: string }[] = [
  { id: "free", en: "$0 (Free habits)", pl: "0 zł (Darmowe nawyki)" },
  { id: "low", en: "Low budget", pl: "Niski budżet" },
  { id: "moderate", en: "Moderate", pl: "Średni budżet" },
];

export interface SandboxForumThread extends ForumThreadRow {
  author: PublicProfileSummary;
}

export interface SandboxForumReply extends ForumReplyRow {
  author: PublicProfileSummary;
}

export interface ForumSandboxState {
  threads: SandboxForumThread[];
  replies: SandboxForumReply[];
  /** Keyed by `${targetType}:${targetId}` -> -1 | 1 */
  votes: Record<string, ForumVoteValue>;
}

export interface BilingualGuideItem {
  id: string;
  slug: string;
  category: GuideCategory;
  difficulty: GuideDifficulty;
  read_minutes: number;
  title: { en: string; pl: string };
  summary: { en: string; pl: string };
  steps: readonly { id: string; en: string; pl: string }[];
}

export interface CuratedProductItem {
  id: string;
  slug: string;
  name: string;
  brand: string | null;
  category: ProductCategory;
  budget: ProductBudgetTier;
  description: { en: string; pl: string };
  what_to_look_for: { en: string; pl: string };
  info_url: string | null;
}

export interface SandboxProductReview extends ProductReviewRow {
  author: PublicProfileSummary;
}

export interface CatalogSandboxState {
  completedGuideIds: string[];
  checkedStepKeys: string[];
  reviews: SandboxProductReview[];
}

const FORUM_SEED_AUTHORS: Record<string, PublicProfileSummary> = {
  "seed-maya": { id: "seed-maya", username: "maya_derma", display_name: "Maya K.", avatar_url: null },
  "seed-alex": { id: "seed-alex", username: "alex_metrics", display_name: "Alex R.", avatar_url: null },
  "seed-tomasz": { id: "seed-tomasz", username: "tomasz_studio", display_name: "Tomasz W.", avatar_url: null },
  "seed-nina": { id: "seed-nina", username: "nina_frame", display_name: "Nina S.", avatar_url: null },
};

export const SEED_BILINGUAL_GUIDES: readonly BilingualGuideItem[] = [
  {
    id: "guide-spf-barrier",
    slug: "skin-barrier-spf-foundation",
    category: "skincare",
    difficulty: "beginner",
    read_minutes: 4,
    title: {
      en: "Skin Barrier & Daily SPF 50 Foundation",
      pl: "Bariera hydrolipidowa i codzienny SPF 50",
    },
    summary: {
      en: "Build a zero-irritation cleanser, moisturizer, and broad-spectrum SPF routine before adding actives.",
      pl: "Zbuduj łagodną rutynę (mycie, nawilżanie, SPF 50) bez podrażnień, zanim sięgniesz po silne składniki.",
    },
    steps: [
      {
        id: "cleanse",
        en: "Use a fragrance-free gentle cleanser in the evening (lukewarm water only in the morning if dry).",
        pl: "Stosuj łagodny żel bez zapachu wieczorem (rano wystarczy letnia woda przy suchej cerze).",
      },
      {
        id: "moisturize",
        en: "Apply a ceramide or glycerin moisturizer onto slightly damp skin to lock in hydration.",
        pl: "Nakładaj krem z ceramidami lub gliceryną na lekko wilgotną skórę.",
      },
      {
        id: "spf",
        en: "Apply two finger-lengths of broad-spectrum SPF 50 every morning, including under-eyes and neck.",
        pl: "Nakładaj codziennie rano dwie długości palca SPF 50, również na szyję i okolice oczu.",
      },
      {
        id: "track",
        en: "Keep the routine unchanged for 4 weeks and log weekly 2m daylight check-ins.",
        pl: "Utrzymaj rutynę bez zmian przez 4 tygodnie i rób cotygodniowe zdjęcia kontrolne z 2 m.",
      },
    ],
  },
  {
    id: "guide-photo-2m",
    slug: "repeatable-2m-photo-protocol",
    category: "photography",
    difficulty: "beginner",
    read_minutes: 3,
    title: {
      en: "Repeatable 2m Daylight Photo Protocol",
      pl: "Powtarzalny protokół zdjęcia z 2 metrów w świetle dziennym",
    },
    summary: {
      en: "Eliminate wide-angle lens distortion so monthly FaceLab scans reflect real changes, not camera angle.",
      pl: "Wyeliminuj zniekształcenia szerokokątne, aby comiesięczne skany FaceLab pokazywały realne zmiany.",
    },
    steps: [
      {
        id: "distance",
        en: "Place the rear camera 1.8–2.2 m away at eye level (use 2x optical lens if available).",
        pl: "Ustaw tylny aparat 1,8–2,2 m od twarzy na wysokości oczu (użyj obiektywu 2x, jeśli jest dostępny).",
      },
      {
        id: "light",
        en: "Face a diffused window straight on; avoid overhead bathroom LEDs that exaggerate under-eye hollows.",
        pl: "Stań przodem do rozproszonego światła z okna; unikaj górnych LED-ów tworzących cienie pod oczami.",
      },
      {
        id: "posture",
        en: "Relax jaw, keep teeth lightly apart, and hold neutral head pitch (Frankfort horizontal).",
        pl: "Rozluźnij żuchwę, nie zaciskaj zębów i utrzymaj neutralne ustawienie głowy.",
      },
    ],
  },
  {
    id: "guide-grooming-brows-hair",
    slug: "brow-framing-hair-proportions",
    category: "grooming",
    difficulty: "intermediate",
    read_minutes: 5,
    title: {
      en: "Eyebrow Framing & Haircut Proportion Balance",
      pl: "Oprawa brwi i dobór fryzury do proporcji twarzy",
    },
    summary: {
      en: "Match side taper volume and clean brow edges to your facial width-to-height ratio.",
      pl: "Dopasuj objętość boków fryzury i czyste kontury brwi do proporcji szerokości i wysokości twarzy.",
    },
    steps: [
      {
        id: "cleanup",
        en: "Remove only stray hairs between the brows and far below the tail; preserve natural thickness.",
        pl: "Usuwaj tylko pojedyncze włoski między brwiami i pod łukiem — zachowaj naturalną gęstość.",
      },
      {
        id: "sides",
        en: "Ask your barber for a gradual taper rather than a high skin fade if your face is narrow or long.",
        pl: "Przy węższej lub dłuższej twarzy poproś o łagodny taper zamiast wysokiego fade'a.",
      },
      {
        id: "beard",
        en: "Define the neckline one to two fingers above the Adam's apple to sharpen the submental transition.",
        pl: "Wyznacz linię szyi 1–2 palce nad jabłkiem Adama, aby podkreślić linię podbródka.",
      },
    ],
  },
  {
    id: "guide-posture-debloat",
    slug: "posture-sleep-sodium-balance",
    category: "fitness",
    difficulty: "beginner",
    read_minutes: 4,
    title: {
      en: "Cervical Posture, Sleep & Morning Debloating ($0)",
      pl: "Postawa szyi, sen i redukcja porannej opuchlizny (0 zł)",
    },
    summary: {
      en: "Free daily habits that improve jawline definition in side-profile scans without spending a cent.",
      pl: "Darmowe codzienne nawyki poprawiające wyrazistość linii żuchwy w profilu bez wydawania pieniędzy.",
    },
    steps: [
      {
        id: "sleep",
        en: "Aim for 7.5–8.5 hours of consistent sleep to reduce morning periorbital fluid retention.",
        pl: "Celuj w 7,5–8,5 godz. regularnego snu, aby zmniejszyć poranną opuchliznę wokół oczu.",
      },
      {
        id: "potassium",
        en: "Balance high-sodium meals with hydration and potassium-rich whole foods.",
        pl: "Równoważ posiłki bogate w sód odpowiednim nawodnieniem i produktami bogatymi w potas.",
      },
      {
        id: "chintuck",
        en: "Do 2 minutes of gentle wall chin-tucks daily to counter forward head posture.",
        pl: "Wykonuj 2 minuty łagodnych ćwiczeń cofania podbródka przy ścianie przeciw wysuniętej szyi.",
      },
    ],
  },
  {
    id: "guide-mindset-boundaries",
    slug: "honest-structural-boundaries",
    category: "mindset",
    difficulty: "beginner",
    read_minutes: 3,
    title: {
      en: "Objective Tracking Without Obsessive Checking",
      pl: "Obiektywne śledzenie postępów bez obsesyjnego sprawdzania",
    },
    summary: {
      en: "Separate modifiable soft-maxing levers from fixed skeletal traits and cap scans to once a month.",
      pl: "Oddziel modyfikowalne nawyki od stałej budowy kostnej i ogranicz skany do jednego na miesiąc.",
    },
    steps: [
      {
        id: "cadence",
        en: "Limit full photo comparisons to every 4–6 weeks — daily fluctuations are just lighting and water.",
        pl: "Ogranicz pełne porównania zdjęć do co 4–6 tygodni — codzienne różnice to tylko światło i woda.",
      },
      {
        id: "focus",
        en: "Pick at most 2 actionable habits (e.g., SPF + posture) instead of chasing 10 tweaks at once.",
        pl: "Wybierz maksymalnie 2 konkretne nawyki (np. SPF + postawa) zamiast 10 zmian naraz.",
      },
      {
        id: "offline",
        en: "Keep raw photos private on-device; share only zero-photo score cards when asking for feedback.",
        pl: "Trzymaj surowe zdjęcia lokalnie; do feedbacku udostępniaj wyłącznie karty wyników bez zdjęć.",
      },
    ],
  },
];

export const SEED_CURATED_PRODUCTS: readonly CuratedProductItem[] = [
  {
    id: "prod-wall-posture-timer",
    slug: "zero-cost-posture-sleep-protocol",
    name: "2m Daylight + Cervical Posture Routine",
    brand: "Zero-Cost Protocol",
    category: "tools",
    budget: "free",
    description: {
      en: "Zero-dollar daily baseline: 8h sleep window, hydration balance, and 2-minute wall chin-tuck posture drill.",
      pl: "Darmowa baza: 8h snu, zbilansowane nawodnienie i 2 minuty ćwiczeń postawy szyi przy ścianie.",
    },
    what_to_look_for: {
      en: "Consistency over 30 days beats any gadget. Track streaks in FaceLab Progress.",
      pl: "Konsekwencja przez 30 dni daje więcej niż dowolny gadżet. Śledź serię w zakładce Postępy.",
    },
    info_url: null,
  },
  {
    id: "prod-gentle-cleanser",
    slug: "fragrance-free-gentle-cleanser",
    name: "Gentle Hydrating Facial Cleanser",
    brand: "Drugstore / Fragrance-Free",
    category: "cleanser",
    budget: "low",
    description: {
      en: "Non-stripping pH-balanced cleanser with glycerin and ceramides for daily evening wash.",
      pl: "Łagodny żel myjący o neutralnym pH z gliceryną i ceramidami do codziennego mycia wieczorem.",
    },
    what_to_look_for: {
      en: "Look for fragrance-free, sulfate-free formulas that leave skin comfortable — never tight.",
      pl: "Szukaj formuł bez zapachu i bez SLS, po których skóra nie jest ściągnięta.",
    },
    info_url: null,
  },
  {
    id: "prod-broad-spf50",
    slug: "broad-spectrum-spf50-fluid",
    name: "Broad-Spectrum SPF 50+ Invisible Fluid",
    brand: "Pharmacy / UV-A + UV-B",
    category: "sunscreen",
    budget: "low",
    description: {
      en: "Lightweight high-UVA daily sunscreen that dries matte without white cast so you actually wear it every day.",
      pl: "Lekki filtr SPF 50+ z wysoką ochroną UVA bez bielenia, który komfortowo nosi się każdego dnia.",
    },
    what_to_look_for: {
      en: "Check for PA++++ or circled UVA seal and non-comedogenic finish.",
      pl: "Zwróć uwagę na oznaczenie UVA w kółku lub PA++++ oraz lekkie wykończenie.",
    },
    info_url: null,
  },
  {
    id: "prod-ceramide-moisturizer",
    slug: "barrier-ceramide-cream",
    name: "Ceramide & Niacinamide Barrier Lotion",
    brand: "Dermocosmetic Basic",
    category: "moisturizer",
    budget: "low",
    description: {
      en: "Simple barrier moisturizer supporting skin clarity and reducing redness from dry indoor air.",
      pl: "Prosty krem barierowy wspierający jednolity koloryt i zmniejszający zaczerwienienia.",
    },
    what_to_look_for: {
      en: "Ceramides NP/AP/EOP, cholesterol, panthenol, or 2–5% niacinamide.",
      pl: "Ceramidy, pantenol lub niacynamid w stężeniu 2–5%.",
    },
    info_url: null,
  },
  {
    id: "prod-azelaic-retinoid",
    slug: "azelaic-acid-or-adapalene-treatment",
    name: "Azelaic Acid 10–15% / Adapalene 0.1%",
    brand: "Evidence-Based Actives",
    category: "treatment",
    budget: "moderate",
    description: {
      en: "Dermatologist-backed evening active for texture smoothing and post-blemish marks (introduce slowly 2–3x/week).",
      pl: "Sprawdzony składnik wieczorny na teksturę i przebarwienia pozapalne (wprowadzaj powoli 2–3x/tydz.).",
    },
    what_to_look_for: {
      en: "Start low frequency, pair with daily SPF 50, and stop if stinging or peeling persists.",
      pl: "Zacznij od niskiej częstotliwości, łącz z codziennym SPF 50 i przerwij przy silnym podrażnieniu.",
    },
    info_url: null,
  },
  {
    id: "prod-precision-trimmer",
    slug: "precision-brow-beard-trimmer",
    name: "Precision Grooming & Beard Line Trimmer",
    brand: "Grooming Essential",
    category: "grooming",
    budget: "moderate",
    description: {
      en: "Multi-guard trimmer for keeping cheek lines, neckline, and stray brow hairs crisp between haircuts.",
      pl: "Trymer z nasadkami do utrzymania czystej linii policzków, szyi i brwi między wizytami u barbera.",
    },
    what_to_look_for: {
      en: "0.5mm increment guards, washable steel blades, and a narrow detail attachment.",
      pl: "Nasadki z krokiem co 0,5 mm, stalowe ostrza i wąska końcówka precyzyjna.",
    },
    info_url: null,
  },
];

export function createSeedForumSandbox(): ForumSandboxState {
  const threads: SandboxForumThread[] = [
    {
      id: "seed-thread-lens",
      author_id: "seed-alex",
      author: FORUM_SEED_AUTHORS["seed-alex"],
      title: "Why did my midface ratio change by 0.08 between two photos taken the same week?",
      body: "Took one front scan on my bathroom mirror at arm's length and another using a 2m tripod near a window. The score shifted noticeably — which one is closer to reality?",
      category: "feedback",
      tags: ["photocraft", "lens", "calibration"],
      is_solved: true,
      solution_reply_id: "seed-reply-lens-1",
      is_locked: false,
      is_pinned: true,
      is_hidden: false,
      hidden_reason: null,
      reply_count: 2,
      vote_score: 27,
      created_at: "2026-12-17T10:15:00.000Z",
      updated_at: "2026-12-17T11:30:00.000Z",
    },
    {
      id: "seed-thread-spf",
      author_id: "seed-maya",
      author: FORUM_SEED_AUTHORS["seed-maya"],
      title: "Best $0 and low-budget routine order for redness + mild texture?",
      body: "Trying to keep skincare under $20/month. Should I start with azelaic acid right away or lock down cleanser + moisturizer + SPF 50 first?",
      category: "skincare",
      tags: ["skincare", "budget", "spf"],
      is_solved: false,
      solution_reply_id: null,
      is_locked: false,
      is_pinned: false,
      is_hidden: false,
      hidden_reason: null,
      reply_count: 1,
      vote_score: 18,
      created_at: "2026-12-18T08:40:00.000Z",
      updated_at: "2026-12-18T09:10:00.000Z",
    },
    {
      id: "seed-thread-haircut",
      author_id: "seed-tomasz",
      author: FORUM_SEED_AUTHORS["seed-tomasz"],
      title: "Tapered sides vs high skin fade for a slightly longer face shape",
      body: "My facial width-to-height ratio sits on the narrower side. Whenever I get a high fade my face looks even longer. What guard lengths worked for you?",
      category: "style",
      tags: ["haircut", "proportions", "grooming"],
      is_solved: false,
      solution_reply_id: null,
      is_locked: false,
      is_pinned: false,
      is_hidden: false,
      hidden_reason: null,
      reply_count: 1,
      vote_score: 14,
      created_at: "2026-12-16T15:20:00.000Z",
      updated_at: "2026-12-16T17:00:00.000Z",
    },
  ];

  const replies: SandboxForumReply[] = [
    {
      id: "seed-reply-lens-1",
      thread_id: "seed-thread-lens",
      author_id: "seed-nina",
      author: FORUM_SEED_AUTHORS["seed-nina"],
      body: "The 2m tripod shot is far closer to true proportions. Arm's-length front cameras (24–28mm equivalent) introduce perspective distortion that enlarges the center of the face and compresses the ears/bizygomatic width.",
      is_hidden: false,
      hidden_reason: null,
      vote_score: 19,
      created_at: "2026-12-17T10:42:00.000Z",
    },
    {
      id: "seed-reply-lens-2",
      thread_id: "seed-thread-lens",
      author_id: "seed-alex",
      author: FORUM_SEED_AUTHORS["seed-alex"],
      body: "That explains it completely — marked as solution. Going to stick strictly to the 2m window setup for monthly scans.",
      is_hidden: false,
      hidden_reason: null,
      vote_score: 6,
      created_at: "2026-12-17T11:30:00.000Z",
    },
    {
      id: "seed-reply-spf-1",
      thread_id: "seed-thread-spf",
      author_id: "seed-tomasz",
      author: FORUM_SEED_AUTHORS["seed-tomasz"],
      body: "Run gentle cleanser + basic ceramide lotion + SPF 50 for 3–4 weeks first. Once your skin feels calm every morning, introduce 10% azelaic acid 3 nights a week.",
      is_hidden: false,
      hidden_reason: null,
      vote_score: 9,
      created_at: "2026-12-18T09:10:00.000Z",
    },
    {
      id: "seed-reply-hair-1",
      thread_id: "seed-thread-haircut",
      author_id: "seed-nina",
      author: FORUM_SEED_AUTHORS["seed-nina"],
      body: "Keep weight around the temples with a scissor taper or low #2–#3 blend and avoid tall volume straight up on top. Adding subtle horizontal texture balances vertical length right away.",
      is_hidden: false,
      hidden_reason: null,
      vote_score: 11,
      created_at: "2026-12-16T17:00:00.000Z",
    },
  ];

  return { threads, replies, votes: {} };
}

export function createSeedCatalogSandbox(): CatalogSandboxState {
  return {
    completedGuideIds: ["guide-photo-2m"],
    checkedStepKeys: ["guide-photo-2m:distance", "guide-photo-2m:light", "guide-photo-2m:posture"],
    reviews: [
      {
        id: "seed-review-1",
        product_id: "prod-broad-spf50",
        author_id: "seed-maya",
        author: FORUM_SEED_AUTHORS["seed-maya"],
        rating: 5,
        body: "Zero white cast in 2m daylight photos and doesn't sting around the eyes.",
        is_hidden: false,
        hidden_reason: null,
        created_at: "2026-12-16T12:00:00.000Z",
      },
      {
        id: "seed-review-2",
        product_id: "prod-wall-posture-timer",
        author_id: "seed-tomasz",
        author: FORUM_SEED_AUTHORS["seed-tomasz"],
        rating: 5,
        body: "Free and made the biggest difference in my side-profile scans over 6 weeks.",
        is_hidden: false,
        hidden_reason: null,
        created_at: "2026-12-17T08:30:00.000Z",
      },
    ],
  };
}

type StorageLike = Pick<Storage, "getItem" | "setItem">;

function getBrowserStorage(): StorageLike | null {
  try {
    if (typeof window === "undefined" || !window.localStorage) return null;
    return window.localStorage;
  } catch {
    return null;
  }
}

export function readForumSandbox(store: StorageLike | null = getBrowserStorage()): ForumSandboxState {
  if (!store) return createSeedForumSandbox();
  try {
    const raw = store.getItem(FORUM_SANDBOX_KEY);
    if (!raw) return createSeedForumSandbox();
    const parsed = JSON.parse(raw) as Partial<ForumSandboxState> | null;
    if (!parsed || !Array.isArray(parsed.threads)) return createSeedForumSandbox();
    return {
      threads: parsed.threads,
      replies: Array.isArray(parsed.replies) ? parsed.replies : [],
      votes: parsed.votes && typeof parsed.votes === "object" ? parsed.votes : {},
    };
  } catch {
    return createSeedForumSandbox();
  }
}

export function writeForumSandbox(state: ForumSandboxState, store: StorageLike | null = getBrowserStorage()): void {
  if (!store) return;
  try {
    store.setItem(FORUM_SANDBOX_KEY, JSON.stringify(state));
  } catch {
    // Ignore storage quota failures.
  }
}

export function readCatalogSandbox(store: StorageLike | null = getBrowserStorage()): CatalogSandboxState {
  if (!store) return createSeedCatalogSandbox();
  try {
    const raw = store.getItem(CATALOG_SANDBOX_KEY);
    if (!raw) return createSeedCatalogSandbox();
    const parsed = JSON.parse(raw) as Partial<CatalogSandboxState> | null;
    if (!parsed) return createSeedCatalogSandbox();
    return {
      completedGuideIds: Array.isArray(parsed.completedGuideIds) ? parsed.completedGuideIds : [],
      checkedStepKeys: Array.isArray(parsed.checkedStepKeys) ? parsed.checkedStepKeys : [],
      reviews: Array.isArray(parsed.reviews) ? parsed.reviews : [],
    };
  } catch {
    return createSeedCatalogSandbox();
  }
}

export function writeCatalogSandbox(state: CatalogSandboxState, store: StorageLike | null = getBrowserStorage()): void {
  if (!store) return;
  try {
    store.setItem(CATALOG_SANDBOX_KEY, JSON.stringify(state));
  } catch {
    // Ignore storage quota failures.
  }
}

export function createSandboxThread(
  state: ForumSandboxState,
  input: { title: string; body: string; category: ForumCategory; tags?: readonly string[] },
): { state: ForumSandboxState; thread: SandboxForumThread } {
  const title = input.title.trim();
  const body = input.body.trim();
  if (title.length < 3 || title.length > MAX_THREAD_TITLE_LENGTH) {
    throw new Error(`Thread title must be between 3 and ${MAX_THREAD_TITLE_LENGTH} characters.`);
  }
  if (body.length < 1 || body.length > MAX_THREAD_BODY_LENGTH) {
    throw new Error(`Thread body must be between 1 and ${MAX_THREAD_BODY_LENGTH} characters.`);
  }

  const now = new Date().toISOString();
  const thread: SandboxForumThread = {
    id: `local-thread-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    author_id: LOCAL_USER_ID,
    author: LOCAL_PROFILE,
    title,
    body,
    category: input.category,
    tags: Array.from(new Set((input.tags ?? []).map((t) => t.trim().toLowerCase()).filter(Boolean))).slice(0, 6),
    is_solved: false,
    solution_reply_id: null,
    is_locked: false,
    is_pinned: false,
    is_hidden: false,
    hidden_reason: null,
    reply_count: 0,
    vote_score: 1,
    created_at: now,
    updated_at: now,
  };

  return {
    thread,
    state: {
      ...state,
      threads: [thread, ...state.threads],
      votes: { ...state.votes, [`thread:${thread.id}`]: 1 },
    },
  };
}

export function addSandboxReply(
  state: ForumSandboxState,
  input: { threadId: string; body: string },
): { state: ForumSandboxState; reply: SandboxForumReply } {
  const body = input.body.trim();
  if (body.length < 1 || body.length > MAX_REPLY_BODY_LENGTH) {
    throw new Error(`Reply must be between 1 and ${MAX_REPLY_BODY_LENGTH} characters.`);
  }

  const reply: SandboxForumReply = {
    id: `local-reply-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    thread_id: input.threadId,
    author_id: LOCAL_USER_ID,
    author: LOCAL_PROFILE,
    body,
    is_hidden: false,
    hidden_reason: null,
    vote_score: 0,
    created_at: new Date().toISOString(),
  };

  return {
    reply,
    state: {
      ...state,
      replies: [...state.replies, reply],
      threads: state.threads.map((t) => (t.id === input.threadId ? { ...t, reply_count: t.reply_count + 1 } : t)),
    },
  };
}

export function voteSandboxForumTarget(
  state: ForumSandboxState,
  targetType: ForumVoteTarget,
  targetId: string,
  value: ForumVoteValue,
): ForumSandboxState {
  const key = `${targetType}:${targetId}`;
  const prevVote = state.votes[key] ?? 0;
  const nextVote = prevVote === value ? 0 : value;
  const delta = nextVote - prevVote;

  const nextVotes = { ...state.votes };
  if (nextVote === 0) {
    delete nextVotes[key];
  } else {
    nextVotes[key] = nextVote;
  }

  return {
    ...state,
    votes: nextVotes,
    threads:
      targetType === "thread"
        ? state.threads.map((t) => (t.id === targetId ? { ...t, vote_score: t.vote_score + delta } : t))
        : state.threads,
    replies:
      targetType === "reply"
        ? state.replies.map((r) => (r.id === targetId ? { ...r, vote_score: r.vote_score + delta } : r))
        : state.replies,
  };
}

export function markSandboxForumSolution(
  state: ForumSandboxState,
  threadId: string,
  replyId: string | null,
): ForumSandboxState {
  return {
    ...state,
    threads: state.threads.map((t) =>
      t.id === threadId ? { ...t, is_solved: Boolean(replyId), solution_reply_id: replyId } : t,
    ),
  };
}

export function searchForumThreads(
  threads: readonly SandboxForumThread[],
  options: { category?: ForumCategory | "all"; query?: string; sort?: "recent" | "votes" | "solved" } = {},
): SandboxForumThread[] {
  const q = (options.query ?? "").trim().toLowerCase();
  const category = options.category ?? "all";
  const sort = options.sort ?? "recent";

  const filtered = threads.filter((thread) => {
    if (category !== "all" && thread.category !== category) return false;
    if (sort === "solved" && !thread.is_solved) return false;
    if (!q) return true;
    const hay = `${thread.title} ${thread.body} ${thread.tags.join(" ")}`.toLowerCase();
    return hay.includes(q);
  });

  return [...filtered].sort((a, b) => {
    if (a.is_pinned !== b.is_pinned) return a.is_pinned ? -1 : 1;
    if (sort === "votes") return b.vote_score - a.vote_score;
    return Date.parse(b.created_at) - Date.parse(a.created_at);
  });
}

export function toggleSandboxGuideStep(
  state: CatalogSandboxState,
  guideId: string,
  stepId: string,
  allStepIds: readonly string[],
): CatalogSandboxState {
  const key = `${guideId}:${stepId}`;
  const has = state.checkedStepKeys.includes(key);
  const nextKeys = has ? state.checkedStepKeys.filter((k) => k !== key) : [...state.checkedStepKeys, key];
  const allChecked = allStepIds.length > 0 && allStepIds.every((id) => nextKeys.includes(`${guideId}:${id}`));
  const nextCompleted = allChecked
    ? Array.from(new Set([...state.completedGuideIds, guideId]))
    : state.completedGuideIds.filter((id) => id !== guideId);
  return {
    ...state,
    checkedStepKeys: nextKeys,
    completedGuideIds: nextCompleted,
  };
}

export function toggleSandboxGuideCompleted(
  state: CatalogSandboxState,
  guideId: string,
  stepIds: readonly string[],
): CatalogSandboxState {
  const completed = state.completedGuideIds.includes(guideId);
  const stepKeys = stepIds.map((id) => `${guideId}:${id}`);
  return {
    ...state,
    completedGuideIds: completed
      ? state.completedGuideIds.filter((id) => id !== guideId)
      : [...state.completedGuideIds, guideId],
    checkedStepKeys: completed
      ? state.checkedStepKeys.filter((k) => !stepKeys.includes(k))
      : Array.from(new Set([...state.checkedStepKeys, ...stepKeys])),
  };
}

export function addSandboxProductReview(
  state: CatalogSandboxState,
  input: { productId: string; rating: number; body: string },
): { state: CatalogSandboxState; review: SandboxProductReview } {
  const rating = Math.round(input.rating);
  if (!Number.isFinite(rating) || rating < 1 || rating > 5) {
    throw new Error("Rating must be an integer between 1 and 5.");
  }
  const review: SandboxProductReview = {
    id: `local-review-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    product_id: input.productId,
    author_id: LOCAL_USER_ID,
    author: LOCAL_PROFILE,
    rating,
    body: input.body.trim().slice(0, 1500),
    is_hidden: false,
    hidden_reason: null,
    created_at: new Date().toISOString(),
  };
  return {
    review,
    state: {
      ...state,
      reviews: [review, ...state.reviews],
    },
  };
}

/** Infers a budget tier for Cloud `curated_products` rows that do not store an explicit budget column. */
export function inferProductBudgetTier(row: Pick<CuratedProductRow, "slug" | "name" | "category">): ProductBudgetTier {
  const text = `${row.slug} ${row.name}`.toLowerCase();
  if (text.includes("zero") || text.includes("free") || text.includes("posture") || text.includes("habit")) {
    return "free";
  }
  if (row.category === "treatment" || row.category === "tools" || row.category === "grooming") {
    return "moderate";
  }
  return "low";
}

export function filterCuratedProducts(
  products: readonly CuratedProductItem[],
  options: { budget?: ProductBudgetTier | "all"; category?: ProductCategory | "all"; query?: string } = {},
): CuratedProductItem[] {
  const budget = options.budget ?? "all";
  const category = options.category ?? "all";
  const q = (options.query ?? "").trim().toLowerCase();
  return products.filter((item) => {
    if (budget !== "all" && item.budget !== budget) return false;
    if (category !== "all" && item.category !== category) return false;
    if (!q) return true;
    const hay = `${item.name} ${item.brand ?? ""} ${item.description.en} ${item.description.pl}`.toLowerCase();
    return hay.includes(q);
  });
}

/** Converts a Cloud `CuratedGuideRow` into a `BilingualGuideItem` with parsed checklist steps. */
export function mapCloudGuideToItem(row: CuratedGuideRow): BilingualGuideItem {
  const lines = row.body
    .split(/\r?\n/)
    .map((line) => line.replace(/^[-*\d.)\s]+/, "").trim())
    .filter((line) => line.length > 6)
    .slice(0, 6);
  const steps =
    lines.length > 0
      ? lines.map((line, index) => ({ id: `s${index + 1}`, en: line, pl: line }))
      : [{ id: "s1", en: row.summary, pl: row.summary }];
  return {
    id: row.id,
    slug: row.slug,
    category: row.category,
    difficulty: row.difficulty,
    read_minutes: row.read_minutes,
    title: { en: row.title, pl: row.title },
    summary: { en: row.summary, pl: row.summary },
    steps,
  };
}

/** Converts a Cloud `CuratedProductRow` into a `CuratedProductItem`. */
export function mapCloudProductToItem(row: CuratedProductRow): CuratedProductItem {
  return {
    id: row.id,
    slug: row.slug,
    name: row.name,
    brand: row.brand,
    category: row.category,
    budget: inferProductBudgetTier(row),
    description: { en: row.description, pl: row.description },
    what_to_look_for: {
      en: row.what_to_look_for || "Prioritize gentle, fragrance-free, evidence-backed basics.",
      pl: row.what_to_look_for || "Wybieraj łagodne, bezzapachowe i sprawdzone podstawy.",
    },
    info_url: row.info_url,
  };
}
