# ACHTUNG! FP — Pierwszoosobowy Multiplayer Online 3D

Nowoczesna, pierwszoosobowa (FPP) gra multiplayer 3D inspirowana klasykiem **Achtung, die Kurve!** (Curve Fever), z pełnym zestawem 19 supermocy, botami AI, pokojami online, minimapą taktyczną i proceduralnym dźwiękiem Web Audio.

## Uruchomienie

### Szybki start (Windows)
Kliknij dwukrotnie `uruchom.bat` lub uruchom w terminalu:

```powershell
cd achtung-fp
npm install
npm run build
npm start
```

Gra będzie dostępna pod adresem `http://localhost:3000`.

### Tryb deweloperski
W dwóch osobnych terminalach:
```powershell
npm run dev:server
npm run dev:client
```

### Gra online / LAN
1. Uruchom serwer (`npm start`) na wybranym hoście lub VPS (domyślnie port `3000`, można zmienić zmienną `PORT`).
2. Stwórz pokój w grze i kliknij **Kopiuj Link Zaproszenia** (`/?room=KOD`), a następnie wyślij znajomym.

## Sterowanie
- **Komputer:** **A / D** lub **← / →** (skręt), **SPACJA / W / ↑** (skok), **V** (kamera), **Q / E** (obserwowanie), **M** (wyciszenie)
- **Telefon / Tablet:**
  - Przycisk **⛶ Pełny Ekran (Poziomo)** włącza pełny ekran i automatycznie blokuje orientację poziomą (tam gdzie przeglądarka na to pozwala).
  - **Dotyk lewej / prawej połowy ekranu**: skręt w lewo / prawo; przycisk **🦘** w prawym dolnym rogu: skok.
  - **Sterowanie przechyłem telefonu (opcjonalne)**: włącz w menu **📱 Sterowanie Telefonem** (czułość i odwrócenie kierunku konfigurowalne; na iOS/Android wymagane połączenie HTTPS, np. Cloudflare Tunnel lub Render).

## Wszystkie 19 Supermocy

### Zielone (Dla Ciebie)
1. **Turbo** — +55% prędkości (5s)
2. **Żółw** — -40% prędkości dla precyzji (6s)
3. **Igła** — 50% cieńsza linia i hitbox (7s)
4. **Duch** — brak śladu i przenikanie przez linie oraz ściany (4.5s)
5. **Kąty 90°** — ostre skręty pod kątem prostym (7s)
6. **Skok (SPACJA)** — +1 ładunek skoku (max 3), pozwala przeskakiwać nad ścianami w 3D
7. **Plazmowy Przecinak** — niszczysz ślady przy kontakcie zamiast ginąć (4.2s)

### Czerwone (Dla Wrogów)
8. **Turbo Wrogów** — wrogowie przyspieszają o +55% (5s)
9. **Spowolnienie Wrogów** — wrogowie zwalniają o -40% (6s)
10. **Grube Ściany Wrogów** — wrogowie stają się 2.2x grubsi (6s)
11. **Odwrócone Sterowanie** — zamienia lewo/prawo u przeciwników (5.5s)
12. **Kąty 90° Wrogów** — wymusza skręty 90° u przeciwników (6s)
13. **Zamiana Miejsc** — zamiana pozycji z losowym żywym graczem (+0.75s ochrony)
14. **Ciemna Mgła** — ogranicza widoczność wrogów w FPP i zakłóca ich minimapę (4.5s)

### Niebieskie / Złote (Globalne)
15. **Czysta Plansza** — natychmiast usuwa wszystkie ślady na arenie
16. **Portale Ścienne** — ściany areny przenoszą na przeciwną stronę (10s)
17. **Deszcz Mocy** — natychmiast pojawia 4 dodatkowe supermoce na arenie
18. **Brak Przerw** — wyłącza losowe przerwy w śladach wszystkich graczy (7s)
19. **Szwajcarski Ser** — wszyscy zostawiają częste, szerokie przerwy w liniach (7s)
