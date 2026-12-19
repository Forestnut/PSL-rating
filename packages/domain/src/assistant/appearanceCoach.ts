/**
 * Pure Tier-0 deterministic bilingual (EN / PL) whole-appearance coach.
 *
 * Covers 7 safe, non-invasive lifestyle pillars (skincare, hair/brows, body composition, posture,
 * style/color palette, grooming/teeth, sleep/lifestyle), respects `$0` free-budget filtering, and
 * emits a structured 30/60/90-day roadmap with explicit lighting and non-medical disclaimers.
 */
import type { AnalysisComputation } from "../analysis/compute";
import type { VisualCueReport } from "../analysis/visualCues";
import type { AssistantLocale, AssistantReply, FaceShapeId } from "./analysisAssistant";

export type CoachPillarId =
  | "skincare"
  | "hair_brows"
  | "body_composition"
  | "posture_neck"
  | "style_color"
  | "grooming_teeth"
  | "sleep_lifestyle";

export type BudgetTier = "free" | "low" | "moderate";

export type ColorSeasonId =
  "warm-spring" | "warm-autumn" | "cool-summer" | "cool-winter" | "neutral-soft" | "olive-deep" | "unknown";

export interface AppearanceCoachInput {
  locale?: AssistantLocale;
  sex?: "male" | "female" | "unknown" | null;
  ageGroup?: "18-24" | "25-34" | "35+" | null;
  skinType?: "oily" | "dry" | "combination" | "sensitive" | "normal" | null;
  skinConcerns?: readonly ("acne" | "redness" | "dark_circles" | "uneven_tone" | "dryness" | "texture")[];
  hairType?: "straight" | "wavy" | "curly" | "coily" | "thinning" | "short_buzz" | null;
  bodyGoal?: "lean_out" | "build_muscle" | "recomp" | "maintain" | null;
  budget?: BudgetTier;
  dailyMinutes?: number;
  faceShape?: FaceShapeId;
  visualCues?: VisualCueReport | null;
  analysisComputation?: AnalysisComputation | null;
}

export interface ColorSwatch {
  name: string;
  hex: string;
}

export interface ColorPaletteRecommendation {
  season: ColorSeasonId;
  label: string;
  confidence: number;
  lightingCaveat: string;
  bestColors: ColorSwatch[];
  avoidColors: ColorSwatch[];
  metals: string;
}

export interface CoachHabit {
  id: string;
  title: string;
  cadence: "daily" | "weekly";
  minutes: number;
  costTier: BudgetTier;
  rationale: string;
}

export interface CoachPillarPlan {
  id: CoachPillarId;
  title: string;
  priority: "high" | "medium" | "maintenance";
  summary: string;
  habits: CoachHabit[];
}

export interface RoadmapPhase {
  phase: "days_1_30" | "days_31_60" | "days_61_90";
  title: string;
  focus: string;
  milestones: string[];
}

export interface AppearanceBlueprint {
  locale: AssistantLocale;
  headline: string;
  pillars: CoachPillarPlan[];
  colorPalette: ColorPaletteRecommendation;
  hairstyleTips: string[];
  roadmap: RoadmapPhase[];
  disclaimer: string;
}

export interface CoachQuestionInput {
  question: string;
  profile: AppearanceCoachInput;
}

const COACH_DISCLAIMER: Record<AssistantLocale, string> = {
  en: "General wellness, grooming, and styling suggestions only — not medical or dermatological advice. Avoid extreme diets, unregulated substances, or invasive DIY practices.",
  pl: "To wyłącznie ogólne wskazówki pielęgnacyjne, stylowe i nawykowe — nie porada lekarska ani dermatologiczna. Unikaj skrajnych diet, nieuregulowanych substancji oraz inwazyjnych metod DIY.",
};

const BUDGET_RANK: Record<BudgetTier, number> = { free: 0, low: 1, moderate: 2 };

const normalizeQuery = (query: string): string =>
  query
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/ł/g, "l")
    .trim();

const COLOR_CAVEAT: Record<AssistantLocale, string> = {
  en: "Heuristic palette estimated from uncalibrated sRGB pixels. Ambient light temperature and camera white balance strongly affect undertone labels — verify colors in natural daylight.",
  pl: "Heurystyczna paleta na podstawie nieskalibrowanych pikseli sRGB. Temperatura światła i balans bieli mocno wpływają na wynik — zweryfikuj kolory w naturalnym świetle dziennym.",
};

