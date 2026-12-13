/**
 * Bilingual (EN / PL) facial aesthetics & anthropometry glossary plus the photo acquisition protocol.
 *
 * Every entry pairs plain-language beginner copy with clinical/PSL detail, links back to the real
 * metric IDs in `@facelab/domain`, and explicitly separates controllable soft-maxing levers
 * (grooming, skin, body composition, posture, lighting) from fixed skeletal structure.
 */
export type GlossaryCategory = "harmony" | "eyes" | "jaw" | "profile" | "proportions" | "softMaxing";

export type GlossaryCategoryFilter = GlossaryCategory | "all";
export type GlossaryLevelFilter = "all" | "beginner" | "pro";

export interface LocalizedText {
  en: string;
  pl: string;
}

export interface GlossaryEntry {
  id: string;
  term: string;
  plTerm: string;
  aka?: string;
  category: GlossaryCategory;
  difficulty: "beginner" | "pro";
  metricIds: string[];
  beginnerSummary: LocalizedText;
  proDetail: LocalizedText;
  typicalRange: LocalizedText;
  improvesWith: LocalizedText;
  photoTip: LocalizedText;
}

export interface PhotoProtocolStep {
  id: string;
  title: LocalizedText;
  body: LocalizedText;
  avoid: LocalizedText;
}

export const GLOSSARY_CATEGORIES: readonly { id: GlossaryCategory; label: LocalizedText }[] = [
  { id: "harmony", label: { en: "Harmony", pl: "Harmonia" } },
  { id: "eyes", label: { en: "Eyes", pl: "Oczy" } },
  { id: "jaw", label: { en: "Jaw", pl: "Żuchwa" } },
  { id: "profile", label: { en: "Profile", pl: "Profil" } },
  { id: "proportions", label: { en: "Proportions", pl: "Proporcje" } },
  { id: "softMaxing", label: { en: "Soft-Maxing", pl: "Soft-Maxing" } },
];

