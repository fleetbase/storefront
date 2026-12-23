import Component from '@glimmer/component';
import { htmlSafe } from '@ember/template';
import { get } from '@ember/object';

const TONES = ['#b45309', '#b91c1c', '#7c3aed', '#be185d', '#0369a1', '#047857', '#4338ca', '#a16207', '#0f766e', '#c2410c'];

/** Up to two initials of a store's name. */
export function storeInitials(name) {
    return String(name ?? '')
        .trim()
        .split(/\s+/)
        .filter(Boolean)
        .slice(0, 2)
        .map((part) => part[0].toUpperCase())
        .join('')
        .slice(0, 2);
}

/** A colour for a store without a logo, the same for the same name. */
export function storeTone(name) {
    let hash = 0;
    for (const character of String(name ?? '')) {
        hash = (hash * 31 + character.charCodeAt(0)) >>> 0;
    }
    return TONES[hash % TONES.length];
}

/** The store's logo, unless it is the default placeholder. */
export function storeLogoUrl(store) {
    const url = store ? get(store, 'logo_url') : null;

    return url && !/image-file-icon|placeholder/i.test(url) ? url : null;
}

/** `Storefront::Network::StoreAvatar` — `@store`, `@size` (`sm` | `md` | `lg`). */
export default class StorefrontNetworkStoreAvatarComponent extends Component {
    get logoUrl() {
        return storeLogoUrl(this.args.store);
    }

    get initials() {
        return storeInitials(get(this.args.store ?? {}, 'name'));
    }

    get style() {
        return htmlSafe(this.logoUrl ? '' : `background-color: ${storeTone(get(this.args.store ?? {}, 'name'))};`);
    }
}