/** Recommend a `#RRGGBB` clothing palette from undertone, facial contrast, and ITA°. */
export function recommendColorPalette(
  visualCues: VisualCueReport | null | undefined,
  locale: AssistantLocale = "en",
): ColorPaletteRecommendation {
  if (!visualCues || visualCues.undertone.label === "unknown") {
    return {
      season: "unknown",
      label: locale === "pl" ? "Uniwersalna baza neutralna" : "Versatile neutral base",
      confidence: 0,
      lightingCaveat: COLOR_CAVEAT[locale],
      bestColors: [
        { name: locale === "pl" ? "Granat" : "Navy", hex: "#1F2A44" },
        { name: locale === "pl" ? "Grafit" : "Charcoal", hex: "#364152" },
        { name: locale === "pl" ? "Złamana biel" : "Off-white", hex: "#F4F1EA" },
        { name: locale === "pl" ? "Szałwia" : "Sage", hex: "#6B8271" },
      ],
      avoidColors: [
        { name: locale === "pl" ? "Neonowy żółty" : "Neon yellow", hex: "#E6FF00" },
        { name: locale === "pl" ? "Ostry pomarańcz" : "Harsh orange", hex: "#FF5E00" },
      ],
      metals: locale === "pl" ? "Srebro lub szczotkowane złoto" : "Brushed silver or muted gold",
    };
  }

  const label = visualCues.undertone.label;
  const contrast = visualCues.facialContrast.value ?? 50;
  const ita = visualCues.undertone.skinLab?.itaDeg ?? 28;
  const confidence = Math.min(0.85, visualCues.undertone.confidence * visualCues.lighting.reliabilityFactor);

  if (label === "olive") {
    return {
      season: "olive-deep",
      label: locale === "pl" ? "Oliwkowy głęboki (ziemisty)" : "Deep Olive",
      confidence,
      lightingCaveat: COLOR_CAVEAT[locale],
      bestColors: [
        { name: locale === "pl" ? "Ciemna oliwka" : "Deep olive", hex: "#3D4A33" },
        { name: locale === "pl" ? "Burgund" : "Burgundy", hex: "#5C2230" },
        { name: locale === "pl" ? "Ciepły krem" : "Warm cream", hex: "#EFE8DC" },
        { name: locale === "pl" ? "Terakota" : "Terracotta", hex: "#9E5338" },
      ],
      avoidColors: [
        { name: locale === "pl" ? "Pastelowy róż" : "Bubblegum pink", hex: "#F7A8C4" },
        { name: locale === "pl" ? "Lodowy beż" : "Icy grey-beige", hex: "#CBC7C2" },
      ],
      metals: locale === "pl" ? "Antyczne złoto / mosiądz" : "Antique gold or brass",
    };
  }
  if (label === "warm") {
    const isAutumn = contrast < 60 || ita < 25;
    return isAutumn
      ? {
          season: "warm-autumn",
          label: locale === "pl" ? "Ciepła jesień" : "Warm Autumn",
          confidence,
          lightingCaveat: COLOR_CAVEAT[locale],
          bestColors: [
            { name: locale === "pl" ? "Czekolada" : "Espresso", hex: "#4E3524" },
            { name: locale === "pl" ? "Zieleń leśna" : "Forest green", hex: "#2F4F3E" },
            { name: locale === "pl" ? "Karmel" : "Camel", hex: "#A67B5B" },
            { name: locale === "pl" ? "Krem" : "Cream", hex: "#F5EDE0" },
          ],
          avoidColors: [
            { name: locale === "pl" ? "Lodowy błękit" : "Icy blue", hex: "#B6DCF2" },
            { name: locale === "pl" ? "Fuksja" : "Fuchsia", hex: "#D61A7F" },
          ],
          metals: locale === "pl" ? "Ciepłe złoto / brąz" : "Warm gold or bronze",
        }
      : {
          season: "warm-spring",
          label: locale === "pl" ? "Ciepła wiosna" : "Warm Spring",
          confidence,
          lightingCaveat: COLOR_CAVEAT[locale],
          bestColors: [
            { name: locale === "pl" ? "Ciepły granat" : "Warm navy", hex: "#223859" },
            { name: locale === "pl" ? "Koral" : "Coral", hex: "#D96B52" },
            { name: locale === "pl" ? "Piaskowy" : "Sand", hex: "#D8C3A5" },
            { name: locale === "pl" ? "Ciepła biel" : "Ivory", hex: "#FAF6EE" },
          ],
          avoidColors: [
            { name: locale === "pl" ? "Chłodna czerń" : "Stark black", hex: "#0A0A0C" },
            { name: locale === "pl" ? "Zimny popiel" : "Cool slate", hex: "#7C8694" },
          ],
          metals: locale === "pl" ? "Jasne złoto" : "Light gold",
        };
  }
  if (label === "cool") {
    const isWinter = contrast >= 58;
    return isWinter
      ? {
          season: "cool-winter",
          label: locale === "pl" ? "Chłodna zima" : "Cool Winter",
          confidence,
          lightingCaveat: COLOR_CAVEAT[locale],
          bestColors: [
            { name: locale === "pl" ? "Głęboka czerń" : "Crisp black", hex: "#14161A" },
            { name: locale === "pl" ? "Śnieżna biel" : "Crisp white", hex: "#F8FAFC" },
            { name: locale === "pl" ? "Szmaragd" : "Emerald", hex: "#116456" },
            { name: locale === "pl" ? "Szafir" : "Sapphire", hex: "#1D3B8B" },
          ],
          avoidColors: [
            { name: locale === "pl" ? "Musztardowy" : "Mustard", hex: "#C89B2B" },
            { name: locale === "pl" ? "Ciepły pomarańcz" : "Warm orange", hex: "#D96B27" },
          ],
          metals: locale === "pl" ? "Srebro / stal / platyna" : "Silver, steel, or platinum",
        }
      : {
          season: "cool-summer",
          label: locale === "pl" ? "Chłodne lato" : "Cool Summer",
          confidence,
          lightingCaveat: COLOR_CAVEAT[locale],
          bestColors: [
            { name: locale === "pl" ? "Łupkowy granat" : "Slate navy", hex: "#2E3F5B" },
            { name: locale === "pl" ? "Przygaszony błękit" : "Dusty blue", hex: "#6F8FAF" },
            { name: locale === "pl" ? "Gołębi szary" : "Cool grey", hex: "#8E9AAF" },
            { name: locale === "pl" ? "Śliwka" : "Muted plum", hex: "#6D4C64" },
          ],
          avoidColors: [
            { name: locale === "pl" ? "Ciepły brąz" : "Rust brown", hex: "#8A3B1E" },
            { name: locale === "pl" ? "Kanarkowy żółty" : "Bright yellow", hex: "#F2D600" },
          ],
          metals: locale === "pl" ? "Szczotkowane srebro" : "Brushed silver",
        };
  }

  return {
    season: "neutral-soft",
    label: locale === "pl" ? "Neutralny stonowany" : "Soft Neutral",
    confidence,
    lightingCaveat: COLOR_CAVEAT[locale],
    bestColors: [
      { name: locale === "pl" ? "Grafit" : "Charcoal", hex: "#353B45" },
      { name: locale === "pl" ? "Granat" : "Navy", hex: "#1F3048" },
      { name: locale === "pl" ? "Stone" : "Stone beige", hex: "#C8BFB3" },
      { name: locale === "pl" ? "Eukaliptus" : "Eucalyptus", hex: "#5C7A72" },
    ],
    avoidColors: [
      { name: locale === "pl" ? "Neonowy róż" : "Neon pink", hex: "#FF2A85" },
      { name: locale === "pl" ? "Ostry limonkowy" : "Sharp lime", hex: "#9FFF00" },
    ],
    metals: locale === "pl" ? "Dowolne matowe srebro lub złoto" : "Muted silver or soft gold",
  };
}