export const GLOSSARY: readonly GlossaryEntry[] = [
  {
    id: "canthal-tilt",
    term: "Canthal tilt",
    plTerm: "Kąt szpary powiekowej (Canthal tilt)",
    aka: "CT · Lateral-to-medial canthal slope",
    category: "eyes",
    difficulty: "beginner",
    metricIds: ["harmony.canthalTilt"],
    beginnerSummary: {
      en: "The angle of the line connecting your inner and outer eye corners. When the outer corner sits slightly higher than the inner corner, the tilt is positive.",
      pl: "Kąt linii łączącej wewnętrzny i zewnętrzny kącik oka. Gdy zewnętrzny kącik leży nieco wyżej niż wewnętrzny, mówimy o dodatnim pochyleniu (positive tilt).",
    },
    proDetail: {
      en: "Mean signed angle from endocanthion to exocanthion relative to the roll-corrected facial horizontal. Mild positive tilt (+2° to +6°) reads as alert and compact; negative tilt often accompanies lateral lid descent or negative orbital vector.",
      pl: "Średni kąt odcinka endocanthion → exocanthion względem poziomej osi twarzy skorygowanej o przechył głowy. Lekko dodatni wynik (+2° do +6°) wzmacnia wyrazistość oprawy oczu; ujemny często współwystępuje z opadnięciem bocznej części powieki.",
    },
    typicalRange: {
      en: "-1° to +8° (neutral to moderately positive)",
      pl: "-1° do +8° (neutralny do umiarkowanie dodatniego)",
    },
    improvesWith: {
      en: "Orbital insertion is skeletal (fixed). Visually supported by reducing under-eye puffiness, keeping brows well groomed, and avoiding camera pitch/roll distortion.",
      pl: "Przyczep więzadła jest anatomiczny (stały). Optycznie wspiera go redukcja obrzęków pod oczami, zadbany łuk brwiowy oraz unikanie pochylenia głowy do aparatu.",
    },
    photoTip: {
      en: "Look straight into the lens at eye level without tilting your chin up or down — chin-down pitch artificially inflates positive tilt.",
      pl: "Patrz prosto w obiektyw na wysokości oczu, bez zadzierania i opuszczania brody — pochylenie głowy w dół sztucznie zawyża dodatni tilt.",
    },
  },
  {
    id: "ipd-esr",
    term: "IPD & Eye separation ratio (ESR)",
    plTerm: "Rozstaw źrenic i proporcja oczu (IPD / ESR)",
    aka: "IPD:FW · ICD:EW · Pupil spacing",
    category: "eyes",
    difficulty: "pro",
    metricIds: ["harmony.eyeSeparation", "harmony.interpupillaryFace", "harmony.intercanthalEyeWidth"],
    beginnerSummary: {
      en: "How far apart your eyes sit compared with the width of your face and the width of a single eye. Classic balance puts roughly one eye-width between both inner corners.",
      pl: "Odległość między oczami porównana z szerokością całej twarzy oraz szerokością jednego oka. Klasyczna proporcja to około jedna szerokość oka między kącikami wewnętrznymi.",
    },
    proDetail: {
      en: "ESR (interpupillary distance ÷ bizygomatic width) separates horizontal midface crowding from balanced orbital spacing. Evaluators pair IPD:BZW (~0.45) with ICD:EW (~1.0) so palpebral fissure width isn't confounded by total skull breadth.",
      pl: "ESR (odległość międzyźreniczna ÷ szerokość jarzmowa) oddziela zbyt bliskie osadzenie oczu od zrównoważonego rozstawu. Warto łączyć IPD:BZW (~0,45) z ICD:EW (~1,0), aby szerokość szpary powiekowej nie była mylona z szerokością czaszki.",
    },
    typicalRange: {
      en: "IPD:FW 0.42–0.49 · ICD:EW 0.90–1.10",
      pl: "IPD:FW 0,42–0,49 · ICD:EW 0,90–1,10",
    },
    improvesWith: {
      en: "Purely orbital/cranial bone spacing (fixed). Visual balance comes from temple hair volume, eyebrow tail extension, and choosing eyewear bridge widths that fit your intercanthal span.",
      pl: "Czysta geometria oczodołów (stała). Optyczny balans poprawia objętość włosów przy skroniach, długość ogonka brwi oraz odpowiednio dobrana szerokość mostka okularów.",
    },
    photoTip: {
      en: "Shoot from at least 1.5 m with a 50 mm+ lens; wide-angle selfies compress cheek width and distort IPD-to-face-width upwards.",
      pl: "Rób zdjęcie z min. 1,5 m ogniskową 50 mm+ — szerokie selfie z bliska zwęża skronie i sztucznie zawyża stosunek IPD do szerokości twarzy.",
    },
  },
  {
    id: "midface-ratio",
    term: "Midface ratio",
    plTerm: "Proporcja środkowej części twarzy (Midface ratio)",
    aka: "MFR · Midface compactness",
    category: "proportions",
    difficulty: "pro",
    metricIds: ["harmony.midfaceRatio", "harmony.thirds.middle"],
    beginnerSummary: {
      en: "Compares how far apart your pupils are with the vertical height from your eye line to the base of your nose. Values near 1.0 read as compact and balanced.",
      pl: "Porównuje rozstaw źrenic z pionową wysokością od linii oczu do podstawy nosa. Wynik blisko 1,0 oznacza zwartą, zbalansowaną środkową część twarzy.",
    },
    proDetail: {
      en: "Computed as IPD ÷ vertical projection from the pupillary line to subnasale. High values indicate a compact maxillary midface; low values indicate vertical maxillary excess or long nose-to-eye verticality.",
      pl: "Obliczane jako IPD ÷ rzut pionowy od linii źrenic do punktu subnasale. Wyższe wartości wskazują zwartą szczękę i krótki środek twarzy; niższe oznaczają dłuższy pionowy środek twarzy.",
    },
    typicalRange: {
      en: "0.95–1.15 (compact to balanced)",
      pl: "0,95–1,15 (zwarte do zrównoważonego)",
    },
    improvesWith: {
      en: "Maxillary height and IPD are skeletal. Hair volume on the sides (versus tall vertical hair), brow grooming, and shooting with non-distorting focal lengths keep midface proportions natural.",
      pl: "Wysokość szczęki i IPD wynikają z kośćca. Fryzura dodająca szerokości po bokach (zamiast bardzo wysokiego czubka) oraz brak zniekształceń szerokokątnych pomagają zachować naturalny odbiór.",
    },
    photoTip: {
      en: "Close-up phone lenses stretch vertical center height relative to outer landmarks — always step back and zoom 2× if possible.",
      pl: "Zdjęcie z bliska rozciąga środek twarzy w pionie — cofnij aparat i użyj lekkiego zoomu (np. 2×).",
    },
  },
  {
    id: "fwhr",
    term: "Facial width-to-height ratio (fWHR)",
    plTerm: "Stosunek szerokości do wysokości twarzy (fWHR)",
    aka: "fWHR · Bizygomatic / upper face height",
    category: "harmony",
    difficulty: "pro",
    metricIds: ["harmony.fwhr", "dimorphism.fwhr"],
    beginnerSummary: {
      en: "Compares how wide your cheekbones are with the height from your eyebrows to your upper lip. It describes overall face compactness rather than full head length.",
      pl: "Porównuje szerokość na wysokości kości jarzmowych z odległością od brwi do górnej wargi. Opisuje zwartość środkowej części twarzy.",
    },
    proDetail: {
      en: "Weston/Lefevre craniofacial index: bizygomatic span (zygion–zygion) divided by upper facial height (medial brow line to labrale superius). Higher fWHR is moderately male-typical in adult averages, though populations overlap widely.",
      pl: "Wskaźnik Westona/Lefevre'a: rozpiętość jarzmowa (zygion–zygion) dzielona przez wysokość od linii przyśrodkowych brwi do górnej wargi (labrale superius). Wyższy fWHR statystycznie częściej wiąże się z cechami męskimi, z dużym zakresem nakładania.",
    },
    typicalRange: {
      en: "1.75–2.10 (male ~1.85–2.15, female ~1.72–1.98)",
      pl: "1,75–2,10 (mężczyźni ~1,85–2,15, kobiety ~1,72–1,98)",
    },
    improvesWith: {
      en: "Zygomatic width and upper facial height are bone-driven. Lower facial body fat reveals true cheekbone projection, while brow shape and relaxed lip posture avoid false vertical readings.",
      pl: "Szerokość jarzmowa i wysokość kości są stałe. Niższy poziom tkanki tłuszczowej na twarzy uwidacznia kości policzkowe, a naturalna wysokość brwi nie zniekształca górnej granicy.",
    },
    photoTip: {
      en: "Do not raise eyebrows or tense your upper lip — lifting the brows by 3 mm immediately lowers fWHR.",
      pl: "Nie unoś brwi i nie napinaj górnej wargi — uniesienie brwi o kilka milimetrów od razu obniża wynik fWHR.",
    },
  },
  {
    id: "gonial-angle",
    term: "Gonial angle",
    plTerm: "Kąt gonialny (kąt żuchwy)",
    aka: "Mandibular angle · Go",
    category: "jaw",
    difficulty: "beginner",
    metricIds: ["profile.gonialAngle", "dimorphism.gonialAngle"],
    beginnerSummary: {
      en: "The corner angle where the back vertical edge of your jaw meets the bottom jawline on a side photo. Lower angles look sharper and squarer; higher angles look softer and steeper.",
      pl: "Kąt w rogu żuchwy na zdjęciu z profilu — między pionową krawędzią przy uchu a dolną linią żuchwy. Mniejszy kąt daje bardziej kwadratową, wyrazistą linię.",
    },
    proDetail: {
      en: "Cephalometric angle formed at gonion between the posterior ramus tangent (condylion–gonion) and the mandibular plane (gonion–menton). Requires manual verification of condylion and gonion in side view because frontal meshes cannot see the condyle.",
      pl: "Kąt cefalometryczny o wierzchołku w punkcie gonion, między płaszczyzną gałęzi żuchwy (condylion–gonion) a płaszczyzną trzonu (gonion–menton). Wymaga dokładnego oznaczenia na profilu bocznym.",
    },
    typicalRange: {
      en: "115°–130° (male ~116°–129°, female ~121°–134°)",
      pl: "115°–130° (mężczyźni ~116°–129°, kobiety ~121°–134°)",
    },
    improvesWith: {
      en: "Underlying bone angle is structural. Soft-tissue definition of the corner improves strongly with lower body fat, reduced facial bloating, upright neck posture, and clean beard-line shaping along the jawline.",
      pl: "Sam kąt kostny jest stały. Ostrość konturu w okolicy kąta żuchwy wyraźnie poprawiają: niższy poziom tkanki tłuszczowej, mniejsza retencja wody, prosta postawa szyi i precyzyjne strzyżenie zarostu.",
    },
    photoTip: {
      en: "Take a true 90° side profile with hair tucked behind the ear so the jaw corner and tragus are clearly visible.",
      pl: "Zrób pełny profil 90° i odgarnij włosy za ucho, aby kąt żuchwy oraz ucho były wyraźnie widoczne.",
    },
  },
  {
    id: "bigonial-width",
    term: "Bigonial width",
    plTerm: "Szerokość kątów żuchwy (Bigonial width)",
    aka: "Bg:Bz · Jaw-to-cheekbone width ratio",
    category: "jaw",
    difficulty: "beginner",
    metricIds: ["harmony.bigonialWidth", "dimorphism.bigonialRatio", "angularity.jawTaper"],
    beginnerSummary: {
      en: "How wide the back corners of your jaw are compared with your cheekbones on a front photo. Balanced values frame a strong lower face without overpowering the cheeks.",
      pl: "Szerokość tylnych kątów żuchwy w porównaniu z szerokością kości jarzmowych na zdjęciu od przodu. Odpowiednia proporcja buduje mocną dolną trzecią część twarzy.",
    },
    proDetail: {
      en: "Bigonial distance (gonion.l–gonion.r) divided by bizygomatic width (zygion.l–zygion.r). Its complement is jaw taper ((bizygomatic − bigonial) ÷ bizygomatic). Ratios near 0.80–0.88 preserve cheekbone taper while anchoring masculine angularity.",
      pl: "Stosunek szerokości bigonialnej (gonion.l–gonion.r) do jarzmowej (zygion.l–zygion.r). Dopełnieniem jest zwężenie żuchwy (jaw taper). Wartości ok. 0,80–0,88 zachowują wyraźne kości policzkowe i silną ramę żuchwy.",
    },
    typicalRange: {
      en: "0.74–0.90 of bizygomatic width",
      pl: "0,74–0,90 szerokości jarzmowej",
    },
    improvesWith: {
      en: "Bone width at gonion is skeletal; masseter muscle tone and lower cheek/submental adiposity affect the outer soft-tissue silhouette, and structured facial hair can visually widen or sharpen the angle.",
      pl: "Rozstaw kości jest stały, ale zarys tkanek miękkich zależy od tonusu żwaczy i redukcji tkanki tłuszczowej w dolnej części twarzy; zarost może optycznie poszerzyć linię żuchwy.",
    },
    photoTip: {
      en: "Check that front landmarks sit on the true jaw corners rather than the earlobes or neck shadow.",
      pl: "Upewnij się w edytorze, że punkty gonion leżą na prawdziwych rogach żuchwy, a nie na płatkach uszu czy cieniu szyi.",
    },
  },
  {
    id: "ramus-height",
    term: "Ramus height",
    plTerm: "Wysokość gałęzi żuchwy (Ramus height)",
    aka: "Rh:Jl · Vertical mandible development",
    category: "jaw",
    difficulty: "pro",
    metricIds: ["profile.ramusHeight", "dimorphism.ramusRatio", "angularity.mandibleHeight"],
    beginnerSummary: {
      en: "The vertical height of the jaw's back section from just in front of the ear down to the jaw corner. A taller ramus gives the lower face a deeper, more structured look.",
      pl: "Pionowa wysokość tylnego odcinka żuchwy od okolic przed uchem do rogu żuchwy. Wyższa gałąź nadaje dolnej części twarzy głębszy, bardziej zdecydowany zarys.",
    },
    proDetail: {
      en: "Distance from condylion to gonion normalized by mandibular body length (gonion–menton). Strong downward-forward ramus growth lowers the mandibular plane angle (FMA) and anchors compact lower-third geometry.",
      pl: "Stosunek długości gałęzi (condylion–gonion) do długości trzonu (gonion–menton). Dobrze rozwinięta gałąź obniża kąt płaszczyzny żuchwowej (FMA) i wspiera zwarty profil dolnej części twarzy.",
    },
    typicalRange: {
      en: "0.50–0.72 (ramus ÷ mandibular body length)",
      pl: "0,50–0,72 (gałąź ÷ długość trzonu żuchwy)",
    },
    improvesWith: {
      en: "Ramus height is skeletal bone geometry. What improves visually is contour clarity: lean facial composition, posture that avoids forward head tilt, and lighting that separates the ramus from the neck.",
      pl: "Wysokość gałęzi jest cechą kostną. Optycznie poprawia ją niski poziom tkanki tłuszczowej, prosta sylwetka bez wysuniętej szyi oraz boczne lub miękkie światło oddzielające linię żuchwy od szyi.",
    },
    photoTip: {
      en: "Place condylion just anterior to the upper ear tragus/condyle area on your side photo for consistent ramus length.",
      pl: "Umieść punkt condylion tuż przed górną częścią ucha (w okolicy stawu skroniowo-żuchwowego) na zdjęciu z profilu.",
    },
  },
  {
    id: "ricketts-e-line",
    term: "Ricketts E-Line (nose-to-chin balance)",
    plTerm: "Linia estetyczna Rickettsa (E-Line)",
    aka: "Aesthetic line · E-UL / E-LL · H & Z angle",
    category: "profile",
    difficulty: "pro",
    metricIds: ["profile.eLineUpper", "profile.eLineLower", "profile.hAngle", "profile.zAngle"],
    beginnerSummary: {
      en: "An imaginary straight line drawn from the tip of your nose to the front of your chin on a side photo. Balanced lips usually sit just slightly behind this line.",
      pl: "Prosta linia łącząca czubek nosa z najbardziej wysuniętym punktem brody na profilu bocznym. Zharmonizowane wargi zazwyczaj mieszczą się tuż za tą linią.",
    },
    proDetail: {
      en: "Ricketts' E-plane (pronasale → pogonion) evaluates lip posture against nose and chin projection. Adult norms place the upper lip slightly posterior (~−4 mm, normalized −0.09 to +0.01) and lower lip just behind it (~−2 mm, −0.06 to +0.03), complemented by Holdaway's H-angle.",
      pl: "Linia Rickettsa (pronasale → pogonion) ocenia wysunięcie warg względem nosa i brody. Klasyczna norma lokuje górną wargę nieco za linią (znormalizowane −0,09 do +0,01), a dolną tuż za nią (−0,06 do +0,03), w parze z kątem H Holdawaya.",
    },
    typicalRange: {
      en: "Upper lip -0.09 to +0.01 · Lower lip -0.06 to +0.03",
      pl: "Górna warga -0,09 do +0,01 · Dolna warga -0,06 do +0,03",
    },
    improvesWith: {
      en: "Determined by nasal tip projection, dental incisor support, and chin projection (orthodontic/skeletal). Lip hydration and relaxed mouth closure ensure the photo reflects true resting alignment.",
      pl: "Zależy od projekcji nosa, ustawienia zębów (ortodoncja) i wysunięcia brody. Nawilżenie warg i całkowicie rozluźnione, zamknięte usta zapobiegają przekłamaniom na zdjęciu.",
    },
    photoTip: {
      en: "Keep teeth lightly apart or in relaxed contact and avoid pursing your lips or jutting the chin forward.",
      pl: "Trzymaj usta rozluźnione (bez zaciskania szczęki ani wysuwania dolnej wargi czy brody do przodu).",
    },
  },
  {
    id: "chin-projection",
    term: "Chin projection",
    plTerm: "Projekcja brody (wysunięcie bródki)",
    aka: "Pogonion projection · Pg vs subnasale",
    category: "profile",
    difficulty: "beginner",
    metricIds: ["profile.chinProjection", "dimorphism.chinProjection", "profile.facialPlaneAngle"],
    beginnerSummary: {
      en: "How far forward your chin reaches in side profile compared with the base of your nose. Good chin support balances the nose and keeps the lower profile crisp.",
      pl: "Jak daleko do przodu sięga broda na profilu bocznym względem podstawy nosa. Dobre podparcie brody równoważy nos i porządkuje dolną część profilu.",
    },
    proDetail: {
      en: "Measured anteriorly from a vertical through subnasale perpendicular to the Frankfurt horizontal (tragion–orbitale), normalized by lower facial third height. Separates true pogonion support from head tilt.",
      pl: "Odległość pozioma punktu pogonion od pionu przechodzącego przez subnasale względem płaszczyzny frankfurckiej (tragion–orbitale), znormalizowana wysokością dolnej 1/3 twarzy.",
    },
    typicalRange: {
      en: "-0.08 to +0.02 relative to subnasale vertical",
      pl: "-0,08 do +0,02 względem pionu z subnasale",
    },
    improvesWith: {
      en: "Bony chin prominence is skeletal/orthodontic. Visually, upright posture (avoiding forward-neck slump), lower submental fat, and shaping beard length under the chin can sharpen the anterior silhouette.",
      pl: "Wysunięcie kości bródki jest cechą kostną/ortodontyczną. Wizualnie kontur wzmacniają prawidłowa postawa szyi, redukcja tłuszczu podbródkowego oraz odpowiednio wyprofilowany zarost.",
    },
    photoTip: {
      en: "Ensure the ear tragus and lower eye rim sit nearly level (Frankfurt horizontal) — tilting the head up mimics chin projection artificially.",
      pl: "Ustaw głowę tak, aby górny skraj otworu ucha i dolna krawędź oczodołu leżały w jednym poziomie — zadzieranie głowy sztucznie wysuwa brodę.",
    },
  },
  {
    id: "philtrum-to-chin",
    term: "Philtrum-to-chin ratio",
    plTerm: "Proporcja rynienki podnosowej do brody",
    aka: "C:P · Lower third split (L3)",
    category: "proportions",
    difficulty: "beginner",
    metricIds: ["harmony.chinToPhiltrum", "harmony.lowerThirdProportion", "harmony.philtrumShare"],
    beginnerSummary: {
      en: "Compares the height of the space between your nose and upper lip (philtrum) with the height from your mouth line to the bottom of your chin. Roughly a 1:2 split reads as balanced.",
      pl: "Porównuje wysokość odcinka między nosem a górną wargą (philtrum) z wysokością od linii ust do czubka brody. Proporcja ok. 1:2 uchodzi za klasycznie harmonijną.",
    },
    proDetail: {
      en: "Chin-to-philtrum ratio ((stomion → menton) ÷ (subnasale → stomion)) evaluates lower-third vertical segmentation. Classical canons place stomion at 1/3 of the lower facial third (C:P ~2.0, L3 ~0.5).",
      pl: "Stosunek wysokości brody do górnej wargi ((stomion → menton) ÷ (subnasale → stomion)). Kanoniczny podział lokuje szparę ust w 1/3 dolnego piętra twarzy (C:P ~2,0; L3 ~0,5).",
    },
    typicalRange: {
      en: "1.7–2.4× (lower third split 0.42–0.58)",
      pl: "1,7–2,4× (podział dolnej trzeciej 0,42–0,58)",
    },
    improvesWith: {
      en: "Philtrum and chin vertical bone height are structural. Keep mouth muscles relaxed (straining the mentalis bunched up shortens chin reading) and use clean moustache/beard proportions to balance the lower third visually.",
      pl: "Pionowa długość szczęki i brody to cecha kostna. Rozluźnij mięsień bródkowy podczas zdjęcia (napięcie ust skraca wynik), a proporcję optyczną można zrównoważyć długością wąsów i brody.",
    },
    photoTip: {
      en: "Do not smile or press lips tightly together — smiling lifts the upper lip and artificially shrinks the philtrum.",
      pl: "Nie uśmiechaj się i nie zaciskaj warg — uśmiech unosi górną wargę i sztucznie skraca philtrum.",
    },
  },
  {
    id: "facial-thirds",
    term: "Facial thirds",
    plTerm: "Trzy piętra twarzy (Facial thirds)",
    aka: "T1 / T2 / T3 · Neoclassical vertical canons",
    category: "harmony",
    difficulty: "beginner",
    metricIds: ["harmony.thirds.upper", "harmony.thirds.middle", "harmony.thirds.lower", "harmony.thirds.balance"],
    beginnerSummary: {
      en: "Divides the face vertically into three zones: forehead (hairline to brows), midface (brows to nose base), and lower face (nose base to chin). Closer to equal shares feels balanced.",
      pl: "Dzieli twarz pionowo na trzy strefy: górną (linia włosów–brwi), środkową (brwi–podstawa nosa) i dolną (podstawa nosa–broda). Zbliżone udziały dają spokojną harmonię.",
    },
    proDetail: {
      en: "Measures percentage share of trichion–glabella, glabella–subnasale, and subnasale–menton plus their coefficient of variation (Tbal). Note that trichion is a soft-tissue hairline landmark sensitive to hairstyle and recession.",
      pl: "Ocenia procentowy udział odcinków trichion–glabella, glabella–subnasale i subnasale–menton oraz ich współczynnik zmienności (Tbal). Punkt trichion zależy od linii włosów i fryzury.",
    },
    typicalRange: {
      en: "~30–37% per third (dispersion < 9%)",
      pl: "~30–37% na każde piętro (rozrzut < 9%)",
    },
    improvesWith: {
      en: "Middle and lower bone heights are fixed; however, the upper third is strongly shaped by hairstyle, fringe length, hair density, and brow framing — making hair styling the single fastest lever for thirds balance.",
      pl: "Wysokość środka i dołu twarzy wynika z kośćca, ale górne piętro silnie zależy od fryzury, grzywki, gęstości włosów i linii brwi — to najszybszy miękki sposób na poprawę równowagi.",
    },
    photoTip: {
      en: "Pull bangs/fringe back briefly so trichion (natural hairline) can be marked accurately.",
      pl: "Odgarnij grzywkę do zdjęcia, aby można było precyzyjnie oznaczyć punkt trichion (linię włosów).",
    },
  },
  {
    id: "fifths-balance",
    term: "Facial fifths balance",
    plTerm: "Reguła pięciu równych części (Fifths balance)",
    aka: "Rule of fifths · F5 · Horizontal harmony",
    category: "proportions",
    difficulty: "beginner",
    metricIds: ["harmony.fifths.balance", "harmony.fifths.intercanthal", "harmony.eyeWidthFace"],
    beginnerSummary: {
      en: "Checks if your face width splits neatly into five equal columns — temple-to-eye, left eye, gap between eyes, right eye, and eye-to-temple.",
      pl: "Sprawdza, czy szerokość twarzy dzieli się na pięć zbliżonych pasów: skroń–oko, lewe oko, odstęp między oczami, prawe oko i oko–skroń.",
    },
    proDetail: {
      en: "Coefficient of variation across the five horizontal intervals bounded by zygion, exocanthion, and endocanthion. Low dispersion (<10%) reflects harmonious transverse facial balance without excessive temporal crowding or flare.",
      pl: "Współczynnik zmienności pięciu przedziałów poziomych wyznaczonych przez punkty zygion, exocanthion i endocanthion. Niski rozrzut (<10%) oznacza harmonijną szerokość poziomą.",
    },
    typicalRange: {
      en: "~20% face width per band (dispersion < 10%)",
      pl: "~20% szerokości twarzy na pas (rozrzut < 10%)",
    },
    improvesWith: {
      en: "Bony orbital and zygomatic positions are fixed. Hair styling at the temples, subtle brow tail length adjustment, and properly proportioned glasses frames balance outer fifth perception.",
      pl: "Pozycja oczodołów i kości jarzmowych jest stała. Objętość włosów na skroniach, długość zewnętrznego krańca brwi oraz szerokość oprawek okularów równoważą odbiór bocznych pasów.",
    },
    photoTip: {
      en: "Avoid even slight head yaw — turning 5° makes one outer fifth look wide and the other narrow.",
      pl: "Ustaw twarz idealnie na wprost — nawet 5° skrętu zwęża jeden zewnętrzny pas i poszerza drugi.",
    },
  },
  {
    id: "nasolabial-mentolabial",
    term: "Nasolabial & mentolabial angles",
    plTerm: "Kąt nosowo-wargowy i bródkowo-wargowy",
    aka: "NLA (Prn-Sn-Ls) & MLA (Li-MLs-Pg)",
    category: "profile",
    difficulty: "pro",
    metricIds: ["profile.nasolabial", "profile.mentolabial", "profile.nasalTipAngle"],
    beginnerSummary: {
      en: "Two key side-profile curves: the angle where the base of your nose meets your upper lip (nasolabial) and the dip between your lower lip and chin (mentolabial).",
      pl: "Dwa kluczowe załamania profilu bocznego: kąt między podstawą nosa a górną wargą (nosowo-wargowy) oraz wgłębienie między dolną wargą a brodą (bródkowo-wargowy).",
    },
    proDetail: {
      en: "Legan & Burstone profile angles: NLA (pronasale–subnasale–labrale superius, ~90–115°) gauges nasal tip rotation and maxillary dental support; MLA (labrale inferius–mentolabial sulcus–pogonion, ~115–135°) captures lower lip posture versus chin pad prominence.",
      pl: "Kąty profilu wg Legana i Burstone'a: NLA (pronasale–subnasale–labrale superius, ~90–115°) opisuje rotację czubka nosa i podparcie zębów szczęki; MLA (~115–135°) ocenia przejście dolnej wargi w brodę.",
    },
    typicalRange: {
      en: "Nasolabial 90°–115° · Mentolabial 115°–135°",
      pl: "Nosowo-wargowy 90°–115° · Bródkowo-wargowy 115°–135°",
    },
    improvesWith: {
      en: "Primarily driven by nasal cartilage, dental arch inclination, and chin bone (orthodontic/clinical). Keeping lips hydrated and completely relaxed prevents false deepening or flattening on camera.",
      pl: "Zależy głównie od chrząstki nosa, ustawienia siekaczy (ortodoncja) i kości bródki. Nawilżone, luźne wargi zapewniają powtarzalny odczyt bez sztucznego spłaszczenia.",
    },
    photoTip: {
      en: "Shoot a clean 90° profile with lips gently resting together; breathing through the mouth opens the angles artificially.",
      pl: "Wykonaj czysty profil 90° ze swobodnie domkniętymi ustami — oddychanie przez usta zniekształca oba kąty.",
    },
  },
  {
    id: "eye-area-compact",
    term: "Compact eye area & upper lid exposure",
    plTerm: "Zwarta oprawa oka i ekspozycja górnej powieki",
    aka: "Hunter vs round eye area · PFH:PFW · BE:EH",
    category: "eyes",
    difficulty: "pro",
    metricIds: ["harmony.eyeAspect", "harmony.browEyeHeight", "harmony.palpebralHeight", "harmony.browTilt"],
    beginnerSummary: {
      en: "Describes how compact the eye opening is and how close a low, full eyebrow sits above the upper eyelid. Lower upper-lid show often looks more focused.",
      pl: "Określa zwartość kształtu oka oraz to, jak nisko i pełno nad powieką przebiega łuk brwiowy. Mniejsza widoczność górnej powieki daje bardziej skupione spojrzenie.",
    },
    proDetail: {
      en: "Combines palpebral fissure height-to-width ratio (PFH:PFW ~0.28–0.42), brow-to-upper-lid gap relative to eye height (BE:EH ~0.9–1.8), and soft-tissue upper lid hooding. Supraorbital rim depth is bony, while periorbital oedema and brow hair density strongly alter the visual impression.",
      pl: "Łączy stosunek wysokości do szerokości szpary powiekowej (PFH:PFW ~0,28–0,42), odstęp brwi od górnej powieki (BE:EH ~0,9–1,8) oraz fałd powieki górnej. Głębokość łuku brwiowego jest kostna, ale opuchlizna i gęstość brwi silnie zmieniają odbiór.",
    },
    typicalRange: {
      en: "Eye height/width 0.28–0.42 · Brow-eye gap 0.9–1.8×",
      pl: "Wys./szer. oka 0,28–0,42 · Odległość brew-oko 0,9–1,8×",
    },
    improvesWith: {
      en: "Supraorbital bone depth is fixed. Genuine soft-maxing levers: preserve lower brow hair (avoid over-tweezing high arches), sleep & hydration to reduce morning lid puffiness, and keep a natural unstrained gaze.",
      pl: "Głębokość oczodołu jest stała. Realne miękkie działania: nie wyrywaj dolnych włosków brwi, dbaj o sen i nawodnienie ograniczające obrzęk powiek oraz unikaj napinania mięśni przy zdjęciu.",
    },
    photoTip: {
      en: "Relax your forehead completely and avoid squinting or widening your eyes on purpose.",
      pl: "Całkowicie rozluźnij czoło — nie mruż oczu na siłę i nie otwieraj ich przesadnie szeroko.",
    },
  },
  {
    id: "zygomatic-projection",
    term: "Zygomatic & malar projection",
    plTerm: "Projekcja kości jarzmowych (policzkowych)",
    aka: "Bizygomatic width · Malar prominence · Cheekbone highlight",
    category: "harmony",
    difficulty: "pro",
    metricIds: ["angularity.malarProjection", "harmony.bizygomaticWidth", "harmony.malarWidth"],
    beginnerSummary: {
      en: "How prominent your cheekbones sit both sideways (widening the upper midface) and forward under the eyes. High, clear cheekbones frame the eyes and cast clean cheek definition.",
      pl: "Wyrazistość kości jarzmowych zarówno na boki (szerokość środka twarzy), jak i do przodu pod oczami. Dobrze podparte kości policzkowe tworzą naturalny światłocień.",
    },
    proDetail: {
      en: "Evaluated via bizygomatic-to-height ratio (0.62–0.77), malar prominence perpendicular to the exocanthion–gonion line, and three-quarter ogee curve continuity. Distinguishes true malar bone projection from mid-cheek fat volume.",
      pl: "Oceniana przez stosunek szerokości jarzmowej do wysokości twarzy (0,62–0,77), rzut punktu malar względem linii exocanthion–gonion oraz krzywą policzka w ujęciu 3/4.",
    },
    typicalRange: {
      en: "Bizygomatic/height 0.62–0.77 · Malar projection 0.012–0.045",
      pl: "Szer. jarzmowa/wysokość 0,62–0,77 · Projekcja malar 0,012–0,045",
    },
    improvesWith: {
      en: "Zygomatic arch width and malar bone height are skeletal. Lowering overall body fat, managing sodium/fluid retention, and soft directional light reveal natural cheekbone structure without buccal fullness hiding the highlight.",
      pl: "Szerokość łuków jarzmowych jest kostna. Redukcja nadmiaru tkanki tłuszczowej, kontrola retencji wody i sodu oraz miękkie światło boczne wydobywają naturalny rys kości.",
    },
    photoTip: {
      en: "Add an optional 45° three-quarter photo alongside your front photo — cheekbone projection is easiest to inspect at 3/4.",
      pl: "Dodaj zdjęcie pod kątem 45° (półprofil 3/4) oprócz ujęcia na wprost — wtedy najlepiej widać rzeźbę policzków.",
    },
  },
  {
    id: "skin-texture-clarity",
    term: "Skin texture & soft-tissue clarity",
    plTerm: "Tekstura, jednolitość cery i okolica pod oczami",
    aka: "Skin quality · Under-eye · Soft tissue",
    category: "softMaxing",
    difficulty: "beginner",
    metricIds: [],
    beginnerSummary: {
      en: "Everything landmark geometry cannot measure: skin smoothness, even tone, active blemishes, and under-eye freshness. Rated separately in the Features tab because skincare changes it faster than bone.",
      pl: "Jakość skóry i tkanek miękkich, której nie zmierzy sama geometria punktów: gładkość, jednolitość kolorytu, brak wyprysków i świeżość pod oczami. To najszybciej reagujący element.",
    },
    proDetail: {
      en: "Captures non-geometric soft-tissue aesthetics rated on anchored 0–100 scales in FaceLab's Features tab (skin clarity, tone uniformity, pore/scar texture, dark circles, puffiness). Consistently ranks among the highest-ROI soft-maxing levers in facial attractiveness studies.",
      pl: "Niemetryczne cechy oceniane w zakładce Cechy (czystość cery, jednolitość kolorytu, tekstura, cienie i obrzęki pod oczami). W badaniach atrakcyjności jakość skóry należy do najsilniejszych modyfikowalnych czynników.",
    },
    typicalRange: {
      en: "Target: even tone, minimal active inflammation, hydrated surface",
      pl: "Cel: wyrównany koloryt, brak aktywnych stanów zapalnych, dobre nawodnienie",
    },
    improvesWith: {
      en: "High-impact soft-maxing: daily broad-spectrum SPF, gentle cleanser + moisturizer, evidence-based actives (retinoids/azelaic acid/niacinamide or dermatological care for acne), regular sleep, and hydration.",
      pl: "Wysoki zwrot soft-maxingu: codzienny filtr SPF, łagodne oczyszczanie i nawilżanie, sprawdzone składniki aktywne (retinoidy, kwas azelainowy lub opieka dermatologiczna), sen i nawodnienie.",
    },
    photoTip: {
      en: "Use diffuse natural daylight facing a window with zero beauty filters or flash glare.",
      pl: "Rób zdjęcia w miękkim świetle dziennym przy oknie, bez filtrów upiększających i bez lampy błyskowej.",
    },
  },
  {
    id: "submental-contour",
    term: "Lower-face fat & submental contour",
    plTerm: "Kontur podbródka i tkanka tłuszczowa dolnej twarzy",
    aka: "Cervicomental angle · CMA · Jawline crispness",
    category: "softMaxing",
    difficulty: "beginner",
    metricIds: ["profile.cervicomentalAngle", "profile.submentalShare", "angularity.jawContourAngle"],
    beginnerSummary: {
      en: "How crisp the transition under your chin and along your jawline looks. Excess soft tissue, water retention, or slumped head posture can hide an otherwise solid jawbone.",
      pl: "Wyraźność przejścia pod brodą i wzdłuż linii żuchwy. Nadmiar tkanki tłuszczowej, zatrzymana woda lub wysunięta szyja potrafią ukryć nawet dobrą budowę kości.",
    },
    proDetail: {
      en: "Measured via the cervicomental angle (menton–submental–cervicale, ~90°–115°) and submental segment share. Soft-tissue thickness, hyoid position, and forward cervical posture dominate CMA far more than mandibular bone alone.",
      pl: "Mierzone przez kąt bródkowo-szyjny CMA (menton–submental–cervicale, ~90°–115°) oraz długość odcinka podbródkowego. Tkanka miękka, pozycja kości gnykowej i postawa szyi silnie determinują wynik.",
    },
    typicalRange: {
      en: "Cervicomental angle 90°–115° (defined contour)",
      pl: "Kąt bródkowo-szyjny 90°–115° (wyraźny kontur)",
    },
    improvesWith: {
      en: "Top soft-maxing lever for lower-face definition: sustainable body-fat reduction, potassium-rich hydration and lower sodium to cut bloat, upright cervical posture, and clean neck-line beard trimming.",
      pl: "Kluczowy obszar soft-maxingu: bezpieczna redukcja tkanki tłuszczowej, odpowiednie nawodnienie i ograniczenie nadmiaru sodu, wyprostowana postawa szyi oraz precyzyjna linia zarostu na szyi.",
    },
    photoTip: {
      en: "Stand tall with relaxed shoulders and look straight ahead at eye level — avoid tucking your chin down into your neck.",
      pl: "Stań prosto z rozluźnionymi barkami i patrz przed siebie na wysokości wzroku — nie wciskaj brody w szyję.",
    },
  },
  {
    id: "facial-symmetry",
    term: "Facial symmetry",
    plTerm: "Symetria twarzy",
    aka: "SYM · Bilateral midline deviation",
    category: "harmony",
    difficulty: "beginner",
    metricIds: ["symmetry.overall", "symmetry.eyes", "symmetry.jaw"],
    beginnerSummary: {
      en: "How closely the left and right sides of your face mirror each other across the center line. Every natural human face has subtle asymmetry — tiny differences are completely normal.",
      pl: "Jak blisko lewa i prawa strona twarzy odbijają się względem osi środkowej. Każda naturalna twarz ma drobną asymetrię — niewielkie różnice są w pełni normalne.",
    },
    proDetail: {
      en: "Mean absolute bilateral residual across homologous landmark pairs normalized by bizygomatic width. Even 3–5° of camera yaw or resting expression tilt creates apparent asymmetry that disappears in a properly aligned photo.",
      pl: "Średnie znormalizowane odchylenie par homologicznych punktów względem osi środkowej twarzy. Już 3–5° skrętu głowy lub asymetryczna mimika tworzą pozorną asymetrię pomiarową.",
    },
    typicalRange: {
      en: "Under ~1.2%–2.2% of face width (subtle natural variance)",
      pl: "Poniżej ~1,2%–2,2% szerokości twarzy (naturalna zmienność)",
    },
    improvesWith: {
      en: "Skeletal asymmetry is largely fixed (orthodontic care helps dental/bite alignment). Soft-maxing reduces apparent asymmetry via symmetrical brow grooming, balanced sleep/chewing habits, and relaxing habitual tension.",
      pl: "Asymetria kostna jest w większości stała (ortodoncja pomaga przy zgryzie). Miękkie kroki obejmują równą regulację brwi, unikanie nawykowego jednostronnego zaciskania szczęki i symetryczną mimikę.",
    },
    photoTip: {
      en: "Align both ears evenly in frame and use the browser grid/level so camera roll does not masquerade as asymmetry.",
      pl: "Ustaw głowę tak, aby oboje uszu było widocznych w równym stopniu — unikniesz błędów z przechyłu kadru.",
    },
  },
];

