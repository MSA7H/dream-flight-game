import { InputState } from '../types';

export class InputManager {
  private keys = new Set<string>();
  private lookDeltaX = 0;
  private lookDeltaY = 0;

  private pendingCameraToggle = false;
  private pendingZipperToggle = false;
  private pendingFlyToggle = false;
  private pendingMoodToggle = false;

  // Touch virtual joystick & multi-touch action state
  private joyX = 0;
  private joyY = 0;
  private touchSprint = false;
  private touchAscend = false;
  private touchDescend = false;

  private isMouseDragging = false;
  private lastPointerX = 0;
  private lastPointerY = 0;
  private lookTouchId: number | null = null;
  private joyTouchId: number | null = null;
  private activeButtonTouchIds = new Set<number>();

  constructor(canvas: HTMLCanvasElement) {
    // Flag touch-capable devices cleanly so mobile UI displays reliably in Android WebView & tablets
    const isTouchCapable =
      'ontouchstart' in window ||
      navigator.maxTouchPoints > 0 ||
      window.matchMedia('(pointer: coarse)').matches;
    if (isTouchCapable) {
      document.body.classList.add('is-touch');
    }

    this.bindKeyboard();
    this.bindPointerLook(canvas);
    this.bindTouchUI();
  }

  private bindKeyboard(): void {
    window.addEventListener('keydown', (e) => {
      if (['Space', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(e.code)) {
        e.preventDefault();
      }
      if (!e.repeat && !this.keys.has(e.code)) {
        if (e.code === 'KeyV') this.pendingCameraToggle = true;
        if (e.code === 'KeyZ' || e.code === 'KeyF') this.pendingZipperToggle = true;
        if (e.code === 'Space') this.pendingFlyToggle = true;
        if (e.code === 'KeyM') this.pendingMoodToggle = true;
      }
      this.keys.add(e.code);
    });

    window.addEventListener('keyup', (e) => {
      this.keys.delete(e.code);
    });

    window.addEventListener('blur', () => {
      this.keys.clear();
      this.touchSprint = false;
      this.touchAscend = false;
      this.touchDescend = false;
    });
  }

  private bindPointerLook(canvas: HTMLCanvasElement): void {
    canvas.addEventListener('mousedown', (e) => {
      this.isMouseDragging = true;
      this.lastPointerX = e.clientX;
      this.lastPointerY = e.clientY;
    });

    window.addEventListener('mouseup', () => {
      this.isMouseDragging = false;
    });

    window.addEventListener('mousemove', (e) => {
      if (document.pointerLockElement === canvas) {
        this.lookDeltaX += e.movementX * 0.0028;
        this.lookDeltaY += e.movementY * 0.0024;
      } else if (this.isMouseDragging) {
        const dx = e.clientX - this.lastPointerX;
        const dy = e.clientY - this.lastPointerY;
        this.lastPointerX = e.clientX;
        this.lastPointerY = e.clientY;
        this.lookDeltaX += dx * 0.0046;
        this.lookDeltaY += dy * 0.0038;
      }
    });

    // Multi-touch camera drag directly on the canvas (never interferes with joystick or action buttons!)
    canvas.addEventListener(
      'touchstart',
      (e) => {
        document.body.classList.add('is-touch');
        for (let i = 0; i < e.changedTouches.length; i++) {
          const t = e.changedTouches[i];
          if (
            this.lookTouchId === null &&
            t.identifier !== this.joyTouchId &&
            !this.activeButtonTouchIds.has(t.identifier)
          ) {
            this.lookTouchId = t.identifier;
            this.lastPointerX = t.clientX;
            this.lastPointerY = t.clientY;
          }
        }
      },
      { passive: true }
    );

    canvas.addEventListener(
      'touchmove',
      (e) => {
        for (let i = 0; i < e.changedTouches.length; i++) {
          const t = e.changedTouches[i];
          if (t.identifier === this.lookTouchId) {
            const dx = t.clientX - this.lastPointerX;
            const dy = t.clientY - this.lastPointerY;
            this.lastPointerX = t.clientX;
            this.lastPointerY = t.clientY;
            this.lookDeltaX += dx * 0.0056;
            this.lookDeltaY += dy * 0.0044;
          }
        }
      },
      { passive: true }
    );

    const endLookTouch = (e: TouchEvent) => {
      for (let i = 0; i < e.changedTouches.length; i++) {
        if (e.changedTouches[i].identifier === this.lookTouchId) {
          this.lookTouchId = null;
        }
      }
    };
    canvas.addEventListener('touchend', endLookTouch, { passive: true });
    canvas.addEventListener('touchcancel', endLookTouch, { passive: true });
  }

  private bindTouchUI(): void {
    // 1. Left-Thumb Analog Virtual Joystick (supports full multi-touch tracking by Touch.identifier!)
    const zone = document.getElementById('joystick-zone');
    const knob = document.getElementById('joystick-knob');
    if (zone && knob) {
      const maxR = 40;
      let joyCx = 0;
      let joyCy = 0;
      const cacheStickCenter = () => {
        const rect = zone.getBoundingClientRect();
        joyCx = rect.left + rect.width / 2;
        joyCy = rect.top + rect.height / 2;
      };
      const updateStick = (clientX: number, clientY: number) => {
        let dx = clientX - joyCx;
        let dy = clientY - joyCy;
        const dist = Math.hypot(dx, dy);
        if (dist > maxR) {
          dx = (dx / dist) * maxR;
          dy = (dy / dist) * maxR;
        }
        knob.style.transform = `translate3d(${dx}px, ${dy}px, 0)`;
        this.joyX = dx / maxR;
        this.joyY = -dy / maxR;
      };

      zone.addEventListener(
        'touchstart',
        (e) => {
          e.preventDefault();
          e.stopPropagation();
          if (this.joyTouchId !== null) return;
          const t = e.changedTouches[0];
          this.joyTouchId = t.identifier;
          cacheStickCenter();
          updateStick(t.clientX, t.clientY);
        },
        { passive: false }
      );
      zone.addEventListener(
        'touchmove',
        (e) => {
          e.preventDefault();
          e.stopPropagation();
          for (let i = 0; i < e.changedTouches.length; i++) {
            const t = e.changedTouches[i];
            if (t.identifier === this.joyTouchId) {
              updateStick(t.clientX, t.clientY);
            }
          }
        },
        { passive: false }
      );
      const resetStick = (e: TouchEvent) => {
        for (let i = 0; i < e.changedTouches.length; i++) {
          if (e.changedTouches[i].identifier === this.joyTouchId) {
            this.joyTouchId = null;
            this.joyX = 0;
            this.joyY = 0;
            knob.style.transform = 'translate3d(0px, 0px, 0)';
          }
        }
      };
      zone.addEventListener('touchend', resetStick, { passive: true });
      zone.addEventListener('touchcancel', resetStick, { passive: true });
    }

    // 2. Right-Thumb Multi-Touch Action Buttons (Pointer-isolated per touch ID, zero double-fires!)
    const bindHoldBtn = (id: string, onChange: (down: boolean) => void, onTap?: () => void) => {
      const btn = document.getElementById(id);
      if (!btn) return;
      let activeTouchId: number | null = null;
      let mouseDown = false;

      btn.addEventListener(
        'touchstart',
        (e) => {
          e.preventDefault();
          e.stopPropagation();
          const t = e.changedTouches[0];
          if (activeTouchId !== null) return;
          activeTouchId = t.identifier;
          this.activeButtonTouchIds.add(t.identifier);
          btn.classList.add('active');
          onChange(true);
          onTap?.();
        },
        { passive: false }
      );

      const endTouch = (e: TouchEvent) => {
        for (let i = 0; i < e.changedTouches.length; i++) {
          const idOut = e.changedTouches[i].identifier;
          if (idOut === activeTouchId) {
            activeTouchId = null;
            this.activeButtonTouchIds.delete(idOut);
            btn.classList.remove('active');
            onChange(false);
          }
        }
      };
      btn.addEventListener('touchend', endTouch, { passive: true });
      btn.addEventListener('touchcancel', endTouch, { passive: true });

      // Desktop mouse test fallback (only fires when no touch is active)
      btn.addEventListener('mousedown', (e) => {
        if (activeTouchId !== null) return;
        e.preventDefault();
        e.stopPropagation();
        mouseDown = true;
        btn.classList.add('active');
        onChange(true);
        onTap?.();
      });
      const endMouse = () => {
        if (!mouseDown) return;
        mouseDown = false;
        btn.classList.remove('active');
        onChange(false);
      };
      btn.addEventListener('mouseup', endMouse);
      btn.addEventListener('mouseleave', endMouse);
    };

    // Zipper tap button (supports both touch & click with zero duplicate fire)
    const zipBtn = document.getElementById('touch-zip');
    if (zipBtn) {
      let handledTouch = false;
      zipBtn.addEventListener(
        'touchstart',
        (e) => {
          e.preventDefault();
          e.stopPropagation();
          handledTouch = true;
          zipBtn.classList.add('active');
          this.pendingZipperToggle = true;
        },
        { passive: false }
      );
      const clearZipActive = () => {
        zipBtn.classList.remove('active');
        window.setTimeout(() => {
          handledTouch = false;
        }, 250);
      };
      zipBtn.addEventListener('touchend', clearZipActive, { passive: true });
      zipBtn.addEventListener('touchcancel', clearZipActive, { passive: true });
      zipBtn.addEventListener('click', (e) => {
        if (handledTouch) return;
        e.stopPropagation();
        this.pendingZipperToggle = true;
      });
    }

    bindHoldBtn('touch-skate', (d) => {
      this.touchSprint = d;
    });
    bindHoldBtn(
      'touch-fly',
      (d) => {
        this.touchAscend = d;
      },
      () => {
        this.pendingFlyToggle = true;
      }
    );
    bindHoldBtn('touch-descend', (d) => {
      this.touchDescend = d;
    });
  }

  public triggerCameraToggle(): void {
    this.pendingCameraToggle = true;
  }

  public triggerMoodToggle(): void {
    this.pendingMoodToggle = true;
  }

  public sample(): InputState {
    let forward = 0;
    let right = 0;

    if (this.keys.has('KeyW') || this.keys.has('ArrowUp')) forward += 1;
    if (this.keys.has('KeyS') || this.keys.has('ArrowDown')) forward -= 1;
    if (this.keys.has('KeyD') || this.keys.has('ArrowRight')) right += 1;
    if (this.keys.has('KeyA') || this.keys.has('ArrowLeft')) right -= 1;

    if (Math.abs(this.joyY) > 0.08) forward = this.joyY;
    if (Math.abs(this.joyX) > 0.08) right = this.joyX;

    // On mobile joystick: pushing the stick past 85% automatically engages Sprint -> Dream-Skating
    // so you can skate effortlessly one-handed while using your right thumb for camera & flight!
    const joyFullForward = this.joyY > 0.85;

    const state: InputState = {
      forward: Math.max(-1, Math.min(1, forward)),
      right: Math.max(-1, Math.min(1, right)),
      sprint:
        this.keys.has('ShiftLeft') ||
        this.keys.has('ShiftRight') ||
        this.touchSprint ||
        joyFullForward,
      ascend: this.keys.has('Space') || this.touchAscend,
      descend: this.keys.has('KeyC') || this.keys.has('ControlLeft') || this.touchDescend,
      lookDeltaX: this.lookDeltaX,
      lookDeltaY: this.lookDeltaY,
      cameraTogglePressed: this.pendingCameraToggle,
      zipperTogglePressed: this.pendingZipperToggle,
      flyTogglePressed: this.pendingFlyToggle,
      moodTogglePressed: this.pendingMoodToggle,
    };

    this.lookDeltaX = 0;
    this.lookDeltaY = 0;
    this.pendingCameraToggle = false;
    this.pendingZipperToggle = false;
    this.pendingFlyToggle = false;
    this.pendingMoodToggle = false;

    return state;
  }
}