const hairstyleTipsForShape = (shape: FaceShapeId, locale: AssistantLocale): string[] => {
  const tips: Record<FaceShapeId, Record<AssistantLocale, string[]>> = {
    oval: {
      en: [
        "Most balanced cuts work well — keep clean temple/side transitions without hiding brow structure.",
        "Avoid overly heavy flat bangs if you want to preserve natural vertical thirds.",
      ],
      pl: [
        "Większość zbalansowanych fryzur dobrze pasuje — utrzymuj czyste boki i linię przy skroniach.",
        "Unikaj bardzo ciężkiej, płaskiej grzywki, jeśli chcesz zachować równowagę pionowych tercji.",
      ],
    },
    square: {
      en: [
        "Add subtle texture and height on top to complement strong jaw angles.",
        "Tapered sides keep the silhouette sharp without exaggerating horizontal width.",
      ],
      pl: [
        "Lekka tekstura i objętość na górze równoważą mocny kontur żuchwy.",
        "Cieniowane boki podkreślają ostrość sylwetki bez niepotrzebnego poszerzania twarzy.",
      ],
    },
    round: {
      en: [
        "Create vertical lift on top with tighter sides to elongate the perceived frame.",
        "Side parts or textured crops add angular contrast around the forehead and temples.",
      ],
      pl: [
        "Więcej wysokości u góry i węższe boki optycznie wydłużają twarz.",
        "Przedziałek z boku lub teksturowany crop dodają geometrycznego kontrastu.",
      ],
    },
    oblong: {
      en: [
        "Keep modest width at the sides and avoid towering top volume that exaggerates length.",
        "Textured fringe or layered forehead framing softens a taller upper third.",
      ],
      pl: [
        "Zostaw umiarkowaną szerokość po bokach i unikaj bardzo wysokiej góry.",
        "Teksturowana grzywka lub warstwy przy czole optycznie równoważą długość twarzy.",
      ],
    },
    heart: {
      en: [
        "Keep cheek/jaw-level texture or soft fullness lower down to balance a wider forehead.",
        "Avoid overly tight faded sides paired with heavy upper volume.",
      ],
      pl: [
        "Lekka tekstura na poziomie policzków/żuchwy równoważy szersze czoło.",
        "Unikaj bardzo krótkich boków w połączeniu z dużą objętością wyłącznie u góry.",
      ],
    },
    diamond: {
      en: [
        "Add modest width near the forehead/temples and soften cheekbone transitions.",
        "Medium-length textured styles balance narrower chin and hairline spans.",
      ],
      pl: [
        "Dodaj nieco szerokości przy czole i skroniach, aby zrównoważyć kości policzkowe.",
        "Średnia długość z teksturą harmonizuje węższą brodę i linię włosów.",
      ],
    },
    triangle: {
      en: [
        "Build subtle volume around the temples and crown to match a wider lower third.",
        "Keep facial hair neat and close-trimmed so it does not widen the jawline further.",
      ],
      pl: [
        "Zbuduj lekką objętość w okolicy skroni i góry, aby zrównoważyć szerszą dolną tercję.",
        "Zarost utrzymuj krótko i równo przycięty, żeby nie poszerzał wizualnie żuchwy.",
      ],
    },
    indeterminate: {
      en: [
        "Capture a straight-on neutral photo first to tailor hairstyle geometry accurately.",
        "Prioritize a clean neckline, tidy sideburns, and hair texture suited to your natural density.",
      ],
      pl: [
        "Zrób najpierw proste zdjęcie na wprost, żeby precyzyjnie dobrać geometrię fryzury.",
        "Zacznij od czystej linii karku, równych baków i fryzury dopasowanej do naturalnej gęstości włosów.",
      ],
    },
  };
  return tips[shape][locale];
};