export const PHOTO_PROTOCOL_STEPS: readonly PhotoProtocolStep[] = [
  {
    id: "distance-lens",
    title: {
      en: "1. Step back 1.5 m+ (avoid wide-angle selfies)",
      pl: "1. Odsuń aparat na min. 1,5 m (unikaj szerokiego selfie)",
    },
    body: {
      en: "Place your phone on a shelf or tripod at least 1.5 meters away using the main rear camera (or 2× lens, ~50mm equivalent) with a self-timer.",
      pl: "Postaw telefon na półce lub statywie minimum 1,5 metra od twarzy, użyj tylnego aparatu (najlepiej zoom 2× / ~50 mm) i samowyzwalacza.",
    },
    avoid: {
      en: "Arm's-length front-camera selfies enlarge the nose by 20–30% and artificially narrow cheekbones and jaw width.",
      pl: "Selfie z wyciągniętej ręki powiększa nos o 20–30% oraz sztucznie zwęża kości jarzmowe i żuchwę.",
    },
  },
  {
    id: "front-alignment",
    title: {
      en: "2. Level head & neutral expression (front shot)",
      pl: "2. Prosta głowa i neutralna mimika (ujęcie na wprost)",
    },
    body: {
      en: "Keep the lens at eye height, look straight ahead with relaxed eyes, lips gently closed, and hair tucked behind ears and off the forehead.",
      pl: "Ustaw obiektyw na wysokości oczu, patrz prosto z rozluźnionym wzrokiem, lekko złączonymi wargami i odgarniętymi włosami znad czoła i uszu.",
    },
    avoid: {
      en: "Tilting the chin down/up, squinting, raising eyebrows, or turning slightly to one side — all skew tilt, thirds, and symmetry.",
      pl: "Opadającej lub zadartej brody, mrużenia oczu, unoszenia brwi i lekkiego skrętu głowy — każda z tych rzeczy psuje kąty i symetrię.",
    },
  },
  {
    id: "side-profile",
    title: {
      en: "3. True 90° side profile",
      pl: "3. Czysty profil boczny 90°",
    },
    body: {
      en: "Turn your whole body 90° sideways to the camera, stand upright with relaxed shoulders, and look at an eye-level spot straight ahead.",
      pl: "Ustaw ciało pod kątem 90° do obiektywu, wyprostuj sylwetkę z luźnymi barkami i patrz przed siebie na wysokości wzroku.",
    },
    avoid: {
      en: "75° angled profiles, jutting the chin forward, or slouching the neck — true side metrics need a pure perpendicular silhouette.",
      pl: "Profilu pod kątem 75°, wysuwania żuchwy do przodu i garbienia szyi — metryki boczne wymagają pełnego profilu 90°.",
    },
  },
  {
    id: "lighting",
    title: {
      en: "4. Repeatable, even natural lighting",
      pl: "4. Powtarzalne, miękkie światło dzienne",
    },
    body: {
      en: "Face a bright window indoors or stand in open shade outdoors so skin tone, under-eye contours, and jawline edges remain honest and consistent across dates.",
      pl: "Stań przodem do jasnego okna lub w równym cieniu na zewnątrz — dzięki temu tekstura skóry i linia żuchwy będą porównywalne między sesjami.",
    },
    avoid: {
      en: "Harsh overhead bathroom bulbs, direct camera flash, or strong side shadows that exaggerate dark circles or fake jawline depth.",
      pl: "Ostrego światła sufitowego w łazience, lampy błyskowej i głębokich cieni, które sztucznie tworzą lub pogłębiają cienie pod oczami.",
    },
  },
];

const normalizeSearchText = (value: string): string =>
  value
    .toLowerCase()
    .replace(/ł/g, "l")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "");

export function searchGlossary(
  entries: readonly GlossaryEntry[],
  query = "",
  category: GlossaryCategoryFilter = "all",
  level: GlossaryLevelFilter = "all",
): GlossaryEntry[] {
  const q = normalizeSearchText(query.trim());
  return entries.filter((entry) => {
    if (category !== "all" && entry.category !== category) return false;
    if (level !== "all" && entry.difficulty !== level) return false;
    if (!q) return true;
    const haystack = normalizeSearchText(
      [
        entry.id,
        entry.term,
        entry.plTerm,
        entry.aka ?? "",
        entry.beginnerSummary.en,
        entry.beginnerSummary.pl,
        entry.proDetail.en,
        entry.proDetail.pl,
        entry.improvesWith.en,
        entry.improvesWith.pl,
        entry.metricIds.join(" "),
      ].join(" "),
    );
    return haystack.includes(q);
  });
}
