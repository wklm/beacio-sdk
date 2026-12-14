import type { MockInstance } from 'vitest';
import { ExtensionDetector } from '../../src/core/ExtensionDetector';

describe('ExtensionDetector', () => {
  let detector: ExtensionDetector;
  let addEventListenerSpy: MockInstance;
  let removeEventListenerSpy: MockInstance;

  beforeEach(() => {
    detector = new ExtensionDetector();
    delete (global.window as { __beacio?: { status: string } }).__beacio;
    Object.defineProperty(global.navigator, 'bluetooth', {
      value: undefined,
      writable: true,
      configurable: true
    });
    Object.defineProperty(global.navigator, 'beacio', {
      value: undefined,
      writable: true,
      configurable: true
    });
    Object.defineProperty(global.window, 'isSecureContext', {
      value: true,
      writable: true,
      configurable: true
    });
    
    // Clean document dataset markers
    delete document.documentElement.dataset.beacioExtension;
    delete document.documentElement.dataset.beacioInstalled;

    // Setup spies
    addEventListenerSpy = vi.spyOn(window, 'addEventListener');
    removeEventListenerSpy = vi.spyOn(window, 'removeEventListener');

    // Reset timers
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.clearAllMocks();
    vi.clearAllTimers();
    vi.useRealTimers();
    delete (global.window as { __beacio?: { status: string } }).__beacio;
    delete document.documentElement.dataset.beacioExtension;
    delete document.documentElement.dataset.beacioInstalled;
    Object.defineProperty(global.navigator, 'bluetooth', {
      value: undefined,
      writable: true,
      configurable: true
    });
    Object.defineProperty(global.navigator, 'beacio', {
      value: undefined,
      writable: true,
      configurable: true
    });
  });

  describe('getInstallState', () => {
    it('should return installed-inactive when window.__beacio is set with status installed', () => {
      (global.window as { __beacio?: { status: string } }).__beacio = { status: 'installed' };

      expect(detector.getInstallState()).toBe('installed-inactive');
    });

    it('should return active when navigator.beacio.__beacio is set', () => {
      Object.defineProperty(global.navigator, 'beacio', {
        value: { __beacio: true },
        writable: true,
        configurable: true
      });

      expect(detector.getInstallState()).toBe('active');
    });

    it('should return installed-inactive when passive document marker exists', () => {
      document.documentElement.dataset.beacioInstalled = 'true';

      expect(detector.getInstallState()).toBe('installed-inactive');
    });

    it('should return not-installed when no __beacio markers exist', () => {
      // @ts-expect-error: simulate a browser without navigator.bluetooth
      delete global.navigator.bluetooth;
      // @ts-expect-error: simulate a browser without the Beacio marker
      delete global.navigator.beacio;

      expect(detector.getInstallState()).toBe('not-installed');
    });

    it('should return not-installed when navigator.beacio exists but has no __beacio marker', () => {
      Object.defineProperty(global.navigator, 'beacio', {
        value: {},
        writable: true,
        configurable: true
      });

      expect(detector.getInstallState()).toBe('not-installed');
    });

    it('should return not-installed for non-installed window marker status', () => {
      (global.window as { __beacio?: { status: string } }).__beacio = { status: 'detecting' };

      expect(detector.getInstallState()).toBe('not-installed');
    });

    it('should return not-installed when missing navigator bluetooth/beacio markers', () => {
      expect(detector.getInstallState()).toBe('not-installed');
    });
  });

  describe('detect', () => {
    it('should resolve immediately if already detected', async () => {
      (global.window as { __beacio?: { status: string } }).__beacio = { status: 'installed' };

      // First detection sets the flag
      detector.getInstallState();

      const result = await detector.detect();
      expect(result).toBe(true);
      expect(addEventListenerSpy).not.toHaveBeenCalled();
    });

    it('should listen for extension ready event', async () => {
      // @ts-expect-error: simulate a browser without navigator.bluetooth
      delete global.navigator.bluetooth;

      const detectPromise = detector.detect();
      
      expect(addEventListenerSpy).toHaveBeenCalledWith(
        'beacio:extension:ready',
        expect.any(Function)
      );

      // Simulate extension ready event
      const handler = addEventListenerSpy.mock.calls[0][1];
      handler();

      const result = await detectPromise;
      expect(result).toBe(true);
      expect(removeEventListenerSpy).toHaveBeenCalledWith(
        'beacio:extension:ready',
        expect.any(Function)
      );
    });

    it('should timeout after DETECTION_TIMEOUT', async () => {
      // @ts-expect-error: simulate a browser without navigator.bluetooth
      delete global.navigator.bluetooth;

      const detectPromise = detector.detect();
      
      // Fast-forward time by timeout duration
      vi.advanceTimersByTime(3000);
      
      const result = await detectPromise;
      expect(result).toBe(false);
      expect(removeEventListenerSpy).toHaveBeenCalled();
    });

    it('should handle concurrent detection calls', async () => {
      // @ts-expect-error: simulate a browser without navigator.bluetooth
      delete global.navigator.bluetooth;

      const promise1 = detector.detect();
      const promise2 = detector.detect();

      vi.advanceTimersByTime(3000);

      const result1 = await promise1;
      const result2 = await promise2;

      expect(result1).toBe(result2);
      expect(addEventListenerSpy).toHaveBeenCalledTimes(1); // Only one detection
    });

    it('should return false when markers remain unavailable through timeout', async () => {
      const detectPromise = detector.detect();
      vi.advanceTimersByTime(3000);
      const result = await detectPromise;
      expect(result).toBe(false);
    });

    it('should detect when __beacio marker becomes available during detection', async () => {
      // @ts-expect-error: simulate a browser without navigator.bluetooth
      delete global.navigator.bluetooth;

      const detectPromise = detector.detect();
      
      // Simulate extension setting the __beacio marker
      (global.window as { __beacio?: { status: string } }).__beacio = { status: 'installed' };
      
      // Timeout check re-reads the install state
      vi.advanceTimersByTime(3000);
      
      const result = await detectPromise;
      expect(result).toBe(true);
      expect(detector.getInstallState()).toBe('installed-inactive');
    });

    it('should return installed-inactive state from detectInstallState when passive marker is present', async () => {
      document.documentElement.dataset.beacioInstalled = 'true';

      await expect(detector.detectInstallState()).resolves.toBe('installed-inactive');
    });
  });

  describe('Edge cases', () => {
    it('should handle multiple rapid detections', async () => {
      // @ts-expect-error: simulate a browser without navigator.bluetooth
      delete global.navigator.bluetooth;

      const promises: Array<Promise<boolean>> = [];
      for (let i = 0; i < 10; i++) {
        promises.push(detector.detect());
      }

      vi.advanceTimersByTime(3000);
      
      const results = await Promise.all(promises);
      results.forEach(result => expect(result).toBe(false));
      
      // Should only add one event listener
      expect(addEventListenerSpy).toHaveBeenCalledTimes(1);
    });

    it('should reset detection promise after completion', async () => {
      // @ts-expect-error: simulate a browser without navigator.bluetooth
      delete global.navigator.bluetooth;

      const detectPromise1 = detector.detect();
      vi.advanceTimersByTime(3000);
      await detectPromise1;
      
      // Second detection should start fresh
      const detectPromise2 = detector.detect();
      expect(addEventListenerSpy).toHaveBeenCalledTimes(2);
      
      vi.advanceTimersByTime(3000);
      await detectPromise2;
    });

    it('should handle event firing after timeout', async () => {
      // @ts-expect-error: simulate a browser without navigator.bluetooth
      delete global.navigator.bluetooth;

      const detectPromise = detector.detect();
      const handler = addEventListenerSpy.mock.calls[0][1];
      
      vi.advanceTimersByTime(3000);
      await detectPromise;
      
      // Event fires after timeout - should be ignored
      expect(() => handler()).not.toThrow();
    });
  });
});