/** Build a complete 7-pillar appearance blueprint filtered strictly to the selected budget tier. */
export function buildAppearanceBlueprint(input: AppearanceCoachInput): AppearanceBlueprint {
  const locale: AssistantLocale = input.locale ?? "en";
  const budget: BudgetTier = input.budget ?? "free";
  const maxCost = BUDGET_RANK[budget];
  const faceShape: FaceShapeId = input.faceShape ?? "indeterminate";
  const colorPalette = recommendColorPalette(input.visualCues, locale);
  const hairstyleTips = hairstyleTipsForShape(faceShape, locale);

  const filterBudget = (habits: CoachHabit[]): CoachHabit[] => habits.filter((h) => BUDGET_RANK[h.costTier] <= maxCost);

  const hasDarkCircles =
    input.skinConcerns?.includes("dark_circles") ||
    (input.visualCues?.underEyeContrast.rawValue !== null && (input.visualCues?.underEyeContrast.rawValue ?? 0) >= 6);

  const skincareHabits = filterBudget([
    {
      id: "skin-wash-pattern",
      title: locale === "pl" ? "Mycie twarzy letnią wodą i czysty ręcznik" : "Lukewarm rinse and clean towel habit",
      cadence: "daily",
      minutes: 2,
      costTier: "free",
      rationale:
        locale === "pl"
          ? "Zmniejsza podrażnienia bariery i nadmiar sebum bez żadnych kosztów."
          : "Protects the skin barrier and reduces irritation at zero cost.",
    },
    {
      id: "skin-pillowcase",
      title: locale === "pl" ? "Zmiana poszewki na poduszkę 2× w tygodniu" : "Fresh pillowcase twice a week",
      cadence: "weekly",
      minutes: 2,
      costTier: "free",
      rationale:
        locale === "pl"
          ? "Ogranicza transfer sebum i bakterii podczas snu."
          : "Reduces overnight oil and residue transfer onto cheeks.",
    },
    {
      id: "skin-no-touch",
      title: locale === "pl" ? "Nie dotykać i nie wyciskać zmian na twarzy" : "Hands-off skin barrier habit",
      cadence: "daily",
      minutes: 0,
      costTier: "free",
      rationale:
        locale === "pl"
          ? "Zapobiega przebarwieniom pozapalnym i pogorszeniu tekstury."
          : "Prevents post-inflammatory marks and uneven texture.",
    },
    {
      id: "skin-spf",
      title: locale === "pl" ? "Codzienny filtr SPF 30–50 rano" : "Daily morning broad-spectrum SPF 30–50",
      cadence: "daily",
      minutes: 1,
      costTier: "low",
      rationale:
        locale === "pl"
          ? "Najskuteczniejszy nawyk na równy koloryt i ochronę przed fotostarzeniem."
          : "Highest-return habit for even tone and long-term skin texture protection.",
    },
    {
      id: "skin-moisturizer",
      title:
        input.skinType === "oily"
          ? locale === "pl"
            ? "Lekki żel nawilżający i delikatny żel do mycia"
            : "Gentle cleanser and lightweight gel moisturizer"
          : locale === "pl"
            ? "Delikatny żel myjący i krem wzmacniający barierę"
            : "Gentle cleanser and barrier-supporting moisturizer",
      cadence: "daily",
      minutes: 2,
      costTier: "low",
      rationale:
        locale === "pl"
          ? "Utrzymuje komfortowe nawilżenie i gładszą powierzchnię skóry."
          : "Stabilizes hydration and visibly softens surface roughness.",
    },
  ]);

  const hairHabits = filterBudget([
    {
      id: "hair-wash-cadence",
      title:
        locale === "pl"
          ? "Delikatne mycie dopasowane do skóry głowy (bez gorącej wody)"
          : "Scalp-matched wash schedule with lukewarm water",
      cadence: "weekly",
      minutes: 5,
      costTier: "free",
      rationale:
        locale === "pl"
          ? "Zachowuje naturalną objętość i ogranicza przesuszenie lub przetłuszczanie."
          : "Preserves natural volume and reduces scalp dryness or excess oil.",
    },
    {
      id: "hair-style-shape",
      title:
        locale === "pl" ? "Dobierz cięcie do kształtu twarzy i linii karku" : "Match cut proportions to face shape",
      cadence: "weekly",
      minutes: 2,
      costTier: "free",
      rationale: hairstyleTips[0]!,
    },
    {
      id: "hair-matte-product",
      title: locale === "pl" ? "Lekki matowy produkt do tekstury" : "Lightweight matte texture product",
      cadence: "daily",
      minutes: 2,
      costTier: "low",
      rationale:
        locale === "pl"
          ? "Nadaje objętość bez ciężkiego połysku obciążającego włosy."
          : "Adds natural lift and separation without greasy shine.",
    },
  ]);

  const bodyHabits = filterBudget([
    {
      id: "body-steps",
      title: locale === "pl" ? "Codzienny spacer 8 000–10 000 kroków" : "Daily 8,000–10,000 step walk",
      cadence: "daily",
      minutes: 35,
      costTier: "free",
      rationale:
        locale === "pl"
          ? "Wspiera umiarkowaną redukcję tkanki tłuszczowej i mniejszą opuchliznę twarzy."
          : "Supports gradual body-fat management and reduces morning puffiness.",
    },
    {
      id: "body-protein-water",
      title:
        input.bodyGoal === "build_muscle"
          ? locale === "pl"
            ? "Białko w każdym posiłku i 2–2.5 L wody"
            : "Protein anchor each meal plus 2–2.5 L water"
          : locale === "pl"
            ? "Stabilne nawodnienie i unikanie nadmiaru sodu wieczorem"
            : "Steady hydration and moderate evening sodium",
      cadence: "daily",
      minutes: 5,
      costTier: "free",
      rationale:
        locale === "pl"
          ? "Ogranicza zatrzymywanie wody i wspomaga regenerację."
          : "Reduces facial water retention and supports lean composition.",
    },
    {
      id: "body-resistance",
      title:
        locale === "pl"
          ? "Trening siłowy 3×/tydzień (np. kalistenika)"
          : "3×/week resistance training (bodyweight or weights)",
      cadence: "weekly",
      minutes: 45,
      costTier: "free",
      rationale:
        locale === "pl"
          ? "Poprawia sylwetkę, linię barków i ogólną prezencję."
          : "Improves posture, shoulder framing, and overall silhouette.",
    },
  ]);

  const postureHabits = filterBudget([
    {
      id: "posture-chintucks",
      title: locale === "pl" ? "Delikatne cofnięcie brody (chin tucks) 2×10" : "Gentle chin tucks (2×10 reps)",
      cadence: "daily",
      minutes: 3,
      costTier: "free",
      rationale:
        locale === "pl"
          ? "Poprawia ustawienie głowy nad barkami i optyczną linię podbródka."
          : "Reduces forward-head posture and sharpens the neck-to-jaw profile.",
    },
    {
      id: "posture-nasal",
      title:
        locale === "pl" ? "Spokojny oddech nosem i rozluźniona żuchwa" : "Relaxed nasal breathing and unclenched jaw",
      cadence: "daily",
      minutes: 2,
      costTier: "free",
      rationale:
        locale === "pl"
          ? "Zmniejsza napięcie twarzy i wspiera neutralny wyraz na zdjęciach."
          : "Releases facial tension and encourages a balanced neutral resting posture.",
    },
    {
      id: "posture-screen",
      title: locale === "pl" ? "Ekran na wysokości oczu podczas pracy" : "Eye-level screen ergonomics",
      cadence: "daily",
      minutes: 1,
      costTier: "free",
      rationale:
        locale === "pl"
          ? "Ogranicza garbienie karku przez wiele godzin dziennie."
          : "Prevents multi-hour cervical flexion during desk and phone use.",
    },
  ]);

  const styleHabits = filterBudget([
    {
      id: "style-fit",
      title:
        locale === "pl"
          ? "Wybieraj dopasowane ramiona i długość rękawów"
          : "Prioritize clean shoulder fit and hem length",
      cadence: "weekly",
      minutes: 5,
      costTier: "free",
      rationale:
        locale === "pl"
          ? "Krój ubrania daje większy efekt wizualny niż cena metki."
          : "Silhouette and fit elevate presentation far more than garment price.",
    },
    {
      id: "style-palette",
      title:
        locale === "pl"
          ? `Buduj zestawy wokół palety: ${colorPalette.label}`
          : `Anchor outfits around ${colorPalette.label} tones`,
      cadence: "weekly",
      minutes: 3,
      costTier: "free",
      rationale: colorPalette.lightingCaveat,
    },
    {
      id: "style-basics",
      title:
        locale === "pl"
          ? "1–2 gładkie koszulki w bazowych kolorach palety"
          : "1–2 plain tees in your core palette colors",
      cadence: "weekly",
      minutes: 5,
      costTier: "low",
      rationale:
        locale === "pl"
          ? "Gładka góra bez krzykliwych nadruków skupia uwagę na twarzy."
          : "Minimal basics frame the face cleanly and pair effortlessly.",
    },
  ]);

  const groomingHabits = filterBudget([
    {
      id: "groom-brows",
      title:
        locale === "pl"
          ? "Czysta granica brwi bez przesadnego przerzedzania"
          : "Tidy brow perimeter without over-plucking",
      cadence: "weekly",
      minutes: 4,
      costTier: "free",
      rationale:
        locale === "pl"
          ? "Naturalna gęstość i równy łuk wzmacniają ramę oczu."
          : "Natural density and clean edges frame the eyes crisply.",
    },
    {
      id: "groom-oral",
      title:
        locale === "pl"
          ? "Dokładne szczotkowanie 2× dziennie i nitkowanie"
          : "2× daily brushing, tongue care, and flossing",
      cadence: "daily",
      minutes: 5,
      costTier: "free",
      rationale:
        locale === "pl"
          ? "Zdrowy uśmiech i świeżość należą do najsilniejszych sygnałów zadbania."
          : "Clean oral hygiene is one of the highest-impact grooming signals.",
    },
    {
      id: "groom-neckline",
      title: locale === "pl" ? "Regularne czyszczenie linii szyi i policzków" : "Clean cheek and neckline trim",
      cadence: "weekly",
      minutes: 5,
      costTier: "free",
      rationale:
        locale === "pl"
          ? "Ostra granica poprawia odbiór linii żuchwy."
          : "Crisp boundaries visually accentuate the mandibular border.",
    },
  ]);

  const sleepHabits = filterBudget([
    {
      id: "sleep-window",
      title:
        locale === "pl"
          ? "Stałe 7.5–9 h snu i poranne światło dzienne"
          : "Consistent 7.5–9 h sleep plus morning daylight",
      cadence: "daily",
      minutes: 10,
      costTier: "free",
      rationale: hasDarkCircles
        ? locale === "pl"
          ? "Regularny sen pomaga ograniczyć zmęczony wygląd okolicy pod oczami."
          : "Consistent sleep helps reduce tired appearance and morning under-eye puffiness."
        : locale === "pl"
          ? "Wspiera regenerację skóry, równowagę hormonalną i energię."
          : "Supports skin repair, energy, and calmer facial appearance.",
    },
    {
      id: "sleep-back-head",
      title:
        locale === "pl"
          ? "Lekko uniesiona poduszka i bez ekranu 45 min przed snem"
          : "Screen wind-down 45 min before bed",
      cadence: "daily",
      minutes: 5,
      costTier: "free",
      rationale:
        locale === "pl"
          ? "Poprawia głębokość snu i zmniejsza poranne obrzęki."
          : "Improves sleep depth and limits early-morning facial puffiness.",
    },
  ]);

  const pillars: CoachPillarPlan[] = [
    {
      id: "skincare",
      title: locale === "pl" ? "Pielęgnacja skóry" : "Skincare",
      priority: input.skinConcerns?.length || hasDarkCircles ? "high" : "medium",
      summary:
        locale === "pl"
          ? "Konsekwencja i ochrona bariery skóry dają najszybszy efekt wizualny."
          : "Consistency and barrier care deliver the most dependable visual return.",
      habits: skincareHabits,
    },
    {
      id: "hair_brows",
      title: locale === "pl" ? "Włosy i brwi" : "Hair & brows",
      priority: "high",
      summary:
        locale === "pl"
          ? "Fryzura dopasowana do kształtu twarzy najsilniej równoważy proporcje."
          : "A shape-matched haircut is the fastest non-invasive proportion lever.",
      habits: hairHabits,
    },
    {
      id: "body_composition",
      title: locale === "pl" ? "Sylwetka i kompozycja ciała" : "Body composition",
      priority: input.bodyGoal === "lean_out" || input.bodyGoal === "recomp" ? "high" : "medium",
      summary:
        locale === "pl"
          ? "Umiarkowana aktywność i stabilne nawodnienie poprawiają rysy i postawę."
          : "Gradual conditioning and steady hydration refine facial definition and silhouette.",
      habits: bodyHabits,
    },
    {
      id: "posture_neck",
      title: locale === "pl" ? "Postawa i szyja" : "Posture & neck",
      priority: "high",
      summary:
        locale === "pl"
          ? "Ustawienie głowy nad barkami natychmiast porządkuje linię profilu."
          : "Neutral head alignment immediately improves jawline and profile framing.",
      habits: postureHabits,
    },
    {
      id: "style_color",
      title: locale === "pl" ? "Styl i paleta kolorów" : "Style & color",
      priority: "medium",
      summary:
        locale === "pl"
          ? "Czysty krój i kolory zgodne z podtonem rozjaśniają cerę."
          : "Clean fit and harmonious colors brighten overall facial presentation.",
      habits: styleHabits,
    },
    {
      id: "grooming_teeth",
      title: locale === "pl" ? "Grooming i uśmiech" : "Grooming & teeth",
      priority: "medium",
      summary:
        locale === "pl"
          ? "Drobne detale higieny i porządku dają bardzo wysoki zwrot."
          : "Small hygiene and trimming habits yield high day-to-day polish.",
      habits: groomingHabits,
    },
    {
      id: "sleep_lifestyle",
      title: locale === "pl" ? "Sen i regeneracja" : "Sleep & lifestyle",
      priority: hasDarkCircles ? "high" : "maintenance",
      summary:
        locale === "pl"
          ? "Regularny rytm dobowy wspiera skórę, oczy i energię."
          : "Consistent sleep anchors skin clarity, under-eye freshness, and energy.",
      habits: sleepHabits,
    },
  ];

  const roadmap: RoadmapPhase[] = [
    {
      phase: "days_1_30",
      title: locale === "pl" ? "Dni 1–30: Fundamenty bez kosztów" : "Days 1–30: Zero-friction foundations",
      focus:
        locale === "pl"
          ? "Stała godzina snu, postawa, spacery, higiena skóry i porządek brwi."
          : "Sleep schedule, posture alignment, daily steps, gentle skincare, and tidy grooming.",
      milestones:
        locale === "pl"
          ? [
              "Utrzymuj 7.5+ h snu przez 5 z 7 dni",
              "2×10 chin tucks dziennie",
              "Zdjęcie porównawcze w identycznym świetle po 30 dniach",
            ]
          : [
              "Hit 7.5+ h sleep at least 5 nights/week",
              "Daily 2×10 gentle chin tucks",
              "Matching-light progress photo on day 30",
            ],
    },
    {
      phase: "days_31_60",
      title: locale === "pl" ? "Dni 31–60: Dopasowanie i spójność" : "Days 31–60: Framing & consistency",
      focus:
        locale === "pl"
          ? "Optymalizacja fryzury pod kształt twarzy, paleta bazowa i stały trening oporowy."
          : "Face-shape haircut refinement, palette basics, and consistent 3×/week resistance work.",
      milestones:
        locale === "pl"
          ? [
              "Weryfikacja fryzury u fryzjera pod naturalną gęstość",
              "Sprawdzenie 3–4 kolorów palety w świetle dziennym",
              "Utrzymany rytm 3 treningów tygodniowo",
            ]
          : [
              "Barber/stylist check matched to face shape",
              "Test 3–4 palette colors in daylight",
              "Steady 3×/week resistance routine",
            ],
    },
    {
      phase: "days_61_90",
      title: locale === "pl" ? "Dni 61–90: Utrwalenie i ocena postępu" : "Days 61–90: Consolidation & audit",
      focus:
        locale === "pl"
          ? "Porównanie powtarzalnych zdjęć w tych samych warunkach i korekta nawyków."
          : "Compare standardized photos side-by-side and prune habits that add little return.",
      milestones:
        locale === "pl"
          ? [
              "Nowy skan front + profil w tych samych warunkach",
              "Zachowanie nawyków o najwyższej regularności",
              "Aktualizacja celów na kolejny kwartał",
            ]
          : [
              "Fresh front + side scan under matched lighting",
              "Keep the highest-consistency habits",
              "Refresh goals for next quarter",
            ],
    },
  ];

  return {
    locale,
    headline:
      locale === "pl"
        ? `Plan 7 filarów wyglądu (budżet: ${budget === "free" ? "0 zł / darmowy" : budget === "low" ? "niski" : "umiarkowany"})`
        : `7-pillar appearance blueprint (${budget} budget)`,
    pillars,
    colorPalette,
    hairstyleTips,
    roadmap,
    disclaimer: COACH_DISCLAIMER[locale],
  };
}

