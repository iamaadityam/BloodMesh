import '@testing-library/jest-dom/vitest'
import { configure } from '@testing-library/react'

// The default of one second is too short on a busy computer.
configure({ asyncUtilTimeout: 8000 })

// jsdom has no ResizeObserver; Recharts' ResponsiveContainer needs one to mount.
if (!('ResizeObserver' in globalThis)) {
  class ResizeObserverStub {
    observe() {}
    unobserve() {}
    disconnect() {}
  }
  ;(globalThis as unknown as { ResizeObserver: typeof ResizeObserverStub }).ResizeObserver = ResizeObserverStub
}
