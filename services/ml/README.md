# services/ml

Skrypty Pythona do kalibracji. Wynik to zwykły plik JSON, który czyta `packages/domain` – produkt nie potrzebuje Pythona do działania.

```bash
pip install -r requirements.txt
# cechy z London Set: pnpm eval:london  (patrz apps/web/e2e/README.md)
python fit_calibration.py ../../apps/web/e2e/.artifacts/london/features.csv \
  ../../packages/domain/src/scoring/calibration-london.json
python -m pytest tests
```

Co robi `fit_calibration.py`: regresja grzbietowa (ridge) z wynikami regionów i płcią → średnia ocena ludzi (1–7), 20× powtarzana 5-krotna walidacja krzyżowa. Zapisuje wagi, błąd typowy (RMSE z walidacji) i korelację z walidacji.