const detectCoachIntent = (normalized: string): string => {
  if (/budget|free|zero|cheap|darmow|bezplatn|0 zl|budzet|tani/.test(normalized)) return "budget_free";
  if (/color|colour|palette|season|outfit|wardrobe|kolor|palet|ubran|szaf|styl/.test(normalized)) return "style_color";
  if (/hair|cut|fringe|bang|wlos|fryzur|grzywk|sciec/.test(normalized)) return "hair_brows";
  if (/skin|acne|spf|moistur|dark circle|skor|cer|tradzik|krem|filtr|cieni/.test(normalized)) return "skincare";
  if (/posture|neck|chin tuck|jawline|postaw|szyj|kark|zuchw/.test(normalized)) return "posture_neck";
  if (/lean|fat|weight|muscle|debloat|water|step|odchudz|redukcj|miesn|silown|krok|opuchlizn/.test(normalized)) {
    return "body_composition";
  }
  if (/groom|brow|beard|teeth|smile|zarost|brod|brwi|zeb|usmiech/.test(normalized)) return "grooming_teeth";
  if (/sleep|rest|tired|morning|sen|spac|zmecz|regeneracj/.test(normalized)) return "sleep_lifestyle";
  return "overview";
};

/** Deterministic bilingual Q&A for the Whole-Appearance Coach. */
export function answerCoachQuestion(input: CoachQuestionInput): AssistantReply {
  const locale: AssistantLocale = input.profile.locale ?? "en";
  const blueprint = buildAppearanceBlueprint(input.profile);
  const intent = detectCoachIntent(normalizeQuery(input.question));

  const pickPillar = (id: CoachPillarId) => blueprint.pillars.find((p) => p.id === id)!;

  const make = (answer: string, bullets: string[]): AssistantReply => ({
    intent,
    answer,
    bullets,
    citedMetrics: [],
    followUps:
      locale === "pl"
        ? [
            "Jakie nawyki są całkowicie darmowe?",
            "Jakie kolory ubrań najlepiej pasują?",
            "Jaka fryzura do mojego kształtu twarzy?",
          ]
        : [
            "Which habits are completely free?",
            "Which clothing colors suit me best?",
            "What hairstyle fits my face shape?",
          ],
    tier: "tier0-deterministic",
    disclaimer: blueprint.disclaimer,
  });

  if (intent === "budget_free") {
    const freeHabits = blueprint.pillars.flatMap((p) => p.habits.filter((h) => h.costTier === "free")).slice(0, 6);
    return make(
      locale === "pl"
        ? "Najsilniejsze darmowe nawyki (0 zł), od których warto zacząć:"
        : "Highest-return completely free ($0) habits to start with:",
      freeHabits.map((h) => `${h.title} — ${h.rationale}`),
    );
  }
  if (intent === "style_color") {
    return make(
      locale === "pl"
        ? `Rekomendowana paleta: ${blueprint.colorPalette.label}. Metale: ${blueprint.colorPalette.metals}.`
        : `Recommended palette: ${blueprint.colorPalette.label}. Metals: ${blueprint.colorPalette.metals}.`,
      [...blueprint.colorPalette.bestColors.map((c) => `${c.name} (${c.hex})`), blueprint.colorPalette.lightingCaveat],
    );
  }
  if (intent === "hair_brows") {
    return make(
      locale === "pl" ? "Wskazówki dla włosów i fryzury:" : "Hair and framing recommendations:",
      blueprint.hairstyleTips,
    );
  }
  if (
    intent === "skincare" ||
    intent === "posture_neck" ||
    intent === "body_composition" ||
    intent === "grooming_teeth" ||
    intent === "sleep_lifestyle"
  ) {
    const p = pickPillar(intent);
    return make(
      `${p.title}: ${p.summary}`,
      p.habits.map((h) => `${h.title} — ${h.rationale}`),
    );
  }

  return make(
    blueprint.headline,
    blueprint.roadmap.map((phase) => `${phase.title}: ${phase.focus}`),
  );
}
