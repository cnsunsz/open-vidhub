import type { SourceType } from '../../shared/types';
import { EmbyProvider } from './emby';
import { GuangyaProvider } from './guangya';
import { LocalProvider } from './local';
import type { MediaProvider } from './types';
import { WebDavProvider } from './webdav';

export const guangyaProvider = new GuangyaProvider();
export const webDavProvider = new WebDavProvider();
export const embyProvider = new EmbyProvider();
export const localProvider = new LocalProvider();

export function getProvider(type: SourceType): MediaProvider {
  switch (type) {
    case 'guangya':
      return guangyaProvider;
    case 'webdav':
      return webDavProvider;
    case 'emby':
      return embyProvider;
    case 'local':
      return localProvider;
  }
}
