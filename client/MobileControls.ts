export type TiltSensitivity = 'low' | 'medium' | 'high';

export interface MobileControlSettings {
  tiltEnabled: boolean;
  tiltSensitivity: TiltSensitivity;
  tiltInvert: boolean;
}

const STORAGE_TILT_ENABLED = 'achtung_fp_tilt_enabled';
const STORAGE_TILT_SENS = 'achtung_fp_tilt_sens';
const STORAGE_TILT_INVERT = 'achtung_fp_tilt_invert';

const DEADZONE_DEGREES: Record<TiltSensitivity, number> = {
  low: 17,
  medium: 11,
  high: 7
};

interface DeviceOrientationConstructorWithPermission {
  requestPermission?: () => Promise<'granted' | 'denied'>;
}

interface ScreenOrientationWithLock {
  angle?: number;
  lock?: (orientation: 'landscape' | 'landscape-primary' | 'landscape-secondary' | 'any') => Promise<void>;
  unlock?: () => void;
}

export class MobileControls {
  private settings: MobileControlSettings;
  private leftTouches = new Set<number>();
  private rightTouches = new Set<number>();
  private jumpTouches = new Set<number>();

  private leftEl: HTMLElement | null = null;
  private rightEl: HTMLElement | null = null;
  private jumpEl: HTMLElement | null = null;

  private tiltLeft = false;
  private tiltRight = false;
  private currentTiltDeg = 0;
  private orientationListenerAttached = false;

  onInputChange?: () => void;
  onTiltVisual?: (deg: number, threshold: number, left: boolean, right: boolean) => void;
  onFullscreenChange?: (isFs: boolean) => void;

  constructor() {
    const savedSens = localStorage.getItem(STORAGE_TILT_SENS);
    const tiltSensitivity: TiltSensitivity =
      savedSens === 'low' || savedSens === 'medium' || savedSens === 'high' ? savedSens : 'medium';

    this.settings = {
      tiltEnabled: localStorage.getItem(STORAGE_TILT_ENABLED) === '1',
      tiltSensitivity,
      tiltInvert: localStorage.getItem(STORAGE_TILT_INVERT) === '1'
    };

    const fsHandler = () => {
      this.onFullscreenChange?.(this.isFullscreen());
    };
    document.addEventListener('fullscreenchange', fsHandler);
    document.addEventListener('webkitfullscreenchange', fsHandler);

    window.addEventListener('blur', () => this.clearAllTouches());
    document.addEventListener('visibilitychange', () => {
      if (document.hidden) this.clearAllTouches();
    });

    // If user previously enabled tilt and no iOS permission gate blocks it, attach silently
    if (this.settings.tiltEnabled) {
      const devOr = (window as unknown as { DeviceOrientationEvent?: DeviceOrientationConstructorWithPermission })
        .DeviceOrientationEvent;
      if (devOr && typeof devOr.requestPermission !== 'function') {
        this.attachOrientationListener();
      } else {
        // iOS requires a fresh gesture to re-request permission if needed
        this.settings.tiltEnabled = false;
      }
    }
  }

  getSettings(): MobileControlSettings {
    return { ...this.settings };
  }

  getThresholdDeg(): number {
    return DEADZONE_DEGREES[this.settings.tiltSensitivity];
  }

  setSensitivity(sens: TiltSensitivity): void {
    this.settings.tiltSensitivity = sens;
    localStorage.setItem(STORAGE_TILT_SENS, sens);
    this.recalculateTiltStates(this.currentTiltDeg);
  }

  setInvert(invert: boolean): void {
    this.settings.tiltInvert = invert;
    localStorage.setItem(STORAGE_TILT_INVERT, invert ? '1' : '0');
  }

  isFullscreen(): boolean {
    const doc = document as Document & { webkitFullscreenElement?: Element | null };
    return Boolean(document.fullscreenElement || doc.webkitFullscreenElement);
  }

  async toggleFullscreen(): Promise<boolean> {
    const doc = document as Document & {
      webkitFullscreenElement?: Element | null;
      webkitExitFullscreen?: () => Promise<void> | void;
    };
    const root = document.documentElement as HTMLElement & {
      webkitRequestFullscreen?: () => Promise<void> | void;
    };

    if (this.isFullscreen()) {
      try {
        if (document.exitFullscreen) {
          await document.exitFullscreen();
        } else if (doc.webkitExitFullscreen) {
          await doc.webkitExitFullscreen();
        }
      } catch {
        // Ignore
      }
      try {
        const ori = screen.orientation as unknown as ScreenOrientationWithLock | undefined;
        ori?.unlock?.();
      } catch {
        // Ignore
      }
      return false;
    }

    try {
      if (root.requestFullscreen) {
        await root.requestFullscreen();
      } else if (root.webkitRequestFullscreen) {
        await root.webkitRequestFullscreen();
      }
    } catch {
      return false;
    }

    try {
      const ori = screen.orientation as unknown as ScreenOrientationWithLock | undefined;
      await ori?.lock?.('landscape');
    } catch {
      // Orientation lock unsupported on iOS Safari / desktop — ignore gracefully
    }
    return this.isFullscreen();
  }

