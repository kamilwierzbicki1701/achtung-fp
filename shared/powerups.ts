export type PowerUpCategory = 'self' | 'others' | 'global';

export type PowerUpType =
  | 'speed_self'
  | 'slow_self'
  | 'thin_self'
  | 'ghost_self'
  | 'square_self'
  | 'jump_self'
  | 'eraser_self'
  | 'speed_others'
  | 'slow_others'
  | 'thick_others'
  | 'reverse_others'
  | 'square_others'
  | 'swap_positions'
  | 'blind_others'
  | 'clear_all'
  | 'no_walls'
  | 'more_powerups'
  | 'no_gaps'
  | 'cheese_all';

export interface PowerUpDefinition {
  id: PowerUpType;
  namePl: string;
  shortPl: string;
  descPl: string;
  category: PowerUpCategory;
  durationSec: number;
  icon: string;
  auraColor: string;
}

export const CATEGORY_COLORS: Record<PowerUpCategory, string> = {
  self: '#22ff88',
  others: '#ff3355',
  global: '#33b5ff'
};

export const POWERUP_LIST: PowerUpDefinition[] = [
  // SELF (7)
  {
    id: 'speed_self',
    namePl: 'Turbo',
    shortPl: 'TURBO',
    descPl: '+55% prędkości poruszania się dla Ciebie (5s).',
    category: 'self',
    durationSec: 5,
    icon: '⚡',
    auraColor: '#22ff88'
  },
  {
    id: 'slow_self',
    namePl: 'Żółw',
    shortPl: 'ŻÓŁW',
    descPl: '-40% prędkości dla precyzyjnych manewrów w ciasnych miejscach (6s).',
    category: 'self',
    durationSec: 6,
    icon: '🐢',
    auraColor: '#22ff88'
  },
  {
    id: 'thin_self',
    namePl: 'Igła',
    shortPl: 'IGŁA',
    descPl: 'Twoja linia i hitbox są o 50% cieńsze (7s).',
    category: 'self',
    durationSec: 7,
    icon: '📍',
    auraColor: '#22ff88'
  },
  {
    id: 'ghost_self',
    namePl: 'Duch',
    shortPl: 'DUCH',
    descPl: 'Nie zostawiasz śladu i przenikasz przez wszystkie linie oraz ściany (4.5s).',
    category: 'self',
    durationSec: 4.5,
    icon: '👻',
    auraColor: '#22ff88'
  },
  {
    id: 'square_self',
    namePl: 'Kąty 90°',
    shortPl: '90°',
    descPl: 'Ostre, natychmiastowe skręty dokładnie pod kątem prostym (7s).',
    category: 'self',
    durationSec: 7,
    icon: '📐',
    auraColor: '#22ff88'
  },
  {
    id: 'jump_self',
    namePl: 'Skok (SPACJA)',
    shortPl: 'SKOK',
    descPl: 'Dodaje +1 ładunek skoku (max 3). Wciśnij SPACJĘ, aby przeskoczyć nad ścianami w 3D!',
    category: 'self',
    durationSec: 0,
    icon: '🦘',
    auraColor: '#22ff88'
  },
  {
    id: 'eraser_self',
    namePl: 'Plazmowy Przecinak',
    shortPl: 'PRZECINAK',
    descPl: 'Niszczysz ściany i ślady wrogów przy kontakcie zamiast ginąć (4.2s).',
    category: 'self',
    durationSec: 4.2,
    icon: '🔥',
    auraColor: '#22ff88'
  },

  // OTHERS (7)
  {
    id: 'speed_others',
    namePl: 'Turbo Wrogów',
    shortPl: 'WROG. +SPD',
    descPl: 'Wszyscy przeciwnicy przyspieszają o +55% (5s).',
    category: 'others',
    durationSec: 5,
    icon: '🚀',
    auraColor: '#ff3355'
  },
  {
    id: 'slow_others',
    namePl: 'Spowolnienie Wrogów',
    shortPl: 'WROG. -SPD',
    descPl: 'Wszyscy przeciwnicy zwalniają o -40% (6s).',
    category: 'others',
    durationSec: 6,
    icon: '🐌',
    auraColor: '#ff3355'
  },
  {
    id: 'thick_others',
    namePl: 'Grube Ściany Wrogów',
    shortPl: 'GRUBOŚĆ',
    descPl: 'Przeciwnicy stają się 2.2x grubsi i trudniej im się zmieścić (6s).',
    category: 'others',
    durationSec: 6,
    icon: '🧱',
    auraColor: '#ff3355'
  },
  {
    id: 'reverse_others',
    namePl: 'Odwrócone Sterowanie',
    shortPl: 'ODWRÓT',
    descPl: 'Zamienia lewo i prawo u wszystkich przeciwników (5.5s).',
    category: 'others',
    durationSec: 5.5,
    icon: '🔄',
    auraColor: '#ff3355'
  },
  {
    id: 'square_others',
    namePl: 'Kąty 90° Wrogów',
    shortPl: 'WROG. 90°',
    descPl: 'Wymusza skręty pod kątem 90° u wszystkich wrogów (6s).',
    category: 'others',
    durationSec: 6,
    icon: '🔀',
    auraColor: '#ff3355'
  },
  {
    id: 'swap_positions',
    namePl: 'Zamiana Miejsc',
    shortPl: 'ZAMIANA',
    descPl: 'Natychmiast zamienia Twoją pozycję i kierunek z losowym żywym wrogiem (+0.75s ochrony).',
    category: 'others',
    durationSec: 0,
    icon: '🌀',
    auraColor: '#ff3355'
  },
  {
    id: 'blind_others',
    namePl: 'Ciemna Mgła',
    shortPl: 'MGŁA',
    descPl: 'Gęsta mgła ogranicza widoczność wrogów w FPP i zakłóca ich minimapę (4.5s).',
    category: 'others',
    durationSec: 4.5,
    icon: '🌫️',
    auraColor: '#ff3355'
  },

  // GLOBAL (5)
  {
    id: 'clear_all',
    namePl: 'Czysta Plansza',
    shortPl: 'CZYSTO',
    descPl: 'Natychmiast kasuje wszystkie dotychczasowe ślady na całej arenie!',
    category: 'global',
    durationSec: 0,
    icon: '🧹',
    auraColor: '#ffcc22'
  },
  {
    id: 'no_walls',
    namePl: 'Portale Ścienne',
    shortPl: 'PORTALE',
    descPl: 'Ściany areny stają się portalami — przejeżdżasz na drugą stronę (10s).',
    category: 'global',
    durationSec: 10,
    icon: '🌌',
    auraColor: '#33b5ff'
  },
  {
    id: 'more_powerups',
    namePl: 'Deszcz Mocy',
    shortPl: 'DESZCZ',
    descPl: 'Natychmiast pojawia 4 dodatkowe losowe supermoce na arenie!',
    category: 'global',
    durationSec: 0,
    icon: '✨',
    auraColor: '#ffcc22'
  },
  {
    id: 'no_gaps',
    namePl: 'Brak Przerw',
    shortPl: 'CIĄGŁA',
    descPl: 'Wyłącza losowe przerwy w śladach u wszystkich graczy (7s).',
    category: 'global',
    durationSec: 7,
    icon: '➖',
    auraColor: '#33b5ff'
  },
  {
    id: 'cheese_all',
    namePl: 'Szwajcarski Ser',
    shortPl: 'SER',
    descPl: 'Wszyscy gracze zostawiają częste, ogromne przerwy w liniach (7s).',
    category: 'global',
    durationSec: 7,
    icon: '🧀',
    auraColor: '#ffcc22'
  }
];

export const POWERUP_MAP: Record<PowerUpType, PowerUpDefinition> = POWERUP_LIST.reduce(
  (acc, item) => {
    acc[item.id] = item;
    return acc;
  },
  {} as Record<PowerUpType, PowerUpDefinition>
);
