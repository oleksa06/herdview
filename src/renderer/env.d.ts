import type { WbApi } from '../preload'
declare global {
  interface Window { wb: WbApi }
}