  async setTiltEnabled(enabled: boolean): Promise<{ ok: boolean; error?: string }> {
    if (!enabled) {
      this.settings.tiltEnabled = false;
      localStorage.setItem(STORAGE_TILT_ENABLED, '0');
      this.detachOrientationListener();
      this.tiltLeft = false;
      this.tiltRight = false;
      this.currentTiltDeg = 0;
      this.onTiltVisual?.(0, this.getThresholdDeg(), false, false);
      this.onInputChange?.();
      return { ok: true };
    }

    const devOr = (window as unknown as { DeviceOrientationEvent?: DeviceOrientationConstructorWithPermission })
      .DeviceOrientationEvent;
    if (!devOr) {
      return { ok: false, error: 'Twoja przeglądarka lub urządzenie nie obsługuje czujnika przechyłu.' };
    }

    if (typeof devOr.requestPermission === 'function') {
      try {
        const res = await devOr.requestPermission();
        if (res !== 'granted') {
          return { ok: false, error: 'Brak zgody na dostęp do czujnika przechyłu.' };
        }
      } catch {
        return { ok: false, error: 'Nie udało się uzyskać dostępu do czujnika (wymagany HTTPS).' };
      }
    }

    this.settings.tiltEnabled = true;
    localStorage.setItem(STORAGE_TILT_ENABLED, '1');
    this.attachOrientationListener();
    return { ok: true };
  }

  private attachOrientationListener(): void {
    if (this.orientationListenerAttached) return;
    window.addEventListener('deviceorientation', this.handleOrientation);
    this.orientationListenerAttached = true;
  }

  private detachOrientationListener(): void {
    if (!this.orientationListenerAttached) return;
    window.removeEventListener('deviceorientation', this.handleOrientation);
    this.orientationListenerAttached = false;
  }

  private handleOrientation = (ev: DeviceOrientationEvent): void => {
    if (!this.settings.tiltEnabled) return;
    const beta = ev.beta;
    const gamma = ev.gamma;
    if (beta === null && gamma === null) return;

    const g = gamma ?? 0;
    const b = beta ?? 0;
    const ori = screen.orientation as unknown as ScreenOrientationWithLock | undefined;
    const rawAngle = ori?.angle ?? (window as unknown as { orientation?: number }).orientation ?? 0;
    const screenAngle = ((rawAngle % 360) + 360) % 360;

    let deg = g;
    if (screenAngle === 90) deg = b;
    else if (screenAngle === 270) deg = -b;
    else if (screenAngle === 180) deg = -g;

    if (this.settings.tiltInvert) {
      deg = -deg;
    }

    this.currentTiltDeg = deg;
    this.recalculateTiltStates(deg);
  };

  private recalculateTiltStates(deg: number): void {
    const threshold = this.getThresholdDeg();
    const release = threshold * 0.78;

    const nextLeft = this.tiltLeft ? deg < -release : deg < -threshold;
    const nextRight = this.tiltRight ? deg > release : deg > threshold;

    const changed = nextLeft !== this.tiltLeft || nextRight !== this.tiltRight;
    this.tiltLeft = nextLeft;
    this.tiltRight = nextRight;

    this.onTiltVisual?.(deg, threshold, this.tiltLeft, this.tiltRight);
    if (changed) {
      this.onInputChange?.();
    }
  }

  getTiltState(): { left: boolean; right: boolean; deg: number; threshold: number } {
    return {
      left: this.tiltLeft,
      right: this.tiltRight,
      deg: this.currentTiltDeg,
      threshold: this.getThresholdDeg()
    };
  }

  attachTouchZones(leftEl: HTMLElement, rightEl: HTMLElement, jumpEl: HTMLElement): void {
    this.leftEl = leftEl;
    this.rightEl = rightEl;
    this.jumpEl = jumpEl;

    const bindZone = (el: HTMLElement, set: Set<number>) => {
      const onStart = (e: TouchEvent) => {
        e.preventDefault();
        for (let i = 0; i < e.changedTouches.length; i++) {
          set.add(e.changedTouches[i].identifier);
        }
        this.syncZoneClasses();
        this.onInputChange?.();
      };

      const onEnd = (e: TouchEvent) => {
        e.preventDefault();
        for (let i = 0; i < e.changedTouches.length; i++) {
          set.delete(e.changedTouches[i].identifier);
        }
        this.syncZoneClasses();
        this.onInputChange?.();
      };

      el.addEventListener('touchstart', onStart, { passive: false });
      el.addEventListener('touchend', onEnd, { passive: false });
      el.addEventListener('touchcancel', onEnd, { passive: false });
    };

    bindZone(leftEl, this.leftTouches);
    bindZone(rightEl, this.rightTouches);
    bindZone(jumpEl, this.jumpTouches);
  }

  private clearAllTouches(): void {
    if (this.leftTouches.size === 0 && this.rightTouches.size === 0 && this.jumpTouches.size === 0) return;
    this.leftTouches.clear();
    this.rightTouches.clear();
    this.jumpTouches.clear();
    this.syncZoneClasses();
    this.onInputChange?.();
  }

  private syncZoneClasses(): void {
    this.leftEl?.classList.toggle('active', this.leftTouches.size > 0);
    this.rightEl?.classList.toggle('active', this.rightTouches.size > 0);
    this.jumpEl?.classList.toggle('active', this.jumpTouches.size > 0);
  }

  getCombinedMobileInput(): { left: boolean; right: boolean; jump: boolean } {
    const touchLeft = this.leftTouches.size > 0;
    const touchRight = this.rightTouches.size > 0;
    const touchJump = this.jumpTouches.size > 0;

    if (touchLeft || touchRight) {
      return { left: touchLeft, right: touchRight, jump: touchJump };
    }
    if (this.settings.tiltEnabled) {
      return { left: this.tiltLeft, right: this.tiltRight, jump: touchJump };
    }
    return { left: false, right: false, jump: touchJump };
  }
}
