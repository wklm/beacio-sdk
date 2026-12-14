import { beforeEach, vi } from 'vitest';
import type { Mock, MockedClass } from 'vitest';
import { ExtensionDetector } from '../../../src/core/ExtensionDetector';

/** Each suite owns its detector and storage; methods are fresh for every test. */
export function installationWizardFixture() {
  let store: Record<string, string> = {};
  const localStorageMock = {
    getItem: vi.fn((key: string) => store[key] || null),
    setItem: vi.fn((key: string, value: string) => { store[key] = value; }),
    removeItem: vi.fn((key: string) => { delete store[key]; }),
    clear: vi.fn(() => { store = {}; }),
  };
  Object.defineProperty(window, 'localStorage', { value: localStorageMock });
  let mockDetector: { detect: Mock; detectInstallState: Mock; getInstallState: Mock };
  const MockExtensionDetector = ExtensionDetector as MockedClass<typeof ExtensionDetector>;
  beforeEach(() => {
    vi.clearAllMocks();
    localStorageMock.clear();
    mockDetector = {
      detect: vi.fn(),
      detectInstallState: vi.fn(),
      getInstallState: vi.fn().mockReturnValue('not-installed'),
    };
    MockExtensionDetector.mockImplementation(function () { return mockDetector; });
  });
  return { get mockDetector() { return mockDetector; }, localStorageMock };
}
