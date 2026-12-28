/// <reference types="vite/client" />
import type { VidHubApi } from '../shared/types';

declare global {
  interface Window {
    vidhub: VidHubApi;
  }
}
