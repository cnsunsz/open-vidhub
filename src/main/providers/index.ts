import type { SourceType } from '../../shared/types';
import { EmbyProvider } from './emby';
import { GuangyaProvider } from './guangya';
import { LocalProvider } from './local';
import { Pan123Provider } from './pan123';
import type { MediaProvider } from './types';
import { WebDavProvider } from './webdav';

export const guangyaProvider = new GuangyaProvider();
export const pan123Provider = new Pan123Provider();
export const webDavProvider = new WebDavProvider();
export const embyProvider = new EmbyProvider();
export const localProvider = new LocalProvider();

export function getProvider(type: SourceType): MediaProvider {
  switch (type) {
    case 'guangya':
      return guangyaProvider;
    case 'pan123':
      return pan123Provider;
    case 'webdav':
      return webDavProvider;
    case 'emby':
      return embyProvider;
    case 'local':
      return localProvider;
  }
}
