# Czy detektor radzi sobie ze zdjęciem z profilu?

Nie wiemy. Detektor w aplikacji (MediaPipe FaceLandmarker) jest wytrenowany na twarzach z przodu. Na prawdziwym
profilu może nie znaleźć twarzy albo położyć punkty drugiej strony głowy na pierwszej. Kontener, w którym powstał
kod profilu, nie pobiera modelu, więc tego nie sprawdziłem. Dlatego aplikacja przy zdjęciu z profilu **nie** ustawia
punktów automatycznie, tylko prowadzi przez ręczne ustawienie 17 punktów (rysunek głowy pokazuje, gdzie jest następny).

## Jak to sprawdzić u siebie

1. Zrób folder `datasets/profile` w repozytorium (git go ignoruje) i wrzuć tam kilka zdjęć z profilu, najlepiej 20 lub
   więcej, różnych osób, w jednym formacie (`.jpg`, `.jpeg`, `.png`). Zdjęcia nie trafiają do repozytorium ani nigdzie
   z komputera.
2. Uruchom `pnpm eval:profile`. Przy pierwszym razie skrypt pobierze model detektora (tak samo jak `pnpm eval:london`).
   Inny folder: zmienna `FACELAB_PROFILE_DIR` w `.env.local`.
3. Wynik jest w `apps/web/e2e/.artifacts/profile/`: `summary.md` (ile zdjęć miało twarz, ile z 17 punktów detektor
   umieścił, krótki werdykt) i `detection.csv` (po wierszu na zdjęcie, bez nazw plików i bez obrazów).

Prześlij `summary.md`. Jeśli większość zdjęć ma komplet punktów, dodam automatyczne ustawianie jako pierwszą propozycję
do poprawienia. Jeśli nie, zostaje prowadzone ustawianie ręczne.
